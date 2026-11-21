import { describe, expect, it } from 'vitest'
import { STANDARD_AIR } from './air'
import { pistonAirMassAcoustic, pistonR1X1, pistonRadiationImpedance } from './radiation'
import { besselJ, gaussLegendre, integrate, struveH1 } from './special'

/** J₁ 거듭제곱 급수 (중간 x 기준값) */
function j1Series(x: number): number {
  let term = x / 2
  let sum = term
  for (let k = 0; k < 80; k++) {
    term *= -((x / 2) ** 2) / ((k + 1) * (k + 2))
    sum += term
  }
  return sum
}

/** H₁ 거듭제곱 급수: Σ (−1)^k (x/2)^{2k+2} / (Γ(k+3/2)Γ(k+5/2)) */
function h1Series(x: number): number {
  let term = (2 * x * x) / (3 * Math.PI)
  let sum = term
  for (let k = 0; k < 80; k++) {
    term *= -((x / 2) ** 2) / ((k + 1.5) * (k + 2.5))
    sum += term
  }
  return sum
}

describe('Gauss–Legendre', () => {
  it('n점은 2n−1 차 다항식까지 정확', () => {
    const { x, w } = gaussLegendre(5)
    let s = 0
    for (let i = 0; i < 5; i++) s += w[i] * x[i] ** 8
    expect(s).toBeCloseTo(2 / 9, 14)
  })

  it('복합 적분 ∫₀^π sin = 2', () => {
    expect(integrate(Math.sin, 0, Math.PI, 3)).toBeCloseTo(2, 13)
  })
})

describe('Bessel J', () => {
  it('알려진 값', () => {
    expect(besselJ(0, 1)).toBeCloseTo(0.7651976865579666, 14)
    expect(besselJ(1, 1)).toBeCloseTo(0.4400505857449335, 14)
    expect(Math.abs(besselJ(1, 3.8317059702075125))).toBeLessThan(1e-13)
  })

  it('급수와 일치 (0.1 ~ 15)', () => {
    for (const x of [0.1, 0.7, 2, 5, 9.3, 15]) expect(besselJ(1, x)).toBeCloseTo(j1Series(x), 9)
  })
})

describe('Struve H₁', () => {
  it('급수와 일치 (0.05 ~ 10)', () => {
    for (const x of [0.05, 0.5, 1, 2.5, 5, 10]) expect(struveH1(x)).toBeCloseTo(h1Series(x), 10)
  })

  it('큰 x 에서도 패널 수가 충분 (고해상도 적분과 비교)', () => {
    for (const x of [40, 120]) {
      const ref = ((2 * x) / Math.PI) * integrate((p) => Math.cos(p) ** 2 * Math.sin(x * Math.sin(p)), 0, Math.PI / 2, 400)
      expect(struveH1(x)).toBeCloseTo(ref, 12)
    }
  })
})

describe('피스톤 방사 임피던스', () => {
  it('저주파 극한: R₁ ≈ (ka)²/2, X₁ ≈ 8ka/3π', () => {
    const ka = 0.01
    const { R1, X1 } = pistonR1X1(ka)
    expect(R1 / (ka * ka / 2)).toBeCloseTo(1, 3)
    expect(X1 / ((8 * ka) / (3 * Math.PI))).toBeCloseTo(1, 3)
  })

  it('고주파 극한: R₁ → 1, X₁ → 0', () => {
    const { R1, X1 } = pistonR1X1(50)
    expect(Math.abs(R1 - 1)).toBeLessThan(0.02)
    expect(Math.abs(X1)).toBeLessThan(0.03)
  })

  it('저주파 리액턴스 = 공기 질량', () => {
    const a = 0.065
    const w = 2 * Math.PI * 20
    const z = pistonRadiationImpedance(a, STANDARD_AIR)(w)
    expect(z.im / (w * pistonAirMassAcoustic(a, STANDARD_AIR))).toBeCloseTo(1, 3)
  })
})
