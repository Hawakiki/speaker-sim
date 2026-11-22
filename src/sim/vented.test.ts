import { describe, expect, it } from 'vitest'
import { P_REF, STANDARD_AIR as air } from './air'
import { Complex } from './complex'
import { driverFromTS, thieleSmall, type TSParams } from './driver'
import { logFrequencies } from './sweep'
import {
  portAcousticMass,
  portEquivalentRadius,
  portLengthForTuning,
  portLineTuningFrequency,
  portTuningFrequency,
  simulateVented,
  type PortGeometry,
} from './systems/vented'

/**
 * 가상의 6.5" 우퍼, B4 정렬용 (Le = 0 → 해석해와 직접 비교).
 * B4: a1 = a3 = √(4+2√2), a2 = 2+√2 → Qts = 1/√(4+2√2) ≈ 0.383, h = 1, α = 2+√2−2 = √2.
 * Qms 는 직렬 기계 저항으로 Bl²/Re 와 정확히 합쳐지므로 Qts 에 그대로 포함된다.
 */
const A1 = Math.sqrt(4 + 2 * Math.SQRT2)
const QTS_B4 = 1 / A1
const QMS = 8
const QES = 1 / (1 / QTS_B4 - 1 / QMS)
const TS: TSParams = { name: 'testB4', Re: 5.6, Fs: 40, Qms: QMS, Qes: QES, Vas: 0.02, Sd: 0.0132 }
const drv = driverFromTS(TS, air)
const Vb = TS.Vas / Math.SQRT2 // α = √2
const PORT_SECTION = { shape: 'round', diameter: 0.05 } as const
const port: PortGeometry = { ...PORT_SECTION, length: portLengthForTuning(TS.Fs, Vb, PORT_SECTION) }
const fb = portTuningFrequency(Vb, port)

/** 로컬 극값 인덱스 목록 */
function localExtrema(y: Float64Array, kind: 'max' | 'min'): number[] {
  const out: number[] = []
  const sgn = kind === 'max' ? 1 : -1
  for (let i = 1; i < y.length - 1; i++) if (sgn * (y[i] - y[i - 1]) > 0 && sgn * (y[i] - y[i + 1]) > 0) out.push(i)
  return out
}

describe('포트 기하', () => {
  it('fb = Helmholtz (c/2π)·√(n·Sp / (Vb·(L + (0.6133 + 0.8488)·a)))', () => {
    const p: PortGeometry = { shape: 'round', diameter: 0.07, length: 0.15 }
    const a = 0.035
    const Leff = 0.15 + (0.6133 + 8 / (3 * Math.PI)) * a
    const ref = (air.c / (2 * Math.PI)) * Math.sqrt((Math.PI * a * a) / (0.03 * Leff))
    expect(portTuningFrequency(0.03, p) / ref).toBeCloseTo(1, 12)
  })

  it('사각 포트: 면적 등가 반경, 개수 병렬', () => {
    const p: PortGeometry = { shape: 'rect', width: 0.1, height: 0.02, length: 0.2, count: 2 }
    expect(portEquivalentRadius(p)).toBeCloseTo(Math.sqrt(0.002 / Math.PI), 15)
    const one = portAcousticMass({ ...p, count: 1 }, air)
    expect(portAcousticMass(p, air)).toBeCloseTo(one / 2, 12)
  })

  it('portLengthForTuning ∘ portTuningFrequency 왕복 (원형/사각, 끝단 두 가지)', () => {
    const sections = [
      { shape: 'round', diameter: 0.05 },
      { shape: 'rect', width: 0.12, height: 0.03, count: 2, innerEnd: 'flanged' },
    ] as const
    for (const s of sections) {
      const L = portLengthForTuning(33, 0.04, s)
      expect(L).toBeGreaterThan(0)
      expect(portTuningFrequency(0.04, { ...s, length: L })).toBeCloseTo(33, 9)
    }
  })
})

