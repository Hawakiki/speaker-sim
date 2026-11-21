import { describe, expect, it } from 'vitest'
import { STANDARD_AIR, type Air } from './air'
import { Complex } from './complex'
import { driverFromTS, movingMassWithoutAir, type Driver } from './driver'
import { breakupFrequency, driverTwoMass, withBreakup } from './materials'
import { Circuit, GND } from './mna'
import { pistonRadiationImpedance } from './radiation'
import { logFrequencies } from './sweep'
import { simulateClosedBox } from './systems/closedBox'
import { addDriver } from './systems/driverCircuit'

const air = STANDARD_AIR

/** PB-165 와 같은 모터에 알루미늄 콘 0.2 mm (examples.ts AL-165 와 같은 T/S) */
const AL = withBreakup(
  driverFromTS({ name: 'al', Re: 5.6, Le: 0.45e-3, Fs: 34.6, Qms: 4.17, Qes: 0.461, Vas: 0.022, Sd: 0.0132 }, air),
  { material: 'aluminum', thickness: 0.2e-3, shape: 'cone' },
  air,
)
const { breakup: _b, ...AL_RIGID } = AL

describe('저주파 극한: 브레이크업 드라이버 = 강체 피스톤', () => {
  it('f ≤ f_bu/30 에서 SPL·임피던스 ±0.01 dB, 편심 ±0.1 % (무한 배플·밀폐)', () => {
    // 오차 ≈ (f/f_bu)²·(1 − σ/φ) ≈ 1e-3·0.4 → 0.004 dB. 저주파 총 질량 = m1 + m2 = Mmd, 면적 S1 + S2 = Sd (구성상 정확)
    const fbu = breakupFrequency(driverTwoMass(AL, air)!)
    expect(fbu).toBeGreaterThan(5000)
    const f = logFrequencies(10, fbu / 30, 24)
    for (const Vb of [null, 0.012]) {
      const a = simulateClosedBox({ driver: AL, Vb }, f, air)
      const b = simulateClosedBox({ driver: AL_RIGID, Vb }, f, air)
      for (let i = 0; i < f.length; i++) {
        expect(Math.abs(a.splDb[i] - b.splDb[i])).toBeLessThan(0.01)
        expect(Math.abs(20 * Math.log10(a.impedanceMag[i] / b.impedanceMag[i]))).toBeLessThan(0.01)
        expect(Math.abs(a.excursionPeak[i] / b.excursionPeak[i] - 1)).toBeLessThan(1e-3)
      }
    }
  })

  it('브레이크업 위로는 강체와 달라진다 (봉우리 > +5 dB, 그 위 감쇠)', () => {
    const fbu = breakupFrequency(driverTwoMass(AL, air)!)
    const f = logFrequencies(fbu / 2, fbu * 4, 48)
    const a = simulateClosedBox({ driver: AL, Vb: null }, f, air)
    const b = simulateClosedBox({ driver: AL_RIGID, Vb: null }, f, air)
    const d = a.splDb.map((x, i) => x - b.splDb[i])
    expect(Math.max(...d)).toBeGreaterThan(5)
    expect(d[d.length - 1]).toBeLessThan(-2)
  })
})

/**
 * 회로 = 2질량 해석해. 공기 밀도를 1e-9 로 줄여 방사 부하를 없애고 (기계 저항 ~1e-12 N·s/m),
 * 바깥 질량 방정식 Zk·(u1 − u2) = jω·m2·u2 → u2/u1 = Zk/(Zk + jωm2) 를 회로 분기 전류로 확인.
 * u2/u1 비는 코일 쪽 소자 (Bl, 서스펜션) 와 무관 → 구동 조건 상관없이 정확해야 함.
 */
