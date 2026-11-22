/**
 * 듣기 Web Audio 그래프 (BaseAudioContext — 실시간·오프라인 공통).
 *
 *   input ─┬─ [지금 설계 IR] ─ sel.current ─┐
 *          ├─ [고정한 설계 IR] ─ sel.snapshot ┼─ bus ─┬─ direct (이득 1) ─────────┬─ output ─ (destination)
 *          ├─ [평탄 기준 IR] ─ sel.flat ──────┤       └─ [리미터] (비선형 켬일 때만) ┘     └─ 계기 (출력 피크)
 *          ├─ [같은 설계 방 없이] ─ sel.dry ───┘   (방 모드만)
 *          ├─ meterIn (× k_v [V/FS]) ─┬─ [계기 필터 IR …] ─ 계기 워크릿 (편심·포트 속도·앰프 V·A)
 *          │                          └─ [움직임 IR …] (모노) ─ 움직임 워크릿 (블록별 순간 변위 → 3D)
 *          └─ (비선형 켬) 엔진 워크릿 ─ [방사체 묶음 FIR …] ─ sel.current  (아래 NonlinearPath — 지금 설계 IR 대신)
 *
 * - 경로를 늘 같이 돌리고 (같은 앞 지연 → 시간 정렬) 선택은 이득 자동화 (샘플 단위 정확) 로 짧게 교차 페이드.
 * - IR 교체: 경로마다 컨볼버 두 개를 번갈아 쓴다. 새 IR 은 쉬는 쪽에 넣고 교차 페이드 (긴 IR 은 길게, swapFade) →
 *   끊김·딸깍 없음. 페이드가 끝나면 쉬는 쪽은 떼어 낸다.
 * - ConvolverNode.normalize = false (IR 의 물리 크기 그대로). 모노 IR 이면 스테레오 입력은 L/R 각각 같은 IR.
 *   방 모드는 두 채널 IR [왼쪽 귀, 오른쪽 귀] (잔향 꼬리만 다름) → Web Audio 규칙대로 입력 L·R 이 각 채널 IR 을,
 *   모노 입력 (톤) 은 두 IR 을 각각 거쳐 스테레오로 나온다.
 * 출처 (패턴): music-player/src/lib/player/audio-nodes.ts smoothParam — 예약을 끝까지 정리해 노드가 쉬게 한다.
 */
import { PATHS, type PathId } from './levels'
import type { AheadCommand, AheadSource, AheadStatus } from './nlAhead'
import type { NlMeterFrame, RendererConfig } from './nlRenderer'
import { TRANSPORT_FADE_S, type TransportEvent } from './player'

/** 경로 선택 교차 페이드 [s] (짧게: 비교 기억이 끊기지 않게, 길게: 딸깍 없음) */
export const SELECT_FADE_S = 0.03
/** IR 교체 교차 페이드 [s] */
export const SWAP_FADE_S = 0.05

/** 이득을 지금 값에서 target 까지 선형으로 (샘플 단위 예약) */
export function rampParam(param: AudioParam, target: number, now: number, seconds: number): void {
  param.cancelScheduledValues(now)
  param.setValueAtTime(param.value, now)
  param.linearRampToValueAtTime(target, now + seconds)
}

/** IR: 모노 하나, 또는 [왼쪽 귀, 오른쪽 귀] */
export type IrData = Float32Array | readonly [Float32Array, Float32Array]

/** IR 길이 [샘플] (두 채널이면 긴 쪽) */
export const irLength = (data: IrData): number =>
  data instanceof Float32Array ? data.length : Math.max(data[0].length, data[1].length)

function irBuffer(ctx: BaseAudioContext, data: IrData): AudioBuffer {
  const chans = data instanceof Float32Array ? [data] : [...data]
  // 채널마다 길이가 달라도 버퍼는 하나 — 짧은 쪽은 뒤를 0 으로
  const b = ctx.createBuffer(chans.length, Math.max(1, irLength(data)), ctx.sampleRate)
  chans.forEach((ch, i) => b.copyToChannel(ch as Float32Array<ArrayBuffer>, i))
  return b
}

function convolver(ctx: BaseAudioContext, data: IrData): ConvolverNode {
  const c = ctx.createConvolver()
  c.normalize = false
  c.buffer = irBuffer(ctx, data)
  return c
}

/** 컨볼버 두 개를 번갈아 쓰는 경로 (IR 교체 때 교차 페이드) */
class SwapConvolver {
  readonly out: GainNode
  private readonly ctx: BaseAudioContext
  private readonly input: AudioNode
  private slots: [{ conv: ConvolverNode | null; gain: GainNode }, { conv: ConvolverNode | null; gain: GainNode }]
  private active = 0