describe('벤트형', () => {
  it('B4 설정 확인: Qts ≈ 0.383, h = 1, α = √2', () => {
    const ts = thieleSmall(drv, air)
    expect(ts.Qts).toBeCloseTo(0.3827, 4)
    expect(fb / TS.Fs).toBeCloseTo(1, 10)
    expect(TS.Vas / Vb).toBeCloseTo(1.4142, 4)
  })

  it('임피던스 두 봉우리 사이 최소점 = fb (±2%)', () => {
    // 손실이 작을 때만 성립: 누설 RaL 이 있으면 박스망 반공진이 유한 저항이 되어,
    // h = fb/Fs ≠ 1 일 때 드라이버 리액턴스와 상쇄되는 점이 밀린다 (QL=7, h=0.75 → +3%, h=0.63 → +5%).
    // 그래서 QL=∞ 로 두 기하를, 대칭(h=1)인 B4 는 기본 QL=7 로도 확인.
    const rectPort: PortGeometry = {
      shape: 'rect',
      width: 0.08,
      height: 0.015,
      count: 2,
      length: portLengthForTuning(30, 0.025, { shape: 'rect', width: 0.08, height: 0.015, count: 2 }),
    }
    const cases = [
      { Vb, port, fb, QL: Infinity },
      { Vb, port, fb, QL: 7 },
      { Vb: 0.025, port: rectPort, fb: 30, QL: Infinity },
    ]
    for (const cs of cases) {
      const f = logFrequencies(8, 200, 400)
      const r = simulateVented({ driver: drv, Vb: cs.Vb, port: cs.port, QL: cs.QL }, f)
      const peaks = localExtrema(r.impedanceMag, 'max')
      expect(peaks.length).toBe(2)
      const mins = localExtrema(r.impedanceMag, 'min').filter((i) => i > peaks[0] && i < peaks[1])
      expect(mins.length).toBe(1)
      expect(Math.abs(f[mins[0]] / cs.fb - 1)).toBeLessThan(0.02)
    }
  })

  it('B4 (QL=∞): SPL = Small 4차 하이패스 해석해 + 관 압축성 보정 (10~200 Hz, ±0.08 dB), f3 = 해석해 (±0.5%)', () => {
    // Small (1973): G(s) = s⁴T0⁴ / (s⁴T0⁴ + a1·s³T0³ + a2·s²T0² + a3·sT0 + 1), T0 = 1/√(ωs·ωb)
    // 무손실(QL=∞) 이면 a1 = 1/(√h·Qt), a2 = (α+1+h²)/h, a3 = √h/Qt.
    // 포트가 전송선이라 관 공기 압축성 (V_tube/Vb = 3.1 %) 이 박스 부피에 w·V_tube 를 더한다 → 해석해도 그 유효 박스로:
    //   fb' = portLineTuningFrequency (−0.5 %), h = fb'/Fs, α = Vas/Vb' (Vb' = Vb·(fb/fb')²). 보정 없는 B4 계수와는 최대 0.19 dB 차.
    // 기준 레벨 = 질량 제어 영역 음압 ρ·Sd·Bl·Vg/(2π·r·Re·Mms) (closedBox 테스트와 같음).
    // 허용오차 근거: 남는 차이는 방사 저항(앞면 1개 + 포트, (ka)² 차수)과 방사 질량의 ka 의존성 (≈ 0.02 dB), 그리고
    // 극저역 점근 레벨은 관 압축성을 선형 가중 (평균 p/p_b ≈ 0.5) 으로, 공진은 제곱 가중 (w ≈ 0.32) 으로 받아 Vb' 하나로는
    // 둘 다 못 맞춤: (0.5 − 0.32)·V_tube/Vb ≈ 0.6 % → 실측 0.055 dB (fb 아래 평탄한 차). 그래서 0.08 dB.
    // 관 부피가 작은 설계의 집중 정수 ±0.05 dB 일치는 portPipe.test.ts 에서 따로 본다.
    const pMass = (air.rho * drv.Sd * drv.Bl * 2.83) / (2 * Math.PI * drv.Re * drv.Mms)
    const fbLine = portLineTuningFrequency(Vb, port, air)
    const h = fbLine / TS.Fs
    const alpha = (TS.Vas / Vb) * (fbLine / fb) ** 2
    const [a1, a2, a3] = [1 / (Math.sqrt(h) * QTS_B4), (alpha + 1 + h * h) / h, Math.sqrt(h) / QTS_B4]
    const g = (fHz: number): number => {
      const s = new Complex(0, fHz / Math.sqrt(TS.Fs * fbLine))
      const s2 = s.mul(s)
      const den = s2.mul(s2).add(s2.mul(s).scale(a1)).add(s2.scale(a2)).add(s.scale(a3)).add(1)
      return s2.mul(s2).div(den).abs()
    }
    const f = logFrequencies(10, 200, 24)
    const r = simulateVented({ driver: drv, Vb, port, QL: Infinity }, f)
    for (let i = 0; i < f.length; i++) {
      const ref = 20 * Math.log10((pMass * g(f[i])) / P_REF)
      expect(Math.abs(r.splDb[i] - ref)).toBeLessThan(0.08)
    }

    // −3 dB 점 (기준 레벨 대비), 촘촘한 격자에서 선형 보간
    const ff = logFrequencies(30, 55, 2000)
    const rr = simulateVented({ driver: drv, Vb, port, QL: Infinity }, ff)
    const target = 20 * Math.log10(pMass / P_REF) - 10 * Math.log10(2)
    const k = rr.splDb.findIndex((y) => y >= target)
    expect(k).toBeGreaterThan(0)
    const t = (target - rr.splDb[k - 1]) / (rr.splDb[k] - rr.splDb[k - 1])
    const f3 = ff[k - 1] + t * (ff[k] - ff[k - 1])
    // 보정 없는 B4 라면 f3 = Fs. 압축성 보정 해석해의 −3 dB 점 (|g| = 1/√2, 이분법) 과 비교 — 실측 Fs 대비 −0.7 %
    let lo = 30
    let hi = 55
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (g(mid) < Math.SQRT1_2) lo = mid
      else hi = mid
    }
    expect(Math.abs(f3 / lo - 1)).toBeLessThan(0.005)
    expect(Math.abs(f3 / TS.Fs - 1)).toBeLessThan(0.01)
  })

  it('진동판 편심은 fb 부근에서 국소 최소 (±2%)', () => {
    const f = logFrequencies(15, 120, 400)
    const r = simulateVented({ driver: drv, Vb, port }, f)
    const mins = localExtrema(r.excursionPeak, 'min')
    expect(mins.length).toBe(1)
    expect(Math.abs(f[mins[0]] / fb - 1)).toBeLessThan(0.02)
    // 국소 최소가 뚜렷한지: fb/1.25, fb·1.25 보다 2배 이상 작음 (QL=7 이라 0 이 되진 않음)
    const at = (x: number) => simulateVented({ driver: drv, Vb, port }, new Float64Array([x])).excursionPeak[0]
    expect(at(fb / 1.25) / r.excursionPeak[mins[0]]).toBeGreaterThan(2)
    expect(at(fb * 1.25) / r.excursionPeak[mins[0]]).toBeGreaterThan(2)
  })

  it('fb 훨씬 아래 (QL=∞): 기울기 = 24 dB/oct (20·log10 16 = 24.08, ±0.1)', () => {
    // 4차 하이패스: |G| ∝ ω⁴. B4 는 최대 평탄이라 2차 보정항이 0 → fb/10 근처에서도 오차 ~(f/fb)⁴.
    const f = new Float64Array([1, 2, 2, 4])
    const r = simulateVented({ driver: drv, Vb, port, QL: Infinity }, f)
    expect(Math.abs(r.splDb[1] - r.splDb[0] - 24.08)).toBeLessThan(0.1)
    expect(Math.abs(r.splDb[3] - r.splDb[2] - 24.08)).toBeLessThan(0.1)
  })

  it('누설이 있으면 (QL=7) 극저역 기울기 → 18 dB/oct (박스 대신 RaL 이 순 체적속도를 결정)', () => {
    // U_total = −p_b·(jωCab + 1/RaL), 1/(ωCab·RaL) = (fb/f)/QL ≫ 1 이면 U_total ∝ ω² → p ∝ ω³.
    const f = new Float64Array([0.1, 0.2])
    const r = simulateVented({ driver: drv, Vb, port, QL: 7 }, f)
    expect(Math.abs(r.splDb[1] - r.splDb[0] - 20 * Math.log10(8))).toBeLessThan(0.1)
  })

  it('포트 체적속도: 저역에서 U_port / U_cone = 1/(1 − (f/fb)²) (QL=∞, 상대 1e-3)', () => {
    // 박스 노드 KCL: U_cone = U_port + jωCab·p_b, p_b = jωMap·U_port → U_port = U_cone / (1 − ω²·Map·Cab).
    // 남는 차이는 포트 방사 저항(ka² 차수)과 ka 의존 질량뿐.
    const f = new Float64Array([1, 2, 4])
    const r = simulateVented({ driver: drv, Vb, port, QL: Infinity }, f)
    const Sp = (Math.PI * port.diameter * port.diameter) / 4
    for (let i = 0; i < f.length; i++) {
      const w = 2 * Math.PI * f[i]
      const uPort = r.portVelocityPeak[i] * Sp // peak 체적속도
      const uCone = w * r.excursionPeak[i] * drv.Sd
      expect(uPort / uCone / (1 / (1 - (f[i] / fb) ** 2))).toBeCloseTo(1, 3)
    }
  })
})
