/**
 * 비선형 듣기 "미리 계산" 재생 (순수 — 작업 스레드 nlAhead.worker 와 워크릿 listen-nonlinear 가 쓰고, 시험이 엮어 확인).
 *
 * 실시간 경로는 오디오 스레드가 128 샘플마다 엔진을 돌린다 → 무거운 설계는 끊긴다. 미리 계산 모드는
 *   작업 스레드 (AheadRenderer): 재생기와 같은 음원 PCM 을 재생 위치부터 따라가며 (반복 구간 접기, 시작 페이드 포함)
 *     렌더러 (실시간과 같은 NonlinearRenderer) 로 묶음 신호를 AHEAD_CHUNK 샘플 덩어리씩 앞서 계산 → MessageChannel 로 워크릿에.
 *   워크릿 (AheadPlayer): 덩어리를 문맥 프레임에 맞춰 내보낸다 (재생 시작 프레임 frame0 = 시간선 0). 계산이 재생보다
 *     앞서 있으면 끊김 없음, 늦으면 그 샘플은 0 (모자람 수를 계기로 알림).
 * 전환 규칙 (ListenWindow): 실시간 부하가 AHEAD_SWITCH_LOAD 를 넘으면 미리 계산으로 (비선형을 끌 때까지 유지).
 *   재생·탐색·반복 구간 바꿈 = 재생기 시작 이벤트 → 그 위치부터 새로 계산 (신호 상태 0, 코일 온도는 이어 받음).
 *   시작을 lead 초 늦춰 (모든 경로 같이 — A/B 시간 정렬 그대로) 첫 덩어리를 계산할 틈을 둔다.
 *   음량 (k_v)·바람 소리·보호 바꿈·수리: 재생 위치 + AHEAD_CHANGE_MARGIN_S 뒤의 덩어리 경계부터 저장해 둔 상태로 되돌려 다시 계산
 *     → 그만큼 늦게 들린다 (그 앞은 이미 계산한 소리).
 *   멈춤: 그 시각부터 TRANSPORT_FADE_S 동안 내림 (컨볼버 꼬리는 자연히 사라짐).
 */
import { NonlinearRenderer, type NlMeterFrame, type RendererConfig, type RendererState } from './nlRenderer'

/** 덩어리 길이 [샘플] (128 의 배수) */
export const AHEAD_CHUNK = 2048
/** 재생 위치보다 이만큼 넘게 앞서면 계산을 쉰다 [s] (워크릿 메모리 한도) */
export const AHEAD_MAX_LEAD_S = 8
/** 재생·탐색 시작 지연 기본값 [s] (계산이 실시간보다 넉넉히 빠를 때) */
export const AHEAD_LEAD_S = 0.25
/** 음량·바람 소리 바꿈이 들리기까지 (재생 위치 + 이만큼 뒤의 덩어리부터 다시 계산) [s] */
export const AHEAD_CHANGE_MARGIN_S = 0.1
/** 음원 끝 (반복 없음) 뒤 계산할 꼬리 [s] */
export const AHEAD_TAIL_S = 1
/** 실시간 부하가 이 비율을 넘으면 미리 계산으로 */
export const AHEAD_SWITCH_LOAD = 0.7
/** 시작 지연을 정할 때 내다보는 재생 길이 [s] (계산이 실시간보다 느리면 이 길이만큼 끊기지 않게 미리) */
export const AHEAD_HORIZON_S = 30

/**
 * 시작 지연 [s]: 계산 부하 r (= 계산 시간 / 오디오 시간, 1 넘으면 실시간보다 느림) 로
 *   r ≤ 0.9: AHEAD_LEAD_S,  그 위: 앞으로 H 초를 끊김 없이 들으려면 H·(r − 1) 만큼 먼저 (최대 AHEAD_MAX_LEAD_S).
 */
export function aheadLead(load: number | null): number {
  if (load === null || !(load > 0.9)) return AHEAD_LEAD_S
  return Math.min(AHEAD_MAX_LEAD_S - 1, AHEAD_LEAD_S + AHEAD_HORIZON_S * Math.max(0, load - 1) + 0.25)
}

/** 음원 (재생기 버퍼와 같은 PCM, 문맥 표본률) */
export interface AheadSource {
  readonly L: Float32Array
  /** null = 모노 (엔진 하나) */
  readonly R: Float32Array | null
}

/** 재생 시작 (재생기 시작 이벤트를 샘플 단위로) */
export interface AheadStart {
  readonly gen: number
  /** 음원 시작 위치 [샘플] */
  readonly at: number
  readonly loop: { readonly start: number; readonly end: number } | null
  /** 입력 올림 길이 [샘플] (재생기 페이드와 같게) */
  readonly fade: number
  readonly kv: number
  readonly chuff: boolean
  /** 유닛 보호 (없으면 그대로) */
  readonly protection?: boolean
}

