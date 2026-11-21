/**
 * 움직임 필터 계산 요청·답 (작업 스레드와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 * 결과 IR 은 Float32 로 줄여 넘긴다 (AudioBuffer 가 Float32).
 */
import type { SpeakerScene } from '../../scene/types'
import { motionFilters } from './filters'
import type { MotionElement } from './transfer'

export interface MotionRequest {
  readonly id: number
  readonly scene: SpeakerScene
  readonly fs: number
  readonly n: number
  readonly preDelay: number
}

export type MotionReply =
  | {
      readonly id: number
      readonly ok: true
      readonly elements: readonly MotionElement[]
      readonly irs: readonly Float32Array[]
      readonly fs: number
      /** 실제 FFT 크기 (꼬리가 길면 듣기 IR 보다 큼) */
      readonly n: number
      readonly ms: number
    }
  | { readonly id: number; readonly ok: false; readonly error: string }

export function computeMotion(req: MotionRequest): MotionReply {
  const t0 = performance.now()
  try {
    const set = motionFilters(req.scene, { fs: req.fs, n: req.n, preDelay: req.preDelay })
    return {
      id: req.id,
      ok: true,
      elements: set.elements,
      irs: set.irs.map((h) => Float32Array.from(h)),
      fs: req.fs,
      n: set.n,
      ms: performance.now() - t0,
    }
  } catch (e) {
    return { id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
