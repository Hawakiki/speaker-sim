import { describe, expect, it } from 'vitest'
import {
  BREAKUP_ANCHORS,
  BREAKUP_COEFFICIENTS,
  DIAPHRAGM_MATERIALS,
  breakupFrequency,
  breakupGain,
  breakupPeak,
  diaphragmMass,
  platePhaseVelocity,
  twoMassFor,
  type DiaphragmMaterialId,
} from './materials'

const IDS = Object.keys(DIAPHRAGM_MATERIALS) as DiaphragmMaterialId[]
const cp = (id: DiaphragmMaterialId) => platePhaseVelocity(DIAPHRAGM_MATERIALS[id])

describe('재질 표', () => {
  it('11종, 물성 범위가 물리적 (E, ρ > 0, 0 ≤ ν < 0.5, 0 < η < 1, 비고 있음)', () => {
    expect(IDS).toHaveLength(11)
    for (const id of IDS) {
      const m = DIAPHRAGM_MATERIALS[id]
      expect(m.E).toBeGreaterThan(0)
      expect(m.rho).toBeGreaterThan(0)
      expect(m.nu).toBeGreaterThanOrEqual(0)
      expect(m.nu).toBeLessThan(0.5)
      expect(m.eta).toBeGreaterThan(0)
      expect(m.eta).toBeLessThan(1)
      expect(m.note.length).toBeGreaterThan(5)
    }
  })

  it('판 위상 속도 c_p = √(E/(ρ(1 − ν²))): 알루미늄 ≈ 5.36 km/s (교과서 판 속도), 순서', () => {
    // 알루미늄 E 69 GPa, ρ 2700, ν 0.33 → √(69e9/(2700·0.8911)) = 5355 m/s
    expect(cp('aluminum')).toBeCloseTo(Math.sqrt(69e9 / (2700 * (1 - 0.33 ** 2))), 9)
    const order: DiaphragmMaterialId[] = ['diamond', 'beryllium', 'ceramic', 'carbon', 'aluminum', 'kevlar', 'paper', 'polypropylene', 'silk']
    for (let i = 1; i < order.length; i++) expect(cp(order[i - 1])).toBeGreaterThan(cp(order[i]))
    // 알루미늄 ≈ 마그네슘 ≈ 티타늄 (±3 %) — "가벼운 금속도 무거운 금속도 결국 c 는 비슷" 의 근거
    for (const id of ['magnesium', 'titanium'] as const) expect(Math.abs(cp(id) / cp('aluminum') - 1)).toBeLessThan(0.03)
  })
})

describe('보정 기준점', () => {
  for (const shape of ['cone', 'dome'] as const) {
    it(`${shape}: 기준점 f_bu·봉우리 높이를 정확히 재현 (1e-9, 0.01 dB)`, () => {
      const A = BREAKUP_ANCHORS[shape]
      const t = twoMassFor({ material: A.material, thickness: A.thickness, shape }, A.Sd, A.Mmd)!
      expect(breakupFrequency(t) / A.fBu).toBeCloseTo(1, 9)
      // 봉우리 높이: η_테두리 이분법 수렴 (1e-30) + 황금분할 격자 → 0.01 dB
      expect(Math.abs(breakupPeak(t).db - A.peakDb)).toBeLessThan(0.01)
    })
  }

  it('계수 크기: 콘 굽힘 항 = 고정 원판 λ²/√12 (교과서), 돔은 막 항 0', () => {
    expect(BREAKUP_COEFFICIENTS.cone.kappaB).toBeCloseTo(10.2158 / Math.sqrt(12), 12)
    expect(BREAKUP_COEFFICIENTS.dome.kappaM).toBe(0)
    expect(BREAKUP_COEFFICIENTS.cone.kappaM).toBeGreaterThan(0)
    expect(BREAKUP_COEFFICIENTS.cone.edgeImpedance).toBeGreaterThan(0)
    expect(BREAKUP_COEFFICIENTS.dome.edgeImpedance).toBeGreaterThan(0)
  })
})

