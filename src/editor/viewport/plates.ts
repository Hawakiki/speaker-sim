/**
 * 구멍 뚫린 판: 상자 벽·칸막이를 장착 부품 자리에 실제 구멍 (드라이버 컷아웃, 포트·PR 개구) 을 낸 판으로 그린다.
 *   진동판이 뒤로 움직이면 구멍 안으로 들어가 보인다 (구멍 없는 판이면 판 평면을 지나 나무에 가려지고 z-파이팅).
 *   새 의존성 없이 three 의 Shape + holes → ExtrudeGeometry.
 * 판 좌표: u, v = 장착면 좌표 (Mount 규약), +z = A면 법선, z = 0 이 장착 표면 (판은 z ∈ [−t, 0]).
 */
import { ExtrudeGeometry, Path, Shape } from 'three'
import { footprintsOverlap } from '../../scene/geometry'
import type { Connector, DriverModel } from '../../scene/types'
import { hornSection } from '../horn/section'
import { ribbonShape } from './ribbonShape'

/** 판 구멍: 중심 (u, v) [m] 과 원 반경 또는 사각 반폭. lining = 구멍 벽을 어두운 관으로 덮을지 (포트는 관이 덮음) */
export type PlateHole =
  | { readonly kind: 'circle'; readonly u: number; readonly v: number; readonly r: number; readonly lining: boolean }
  | {
      readonly kind: 'rect'
      readonly u: number
      readonly v: number
      readonly hu: number
      readonly hv: number
      readonly lining: boolean
    }

/** 포트 관과 판 구멍 벽 사이 틈 [m] — 같은 면에 겹치면 z-파이팅이라 조금 띄운다 (입구 플랜지가 가림) */
const PORT_GAP = 0.0015
/** 사각 포트 관 벽 두께 [m] (meshes.tsx PortBody 와 같음) */
export const RECT_PORT_WALL = 0.003
/** 구멍이 판 가장자리에 붙지 않게 남길 최소 테 [m] */
const RIM = 1e-4

/** 드라이버 진동판 반경 [m] (meshes.tsx DriverBody 와 같은 식: √(Sd/π), 프레임의 92 % 이하) */
export function driverConeRadius(m: DriverModel): number {
  return Math.min(Math.sqrt(m.ts.Sd / Math.PI), (m.geometry.frameDiameter / 2) * 0.92)
}

/** PR 진동판 반경 [m] (PrBody 와 같은 식) */
export function prConeRadius(Sd: number, frameDiameter: number): number {
  return Math.min(Math.sqrt(Sd / Math.PI), (frameDiameter / 2) * 0.95)
}

/**
 * 부품 하나의 판 구멍 (모델이 없으면 null).
 *   드라이버: 컷아웃 반경, 단 진동판 반경 × 1.02 보다 작지 않게 (진동판 테두리가 구멍 벽을 스치지 않게)
 *   PR: 프레임의 90 % (geometry.holeRadius 와 같음), 같은 하한
 *   포트: 관 바깥 + PORT_GAP
 */