  constructor(ctx: BaseAudioContext, input: AudioNode) {
    this.ctx = ctx
    this.input = input
    this.out = ctx.createGain()
    const slot = () => {
      const gain = ctx.createGain()
      gain.gain.value = 0
      gain.connect(this.out)
      return { conv: null, gain }
    }
    this.slots = [slot(), slot()]
  }

  private gen = 0
  private releaseTimer = 0

  private drop(slot: { conv: ConvolverNode | null }): void {
    if (!slot.conv) return
    this.input.disconnect(slot.conv)
    slot.conv.disconnect()
    slot.conv = null
  }

  /**
   * 새 IR 로 교차 페이드 (처음이면 바로). fade 기본 = swapFade(IR 길이).
   * 페이드가 끝나면 쉬는 컨볼버를 떼어 낸다 (경로마다 늘 컨볼버 하나만 돈다 → 긴 실내 IR 에서 CPU·메모리 절반).
   */
  set(data: IrData, fade = swapFade(irLength(data) / this.ctx.sampleRate)): void {
    const now = this.ctx.currentTime
    const first = this.slots[this.active].conv === null
    const idle = first ? this.active : 1 - this.active
    const s = this.slots[idle]
    this.drop(s)
    s.conv = convolver(this.ctx, data)
    this.input.connect(s.conv)
    s.conv.connect(s.gain)
    const gen = ++this.gen
    window.clearTimeout(this.releaseTimer)
    if (first) {
      s.gain.gain.cancelScheduledValues(now)
      s.gain.gain.setValueAtTime(1, now)
      return
    }
    const old = this.slots[this.active]
    rampParam(old.gain.gain, 0, now, fade)
    rampParam(s.gain.gain, 1, now, fade)
    this.active = idle
    this.releaseTimer = window.setTimeout(() => {
      if (gen === this.gen) this.drop(old)
    }, (fade + 0.1) * 1000)
  }

  /** IR 없음 (소리 없음, 컨볼버도 뗌) */
  clear(fade = SWAP_FADE_S): void {
    const a = this.slots[this.active]
    if (!a.conv) return
    const gen = ++this.gen
    rampParam(a.gain.gain, 0, this.ctx.currentTime, fade)
    window.clearTimeout(this.releaseTimer)
    this.releaseTimer = window.setTimeout(() => {
      if (gen !== this.gen) return
      for (const s of this.slots) this.drop(s)
    }, (fade + 0.1) * 1000)
  }

  dispose(): void {
    window.clearTimeout(this.releaseTimer)
    for (const s of this.slots) {
      s.conv?.disconnect()
      s.gain.disconnect()
    }
    this.out.disconnect()
  }
}

/**
 * IR 교체 교차 페이드 길이 [s] = max(SWAP_FADE_S, min(0.5, IR 길이/2)).
 * 새 컨볼버는 연결한 뒤부터의 입력만 알아서 잔향이 IR 길이만큼 걸려 차오른다 → 실내 IR (≈ 1 s) 은 옛 컨볼버를
 * 그동안 겹쳐 두어 꼬리가 끊기거나 울림이 잠깐 줄지 않게 한다 (두 IR 은 같은 입력·비슷한 응답이라 선형 교차).
 */
export function swapFade(irSeconds: number): number {
  return Math.max(SWAP_FADE_S, Math.min(0.5, irSeconds / 2))
}

/** 계기 한 묶음 (선택한 설계의 필터) */
export interface MeterFilters {
  /** 피크 계기 IR (단위/V) — 편심·포트 속도 */
  readonly peaks: readonly Float32Array[]
  /** 앰프 [전압 IR (V/V), 전류 IR (A/V)] */
  readonly amps: readonly { readonly voltageIr: Float32Array; readonly currentIr: Float32Array }[]
}

/** 워크릿이 보내는 계기 값 (POST 간격 안 최대·평균). peaks[0] = 출력 피크 [FS], 이후 MeterFilters.peaks 순서 */
export interface MeterFrame {
  readonly peaks: Float32Array
  readonly power: Float32Array
  readonly instPower: Float32Array
  readonly voltagePeak: Float32Array
}

/**
 * 움직임 워크릿이 보내는 묶음: 블록 (block 샘플) 마다 요소별 (최소, 최대, 마지막) 변위 [m].
 *   첫 블록 시작 = frame 샘플 (문맥 시간 frame/fs). data[(b·count + e)·3 + 0..2]
 */
export interface MotionBatch {
  readonly frame: number
  readonly block: number
  readonly count: number
  readonly data: Float32Array
}

