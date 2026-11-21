/**
 * 듣기 Web Audio 그래프 (BaseAudioContext — 실시간·오프라인 공통).
 *
 *   input ─┬─ [지금 설계 IR] ─ sel.current ─┐
 *          ├─ [고정한 설계 IR] ─ sel.snapshot ┼─ output ─ (destination)
 *          ├─ [평탄 기준 IR] ─ sel.flat ──────┤      └─ 계기 (출력 피크)
 *          ├─ [같은 설계 방 없이] ─ sel.dry ───┘   (방 모드만)
 *          └─ meterIn (× k_v [V/FS]) ─┬─ [계기 필터 IR …] ─ 계기 워크릿 (편심·포트 속도·앰프 V·A)
 *                                     └─ [움직임 IR …] (모노) ─ 움직임 워크릿 (블록별 순간 변위 → 3D)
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

  constructor(ctx: BaseAudioContext, workletUrl: string | null) {
    this.ctx = ctx
    this.workletUrl = workletUrl
    this.input = ctx.createGain()
    this.output = ctx.createGain()
    this.paths = {
      current: new SwapConvolver(ctx, this.input),
      snapshot: new SwapConvolver(ctx, this.input),
      flat: new SwapConvolver(ctx, this.input),
      dry: new SwapConvolver(ctx, this.input),
    }
    for (const id of PATHS) {
      this.paths[id].out.gain.value = 0
      this.paths[id].out.connect(this.output)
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

  dispose(): void {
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
