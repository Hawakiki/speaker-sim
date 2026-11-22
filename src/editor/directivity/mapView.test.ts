import { describe, expect, it } from 'vitest'
import { MAP_ANGLES } from '../../scene/spinorama'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { computeDirectivity, createDirectivityComputer, spinAxes } from './compute'
import { beamEdges, beamWidth, binLabel, mapBin, MAP_BINS, nearestIndex } from './mapView'
import { wayCenter, autoReference } from '../listenOps'

describe('지도 색 칸', () => {
  it('3 dB 간격 11칸, 경계는 아래 칸에 포함', () => {
    expect(mapBin(2)).toBe(0)
    expect(mapBin(-3)).toBe(0)
    expect(mapBin(-3.01)).toBe(1)
    expect(mapBin(-6)).toBe(2)
    expect(mapBin(-29.9)).toBe(9)
    expect(mapBin(-30)).toBe(10)
    expect(mapBin(-80)).toBe(10)
    expect(mapBin(NaN)).toBe(MAP_BINS - 1)
    expect(binLabel(0)).toBe('−3 이상')
    expect(binLabel(1)).toBe('−6…−3')
    expect(binLabel(10)).toBe('−30 미만')
  })
})

describe('−6 dB 빔폭', () => {
  // 각도 a 에서 −|a|/10 dB (10° 마다 1 dB) → −6 dB 경계 ±60°
  const rows = MAP_ANGLES.map((a) => Float64Array.of(-Math.abs(a) / 10, 0))
  it('선형 보간 경계, 끝까지 안 내려가면 null', () => {
    const e = beamEdges(rows)
    // 첫 칸이 −6 보다 작아지는 곳: 65° (−6.5 dB) → 60° (−6.0) 와 65° 사이 보간 = 60°
    expect(e.plus[0]).toBeCloseTo(60, 12)
    expect(e.minus[0]).toBeCloseTo(-60, 12)
    expect(beamWidth(e.plus[0], e.minus[0])).toBeCloseTo(120, 12)
    expect(e.plus[1]).toBeNull()
    expect(beamWidth(e.plus[1], e.minus[1])).toBeNull()
  })
  it('가장 가까운 로그 주파수', () => {
    expect(nearestIndex(Float64Array.of(100, 200, 400), 290)).toBe(2)
    expect(nearestIndex(Float64Array.of(100, 200, 400), 270)).toBe(1)
  })
})

describe('에디터 기본 회전 중심 · 계산', () => {
  it('2웨이: 중심 = 트위터 음향 중심, 0° = 청취 위치 방향', () => {
    const ax = spinAxes(TWO_WAY_SEALED)!
    const ref = autoReference(TWO_WAY_SEALED)!
    expect(ref.connectorId).toBe('tweeter')
    expect(ax.center).toEqual(wayCenter(TWO_WAY_SEALED, ref))
    const L = TWO_WAY_SEALED.listening.position
    expect(ax.forward).toEqual([L[0] - ax.center[0], L[1] - ax.center[1], L[2] - ax.center[2]])
  })
  it('계산 결과: 지도 73줄 (5°), 문제 있는 장면은 계산 안 함', () => {
    const r = computeDirectivity({ id: 1, scene: TWO_WAY_SEALED })
    if (!r.ok) throw new Error(r.problems.join())
    expect(r.spin.horizontalMap.length).toBe(MAP_ANGLES.length)
    const bad = computeDirectivity({ id: 2, scene: { ...TWO_WAY_SEALED, driverModels: [] } })
    expect(bad.ok).toBe(false)
  })

  it('두 단계: coarse 는 곡선·10° 줄이 fine 과 같고 5° 줄만 보간, 같은 id 의 fine = 한 번에 계산한 fine (비트 단위)', () => {
    const calc = createDirectivityComputer()
    const coarse = calc({ id: 7, scene: TWO_WAY_SEALED, detail: 'coarse' })
    const fine = calc({ id: 7, scene: TWO_WAY_SEALED, detail: 'fine' })
    const once = computeDirectivity({ id: 1, scene: TWO_WAY_SEALED })
    if (!coarse.ok || !fine.ok || !once.ok) throw new Error('계산 실패')
    expect(coarse.detail).toBe('coarse')
    expect(fine.detail).toBe('fine')
    // 곡선은 CTA 10° 점만 쓰므로 같음
    expect(coarse.spin.soundPower).toEqual(fine.spin.soundPower)
    expect(coarse.spin.listeningWindow).toEqual(fine.spin.listeningWindow)
    MAP_ANGLES.forEach((a, j) => {
      if (a % 10 === 0) expect(coarse.spin.verticalMap[j]).toEqual(fine.spin.verticalMap[j])
      else {
        // 5° 줄 = 이웃 10° 두 줄의 dB 평균
        const lo = fine.spin.verticalMap[j - 1]
        const hi = fine.spin.verticalMap[j + 1]
        coarse.spin.verticalMap[j].forEach((x, i) => expect(x).toBeCloseTo((lo[i] + hi[i]) / 2, 12))
      }
    })
    // 점 기억을 다시 써도 결과는 처음부터 계산한 것과 같음
    expect(fine.spin.verticalMap).toEqual(once.spin.verticalMap)
    expect(fine.spin.horizontalMap).toEqual(once.spin.horizontalMap)
  })
})