// ---------------------------------------------------------------------------
// 비선형 경로 (M7-b 2단계): input ─ [워크릿 listen-nonlinear: × k_v → 엔진 → u_g / k_v] ─┬─ 컨볼버 g (K_g × 디지털 배율) ─┐
//                                                                                    └─ …                          ┴─ 합
//   ─ 페이드 ─ '지금 설계' 경로 이득 (선택·음량 맞춤 그대로).
// 리미터: 비선형이 켜진 동안 경로 합 전체 (bus) 에 건다 — 하드 클립 대신 −1 dBFS 문턱·20:1·2 ms 공격 (music-player
//   sound-graph.ts 와 같은 값, 자동 보정 이득은 되돌림). 앞보기 지연 (Blink 6 ms) 이 모든 경로에 같이 걸려 A/B 시간 정렬이
//   그대로고, FIR 을 자르지 않는다 (트위터 K 는 앞 지연 안에 비인과 몫이 있어 앞당겨 자르면 −51 dB 오차 — 실측).
//   지연·이득·쉴 때 reduction 읽기값은 브라우저마다 다를 수 있어 처음 한 번 오프라인 렌더로 잰다 (measureLimiter).
// ---------------------------------------------------------------------------

/** 리미터 값 (music-player/src/lib/player/sound-graph.ts) */
export const LIMITER = { thresholdDb: -1, ratio: 20, knee: 0, attack: 0.002, release: 0.1 } as const

function makeLimiter(ctx: BaseAudioContext): DynamicsCompressorNode {
  const c = ctx.createDynamicsCompressor()
  c.threshold.value = LIMITER.thresholdDb
  c.knee.value = LIMITER.knee
  c.ratio.value = LIMITER.ratio
  c.attack.value = LIMITER.attack
  c.release.value = LIMITER.release
  return c
}

/** 리미터의 앞보기 지연 [샘플], 문턱 아래 이득 (배) */
export interface LimiterCalibration {
  readonly delay: number
  readonly gain: number
  readonly measured: boolean
}

const limiterCache = new Map<number, Promise<LimiterCalibration>>()

/**
 * 리미터 지연·이득을 잰다 (표본률마다 한 번): −30 dBFS 잡음 0.5 s → 리미터 → 상호 상관 최대인 지연, 뒤 절반 RMS 비.
 * 못 재면 Blink 기본값 (6 ms, music-player 의 보정 식) 으로.
 */
export function measureLimiter(fs: number): Promise<LimiterCalibration> {
  let p = limiterCache.get(fs)
  if (p) return p
  const fallback = (): LimiterCalibration => {
    const th = 10 ** (LIMITER.thresholdDb / 20)
    const full = th * (1 / th) ** (1 / LIMITER.ratio)
    return { delay: Math.round(0.006 * fs), gain: (1 / full) ** 0.6, measured: false }
  }
  p = (async () => {
    try {
      const n = Math.round(fs / 2)
      const ctx = new OfflineAudioContext(1, n, fs)
      const x = new Float32Array(n)
      let s = 12345
      for (let i = 0; i < n; i++) {
        s = (s * 16807) % 2147483647
        x[i] = 0.0316 * (s / 1073741823.5 - 1)
      }
      const b = ctx.createBuffer(1, n, fs)
      b.copyToChannel(x, 0)
      const src = ctx.createBufferSource()
      src.buffer = b
      const lim = makeLimiter(ctx)
      src.connect(lim)
      lim.connect(ctx.destination)
      src.start()
      const y = (await ctx.startRendering()).getChannelData(0)
      const from = n >> 1
      let best = -Infinity
      let delay = 0
      for (let d = 0; d < Math.min(2048, from); d++) {
        let c = 0
        for (let i = from; i < n; i++) c += y[i] * x[i - d]
        if (c > best) {
          best = c
          delay = d
        }
      }
      let ey = 0
      let ex = 0
      for (let i = from; i < n; i++) {
        ey += y[i] * y[i]
        ex += x[i - delay] * x[i - delay]
      }
      const gain = Math.sqrt(ey / ex)
      return Number.isFinite(gain) && gain > 0 ? { delay, gain, measured: true } : fallback()
    } catch {
      return fallback()
    }
  })()
  limiterCache.set(fs, p)
  return p
}

/** 비선형 경로 데이터 (nlCompute 결과를 듣기 창이 줄인 것) */
export interface NonlinearPathData {
  /** 워크릿 렌더러 설정 (구조적 복제) */
  readonly config: RendererConfig
  readonly preDelay: number
  /** 묶음별 FIR [Pa/(m³/s)] × 디지털 배율 (모노 또는 두 귀) */
  readonly irs: readonly IrData[]
}