/** 계산한 덩어리 (작업 스레드 → 워크릿). data[(g·2 + ch)·stride + i], i < n */
export interface AheadChunk {
  readonly kind: 'chunk'
  readonly gen: number
  /** 시간선 위치 [샘플] (재생 시작 = 0) */
  readonly index: number
  /** 쓸 샘플 수 (다시 계산한 덩어리에 뒤가 잘리면 stride 보다 작음) */
  readonly n: number
  readonly stride: number
  readonly data: Float32Array
  /** 128 블록마다 움직임 [최소, 최대, 마지막] × 요소 */
  readonly motion: Float32Array
  readonly meter: NlMeterFrame
  /** 계산 시간 [ms] */
  readonly ms: number
  /** 음원 끝 뒤 꼬리까지 다 계산함 (이 뒤로 덩어리 없음) */
  readonly last: boolean
}

interface Snapshot {
  readonly index: number
  readonly ren: RendererState
  readonly pos: number
  readonly tail: number
}

const clock: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now()

/** 작업 스레드 쪽: 음원을 따라가며 앞서 렌더 */
export class AheadRenderer {
  readonly ren: NonlinearRenderer
  readonly fs: number
  readonly chunk: number
  private src: AheadSource | null = null
  gen = -1
  /** 다음에 계산할 시간선 위치 [샘플] */
  index = 0
  /** 워크릿이 재생한 시간선 위치 [샘플] */
  played = 0
  private pos = 0
  private loop: AheadStart['loop'] = null
  private fade = 1
  private tail = 0
  private done = true
  private snaps: Snapshot[] = []
  private readonly inL: Float32Array
  private readonly inR: Float32Array
  private readonly outL: Float32Array[]
  private readonly outR: Float32Array[]
  private readonly motionCount: number

  constructor(cfg: RendererConfig, chunk = AHEAD_CHUNK) {
    if (chunk % 128 !== 0) throw new Error(`덩어리 길이는 128 의 배수: ${chunk}`)
    this.ren = new NonlinearRenderer(cfg, 128)
    this.fs = this.ren.fs
    this.chunk = chunk
    this.inL = new Float32Array(chunk)
    this.inR = new Float32Array(chunk)
    this.outL = cfg.groups.map(() => new Float32Array(chunk))
    this.outR = cfg.groups.map(() => new Float32Array(chunk))
    this.motionCount = cfg.motion.sources.length
  }

  setSource(src: AheadSource): void {
    this.src = src
    this.done = true
  }

  /** 새 재생 (신호 상태 0 부터, 온도는 이어 받음) */
  start(s: AheadStart): void {
    this.gen = s.gen
    this.index = 0
    this.played = 0
    this.loop = s.loop && s.loop.end > s.loop.start ? s.loop : null
    this.pos = Math.max(0, Math.round(s.at))
    this.fade = Math.max(1, Math.round(s.fade))
    this.tail = Math.round(AHEAD_TAIL_S * this.fs)
    this.snaps = []
    this.ren.resetSignal()
    this.ren.chuff = s.chuff
    this.ren.setKv(s.kv)
    // 첫 블록에서 옛 k_v 에서 따라오지 않게 (입력도 0 에서 올라오지만 출력 ÷ k_v 가 튀지 않게)
    this.ren.loadState({ ...this.ren.saveState(), scalars: [s.kv, s.kv, 0, this.src?.R ? 1 : 0, s.chuff ? 1 : 0] })
    if (s.protection !== undefined) this.ren.setProtection(s.protection)
    this.done = this.src === null
  }

  stop(): void {
    this.done = true
  }

  /**
   * 음량·바람 소리 바꿈: from 이후 첫 덩어리 경계의 저장 상태로 되돌려 (있으면) 바꾼 뒤 다시 계산.
   * 반환: 바뀐 소리가 시작되는 시간선 위치 (아직 계산 안 한 곳이면 지금 위치).
   */
  change(from: number, apply: (r: NonlinearRenderer) => void): number {
    const s = this.snaps.find((x) => x.index >= from)
    if (s && s.index < this.index) {
      this.ren.loadState(s.ren)
      this.pos = s.pos
      this.tail = s.tail
      this.index = s.index
      this.snaps = this.snaps.filter((x) => x.index < s.index)
      if (this.src) this.done = false
    }
    apply(this.ren)
    return this.index
  }

  /** 워크릿이 재생한 위치 (흐름 조절·저장 상태 정리) */
  setPlayed(index: number): void {
    this.played = Math.max(this.played, index)
    const keep = this.played - this.chunk
    if (this.snaps.length > 0 && this.snaps[0].index < keep) this.snaps = this.snaps.filter((x) => x.index >= keep)
  }

