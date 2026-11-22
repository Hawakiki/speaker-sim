import { describe, expect, it } from 'vitest'
import { STANDARD_AIR, type Air } from './air'
import { Complex } from './complex'
import { driverFromTS, movingMassWithoutAir, suspensionResistance, type Driver } from './driver'
import { breakupFrequency, driverRingChain, ringModeFrequencies, solveRingChain, withBreakup } from './materials'
import { Circuit, GND, type Branch } from './mna'
import { pistonRadiationImpedance } from './radiation'
import { logFrequencies } from './sweep'
import { simulateClosedBox } from './systems/closedBox'
import { addDriver } from './systems/driverCircuit'

const air = STANDARD_AIR

/** PB-165 와 같은 모터에 알루미늄 콘 0.2 mm (examples.ts AL-165 와 같은 T/S), 기본 링 수 */
const AL_TS = driverFromTS({ name: 'al', Re: 5.6, Le: 0.45e-3, Fs: 34.6, Qms: 4.17, Qes: 0.461, Vas: 0.022, Sd: 0.0132 }, air)
const AL_DESIGN = { material: 'aluminum', thickness: 0.2e-3, shape: 'cone' } as const
const AL = withBreakup(AL_TS, AL_DESIGN, air)
const { breakup: _b, ...AL_RIGID } = AL
const firstMode = (d: Driver, a: Air = air) => ringModeFrequencies(driverRingChain(d, a)!, 1)[0]

describe('저주파 극한: 브레이크업 드라이버 = 강체 피스톤', () => {
  it('f ≤ f_bu/30 에서 SPL·임피던스 ±0.01 dB, 편심 ±0.1 % (무한 배플·밀폐)', () => {
    // 오차 ≈ (f/f_bu)²·(유연 모드 기여) ≈ 1e-3·O(1) → 0.01 dB 미만. 저주파 총 질량 = Σm = Mmd, ΣS = Sd (구성상 정확)
    // 서라운드 몫 (마지막 링) 도 링이 같이 움직이면 합 = Rms, 1/Cms
    const fbu = firstMode(AL)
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
    const fbu = firstMode(AL)
    const f = logFrequencies(fbu / 2, fbu * 4, 48)
    const a = simulateClosedBox({ driver: AL, Vb: null }, f, air)
    const b = simulateClosedBox({ driver: AL_RIGID, Vb: null }, f, air)
    const d = a.splDb.map((x, i) => x - b.splDb[i])
    expect(Math.max(...d)).toBeGreaterThan(5)
    expect(d[d.length - 1]).toBeLessThan(-2)
  })
})

/**
 * 비교용 "펼친" 사다리: 링마다 소자를 넣은 회로 (driverCircuit 의 2포트 축약 전 모양).
 *   + ─ Re ─ Le ─ 자이레이터 ─ M0 ─ Rms(1−s) ─ Cms/(1−s) ─ T(S0) ─ k1 ─ M1 ─ T(S1) ─ k2 … ─ M_{N−1} ─ [Rs ─ Cs] ─ T(S_{N−1}) ─ GND
 *   (각 k_i ─ Zk_i ─ GND). 링 1개·s = 0 이면 이전 2질량 회로와 소자·순서가 같다.
 */
function addLadder(c: Circuit, d: Driver, a: Air, front: string, rear: string): { u0: Branch; rings: Branch[] } {
  const ch = driverRingChain(d, a)!
  const s = d.breakup!.outerSuspensionShare ?? 0
  const rms = suspensionResistance(d, a)
  c.resistor('amp', 'e1', d.Re)
  c.inductor('e1', 'e2', d.Le)
  c.gyrator('e2', GND, 'm0', GND, d.Bl)
  const u0 = c.inductor('m0', 'm1', ch.m[0])
  c.resistor('m1', 'm2', rms * (1 - s))
  c.capacitor('m2', 'm3', d.Cms / (1 - s))
  const N = ch.m.length
  c.transformer('m3', 'k1', front, rear, ch.S[0])
  const rings: Branch[] = []
  for (let i = 1; i < N; i++) {
    const { k, eta } = { k: ch.k[i - 1], eta: ch.eta[i - 1] }
    c.impedance(`k${i}`, GND, (w) => new Complex((eta * k) / w, -k / w))
    rings.push(c.inductor(`k${i}`, `o${i}`, ch.m[i]))
    let end = `o${i}`
    if (i === N - 1 && s > 0) {
      c.resistor(end, 's1', rms * s)
      c.capacitor('s1', 's2', d.Cms / s)
      end = 's2'
    }
    c.transformer(end, i === N - 1 ? GND : `k${i + 1}`, front, rear, ch.S[i])
  }
  return { u0, rings }
}