/**
 * 비선형 워크릿 메시지. meter.ahead = 미리 계산 모드 (loadMs 는 작업 스레드 계산 시간, lead = 앞서 받아 둔 양 [s],
 * underrun = 그 덩어리 동안 모자라 0 을 낸 길이 [s]). kind 'ahead' = 작업 스레드 상태.
 */
export type NonlinearMessage =
  | {
      readonly kind: 'meter'
      readonly frame: NlMeterFrame
      readonly loadMs: number
      readonly audioMs: number
      readonly ahead?: { readonly lead: number; readonly underrun: number }
    }
  | ({ readonly kind: 'motion' } & MotionBatch)
  | AheadStatus

/** 비선형 경로 설정: 앰프 배율 [V/FS], 포트 바람 소리, 유닛 보호 */
interface NonlinearOpts {
  readonly kv: number
  readonly chuff: boolean
  readonly protection: boolean
}

/** 미리 계산 모드 재료 (nlAhead) */
export interface NonlinearAhead {
  /** 재생기와 같은 음원 PCM (복사해서 작업 스레드로) */
  readonly source: AheadSource
  readonly makeWorker: () => Worker
  /** 지금 재생 중이면 새 경로가 이어 받을 시작 (그 시각부터 소리 — 옛 경로와 교차 페이드도 그때), 아니면 null */
  readonly resume: () => Extract<TransportEvent, { kind: 'start' }> | null
}

/** 비선형 경로: 워크릿 → 묶음별 컨볼버 (FIR 그대로) → 합 (페이드) → '지금 설계' 경로 이득 */
class NonlinearPath {
  readonly node: AudioWorkletNode
  readonly out: GainNode
  private readonly convs: ConvolverNode[]
  private readonly input: AudioNode
  private readonly worker: Worker | null
  private readonly fs: number
  private gen = 0

  constructor(
    ctx: BaseAudioContext,
    input: AudioNode,
    dest: AudioNode,
    data: NonlinearPathData,
    motionDelay: number,
    opts: NonlinearOpts,
    onMessage: (m: NonlinearMessage) => void,
    ahead: NonlinearAhead | null = null,
  ) {
    this.input = input
    this.fs = ctx.sampleRate
    const groups = data.config.groups.length
    this.node = new AudioWorkletNode(ctx, 'listen-nonlinear', {
      numberOfInputs: 1,
      numberOfOutputs: groups,
      outputChannelCount: Array.from({ length: groups }, () => 2),
      channelCount: 2,
      channelCountMode: 'clamped-max',
      channelInterpretation: 'speakers',
      // 움직임 묶음 시각 = 엔진 입력 + FIR 앞 지연 + 리미터 앞보기 (들리는 시각)
      processorOptions: { config: { ...data.config, protection: opts.protection }, preDelay: data.preDelay + motionDelay, chuff: opts.chuff },
    })
    this.node.parameters.get('kv')?.setValueAtTime(opts.kv, ctx.currentTime)
    this.node.port.onmessage = (e: MessageEvent<NonlinearMessage>) => onMessage(e.data)
    this.out = ctx.createGain()
    this.out.gain.value = 0
    this.convs = data.irs.map((ir, g) => {
      const c = convolver(ctx, ir)
      this.node.connect(c, g)
      c.connect(this.out)
      return c
    })
    this.out.connect(dest)
    if (ahead) {
      // 미리 계산: 작업 스레드 ↔ 워크릿을 포트로 바로 잇는다 (입력은 잇지 않음 — 워크릿은 받은 덩어리만 냄)
      const w = ahead.makeWorker()
      this.worker = w
      const ch = new MessageChannel()
      this.node.port.postMessage({ aheadPort: ch.port2, aheadFade: Math.round(TRANSPORT_FADE_S * this.fs) }, [ch.port2])
      const init: AheadCommand = { kind: 'init', config: { ...data.config, protection: opts.protection }, port: ch.port1 }
      w.postMessage(init, [ch.port1])
      const L = ahead.source.L.slice()
      const R = ahead.source.R ? ahead.source.R.slice() : null
      const src: AheadCommand = { kind: 'source', L, R }
      w.postMessage(src, R ? [L.buffer, R.buffer] : [L.buffer])
      w.onmessage = (e: MessageEvent<AheadStatus>) => onMessage(e.data)
    } else {
      this.worker = null
      input.connect(this.node)
    }
  }

  get ahead(): boolean {
    return this.worker !== null
  }