  /** 지금 더 계산해야 하는지 (끝나지 않았고 앞선 양이 한도 안) */
  get needed(): boolean {
    return !this.done && this.src !== null && this.index - this.played < AHEAD_MAX_LEAD_S * this.fs
  }

  /** 앞선 양 [s] */
  get lead(): number {
    return (this.index - this.played) / this.fs
  }

  /** 덩어리 하나 계산 (needed 일 때) */
  render(): AheadChunk {
    const t0 = clock()
    const src = this.src!
    const n = this.chunk
    this.snaps.push({ index: this.index, ren: this.ren.saveState(), pos: this.pos, tail: this.tail })
    // 입력: 음원 위치 → (반복 접기) → 시작 페이드, 끝 뒤는 0 (꼬리)
    const len = src.L.length
    const loop = this.loop
    let last = false
    for (let i = 0; i < n; i++) {
      const t = this.index + i
      const g = t < this.fade ? t / this.fade : 1
      let l = 0
      let r = 0
      if (loop && this.pos >= loop.end) this.pos = loop.start
      if (this.pos < len) {
        l = src.L[this.pos] * g
        r = src.R ? src.R[this.pos] * g : l
        this.pos++
      } else this.tail--
      this.inL[i] = l
      this.inR[i] = r
    }
    if (this.tail <= 0) last = true
    const mc = this.motionCount
    const motion = new Float32Array((n / 128) * mc * 3)
    const sub = (a: readonly Float32Array[], o: number) => a.map((x) => x.subarray(o, o + 128))
    for (let o = 0; o < n; o += 128) {
      this.ren.process(this.inL.subarray(o, o + 128), src.R ? this.inR.subarray(o, o + 128) : null, sub(this.outL, o), sub(this.outR, o), 128)
      motion.set(this.ren.motion, (o / 128) * mc * 3)
    }
    const G = this.outL.length
    const data = new Float32Array(G * 2 * n)
    for (let g = 0; g < G; g++) {
      data.set(this.outL[g], 2 * g * n)
      data.set(this.outR[g], (2 * g + 1) * n)
    }
    const chunk: AheadChunk = {
      kind: 'chunk',
      gen: this.gen,
      index: this.index,
      n,
      stride: n,
      data,
      motion,
      meter: this.ren.takeMeters(),
      ms: clock() - t0,
      last,
    }
    this.index += n
    if (last) this.done = true
    return chunk
  }
}

/** 재생기가 끝낸 덩어리 (계기·움직임을 메인으로 보낼 것) */
export interface AheadPlayed {
  readonly chunk: AheadChunk
  /** 이 덩어리 첫 샘플의 문맥 프레임 */
  readonly frame: number
}

/** 재생 한 번 (세대 하나): 시간선 0 = 문맥 프레임 frame0, 멈춤 프레임부터 내림 */
interface Voice {
  readonly gen: number
  readonly frame0: number
  stopFrame: number
  lastSeen: boolean
  queue: AheadChunk[]
  /** 재생한 시간선 위치 */
  played: number
}

/**
 * 워크릿 쪽: 덩어리를 문맥 프레임에 맞춰 내보낸다. 탐색하면 옛 재생 (보이스) 은 멈춤 프레임부터 페이드로 내리고
 * 새 재생을 시작 프레임부터 더한다 (재생기 입력 페이드와 같은 길이 — 딸깍 없음).
 */
export class AheadPlayer {
  readonly groups: number
  private readonly fadeN: number
  private voices: Voice[] = []
  /** 시작 메시지보다 먼저 온 덩어리 (다음 세대) */
  private pending: AheadChunk[] = []
  /** 모자란 샘플 수 (누적 — 계기가 가져가며 비움) */
  underrun = 0
  private started: AheadPlayed[] = []
  private finished: AheadPlayed[] = []

  constructor(groups: number, fadeSamples: number) {
    this.groups = groups
    this.fadeN = Math.max(1, Math.round(fadeSamples))
  }

  private get current(): Voice | undefined {
    return this.voices[this.voices.length - 1]
  }

  /** 지금 재생 세대 (없으면 −1) */
  get gen(): number {
    return this.current?.gen ?? -1
  }

  /** 지금 재생의 시간선 위치 */
  get playedIndex(): number {
    return this.current?.played ?? 0
  }

  /** 재생 시작: 시간선 0 = 문맥 프레임 frame (앞 재생은 늦어도 frame 부터 내림) */
  play(gen: number, frame: number): void {
    const old = this.current
    if (old) old.stopFrame = Math.min(old.stopFrame, frame)
    const queue = this.pending.filter((c) => c.gen === gen)
    this.pending = this.pending.filter((c) => c.gen > gen)
    this.voices.push({ gen, frame0: frame, stopFrame: Infinity, lastSeen: false, queue, played: 0 })
    if (this.voices.length > 2) this.voices = this.voices.slice(-2)
  }

