import { describe, expect, it } from 'vitest'
import { CIRCLE_SEGMENTS, holedPlateGeometry, validHoles, type PlateHole } from './plates'

/** 그룹 0 (앞뒤 면) 삼각형 넓이 합 [m²] */
function capArea(hu: number, hv: number, t: number, holes: PlateHole[]): { area: number; zMin: number; zMax: number } {
  const g = holedPlateGeometry(hu, hv, t, holes)
  const pos = g.getAttribute('position')
  const cap = g.groups[0]
  let area = 0
  for (let i = cap.start; i < cap.start + cap.count; i += 3) {
    const p = [0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k)])
    area += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2
  }
  g.computeBoundingBox()
  return { area, zMin: g.boundingBox!.min.z, zMax: g.boundingBox!.max.z }
}

/** 정 n 각형 넓이 = (n/2) r² sin(2π/n) — 원 구멍은 n 각형으로 그려진다 */
const polygonArea = (r: number, n: number) => (n / 2) * r * r * Math.sin((2 * Math.PI) / n)

describe('구멍 뚫린 판', () => {
  it('앞뒤 면 넓이 = 2 × (판 − 구멍), 두께는 z ∈ [−t, 0]', () => {
    const holes: PlateHole[] = [
      { kind: 'circle', u: 0, v: -0.05, r: 0.07, lining: true },
      { kind: 'rect', u: 0.02, v: 0.11, hu: 0.03, hv: 0.015, lining: false },
    ]
    const r = capArea(0.1, 0.17, 0.018, holes)
    const expected = 2 * (0.2 * 0.34 - polygonArea(0.07, CIRCLE_SEGMENTS) - 0.06 * 0.03)
    // 삼각분할은 넓이를 정확히 보존 → 위치가 Float32 (상대 ~6e-8) 라 그 오차만: 0.1 m² 에서 5e-8 m² (상대 5e-7)
    expect(r.area).toBeCloseTo(expected, 7)
    expect(r.zMin).toBeCloseTo(-0.018, 8)
    expect(r.zMax).toBeCloseTo(0, 8)
  })

  it('판 밖으로 나가거나 겹치는 구멍은 뺀다', () => {
    const a: PlateHole = { kind: 'circle', u: 0, v: 0, r: 0.05, lining: true }
    const out: PlateHole = { kind: 'circle', u: 0.08, v: 0, r: 0.05, lining: true }
    const overlap: PlateHole = { kind: 'rect', u: 0, v: 0.06, hu: 0.02, hv: 0.02, lining: false }
    const ok: PlateHole = { kind: 'rect', u: 0, v: 0.08, hu: 0.02, hv: 0.01, lining: false }
    expect(validHoles(0.1, 0.1, [a, out, overlap, ok])).toEqual([a, ok])
  })
})
