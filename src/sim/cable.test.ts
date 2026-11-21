import { describe, expect, it } from 'vitest'
import {
  amplifierOutputResistance,
  awgToArea,
  cableCapacitance,
  cableDcResistance,
  cableSeriesImpedance,
  conductorImpedancePerLength,
  externalInductancePerLength,
  MATERIALS,
  MU0,
  mm2,
  resistivity,
  roundWireInternalImpedance,
  skinDepth,
  sourceImpedance,
  type CableSpec,
} from './cable'
import { Circuit, GND } from './mna'

const RHO_CU = 1.7241e-8
const A25 = mm2(2.5)
/** 2.5 mm² 지프코드: 도체 지름 1.78 mm + 절연 0.8 mm ×2 → 중심 간 3.4 mm */
const BASE: CableSpec = { material: 'copper', length: 3, area: A25, spacing: 3.4e-3, stranding: { kind: 'solid' } }

const w = (f: number) => 2 * Math.PI * f

/** R_ac/R_dc (a/δ = x) */
function acRatio(x: number): number {
  const a = 1e-3
  const omega = (2 * RHO_CU * x * x) / (MU0 * a * a) // δ = a/x
  const z = roundWireInternalImpedance(a, RHO_CU, omega)
  return z.re / (RHO_CU / (Math.PI * a * a))
}

/** 8 Ω 저항 부하 전압 레벨 [dB re 케이블 없음], MNA 로 풀기 */
function loadLevelDb(spec: CableSpec, f: number, rLoad = 8): number {
  const c = new Circuit()
  c.voltageSource('amp', GND, 1)
  c.impedance('amp', 'spk', cableSeriesImpedance(spec))
  c.resistor('spk', GND, rLoad)
  return 20 * Math.log10(c.solve(w(f)).voltage('spk').abs())
}

describe('재질 / 순도', () => {
  it('구리 IACS 20 °C 와 온도계수', () => {
    expect(resistivity(MATERIALS.copper)).toBe(RHO_CU)
    expect(resistivity(MATERIALS.copper, undefined, 70)).toBeCloseTo(RHO_CU * (1 + 0.00393 * 50), 20)
  })

  it('순도: 4N→7N 상온 비저항 차이는 1 % 미만, 순서는 단조', () => {
    const r = (['4N', '5N', '6N', '7N'] as const).map((p) => resistivity(MATERIALS.ofc, p))
    for (let i = 1; i < r.length; i++) expect(r[i]).toBeLessThan(r[i - 1])
    expect(r[0] / r[3] - 1).toBeGreaterThan(0)
    expect(r[0] / r[3] - 1).toBeLessThan(0.01)
  })

  it('AWG 12 ≈ 3.31 mm² (표준표 3.309)', () => {
    expect(awgToArea(12) * 1e6).toBeCloseTo(3.309, 2)
  })
})