  /** 미리 계산: 재생기 이벤트 → 작업 스레드 (새 위치부터 계산) · 워크릿 (그 프레임부터 재생 / 내림) */
  transport(e: TransportEvent, opts: NonlinearOpts): void {
    const w = this.worker
    if (!w) return
    const fs = this.fs
    if (e.kind === 'start') {
      const gen = ++this.gen
      const cmd: AheadCommand = {
        kind: 'start',
        gen,
        at: Math.round(e.at * fs),
        loop: e.loop ? { start: Math.round(e.loop.start * fs), end: Math.round(e.loop.end * fs) } : null,
        fade: Math.round(TRANSPORT_FADE_S * fs),
        kv: opts.kv,
        chuff: opts.chuff,
        protection: opts.protection,
      }
      w.postMessage(cmd)
      this.node.port.postMessage({ aheadPlay: { gen, frame: Math.round(e.when * fs) } })
    } else {
      this.node.port.postMessage({ aheadStop: { frame: Math.round(e.when * fs) } })
      const cmd: AheadCommand = { kind: 'stop' }
      w.postMessage(cmd)
    }
  }

  /** 미리 계산: 음량·바람 소리 바꿈 → 작업 스레드가 재생 위치 조금 뒤부터 다시 계산 */
  aheadCommand(cmd: AheadCommand): void {
    this.worker?.postMessage(cmd)
  }

  dispose(): void {
    if (this.worker) this.worker.terminate()
    else this.input.disconnect(this.node)
    this.node.port.close()
    this.node.disconnect()
    for (const c of this.convs) c.disconnect()
    this.out.disconnect()
  }
}

export class ListenGraph {
  readonly ctx: BaseAudioContext
  /** 음원을 여기에 (스테레오) */
  readonly input: GainNode
  /** 최종 출력 (destination 에 이음) */
  readonly output: GainNode
  private readonly paths: Record<PathId, SwapConvolver>
  private readonly meterIn: GainNode
  private meterNodes: AudioNode[] = []
  private worklet: AudioWorkletNode | null = null
  private readonly sink: GainNode
  private workletUrl: string | null
  private workletReady: Promise<boolean> | null = null
  private meterSeq = 0
  private onMeter: ((m: MeterFrame) => void) | null = null
  private motionNodes: AudioNode[] = []
  private motionWorklet: AudioWorkletNode | null = null
  private motionSeq = 0
  private readonly nonlinearUrl: string | null
  private nonlinearReady: Promise<boolean> | null = null
  private nonlinear: NonlinearPath | null = null
  private nonlinearSeq = 0
  private nonlinearOpts: NonlinearOpts = { kv: 0, chuff: true, protection: false }
  private onNonlinear: ((m: NonlinearMessage) => void) | null = null
  private onNonlinearMotion: ((b: MotionBatch) => void) | null = null
  /** 경로 합 → (곧장 | 리미터) → output. 곧장 = 이득 1 (비트 그대로) */
  private readonly bus: GainNode
  private readonly direct: GainNode
  private limiter: {
    comp: DynamicsCompressorNode
    makeup: GainNode
    gain: GainNode
    /** 리미터에 들어가는 소리 (줄임 추정용) */
    probe: AnalyserNode
    buf: Float32Array<ArrayBuffer>
  } | null = null
  private limiterGen = 0

  /** nonlinearUrl: 비선형 워크릿 모듈 (null 이면 비선형 경로 없음) */
  constructor(ctx: BaseAudioContext, workletUrl: string | null, nonlinearUrl: string | null = null) {
    this.ctx = ctx
    this.workletUrl = workletUrl
    this.nonlinearUrl = nonlinearUrl
    this.input = ctx.createGain()
    this.output = ctx.createGain()
    this.bus = ctx.createGain()
    this.direct = ctx.createGain()
    this.bus.connect(this.direct)
    this.direct.connect(this.output)
    this.paths = {
      current: new SwapConvolver(ctx, this.input),
      snapshot: new SwapConvolver(ctx, this.input),
      flat: new SwapConvolver(ctx, this.input),
      dry: new SwapConvolver(ctx, this.input),
    }
    for (const id of PATHS) {
      this.paths[id].out.gain.value = 0
      this.paths[id].out.connect(this.bus)
    }
    this.meterIn = ctx.createGain()
    this.meterIn.gain.value = 0
    this.input.connect(this.meterIn)
    // 워크릿이 렌더 그래프에서 빠지지 않게 0 이득으로 destination 에 잇는다
    this.sink = ctx.createGain()
    this.sink.gain.value = 0
    this.sink.connect(ctx.destination)
  }

  /** 계기 값 받는 곳 (null = 끔) */
  setMeterListener(fn: ((m: MeterFrame) => void) | null): void {
    this.onMeter = fn
  }

  /** 경로 IR 교체 (디지털 배율 곱한 값). 방 모드는 [왼쪽 귀, 오른쪽 귀] */
  setIr(path: PathId, data: IrData): void {
    this.paths[path].set(data)
  }

