/**
 * 재생 조작 (AudioBufferSourceNode 는 한 번만 start 할 수 있어 탐색·재개마다 새로 만든다).
 * 탐색·정지는 입력 이득을 짧게 내렸다 올려 딸깍을 막는다 (컨볼버 꼬리는 자연스럽게 사라짐).
 * 위치 = offset + (지금 − 시작 시각), 반복 구간이면 [start, end) 안으로 접는다.
 */
import { rampParam } from './graph'

/** 탐색·정지 페이드 [s] */
export const TRANSPORT_FADE_S = 0.012

export interface LoopRange {
  readonly start: number
  readonly end: number
}

/**
 * 재생 이벤트 (비선형 미리 계산이 재생기를 따라가게): start = 문맥 시각 when 에 음원 위치 at [s] 부터 (반복 구간 loop),
 * 입력은 when 부터 TRANSPORT_FADE_S 동안 올림. stop = when 부터 내림.
 */
export type TransportEvent =
  | { readonly kind: 'start'; readonly when: number; readonly at: number; readonly loop: LoopRange | null }
  | { readonly kind: 'stop'; readonly when: number }

/** 초 → "1:23.4" */
export function formatTime(s: number): string {
  const t = Number.isFinite(s) && s > 0 ? s : 0
  const m = Math.floor(t / 60)
  const r = t - m * 60
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`
}

/** 재생 위치 [s] (반복 구간 접기 포함) — 순수 함수 */
export function playPosition(offset: number, elapsed: number, duration: number, loop: LoopRange | null): number {
  const pos = offset + elapsed
  if (loop && loop.end > loop.start && offset < loop.end && pos >= loop.end) {
    const len = loop.end - loop.start
    return loop.start + ((pos - loop.end) % len)
  }
  return Math.min(pos, duration)
}

export class ListenPlayer {
  readonly ctx: BaseAudioContext
  private readonly dest: GainNode
  private buffer: AudioBuffer | null = null
  private src: AudioBufferSourceNode | null = null
  private offset = 0
  private startedAt = 0
  private loopRange: LoopRange | null = null
  playing = false
  private onEnded: (() => void) | null = null
  private onTransport: ((e: TransportEvent) => void) | null = null
  /** 재생·탐색 시작 지연 [s] (기본 0 — 비선형 미리 계산이 첫 덩어리를 계산할 틈. 모든 경로가 같이 늦음) */
  private lead = 0

  setLead(seconds: number): void {
    this.lead = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  }

  /** 재생 이벤트 받는 곳 */
  setOnTransport(fn: ((e: TransportEvent) => void) | null): void {
    this.onTransport = fn
  }

  /** 지금 반복 구간 (없으면 null) */
  get loop(): LoopRange | null {
    return this.loopRange
  }

  /** 문맥 시각 t 의 재생 위치 [s] (재생 중일 때 — 반복 접기 포함) */
  positionAt(t: number): number {
    if (!this.playing) return this.offset
    return playPosition(this.offset, t - this.startedAt, this.duration, this.loopRange)
  }

  /** dest: 그래프 입력 (이득 노드 — 페이드에 씀) */
  constructor(ctx: BaseAudioContext, dest: GainNode) {
    this.ctx = ctx
    this.dest = dest
  }

  /** 끝까지 재생해서 멈출 때 부를 함수 */
  setOnEnded(fn: (() => void) | null): void {
    this.onEnded = fn
  }

  get duration(): number {
    return this.buffer?.duration ?? 0
  }

  get loaded(): boolean {
    return this.buffer !== null
  }

  load(buffer: AudioBuffer): void {
    this.stopSource(0)
    this.buffer = buffer
    this.offset = 0
    this.playing = false
    this.loopRange = null
  }

  position(): number {
    if (!this.playing) return this.offset
    return playPosition(this.offset, this.ctx.currentTime - this.startedAt, this.duration, this.loopRange)
  }

  /** 반복 구간 (null = 끔). 재생 중이면 그 자리에서 다시 시작 */
  setLoop(range: LoopRange | null): void {
    const pos = this.position()
    this.loopRange = range && range.end - range.start > 0.05 ? range : null
    if (this.playing) this.startAt(this.loopRange && (pos < this.loopRange.start || pos >= this.loopRange.end) ? this.loopRange.start : pos)
  }

  play(): void {
    if (!this.buffer || this.playing) return
    let at = this.offset
    if (at >= this.duration - 0.01) at = this.loopRange?.start ?? 0
    this.startAt(at)
  }

  pause(): void {
    if (!this.playing) return
    this.offset = this.position()
    this.playing = false
    this.stopSource(TRANSPORT_FADE_S)
  }

  seek(t: number): void {
    const at = Math.max(0, Math.min(t, this.duration))
    if (this.playing) this.startAt(at)
    else this.offset = at
  }

  private stopSource(fade: number): void {
    const s = this.src
    this.src = null
    if (!s) return
    s.onended = null
    const now = this.ctx.currentTime
    this.onTransport?.({ kind: 'stop', when: now })
    if (fade > 0) {
      rampParam(this.dest.gain, 0, now, fade)
      s.stop(now + fade)
    } else s.stop()
    window.setTimeout(() => s.disconnect(), (fade + 0.1) * 1000)
  }

  private startAt(at: number): void {
    if (!this.buffer) return
    const fade = this.src ? TRANSPORT_FADE_S : 0
    this.stopSource(fade)
    const now = this.ctx.currentTime
    const when = now + Math.max(fade, this.lead)
    // 내림 (옛 소스) → 올림 (새 소스) 을 한 번에 예약 (따로 rampParam 하면 뒤 예약이 앞 끝점을 지움)
    const g = this.dest.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(fade > 0 ? g.value : 0, now)
    if (fade > 0) g.linearRampToValueAtTime(0, now + fade)
    // 시작 지연 (lead) 동안 0 을 지키다 올림 (lead = 0 이면 예전과 같은 예약)
    if (when > now + fade) g.setValueAtTime(0, when)
    g.linearRampToValueAtTime(1, when + TRANSPORT_FADE_S)
    const s = this.ctx.createBufferSource()
    s.buffer = this.buffer
    const loop = this.loopRange
    if (loop) {
      s.loop = true
      s.loopStart = loop.start
      s.loopEnd = loop.end
    }
    s.connect(this.dest)
    s.start(when, at)
    s.onended = () => {
      if (this.src !== s) return
      this.src = null
      this.playing = false
      this.offset = this.duration
      this.onEnded?.()
    }
    this.src = s
    this.offset = at
    this.startedAt = when
    this.playing = true
    this.onTransport?.({ kind: 'start', when, at, loop })
  }

  /** 지금 버퍼 (미리 계산이 같은 PCM 을 쓴다) */
  get audioBuffer(): AudioBuffer | null {
    return this.buffer
  }

  dispose(): void {
    this.stopSource(0)
  }
}