describe('케이블 DC / 표피효과', () => {
  it('1. 2.5 mm² 구리 3 m 왕복 DC 저항 = 2·l·ρ/A ≈ 0.0414 Ω', () => {
    const r = cableDcResistance(BASE)
    expect(r).toBeCloseTo((2 * 3 * RHO_CU) / A25, 15)
    expect(r).toBeCloseTo(0.0414, 4)
    // 임피던스 함수의 저주파 극한도 같은 값 (1 Hz: (a/δ)⁴/48 ~ 1e-10)
    expect(cableSeriesImpedance(BASE)(w(1)).re).toBeCloseTo(r, 9)
  })

  it('2. 구리 20 kHz 표피 깊이 0.46~0.47 mm', () => {
    const d = skinDepth(RHO_CU, 20e3)
    expect(d).toBeGreaterThan(0.46e-3)
    expect(d).toBeLessThan(0.47e-3)
  })

  it('3a. r/δ → 0: R_ac/R_dc → 1, 저주파 급수 1 + x⁴/48 와 일치', () => {
    expect(acRatio(1e-3)).toBeCloseTo(1, 12)
    // 다음 항은 −x⁸·(11/23040) 정도 → x = 0.3 에서 ~3e-8
    for (const x of [0.1, 0.3]) expect(acRatio(x)).toBeCloseTo(1 + x ** 4 / 48, 7)
  })

  it('3b. r/δ 큼: R_ac/R_dc ≈ x/2 + 1/4 (+ 3/(32x))', () => {
    // 점근 전개 x/2 + 1/4 + 3/(32x) + O(1/x²): 앞 두 항과의 차이는 3/(32x) 에 가깝다
    for (const x of [10, 17.6, 17.8, 50, 200]) {
      const r = acRatio(x)
      expect(Math.abs(r - (x / 2 + 0.25))).toBeLessThan(0.1 / x)
      expect(r - (x / 2 + 0.25)).toBeCloseTo(3 / (32 * x), 3)
    }
  })

  it('급수/점근 전환점(|γa| = 25) 양쪽이 연속', () => {
    // 기울기 dR/dx ≈ 1/2 − 3/(32x²) → 2e-9·x0 간격의 실제 변화를 빼고 남는 것이 불연속.
    // 허용 3e-12: R ≈ 9 의 반올림·급수 오차 (~1e-13 상대) 수준
    const x0 = 25 / Math.SQRT2
    const jump = acRatio(x0 * (1 + 1e-9)) - acRatio(x0 * (1 - 1e-9))
    expect(Math.abs(jump - (0.5 - 3 / (32 * x0 * x0)) * 2e-9 * x0)).toBeLessThan(3e-12)
  })

  it('내부 인덕턴스: 저주파 μ0/8π, 고주파에서 감소 (≈ R_ac/ω)', () => {
    const a = 1e-3
    const lowF = roundWireInternalImpedance(a, RHO_CU, w(1)).im / w(1)
    expect(lowF).toBeCloseTo(MU0 / (8 * Math.PI), 13)
    const omega = w(1e6)
    const x = a / skinDepth(RHO_CU, 1e6)
    const z = roundWireInternalImpedance(a, RHO_CU, omega)
    // 고주파 극한 L_int ≈ R_dc·x/(2ω) = (μ0/8π)·(2/x) → 1/x 로 감소 (1/x² 보정 → 5 % 허용)
    expect(z.im / omega / lowF).toBeCloseTo(2 / x, 1)
    expect((z.im / omega / lowF) * (x / 2)).toBeGreaterThan(0.95)
    expect((z.im / omega / lowF) * (x / 2)).toBeLessThan(1.05)
    // 강한 표피효과: Z ≈ R_dc·[(1+j)x/2 + 1/4] → X/R ≈ 1 − 1/(2x) (x ≈ 15 에서 0.97)
    expect(z.im / z.re).toBeCloseTo(1, 1)
  })

  it('4. 리츠선 R_ac/R_dc 가 같은 단면적 단선보다 20 kHz 에서 작다', () => {
    const ratio = (spec: CableSpec) =>
      conductorImpedancePerLength(spec, w(20e3)).re / conductorImpedancePerLength(spec, 0).re
    const solid = ratio(BASE)
    const litz = ratio({ ...BASE, stranding: { kind: 'litz', strands: 100 } })
    expect(solid).toBeGreaterThan(1.05)
    expect(litz).toBeLessThan(solid)
    expect(litz).toBeCloseTo(1, 4) // 가닥 a/δ ≈ 0.19 → (a/δ)⁴/48 ≈ 3e-5
    // 일반 연선은 단선과 같게 근사
    expect(ratio({ ...BASE, stranding: { kind: 'stranded', strands: 50 } })).toBe(solid)
  })
})

describe('인덕턴스 / 정전용량', () => {
  it('외부 인덕턴스 acosh 정확식은 D ≫ r 에서 (μ0/π)·ln(D/r) 로 수렴', () => {
    const far = { ...BASE, spacing: 1 }
    const r = Math.sqrt(A25 / Math.PI)
    // acosh(u) = ln(2u) − 1/(4u²) − … → 차이 ~ (r/D)² 상대
    expect(externalInductancePerLength(far) / ((MU0 / Math.PI) * Math.log(1 / r))).toBeCloseTo(1, 6)
  })

  it('정전용량 · 외부 인덕턴스 = μ0 ε0 εr (TEM 선로 관계)', () => {
    const eps = 8.8541878128e-12
    const spec = { ...BASE, dielectricConstant: 2 }
    const cPerM = cableCapacitance(spec) / spec.length
    expect(cPerM * externalInductancePerLength(spec)).toBeCloseTo(MU0 * eps * 2, 30)
    // 지프코드 3 m: 수십~수백 pF
    expect(cableCapacitance(BASE)).toBeGreaterThan(50e-12)
    expect(cableCapacitance(BASE)).toBeLessThan(500e-12)
  })

  it('선간 거리가 도체 지름 이하면 에러', () => {
    expect(() => externalInductancePerLength({ ...BASE, spacing: 1e-3 })).toThrow()
  })
})