export function connectorHole(c: Connector, models: readonly DriverModel[]): PlateHole | null {
  const [u, v] = c.mount.uv
  if (c.kind === 'driver') {
    const m = models.find((x) => x.id === c.modelId)
    if (!m) return null
    if (c.horn) {
      // 혼 단 드라이버: 장착면 자리의 혼 단면 (돌출 0 이면 입 크기). 통째로 돌출하면 목 자리라 드라이버 구멍 이상
      const s = c.horn.spec
      const x = s.length - c.horn.protrusion
      if (x > 1e-6) {
        const [w, h] = hornSection(s, x)
        return w === h ? { kind: 'circle', u, v, r: w / 2, lining: false } : { kind: 'rect', u, v, hu: w / 2, hv: h / 2, lining: false }
      }
      const r = Math.max(s.throatDiameter / 2, Math.min(m.geometry.cutoutDiameter / 2, m.geometry.frameDiameter / 2))
      return { kind: 'circle', u, v, r, lining: true }
    }
    // 리본·AMT: 사각 몸통이 지나는 사각 구멍 (앞판이 덮음 — ribbonShape)
    const rs = ribbonShape(m)
    if (rs) return { kind: 'rect', u, v, hu: rs.body[0], hv: rs.body[1], lining: false }
    const r = Math.min(Math.max(m.geometry.cutoutDiameter / 2, driverConeRadius(m) * 1.02), m.geometry.frameDiameter / 2)
    return { kind: 'circle', u, v, r, lining: true }
  }
  if (c.kind === 'pr') {
    const rF = c.frameDiameter / 2
    return { kind: 'circle', u, v, r: Math.min(Math.max(rF * 0.9, prConeRadius(c.Sd, c.frameDiameter) * 1.02), rF), lining: true }
  }
  if (c.kind === 'horn') {
    // 혼 통로: 입 크기 구멍 (둥근 입 = 원)
    const s = c.spec
    return s.mouthWidth === s.mouthHeight
      ? { kind: 'circle', u, v, r: s.mouthWidth / 2, lining: false }
      : { kind: 'rect', u, v, hu: s.mouthWidth / 2, hv: s.mouthHeight / 2, lining: false }
  }
  const x = c.crossSection
  if (x.shape === 'round') return { kind: 'circle', u, v, r: x.diameter / 2 + PORT_GAP, lining: false }
  const d = RECT_PORT_WALL + PORT_GAP
  return { kind: 'rect', u, v, hu: x.width / 2 + d, hv: x.height / 2 + d, lining: false }
}

const halfSpan = (h: PlateHole): readonly [number, number] => (h.kind === 'circle' ? [h.r, h.r] : [h.hu, h.hv])
const footprintOf = (h: PlateHole) =>
  h.kind === 'circle' ? ({ kind: 'circle', r: h.r } as const) : ({ kind: 'rect', hu: h.hu, hv: h.hv } as const)

/**
 * 판에 낼 수 있는 구멍만 고른다: 판 (반폭 hu × hv) 밖으로 나가거나 앞서 고른 구멍과 겹치면 뺀다
 * (Shape 삼각분할이 깨지지 않게 — 그런 배치는 geometryIssues 가 이미 문제로 알림).
 */
export function validHoles(hu: number, hv: number, holes: readonly PlateHole[]): PlateHole[] {
  const out: PlateHole[] = []
  for (const h of holes) {
    const [su, sv] = halfSpan(h)
    if (Math.abs(h.u) + su > hu - RIM || Math.abs(h.v) + sv > hv - RIM) continue
    if (out.some((o) => footprintsOverlap(footprintOf(o), footprintOf(h), h.u - o.u, h.v - o.v))) continue
    out.push(h)
  }
  return out
}

/** 원 구멍 꼭짓점 수 (64 → 이웃 면 사이 5.6° 라 Edges 기본 15° 문턱에 걸리지 않음) */
export const CIRCLE_SEGMENTS = 64

/**
 * 구멍 뚫린 판 기하: 반폭 hu × hv, 두께 t, z ∈ [−t, 0]. holes 는 validHoles 를 거친 것.
 * ExtrudeGeometry 그룹: 0 = 앞뒤 면, 1 = 옆면 (바깥 테두리 + 구멍 벽).
 */
export function holedPlateGeometry(hu: number, hv: number, t: number, holes: readonly PlateHole[]): ExtrudeGeometry {
  const s = new Shape()
  s.moveTo(-hu, -hv)
  s.lineTo(hu, -hv)
  s.lineTo(hu, hv)
  s.lineTo(-hu, hv)
  s.closePath()
  for (const h of holes) {
    const p = new Path()
    if (h.kind === 'circle') {
      // 구멍은 바깥 외곽과 반대 방향 (시계 방향) 이어야 한다
      p.absarc(h.u, h.v, h.r, 0, -Math.PI * 2, true)
    } else {
      p.moveTo(h.u - h.hu, h.v - h.hv)
      p.lineTo(h.u - h.hu, h.v + h.hv)
      p.lineTo(h.u + h.hu, h.v + h.hv)
      p.lineTo(h.u + h.hu, h.v - h.hv)
      p.closePath()
    }
    s.holes.push(p)
  }
  const g = new ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: CIRCLE_SEGMENTS / 2 })
  g.translate(0, 0, -t)
  return g
}
