/**
 * 움직임 블록 버퍼 (순수 — Web Audio 없이 시험).
 *   워크릿이 렌더 블록 (128 샘플) 마다 요소별 (최소, 최대, 마지막) 변위를 보낸다 (graph.MotionBatch).
 *   화면 프레임마다 "지금 들리는 시각" 까지 지나간 블록 (지난 프레임 이후) 을 묶어 최소·최대 (= 장노출 잔상 띠) 와
 *   지금 블록의 마지막 값 (= 진동판 위치) 을 낸다. 50 Hz 넘는 움직임은 60 fps 로 찍으면 끊겨 보이므로 띠가 범위를 보여 준다.
 * 출처 (개념): music-player/src/lib/player/meter-reader.ts — 출력 버퍼만큼 먼저 만들어진 덩어리를 실제 재생 시각에 맞춰 내보낸다.
 *   여기서는 블록에 문맥 시각 (frame/fs) 을 붙이고 getOutputTimestamp 로 구한 "들리는 시각" 과 맞춘다.
 */
import type { MotionBatch } from '../listen/graph'

/** 버퍼에 담는 블록 수 (128 샘플 × 2048 ≈ 5.5 s @ 48 kHz — 출력 지연보다 넉넉히) */
export const BLOCK_CAPACITY = 2048
/** 지난 프레임과의 간격이 이보다 길면 (탭 숨김·멈춤) 지난 범위를 버리고 지금 블록만 [s] */
export const MAX_SPAN_S = 0.25

/** 프레임 하나의 요소별 값 [m] */
export interface MotionSample {
  readonly min: Float32Array
  readonly max: Float32Array
  readonly last: Float32Array
  /** 값이 있었는지 (버퍼가 비었으면 false → 쉼 위치) */
  readonly live: boolean
}

export class MotionBlocks {
  readonly count: number
  readonly fs: number
  private readonly t0 = new Float64Array(BLOCK_CAPACITY)
  private readonly dur = new Float64Array(BLOCK_CAPACITY)
  private readonly vals: Float32Array
  /** 다음에 쓸 칸 · 담긴 수 */
  private head = 0
  private size = 0
  private prevT = Number.NaN
  readonly out: { min: Float32Array; max: Float32Array; last: Float32Array }

  constructor(count: number, fs: number) {
    this.count = count
    this.fs = fs
    this.vals = new Float32Array(BLOCK_CAPACITY * count * 3)
    this.out = { min: new Float32Array(count), max: new Float32Array(count), last: new Float32Array(count) }
  }

  /** 워크릿 묶음 넣기 (요소 수가 다르면 버림 — 필터를 바꾸는 사이의 옛 묶음) */
  push(b: MotionBatch): void {
    if (b.count !== this.count) return
    const n = b.data.length / (3 * b.count)
    for (let k = 0; k < n; k++) {
      const slot = this.head
      this.t0[slot] = (b.frame + k * b.block) / this.fs
      this.dur[slot] = b.block / this.fs
      this.vals.set(b.data.subarray(k * b.count * 3, (k + 1) * b.count * 3), slot * this.count * 3)
      this.head = (slot + 1) % BLOCK_CAPACITY
      if (this.size < BLOCK_CAPACITY) this.size++
    }
  }

  clear(): void {
    this.size = 0
    this.head = 0
    this.prevT = Number.NaN
  }

  /**
   * 들리는 시각 t [s, 문맥 시간] 까지의 값. 지난 호출 시각 이후 블록 (t 를 담은 블록 포함) 의 최소·최대,
   * t 를 담은 블록 (없으면 그 전 마지막 블록) 의 마지막 값. 결과 배열은 다시 쓴다 (프레임마다 할당 없음).
   */
  sample(t: number): MotionSample {
    const { min, max, last } = this.out
    const prev = this.prevT
    this.prevT = t
    if (this.size === 0) {
      min.fill(0)
      max.fill(0)
      last.fill(0)
      return { min, max, last, live: false }
    }
    const from = Number.isFinite(prev) && t >= prev && t - prev <= MAX_SPAN_S ? prev : t
    const c = this.count
    // 가장 새 블록부터 거꾸로: t 이후에 시작한 블록은 건너뛰고, 끝이 from 이하인 블록에서 멈춘다
    let found = -1
    let first = true
    for (let j = 0; j < this.size; j++) {
      const slot = (this.head - 1 - j + BLOCK_CAPACITY) % BLOCK_CAPACITY
      const s = this.t0[slot]
      if (s > t) continue
      const e = s + this.dur[slot]
      if (!first && e <= from) break
      const o = slot * c * 3
      if (first) {
        found = slot
        for (let i = 0; i < c; i++) {
          min[i] = this.vals[o + i * 3]
          max[i] = this.vals[o + i * 3 + 1]
          last[i] = this.vals[o + i * 3 + 2]
        }
        first = false
        if (e <= from) break
      } else {
        for (let i = 0; i < c; i++) {
          const lo = this.vals[o + i * 3]
          const hi = this.vals[o + i * 3 + 1]
          if (lo < min[i]) min[i] = lo
          if (hi > max[i]) max[i] = hi
        }
      }
    }
    if (found < 0) {
      // t 보다 앞선 블록이 아직 없음 (시작 직후) → 쉼
      min.fill(0)
      max.fill(0)
      last.fill(0)
      return { min, max, last, live: false }
    }
    return { min, max, last, live: true }
  }
}