describe('5–6. 밈 검증: 8 Ω 부하 + 3 m 2.5 mm²', () => {
  const ofc4 = { ...BASE, material: 'ofc', purity: '4N' } as const
  const ofc7 = { ...BASE, material: 'ofc', purity: '7N' } as const
  const silver = { ...BASE, material: 'silver' } as const
  const gold = { ...BASE, material: 'gold' } as const

  for (const f of [1e3, 20e3]) {
    it(`${f / 1e3} kHz: 4N↔7N < 0.001 dB, 금은 구리보다 약간 나쁘고 은은 약간 좋다`, () => {
      const cu = loadLevelDb(BASE, f)
      const d47 = loadLevelDb(ofc7, f) - loadLevelDb(ofc4, f)
      expect(d47).toBeGreaterThan(0) // 7N 이 아주 조금 낫긴 하다
      expect(d47).toBeLessThan(0.001)
      const dGold = loadLevelDb(gold, f) - cu
      expect(dGold).toBeLessThan(-0.005) // 금 비저항 +28 % → 손실 증가
      expect(dGold).toBeGreaterThan(-0.05) // 그래도 "약간"
      const dSilver = loadLevelDb(silver, f) - cu
      expect(dSilver).toBeGreaterThan(0)
      expect(dSilver).toBeLessThan(0.01)
    })
  }

  it('DC 근사 해석해와 비교: 20·log10(8/(8 + R_loop))', () => {
    const r = cableDcResistance(gold)
    expect(loadLevelDb(gold, 10)).toBeCloseTo(20 * Math.log10(8 / (8 + r)), 8)
  })

  it('6. 동결 처리 on/off 차이 = 0 (정확히)', () => {
    for (const spec of [BASE, ofc7, silver]) {
      const frozen = { ...spec, cryoTreated: true }
      for (const f of [20, 1e3, 20e3]) {
        const a = cableSeriesImpedance(spec)(w(f))
        const b = cableSeriesImpedance(frozen)(w(f))
        expect(b.re).toBe(a.re)
        expect(b.im).toBe(a.im)
        expect(loadLevelDb(frozen, f) - loadLevelDb(spec, f)).toBe(0)
      }
    }
  })
})

describe('앰프 + 케이블 소스 임피던스', () => {
  it('댐핑 팩터 100 @8 Ω → 0.08 Ω, 케이블 직렬 합', () => {
    expect(amplifierOutputResistance(100)).toBeCloseTo(0.08, 15)
    const z = sourceImpedance(BASE, { dampingFactor: 100 })(w(1e3))
    const zc = cableSeriesImpedance(BASE)(w(1e3))
    expect(z.re).toBeCloseTo(zc.re + 0.08, 14)
    expect(z.im).toBeCloseTo(zc.im, 14)
  })
})

describe('리츠선 묶음 내부 인덕턴스', () => {
  const litz: CableSpec = { ...BASE, stranding: { kind: 'litz', strands: 100 } }

  it('저주파 내부 인덕턴스 = μ0/8π·(1 + 1/n) (묶음 균일 전류 + 가닥 자체)', () => {
    const w = 2 * Math.PI * 10
    const L = conductorImpedancePerLength(litz, w).im / w
    expect(L / ((MU0 / (8 * Math.PI)) * (1 + 1 / 100))).toBeCloseTo(1, 6)
  })

  it('1 kHz 에서 리츠선과 단선은 8 Ω 부하 레벨이 사실상 같다 (< 1e-4 dB)', () => {
    const w = 2 * Math.PI * 1000
    const level = (spec: CableSpec) => 20 * Math.log10(8 / cableSeriesImpedance(spec)(w).add(8).abs())
    expect(Math.abs(level(litz) - level(BASE))).toBeLessThan(1e-4)
  })
})