describe('2포트 축약 회로 = 펼친 링 사다리 회로', () => {
  const tw = driverFromTS({ name: 'dm', Re: 4.8, Le: 0.05e-3, Fs: 900, Qms: 1.5, Qes: 0.8, Vas: 0.02e-3, Sd: 8.5e-4 }, air)
  const cases: [string, Driver][] = [
    ['N = 2, s = 0 (이전 2질량 회로)', { ...AL_TS, breakup: { rings: withBreakup(AL_TS, AL_DESIGN, air, 2).breakup!.rings } }],
    ['AL 콘 N = 48, 서라운드 몫 0.3', AL],
    ['종이 콘 N = 12', withBreakup(AL_TS, { material: 'paper', thickness: 0.45e-3, shape: 'cone' }, air, 12)],
    ['다이아몬드 돔 N = 48 (η 작음)', withBreakup(tw, { material: 'diamond', thickness: 40e-6, shape: 'dome' }, air)],
  ]
  for (const [name, d] of cases)
    it(`${name}: 입력 전류·방사 체적속도·코일 속도·링 속도 (상대 1e-8), 10 Hz–80 kHz`, () => {
      // 같은 선형 방정식을 다른 순서로 소거 → 차이는 반올림 (조건수 ~ (f_bu/f)² 가 10 Hz 에서 1e8 쯤 → 1e-8)
      const a = Math.sqrt(d.Sd / Math.PI)
      const zr = pistonRadiationImpedance(a, air)
      for (const f of [10, 100, 1000, 3000, 5500, 7200, 12000, 20000, 45000, 80000]) {
        const w = 2 * Math.PI * f
        const c1 = new Circuit()
        const v1 = c1.voltageSource('amp', GND, 1)
        const r1 = addDriver(c1, d, air, { elecPlus: 'amp', front: 'f', rear: 'r' }, 'd')
        const u1 = c1.impedance('f', GND, zr)
        c1.impedance('r', GND, zr)
        const s1 = c1.solve(w)
        const c2 = new Circuit()
        const v2 = c2.voltageSource('amp', GND, 1)
        const r2 = addLadder(c2, d, air, 'f', 'r')
        const u2 = c2.impedance('f', GND, zr)
        c2.impedance('r', GND, zr)
        const s2 = c2.solve(w)
        const rel = (x: Complex, y: Complex) => x.sub(y).abs() / y.abs()
        expect(rel(s1.current(v1), s2.current(v2))).toBeLessThan(1e-8)
        expect(rel(s1.current(u1), s2.current(u2))).toBeLessThan(1e-8)
        expect(rel(s1.current(r1.coneVelocity), s2.current(r2.u0))).toBeLessThan(1e-8)
        const ur = r1.ringVelocities!(s1, w)
        const scale = s2.current(r2.u0).abs()
        expect(ur[0].sub(s2.current(r2.u0)).abs() / scale).toBeLessThan(1e-8)
        for (let i = 1; i < ur.length; i++) expect(ur[i].sub(s2.current(r2.rings[i - 1])).abs() / scale).toBeLessThan(1e-8)
      }
    })
})

describe('수동성: 링 사다리 2포트 어드미턴스 Y 의 실수부가 양반정치 (들어간 일률 ≥ 0)', () => {
  // 수동 상반 2포트: 일률 Re(vᴴ·Y·v) ≥ 0 ⇔ Re Y (대칭 실수 행렬) ≥ 0 ⇔ Re a ≥ 0, Re c ≥ 0, Re a·Re c ≥ (Re b)²
  const drivers: [string, Driver][] = [
    ['AL 콘', AL],
    ['종이 콘', withBreakup(AL_TS, { material: 'paper', thickness: 0.45e-3, shape: 'cone' }, air)],
    ['베릴륨 돔', withBreakup(driverFromTS({ name: 'be', Re: 4.8, Fs: 750, Qms: 1.2, Qes: 0.8, Vas: 0.03e-3, Sd: 8.5e-4 }, air), { material: 'beryllium', thickness: 25e-6, shape: 'dome' }, air)],
  ]
  for (const [name, d] of drivers)
    it(name, () => {
      const ch = driverRingChain(d, air)!
      const Sd = d.Sd
      const s = d.breakup!.outerSuspensionShare ?? 0
      const f1 = ringModeFrequencies(ch, 1)[0]
      for (const f of logFrequencies(10, 80000, 12)) {
        const w = 2 * Math.PI * f
        const g = s > 0 ? new Complex(s * suspensionResistance(d, air), -s / (w * d.Cms)) : undefined
        const { yRe, yIm, wRe } = solveRingChain(ch, w, g, true)
        const aR = yRe[0]
        const bR = ch.S.reduce((acc, Si, i) => acc + Si * yRe[i], 0) / Sd
        const cR = ch.S.reduce((acc, Si, i) => acc + Si * wRe![i], 0) / (Sd * Sd)
        // 저주파 (강체 극한) 에서 Y ≈ 1/(jωM) 라 실수부는 |Y| 의 ~η(f/f1)² 로 작고, 삼중대각 풀이의 반올림은
        // 조건수 max(1, (f1/f)²) 배 → 허용 = |Y|·1e-13·max(1, (f1/f)²) (ε = 2.2e-16 의 ~500배 여유)
        const mag = Math.hypot(yRe[0], yIm[0])
        const tol = 1e-13 * Math.max(1, (f1 / f) ** 2) * mag
        expect(aR).toBeGreaterThanOrEqual(-tol)
        expect(cR).toBeGreaterThanOrEqual(-tol)
        expect(aR * cR - bR * bR).toBeGreaterThanOrEqual(-tol * mag)
        // 브레이크업 둘레: 코일에서 들어가는 일률이 확실히 양수 (모드 하나가 지배해 Re Y 는 거의 계수 1 → det ≈ 0 은 정상)
        if (f > f1 / 2 && f < 2 * f1) expect(aR / mag).toBeGreaterThan(1e-3)
      }
    })
})