  /** 경로 비우기 (예: 방 모드를 끄면 "방 없이" 경로) */
  clearIr(path: PathId): void {
    this.paths[path].clear()
  }

  /** 선택 + 경로 이득: 선택한 경로만 gains[id], 나머지 0 (짧은 교차 페이드) */
  select(selected: PathId, gains: Readonly<Record<PathId, number>>, fade = SELECT_FADE_S): void {
    const now = this.ctx.currentTime
    for (const id of PATHS) rampParam(this.paths[id].out.gain, id === selected ? gains[id] : 0, now, fade)
  }

  /** 가상 청취 음량 배율 k_v [V/FS] */
  setVoltageScale(kv: number): void {
    rampParam(this.meterIn.gain, kv, this.ctx.currentTime, 0.02)
  }

  private loadWorklet(): Promise<boolean> {
    if (!this.workletUrl) return Promise.resolve(false)
    this.workletReady ??= this.ctx.audioWorklet.addModule(this.workletUrl).then(
      () => true,
      () => false,
    )
    return this.workletReady
  }

  /** 계기 필터 교체 (null = 계기 끔, 예: 평탄 기준). 워크릿을 새로 만든다 (입력 수가 바뀜) */
  async setMeters(f: MeterFilters | null): Promise<boolean> {
    const seq = ++this.meterSeq
    // 들어오는 연결도 끊어야 (meterIn → c) 옛 컨볼버가 계속 돌지 않는다
    for (const n of this.meterNodes) {
      this.meterIn.disconnect(n)
      n.disconnect()
    }
    this.meterNodes = []
    if (this.worklet) {
      this.output.disconnect(this.worklet)
      this.worklet.port.close()
      this.worklet.disconnect()
    }
    this.worklet = null
    if (!f) return false
    if (!(await this.loadWorklet())) return false
    if (seq !== this.meterSeq) return false
    const ctx = this.ctx
    const peaks = 1 + f.peaks.length
    const node = new AudioWorkletNode(ctx, 'listen-meter', {
      numberOfInputs: peaks + 2 * f.amps.length,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      processorOptions: { peaks, amps: f.amps.length },
    })
    node.port.onmessage = (e: MessageEvent<MeterFrame>) => this.onMeter?.(e.data)
    node.connect(this.sink)
    this.output.connect(node, 0, 0)
    const add = (ir: Float32Array, input: number) => {
      const c = convolver(ctx, ir)
      this.meterIn.connect(c)
      c.connect(node, 0, input)
      this.meterNodes.push(c)
    }
    f.peaks.forEach((ir, i) => add(ir, 1 + i))
    f.amps.forEach((a, i) => {
      add(a.voltageIr, peaks + 2 * i)
      add(a.currentIr, peaks + 2 * i + 1)
    })
    this.worklet = node
    return true
  }

  /**
   * 움직임 필터 (요소별 변위 IR [m/V], null = 끔). 계기와 같은 meterIn (× k_v) 을 타서 앰프 전압 기준.
   * 모노: 컨볼버 입력을 1 채널로 (스테레오 음원은 L·R 평균 — 두 스피커의 가운데 성분). 워크릿 'listen-motion' 을 새로 만든다.
   */
  async setMotion(irs: readonly Float32Array[] | null, onBatch: ((b: MotionBatch) => void) | null): Promise<boolean> {
    const seq = ++this.motionSeq
    for (const n of this.motionNodes) {
      this.meterIn.disconnect(n)
      n.disconnect()
    }
    this.motionNodes = []
    if (this.motionWorklet) {
      this.motionWorklet.port.close()
      this.motionWorklet.disconnect()
    }
    this.motionWorklet = null
    if (!irs || irs.length === 0 || !onBatch) return false
    if (!(await this.loadWorklet())) return false
    if (seq !== this.motionSeq) return false
    const ctx = this.ctx
    const node = new AudioWorkletNode(ctx, 'listen-motion', {
      numberOfInputs: irs.length,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions: { count: irs.length },
    })
    node.port.onmessage = (e: MessageEvent<MotionBatch>) => onBatch(e.data)
    node.connect(this.sink)
    irs.forEach((ir, i) => {
      const c = convolver(ctx, ir)
      c.channelCount = 1
      c.channelCountMode = 'explicit'
      this.meterIn.connect(c)
      c.connect(node, 0, i)
      this.motionNodes.push(c)
    })
    this.motionWorklet = node
    return true
  }

  private loadNonlinear(): Promise<boolean> {
    if (!this.nonlinearUrl) return Promise.resolve(false)
    this.nonlinearReady ??= this.ctx.audioWorklet.addModule(this.nonlinearUrl).then(
      () => true,
      () => false,
    )
    return this.nonlinearReady
  }

