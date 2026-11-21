/**
 * 지향성 창 계산 (Web Worker 와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 *   회전 중심 = 자동 기준 웨이 (listenOps.autoReference: 트위터·동축 HF, 없으면 가장 높은 역할) 의 음향 중심
 *   0° = 그 점에서 지금 청취 위치 방향 (청취점이 중심과 겹치면 그 웨이의 바깥 법선), 위 = 월드 y 직교화
 *   음장 = 자유 공간 + 장착면 배플 회절, 주파수 = 응답 패널 가청대역 격자 (1/24 옥타브)
 */
import { solveScene, type SceneSolution } from '../../scene/physics'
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

/** 지도 세밀도: coarse = 10° 점만 (빠른 첫 그림), fine = 5° 줄마다 계산 */
export type MapDetail = 'coarse' | 'fine'

export interface DirectivityRequest {
  readonly id: number
  readonly scene: SpeakerScene
  /** 기본 fine. 같은 id 로 coarse 다음 fine 을 보내면 회로 풀이·10° 점을 다시 쓴다 */
  readonly detail?: MapDetail
}

export type DirectivityReply =
  | {
      readonly id: number
      readonly ok: true
      readonly detail: MapDetail
      readonly spin: Spinorama
      readonly axes: SpinAxes
      /** 이 id 의 첫 단계부터 누적 계산 시간 [ms] */
      readonly ms: number
    }
  | { readonly id: number; readonly ok: false; readonly problems: readonly string[] }

/**
 * 계산기 (워커·메인 스레드 대체 경로가 하나씩 가짐): 마지막 id 의 회로 풀이·점 기억을 들고 있어서
 * coarse → fine 두 번째 단계는 5° 사이 줄 점만 더 계산한다.
 */
export function createDirectivityComputer(): (req: DirectivityRequest) => DirectivityReply {
  let cache: { id: number; sol: SceneSolution; axes: SpinAxes; points: Map<string, Float64Array>; ms: number } | null = null
  return (req) => {
    const detail = req.detail ?? 'fine'
    try {
      if (cache?.id !== req.id) {
        cache = null
        const problems = sceneProblems(req.scene)
        if (problems.length > 0) return { id: req.id, ok: false, problems }
        const axes = spinAxes(req.scene)
        if (!axes) return { id: req.id, ok: false, problems: ['바깥으로 소리를 내는 드라이버가 없어 회전 중심을 정할 수 없습니다'] }
        const t0 = performance.now()
        const sol = solveScene(req.scene, responseFreqs('audible'), STANDARD_AIR)
        cache = { id: req.id, sol, axes, points: new Map(), ms: performance.now() - t0 }
      }
      const c = cache
      const t1 = performance.now()
      const spin = spinorama(c.sol, {
        center: c.axes.center,
        forward: c.axes.forward,
        up: [0, 1, 0],
        mapDetail: detail,
        pointCache: c.points,
      })
      c.ms += performance.now() - t1
      return { id: req.id, ok: true, detail, spin, axes: c.axes, ms: c.ms }
    } catch (e) {
      cache = null
      return { id: req.id, ok: false, problems: [e instanceof Error ? e.message : String(e)] }
    }
  }
}

/** 한 번에 계산 (테스트·단발용) */
export function computeDirectivity(req: DirectivityRequest): DirectivityReply {
  return createDirectivityComputer()(req)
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