/**
 * 회로 = 2질량 해석해 (링 1개). 공기 밀도를 1e-9 로 줄여 방사 부하를 없애고 (기계 저항 ~1e-12 N·s/m),
 * 바깥 질량 방정식 Zk·(u0 − u1) = jω·m·u1 → u1/u0 = Zk/(Zk + jωm) 를 회로 풀이 뒤 링 속도로 확인.
 * u1/u0 비는 코일 쪽 소자 (Bl, 서스펜션) 와 무관 → 구동 조건 상관없이 정확해야 함.
 */
describe('2질량 해석해 vs 회로 (링 1개)', () => {
  const vacuum: Air = { ...air, rho: 1e-9 }

  function solveRatio(d: Driver, f: number): Complex {
    const c = new Circuit()
    c.voltageSource('amp', GND, 1)
    const a = Math.sqrt(d.Sd / Math.PI)
    const { ringVelocities } = addDriver(c, d, vacuum, { elecPlus: 'amp', front: 'f', rear: 'r' }, 'd')
    c.impedance('f', GND, pistonRadiationImpedance(a, vacuum))
    c.impedance('r', GND, pistonRadiationImpedance(a, vacuum))
    const w = 2 * Math.PI * f
    const u = ringVelocities!(c.solve(w), w)
    return u[1].div(u[0])
  }

  // T/S → 질량은 실제 공기로 (진공 공기로 풀면 Cms = Vas/(ρc²Sd²) 가 발산), 회로만 진공
  const base = driverFromTS({ name: 'v', Re: 5.6, Fs: 40, Qms: 4, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }, air)
  const mmd = movingMassWithoutAir(base, vacuum)

  for (const eta of [0.01, 0.05, 0.2]) {
    const m2 = 0.004
    const k = 4e6
    const d: Driver = { ...base, breakup: { rings: [{ m: m2, S: 0.0066, k, eta }] } }
    const m1 = mmd - m2
    const t = { m1, m2, S1: d.Sd - 0.0066, S2: 0.0066, k, eta }
    const mu = (m1 * m2) / (m1 + m2)

    it(`η = ${eta}: u1/u0 = Zk/(Zk + jωm) (1e-9), u1/u_cm 봉우리 = (1/2π)√(k(m0+m1)/(m0m1)) (1e-6)`, () => {
      for (const f of [100, 1000, 3000, 8000, 20000]) {
        const w = 2 * Math.PI * f
        const zk = new Complex((eta * k) / w, -k / w)
        const ref = zk.div(zk.add(new Complex(0, w * m2)))
        expect(solveRatio(d, f).sub(ref).abs() / ref.abs()).toBeLessThan(1e-9)
      }
      // H = u1/u_cm = r·M/(m0 + m1·r),  r = u1/u0. 해석: |H|² = (1 + η²)/((1 − x)² + η²), x = ω²μ/k → 최대 x = 1
      const H = (f: number) => {
        const r = solveRatio(d, f)
        return r.scale(m1 + m2).div(r.scale(m2).add(m1)).abs()
      }
      const f0 = breakupFrequency(t)
      expect(f0).toBeCloseTo(Math.sqrt(k / mu) / (2 * Math.PI), 6)
      expect(ringModeFrequencies(driverRingChain(d, vacuum)!, 1)[0] / f0).toBeCloseTo(1, 12)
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