  /** 비선형 경로가 돌고 있는지 */
  get nonlinearActive(): boolean {
    return this.nonlinear !== null
  }

  /**
   * 비선형 경로 켜기·바꾸기 (data) / 끄기 (null).
   * 켜면 새 경로를 올리고 (교차 페이드, 길이 = swapFade(FIR)) '지금 설계' 선형 컨볼버 (또는 옛 비선형 경로) 를 내린다.
   * 끄면 비선형 경로만 내린다 — 선형 IR 은 부르는 쪽이 setIr('current', …) 로 다시 넣는다.
   * 반환: 켜졌는지 (워크릿을 못 쓰면 false — 그때 선형 경로는 그대로)
   */
  async setNonlinear(data: NonlinearPathData | null, ahead: NonlinearAhead | null = null): Promise<boolean> {
    const seq = ++this.nonlinearSeq
    const old = this.nonlinear
    const fadeOut = (p: NonlinearPath, fade: number, at = this.ctx.currentTime) => {
      rampParam(p.out.gain, 0, at, fade)
      window.setTimeout(() => p.dispose(), (at - this.ctx.currentTime + fade + 0.1) * 1000)
    }
    if (!data) {
      this.nonlinear = null
      if (old) {
        fadeOut(old, SWAP_FADE_S)
        this.setLimiter(null, SWAP_FADE_S)
      }
      return false
    }
    if (!(await this.loadNonlinear())) return false
    const cal = await measureLimiter(this.ctx.sampleRate)
    if (seq !== this.nonlinearSeq) return false
    const ctx = this.ctx
    const p: NonlinearPath = new NonlinearPath(
      ctx,
      this.input,
      this.paths.current.out,
      data,
      cal.delay,
      this.nonlinearOpts,
      (m) => {
        if (m.kind === 'motion') {
          if (p === this.nonlinear) this.onNonlinearMotion?.(m)
        } else if (p === this.nonlinear) this.onNonlinear?.(m)
      },
      ahead,
    )
    const fade = swapFade(Math.max(1, ...data.irs.map(irLength)) / ctx.sampleRate)
    // 미리 계산으로 재생 중 이어 받기: 새 경로는 resume 시각부터 소리 → 교차 페이드도 그때 (그 전엔 옛 경로가 들림)
    let at = ctx.currentTime
    const r = ahead?.resume() ?? null
    if (r) {
      p.transport(r, this.nonlinearOpts)
      at = Math.max(at, r.when)
    }
    rampParam(p.out.gain, 1, at, fade)
    if (old) fadeOut(old, fade, at)
    else {
      this.paths.current.clear(fade)
      this.setLimiter(cal, fade)
    }
    this.nonlinear = p
    if (this.onNonlinearMotion) p.node.port.postMessage({ motion: true })
    return true
  }

  /**
   * 전체 출력 리미터 (비선형이 켜진 동안만): 경로 합 → 리미터 → output 으로 교차 페이드 (모든 경로가 같은 앞보기 지연 →
   * A/B 시간 정렬 그대로, FIR 은 자르지 않음). null = 곧장으로 되돌리고 리미터를 뗌 (끄면 예전 그래프와 같음).
   */
  private setLimiter(cal: LimiterCalibration | null, fade: number): void {
    const now = this.ctx.currentTime
    const gen = ++this.limiterGen
    if (cal) {
      if (!this.limiter) {
        const comp = makeLimiter(this.ctx)
        const makeup = this.ctx.createGain()
        makeup.gain.value = 1 / cal.gain
        const gain = this.ctx.createGain()
        gain.gain.value = 0
        const probe = this.ctx.createAnalyser()
        probe.fftSize = 2048
        this.bus.connect(comp)
        this.bus.connect(probe)
        comp.connect(makeup)
        makeup.connect(gain)
        gain.connect(this.output)
        this.limiter = { comp, makeup, gain, probe, buf: new Float32Array(probe.fftSize) }
      }
      rampParam(this.limiter.gain.gain, 1, now, fade)
      rampParam(this.direct.gain, 0, now, fade)
      return
    }
    const l = this.limiter
    if (!l) return
    rampParam(l.gain.gain, 0, now, fade)
    rampParam(this.direct.gain, 1, now, fade)
    window.setTimeout(() => {
      if (gen !== this.limiterGen || this.limiter !== l) return
      this.bus.disconnect(l.comp)
      this.bus.disconnect(l.probe)
      l.comp.disconnect()
      l.makeup.disconnect()
      l.gain.disconnect()
      this.limiter = null
      // 페이드가 끝나면 곧장 이득을 정확히 1 로 (예약 정리)
      this.direct.gain.cancelScheduledValues(this.ctx.currentTime)
      this.direct.gain.value = 1
    }, (fade + 0.1) * 1000)
  }

