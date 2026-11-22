/**
 * 청취 위치 자동 맞춤 (순수):
 *   트위터에 맞춤: 기준 웨이 (트위터·동축 HF, 여럿이면 가장 높은 것, 없으면 가장 높은 역할 웨이) 의 음향 중심 축 위,
 *                  거리는 지금 청취점까지 거리 그대로 → 높이·좌우가 그 축에 맞는다
 *   배열 중심에 맞춤: 바깥으로 방사하는 모든 방사체 음향 중심의 면적 가중 무게중심 축 위.
 *     면적 가중 근거: 원거리 저·중역에서 방사체 기여 ∝ 체적속도 = Sd × 진동판 속도 → 같은 속도면 넓은 진동판이
 *     더 큰 몫을 낸다 (p = jωρ·ΣU/(2πr), physics.simulateScene). 포트는 단면적, PR 은 Sd.
 *   음향 중심 = 장착점에서 자석 쪽으로 acousticCenterDepth (physics.driverAcousticCenter 와 같은 식), 포트·PR 은 장착점.
 *   축 방향 = 장착면 바깥 법선. 법선이 위·아래 (세로) 면 축 위에 둘 수 없으므로 높이만 맞추고 수평 위치는 그대로.
 */
import { add, length, mountPose, scale } from '../scene/geometry'
import type { Connector, SpeakerScene, Vec3 } from '../scene/types'
import { listWays, type WayInfo, type WayRef } from './dspOps'
import { setListening } from './ops'

/** 기준: 자동 (트위터) / 웨이 직접 / 배열 중심 */
export type ListenTarget = { readonly kind: 'auto' } | { readonly kind: 'way'; readonly way: WayRef } | { readonly kind: 'array' }

/** 진동판이 바깥을 보는지 (앞면 = reversed 면 B면) */
function facesOut(c: Connector): boolean {
  if (c.kind !== 'driver') return c.sideA.kind === 'outside' || c.sideB.kind === 'outside'
  return (c.reversed ? c.sideB : c.sideA).kind === 'outside'
}

/** 바깥 방향 법선 (진동판이 보는 쪽) */
function outNormal(scene: SpeakerScene, c: Connector): Vec3 {
  const n = mountPose(scene, c).normal
  const outA = c.kind === 'driver' ? !c.reversed : c.sideA.kind === 'outside'
  return outA ? n : scale(n, -1)
}

/** 웨이 음향 중심 [m] (월드) */
export function wayCenter(scene: SpeakerScene, w: WayRef): Vec3 {
  const c = scene.connectors.find((x) => x.id === w.connectorId)
  if (!c) throw new Error(`연결체 ${w.connectorId} 가 없습니다`)
  const pose = mountPose(scene, c)
  if (c.kind !== 'driver') return pose.position
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  const depth = (w.way === 'hf' ? m?.coaxial?.acousticCenterDepth : m?.geometry.acousticCenterDepth) ?? 0
  return add(pose.position, scale(pose.normal, c.reversed ? depth : -depth))
}

/** 자동 기준 웨이: 바깥을 보는 웨이 중 트위터(역할) 가운데 가장 높은 것, 없으면 가장 높은 역할 → 가장 높은 위치 */
export function autoReference(scene: SpeakerScene): WayInfo | null {
  const ways = listWays(scene).filter((w) => {
    const c = scene.connectors.find((x) => x.id === w.connectorId)
    return c !== undefined && facesOut(c)
  })
  if (ways.length === 0) return null
  const top = Math.max(...ways.map((w) => w.rank))
  const best = ways.filter((w) => w.rank === top)
  return best.reduce((a, b) => (wayCenter(scene, b)[1] > wayCenter(scene, a)[1] ? b : a))
}

