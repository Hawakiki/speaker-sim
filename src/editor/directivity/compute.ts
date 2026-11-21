/**
 * 지향성 창 계산 (Web Worker 와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 *   회전 중심 = 자동 기준 웨이 (listenOps.autoReference: 트위터·동축 HF, 없으면 가장 높은 역할) 의 음향 중심
 *   0° = 그 점에서 지금 청취 위치 방향 (청취점이 중심과 겹치면 그 웨이의 바깥 법선), 위 = 월드 y 직교화
 *   음장 = 자유 공간 + 장착면 배플 회절, 주파수 = 응답 패널 가청대역 격자 (1/24 옥타브)
 */
import { solveScene } from '../../scene/physics'
import { spinorama, type Spinorama } from '../../scene/spinorama'
import type { SpeakerScene, Vec3 } from '../../scene/types'
import { STANDARD_AIR } from '../../sim/air'
import { targetAxis } from '../listenOps'
import { sceneProblems } from '../problems'
import { responseFreqs } from '../response/compute'

export interface SpinAxes {
  readonly center: Vec3
  readonly forward: Vec3
  /** 기준 웨이 이름 */
  readonly label: string
}

/** 에디터 기본 회전 중심·0° 방향 (기준 웨이가 없으면 null) */
export function spinAxes(scene: SpeakerScene): SpinAxes | null {
  const ax = targetAxis(scene, { kind: 'auto' })
  if (!ax) return null
  const L = scene.listening.position
  const d: Vec3 = [L[0] - ax.center[0], L[1] - ax.center[1], L[2] - ax.center[2]]
  const forward = Math.hypot(...d) > 1e-6 ? d : ax.normal
  return { center: ax.center, forward, label: ax.label }
}

export interface DirectivityRequest {
  readonly id: number
  readonly scene: SpeakerScene
}

export type DirectivityReply =
  | { readonly id: number; readonly ok: true; readonly spin: Spinorama; readonly axes: SpinAxes; readonly ms: number }
  | { readonly id: number; readonly ok: false; readonly problems: readonly string[] }

export function computeDirectivity(req: DirectivityRequest): DirectivityReply {
  const problems = sceneProblems(req.scene)
  if (problems.length > 0) return { id: req.id, ok: false, problems }
  const axes = spinAxes(req.scene)
  if (!axes) return { id: req.id, ok: false, problems: ['바깥으로 소리를 내는 드라이버가 없어 회전 중심을 정할 수 없습니다'] }
  const t0 = performance.now()
  try {
    const sol = solveScene(req.scene, responseFreqs('audible'), STANDARD_AIR)
    const spin = spinorama(sol, { center: axes.center, forward: axes.forward, up: [0, 1, 0] })
    return { id: req.id, ok: true, spin, axes, ms: performance.now() - t0 }
  } catch (e) {
    return { id: req.id, ok: false, problems: [e instanceof Error ? e.message : String(e)] }
  }
}

/** postMessage 로 복사 없이 넘길 버퍼 */
export function directivityTransfer(r: DirectivityReply): ArrayBuffer[] {
  if (!r.ok) return []
  const s = r.spin
  const arrays = [
    s.freqs,
    s.onAxis,
    s.listeningWindow,
    s.earlyReflections,
    s.soundPower,
    s.pir,
    s.erDi,
    s.spDi,
    ...Object.values(s.early),
    ...s.horizontalMap,
    ...s.verticalMap,
  ]
  return [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))]
}