  /** 비선형 경로의 앰프 배율 k_v [V/FS] (지금 설계 기준 — 선택한 경로와 무관하게 엔진은 같은 전압으로 돈다) */
  setNonlinearKv(kv: number): void {
    if (kv === this.nonlinearOpts.kv) return
    this.nonlinearOpts = { ...this.nonlinearOpts, kv }
    const prm = this.nonlinear?.node.parameters.get('kv')
    if (prm) rampParam(prm, kv, this.ctx.currentTime, 0.02)
    this.nonlinear?.aheadCommand({ kind: 'kv', kv })
  }

  /** 포트 바람 소리 켬/끔 */
  setNonlinearChuff(on: boolean): void {
    if (on === this.nonlinearOpts.chuff) return
    this.nonlinearOpts = { ...this.nonlinearOpts, chuff: on }
    this.nonlinear?.node.port.postMessage({ chuff: on })
    this.nonlinear?.aheadCommand({ kind: 'chuff', on })
  }

  /** 유닛 보호 켬/끔 (새 비선형 경로도 이 값으로 시작) */
  setNonlinearProtection(on: boolean): void {
    if (on === this.nonlinearOpts.protection) return
    this.nonlinearOpts = { ...this.nonlinearOpts, protection: on }
    this.nonlinear?.node.port.postMessage({ protection: on })
    this.nonlinear?.aheadCommand({ kind: 'protection', on })
  }

  /** 죽은 코일을 모두 새 유닛으로 (미리 계산이면 재생 위치 조금 뒤부터) */
  nonlinearRepair(): void {
    this.nonlinear?.node.port.postMessage({ repair: true })
    this.nonlinear?.aheadCommand({ kind: 'repair' })
  }

  /** 비선형 경로가 미리 계산 모드인지 */
  get nonlinearAhead(): boolean {
    return this.nonlinear?.ahead ?? false
  }

  /** 재생기 이벤트 (미리 계산 모드일 때만 쓰임 — 실시간 경로는 입력을 그대로 받음) */
  nonlinearTransport(e: TransportEvent): void {
    this.nonlinear?.transport(e, this.nonlinearOpts)
  }

  /** 비선형 계기 메시지 받는 곳 */
  setNonlinearListener(fn: ((m: NonlinearMessage) => void) | null): void {
    this.onNonlinear = fn
  }

  /** 비선형 움직임 묶음 받는 곳 (null = 워크릿이 보내지 않음) */
  setNonlinearMotion(fn: ((b: MotionBatch) => void) | null): void {
    this.onNonlinearMotion = fn
    this.nonlinear?.node.port.postMessage({ motion: fn !== null })
  }

  /**
   * 리미터가 줄이는 양 추정 [dB] (0 = 안 건드림, 음수): 최근 2048 샘플의 들어오는 피크 P [dBFS] 가 문턱 T 를 넘은 만큼
   * (P − T)·(1 − 1/비율) (정상 상태 압축 곡선). DynamicsCompressor.reduction 은 문턱 아래에서도 신호에 따라 −0.8~−4 dB 를
   * 읽어 (Blink 실측) 쓰지 않는다.
   */
  limiterReduction(): number {
    const l = this.limiter
    if (!l) return 0
    l.probe.getFloatTimeDomainData(l.buf)
    let pk = 0
    for (const v of l.buf) pk = Math.max(pk, Math.abs(v))
    const over = 20 * Math.log10(Math.max(pk, 1e-12)) - LIMITER.thresholdDb
    return over > 0 ? -over * (1 - 1 / LIMITER.ratio) : 0
  }

  dispose(): void {
    this.nonlinear?.dispose()
    this.nonlinear = null
    if (this.limiter) {
      this.limiter.comp.disconnect()
      this.limiter.probe.disconnect()
      this.limiter.makeup.disconnect()
      this.limiter.gain.disconnect()
      this.limiter = null
    }
    this.bus.disconnect()
    this.direct.disconnect()
    for (const id of PATHS) this.paths[id].dispose()
    for (const n of this.meterNodes) n.disconnect()
    for (const n of this.motionNodes) n.disconnect()
    this.motionWorklet?.port.close()
    this.motionWorklet?.disconnect()
    this.worklet?.port.close()
    this.worklet?.disconnect()
    this.input.disconnect()
    this.meterIn.disconnect()
    this.output.disconnect()
    this.sink.disconnect()
  }
}