describe('2질량 해석해 vs 회로', () => {
  const vacuum: Air = { ...air, rho: 1e-9 }

  function solveRatio(d: Driver, f: number): Complex {
    const c = new Circuit()
    c.voltageSource('amp', GND, 1)
    const a = Math.sqrt(d.Sd / Math.PI)
    const { coneVelocity, outerVelocity } = addDriver(c, d, vacuum, { elecPlus: 'amp', front: 'f', rear: 'r' }, 'd')
    c.impedance('f', GND, pistonRadiationImpedance(a, vacuum))
    c.impedance('r', GND, pistonRadiationImpedance(a, vacuum))
    const sol = c.solve(2 * Math.PI * f)
    return sol.current(outerVelocity!).div(sol.current(coneVelocity))
  }

  // T/S → 질량은 실제 공기로 (진공 공기로 풀면 Cms = Vas/(ρc²Sd²) 가 발산), 회로만 진공
  const base = driverFromTS({ name: 'v', Re: 5.6, Fs: 40, Qms: 4, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }, air)
  const mmd = movingMassWithoutAir(base, vacuum)

  for (const eta of [0.01, 0.05, 0.2]) {
    const m2 = 0.004
    const k = 4e6
    const d: Driver = { ...base, breakup: { m2, S2: 0.0066, k, eta } }
    const t = driverTwoMass(d, vacuum)!
    const m1 = mmd - m2
    const mu = (m1 * m2) / (m1 + m2)

    it(`η = ${eta}: u2/u1 = Zk/(Zk + jωm2) (1e-9), u2/u_cm 봉우리 = (1/2π)√(k(m1+m2)/(m1m2)) (1e-6)`, () => {
      for (const f of [100, 1000, 3000, 8000, 20000]) {
        const w = 2 * Math.PI * f
        const zk = new Complex((eta * k) / w, -k / w)
        const ref = zk.div(zk.add(new Complex(0, w * m2)))
        expect(solveRatio(d, f).sub(ref).abs() / ref.abs()).toBeLessThan(1e-9)
      }
      // H = u2/u_cm = r·M/(m1 + m2·r),  r = u2/u1. 해석: |H|² = (1 + η²)/((1 − x)² + η²), x = ω²μ/k → 최대 x = 1
      const H = (f: number) => {
        const r = solveRatio(d, f)
        return r.scale(m1 + m2).div(r.scale(m2).add(m1)).abs()
      }
      const f0 = breakupFrequency(t)
      expect(f0).toBeCloseTo(Math.sqrt(k / mu) / (2 * Math.PI), 6)
      // 황금분할로 회로 |H| 최대 찾기
      let lo = f0 * 0.8
      let hi = f0 * 1.25
      const g = (Math.sqrt(5) - 1) / 2
      for (let i = 0; i < 100; i++) {
        const x1 = hi - g * (hi - lo)
        const x2 = lo + g * (hi - lo)
        if (H(x1) > H(x2)) hi = x2
        else lo = x1
      }
      expect(Math.abs((lo + hi) / 2 / f0 - 1)).toBeLessThan(1e-6)
      // 봉우리 높이 |H|max = √(1 + η²)/η ≈ Q
      expect(H(f0) / (Math.sqrt(1 + eta * eta) / eta)).toBeCloseTo(1, 6)
    })

    it(`η = ${eta}: 반전력 대역 f± = f_bu·√(1 ± η) → Q = f_bu/(f+ − f−) ≈ 1/η (η ≤ 0.2 에서 ±1 %)`, () => {
      const f0 = breakupFrequency(t)
      const H2 = (f: number) => {
        const r = solveRatio(d, f)
        return r.scale(m1 + m2).div(r.scale(m2).add(m1)).abs() ** 2
      }
      const half = H2(f0) / 2
      for (const s of [1, -1]) {
        const fp = f0 * Math.sqrt(1 + s * eta)
        expect(H2(fp) / half).toBeCloseTo(1, 6)
      }
      const Q = 1 / (Math.sqrt(1 + eta) - Math.sqrt(1 - eta))
      // √(1+η) − √(1−η) = η·(1 + η²/8 + …) → Q·η = 1 − η²/8 (η = 0.2 에서 0.995)
      expect(Math.abs(Q * eta - 1)).toBeLessThan(0.01)
    })
  }
})