describe('2질량 해석식', () => {
  const t = { m1: 0.015, m2: 0.004, S1: 0.0066, S2: 0.0066, k: 4e6, eta: 0.05 }

  it('f_bu = (1/2π)·√(k(m1 + m2)/(m1·m2))', () => {
    expect(breakupFrequency(t)).toBeCloseTo(Math.sqrt((4e6 * 0.019) / (0.015 * 0.004)) / (2 * Math.PI), 9)
  })

  it('G = U/U_강체: 저주파 → 1 (오차 ∝ (f/f_bu)²), 고주파 → σ/φ = (S1/Sd)/(m1/M)', () => {
    const f0 = breakupFrequency(t)
    expect(Math.abs(breakupGain(t, f0 * 1e-3).abs() - 1)).toBeLessThan(1e-5)
    const hfLimit = 0.5 / (0.015 / 0.019)
    expect(breakupGain(t, f0 * 1e4).abs() / hfLimit).toBeCloseTo(1, 6)
  })

  it('질량비례 면적 (σ = φ) 이면 브레이크업이 방사에 안 보인다 (G ≡ 1: 무게중심 속도만 방사)', () => {
    const cm = { ...t, S1: 0.015, S2: 0.004 }
    for (const x of [0.3, 1, 3]) expect(breakupGain(cm, x * breakupFrequency(cm)).sub(1).abs()).toBeLessThan(1e-12)
  })
})

describe('재질 순서 (같은 형상·두께·크기)', () => {
  const Sd = 0.0132
  const h = 0.2e-3

  it('코일이 아주 무거우면 (m2/m1 → 0) f_bu ∝ c_p (비율 0.1 % 이내)', () => {
    const Mmd = 10 // 10 kg: √(1 + m2/m1) − 1 < 1e-3
    const r = IDS.map((id) => breakupFrequency(twoMassFor({ material: id, thickness: h, shape: 'cone' }, Sd, Mmd)!) / cp(id))
    for (const x of r) expect(Math.abs(x / r[0] - 1)).toBeLessThan(1e-3)
  })

  it('실제 질량 (Mmd 25 g): 다이아몬드 > 베릴륨 > 세라믹 > 카본 > 알루미늄 ≈ 티타늄 ≈ 마그네슘 > 케블라 > 종이 > PP > 실크', () => {
    const f = (id: DiaphragmMaterialId) => breakupFrequency(twoMassFor({ material: id, thickness: h, shape: 'cone' }, Sd, 0.025)!)
    const order: DiaphragmMaterialId[] = ['diamond', 'beryllium', 'ceramic', 'carbon', 'aluminum', 'kevlar', 'paper', 'polypropylene', 'silk']
    for (let i = 1; i < order.length; i++) expect(f(order[i - 1])).toBeGreaterThan(f(order[i]))
    // 같은 두께면 무거운 티타늄 진동판의 m2/m1 이 커서 조금 높아짐 (√(1 + m2/m1) 차) → ±10 %
    for (const id of ['magnesium', 'titanium'] as const) expect(Math.abs(f(id) / f('aluminum') - 1)).toBeLessThan(0.1)
  })

  it('댐핑 큰 재질 (종이·PP·실크) 은 봉우리가 낮다: 모든 금속·세라믹·다이아몬드보다 3 dB 이상 낮음', () => {
    const pk = (id: DiaphragmMaterialId) => breakupPeak(twoMassFor({ material: id, thickness: h, shape: 'cone' }, Sd, 0.025)!).db
    const soft = (['paper', 'polypropylene', 'silk'] as const).map(pk)
    const hard = (['aluminum', 'magnesium', 'titanium', 'beryllium', 'ceramic', 'diamond'] as const).map(pk)
    expect(Math.max(...soft) + 3).toBeLessThan(Math.min(...hard))
  })

  it('리본은 강체 (null), 진동판이 Mmd 보다 무거우면 오류', () => {
    expect(twoMassFor({ material: 'aluminum', thickness: 10e-6, shape: 'ribbon' }, 0.002, 0.001)).toBeNull()
    const md = diaphragmMass({ material: 'titanium', thickness: 1e-3, shape: 'cone' }, Sd)
    expect(() => twoMassFor({ material: 'titanium', thickness: 1e-3, shape: 'cone' }, Sd, md * 0.99)).toThrow(/진동판 질량/)
  })
})