/** 배열 무게중심과 평균 바깥 법선 (면적 가중). 바깥 방사체가 없으면 null */
export function arrayCenter(scene: SpeakerScene): { readonly center: Vec3; readonly normal: Vec3 } | null {
  let w = 0
  let c: Vec3 = [0, 0, 0]
  let n: Vec3 = [0, 0, 0]
  const push = (p: Vec3, normal: Vec3, area: number) => {
    w += area
    c = add(c, scale(p, area))
    n = add(n, scale(normal, area))
  }
  for (const k of scene.connectors) {
    if (!facesOut(k)) continue
    const normal = outNormal(scene, k)
    if (k.kind === 'driver') {
      const m = scene.driverModels.find((x) => x.id === k.modelId)
      if (!m) continue
      push(wayCenter(scene, { connectorId: k.id, way: 'lf' }), normal, m.ts.Sd)
      if (m.coaxial) push(wayCenter(scene, { connectorId: k.id, way: 'hf' }), normal, m.coaxial.ts.Sd)
    } else if (k.kind === 'pr') push(mountPose(scene, k).position, normal, k.Sd)
    else if (k.kind === 'horn') {
      // 혼 통로: 입 면적 (둥근 입 = 가로 지름 원, 아니면 사각)
      const s = k.spec
      push(mountPose(scene, k).position, normal, s.mouthWidth === s.mouthHeight ? (Math.PI * s.mouthWidth ** 2) / 4 : s.mouthWidth * s.mouthHeight)
    } else {
      const x = k.crossSection
      push(mountPose(scene, k).position, normal, x.shape === 'round' ? (Math.PI * x.diameter ** 2) / 4 : x.width * x.height)
    }
  }
  if (!(w > 0)) return null
  const nl = length(n)
  return { center: scale(c, 1 / w), normal: nl > 1e-9 ? scale(n, 1 / nl) : [0, 0, 1] }
}

/** 기준 점·축 (target 에 따라) */
export function targetAxis(scene: SpeakerScene, t: ListenTarget): { readonly center: Vec3; readonly normal: Vec3; readonly label: string } | null {
  if (t.kind === 'array') {
    const a = arrayCenter(scene)
    return a ? { ...a, label: '배열 중심' } : null
  }
  const info = t.kind === 'way' ? listWays(scene).find((x) => x.connectorId === t.way.connectorId && x.way === t.way.way) : autoReference(scene)
  if (!info) return null
  const c = scene.connectors.find((x) => x.id === info.connectorId) as Connector
  return { center: wayCenter(scene, info), normal: outNormal(scene, c), label: info.label }
}

/** 축 위 청취점: 기준에서 지금 청취점까지 거리 유지. 세로 축이면 높이만 맞춤 */
export function alignedPosition(scene: SpeakerScene, t: ListenTarget): Vec3 | null {
  const ax = targetAxis(scene, t)
  if (!ax) return null
  const L = scene.listening.position
  if (Math.abs(ax.normal[1]) > 0.5) return [L[0], ax.center[1], L[2]]
  const h: Vec3 = [ax.normal[0], 0, ax.normal[2]]
  const hl = length(h)
  const d = Math.max(0.05, length([L[0] - ax.center[0], L[1] - ax.center[1], L[2] - ax.center[2]]))
  return add(ax.center, scale(h, d / hl))
}

/** 청취점을 기준 축에 맞춘 장면 (기준이 없거나 이미 맞으면 같은 장면) */
export function alignListener(scene: SpeakerScene, t: ListenTarget): SpeakerScene {
  const p = alignedPosition(scene, t)
  if (!p) throw new Error(t.kind === 'array' ? '바깥으로 소리를 내는 부품이 없습니다' : '기준으로 삼을 드라이버가 없습니다')
  const L = scene.listening.position
  if (p.every((x, i) => Math.abs(x - L[i]) < 1e-9)) return scene
  return setListening(scene, p)
}

/**
 * 따라가기: 편집 뒤 장면 → 청취점을 다시 맞춘 장면. 실패 (기준 사라짐 등) 하면 편집 결과 그대로.
 * 기준 점·축이 편집 전과 같으면 (청취점만 옮긴 경우 등) 아무것도 안 바꾼다 — 사용자가 옮긴 청취점을 지키기 위해.
 */
export function followListener(before: SpeakerScene, after: SpeakerScene, t: ListenTarget): SpeakerScene {
  try {
    const a = targetAxis(before, t)
    const b = targetAxis(after, t)
    if (!b) return after
    if (a && a.center.every((x, i) => Math.abs(x - b.center[i]) < 1e-12) && a.normal.every((x, i) => Math.abs(x - b.normal[i]) < 1e-12))
      return after
    return alignListener(after, t)
  } catch {
    return after
  }
}