  /** 멈춤: frame 부터 내림 */
  stop(frame: number): void {
    const v = this.current
    if (v) v.stopFrame = Math.min(v.stopFrame, frame)
  }

  /** 앞선 양 [샘플] (재생 위치 뒤로 받아 둔 것) */
  get queued(): number {
    const v = this.current
    if (!v) return 0
    let end = v.played
    for (const c of v.queue) end = Math.max(end, c.index + c.n)
    return end - v.played
  }

  /** 덩어리 받기: 같은 세대에서 겹치는 뒤쪽 (옛 계산) 은 버림 — 음량을 바꿔 다시 계산한 덩어리 */
  push(c: AheadChunk): void {
    const v = this.voices.find((x) => x.gen === c.gen)
    if (!v) {
      if (c.gen > this.gen) this.pending.push(c)
      return
    }
    const kept: AheadChunk[] = []
    for (const q of v.queue) {
      if (q.index + q.n <= c.index) kept.push(q)
      else if (q.index < c.index) kept.push({ ...q, n: c.index - q.index })
    }
    kept.push(c)
    v.queue = kept
  }

  /** frame 부터 n 샘플: outL/outR[g] 에 (없으면 0) */
  render(frame: number, n: number, outL: readonly Float32Array[], outR: readonly Float32Array[]): void {
    for (let g = 0; g < this.groups; g++) {
      outL[g].fill(0, 0, n)
      outR[g].fill(0, 0, n)
    }
    const cur = this.current
    this.voices = this.voices.filter((v) => this.renderVoice(v, v === cur, frame, n, outL, outR))
  }

  /** 보이스 하나를 더한다. 반환: 아직 살아 있음 (페이드가 안 끝남) */
  private renderVoice(v: Voice, current: boolean, frame: number, n: number, outL: readonly Float32Array[], outR: readonly Float32Array[]): boolean {
    const G = this.groups
    for (let i = 0; i < n; i++) {
      const f = frame + i
      const t = f - v.frame0
      if (t < 0) continue
      let gain = 1
      if (f >= v.stopFrame) {
        gain = 1 - (f - v.stopFrame) / this.fadeN
        if (gain <= 0) return false
      }
      // 다 지난 덩어리 정리 (계기 보내기)
      while (v.queue.length > 0 && v.queue[0].index + v.queue[0].n <= t) {
        const c = v.queue.shift()!
        if (current) this.finished.push({ chunk: c, frame: v.frame0 + c.index })
      }
      const c = v.queue[0]
      if (c && c.index <= t) {
        if (t === c.index && current) this.started.push({ chunk: c, frame: v.frame0 + c.index })
        if (c.last) v.lastSeen = true
        const k = t - c.index
        const N = c.stride
        for (let g = 0; g < G; g++) {
          outL[g][i] += c.data[2 * g * N + k] * gain
          outR[g][i] += c.data[(2 * g + 1) * N + k] * gain
        }
      } else if (current && !v.lastSeen && f < v.stopFrame) this.underrun++
      v.played = t + 1
    }
    return true
  }

  /** 시작한 덩어리 (움직임 보내기) 와 끝난 덩어리 (계기 보내기) 를 가져가며 비움 */
  take(): { started: AheadPlayed[]; finished: AheadPlayed[] } {
    const r = { started: this.started, finished: this.finished }
    this.started = []
    this.finished = []
    return r
  }
}

/** 작업 스레드 명령 (메인 → nlAhead.worker) */
export type AheadCommand =
  | { readonly kind: 'init'; readonly config: RendererConfig; readonly port: MessagePort }
  | { readonly kind: 'source'; readonly L: Float32Array; readonly R: Float32Array | null }
  | ({ readonly kind: 'start' } & AheadStart)
  | { readonly kind: 'stop' }
  | { readonly kind: 'kv'; readonly kv: number }
  | { readonly kind: 'chuff'; readonly on: boolean }
  | { readonly kind: 'repair' }
  | { readonly kind: 'protection'; readonly on: boolean }

/** 작업 스레드 상태 (nlAhead.worker → 메인, 계산하는 동안 ≈ 0.1 s 마다) */
export interface AheadStatus {
  readonly kind: 'ahead'
  readonly gen: number
  /** 앞서 계산한 양 [s] */
  readonly lead: number
  /** 최근 계산 부하 (계산 시간 / 오디오 시간) */
  readonly load: number
}

/** 워크릿 → 작업 스레드 (같은 MessageChannel): 재생한 위치 */
export interface AheadPlayedMsg {
  readonly gen: number
  readonly played: number
}
