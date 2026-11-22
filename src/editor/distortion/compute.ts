/**
 * 왜곡 창 계산 (Web Worker 와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 *   scene/klippel.measureDistortion: 계단 사인 THD·HD2·HD3 (1·10·100 W), 출력 눌림, 최대 음압 한계, 두 톤 IMD.
 *   공간: 응답 패널 공간 그대로 (방 모드는 무향 측정이라 자유 공간 + 회절).
 */
import { defaultImdFreqs, measureDistortion, type DistortionResult, type MeasureSpace } from '../../scene/klippel'
import type { SpeakerScene } from '../../scene/types'
import { sceneProblems } from '../problems'
import type { SpaceMode } from '../response/compute'

export interface DistortionRequest {
  readonly id: number
  readonly scene: SpeakerScene
  readonly space: SpaceMode
  /** 혼변조 주파수 (없으면 장면에서 고른 기본값) */
  readonly imd?: { readonly f1: number; readonly f2: number }
}

export type DistortionMessage =
  | { readonly id: number; readonly kind: 'progress'; readonly fraction: number }
  | { readonly id: number; readonly kind: 'done'; readonly ok: true; readonly result: DistortionResult; readonly space: MeasureSpace }
  | { readonly id: number; readonly kind: 'done'; readonly ok: false; readonly problems: readonly string[] }

/** 응답 패널 공간 → 측정 공간 */
export const measureSpace = (s: SpaceMode): MeasureSpace => (s === 'halfSpace' ? 'halfSpace' : 'freeSpaceDiffraction')

/** IMD 주파수 고르기 후보 [Hz] */
export const IMD_F1_CHOICES: readonly number[] = [50, 100, 200, 400]
export const IMD_F2_CHOICES: readonly number[] = [1000, 2000, 4000, 8000]

/** 장면 기본 IMD 주파수 (문제 있는 장면이면 null) */
export function imdDefaults(scene: SpeakerScene): { f1: number; f2: number } | null {
  try {
    return sceneProblems(scene).length > 0 ? null : defaultImdFreqs(scene)
  } catch {
    return null
  }
}

export function computeDistortion(req: DistortionRequest, onProgress: (fraction: number) => void = () => {}): DistortionMessage {
  try {
    const problems = sceneProblems(req.scene)
    if (problems.length > 0) return { id: req.id, kind: 'done', ok: false, problems }
    const space = measureSpace(req.space)
    const result = measureDistortion(req.scene, { space, imd: req.imd, onProgress })
    return { id: req.id, kind: 'done', ok: true, result, space }
  } catch (e) {
    return { id: req.id, kind: 'done', ok: false, problems: [e instanceof Error ? e.message : String(e)] }
  }
}
