import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from './air'
import { driverFromTS } from './driver'
import {
  pistonRadiationImpedance,
  rectPistonAirMassAcoustic,
  rectPistonEndCorrection,
  rectPistonRadiationImpedance,
} from './radiation'
import { logFrequencies } from './sweep'
import {
  airViscosity,
  PORT_END_CORRECTION,
  portEndCorrection,
  portEquivalentRadius,
  portInnerEndCorrection,
  portLengthForTuning,
  portOuterEndCorrection,
  portRadiationImpedance,
  portTuningFrequency,
  portWallImpedance,
  simulateVented,
  type PortCrossSection,
  type PortGeometry,
} from './systems/vented'

/**
 * 독립 검산: I = 4∫₀ʰ (h−y)·g(y) dy,  g(y) = ∫₀ʷ (w−x)/√(x²+y²) dx = w·asinh(w/y) − (√(w²+y²) − y)
 * (x 적분은 해석적으로, y 는 로그 특이점이라 중점 규칙 + 촘촘한 격자). Δ = I/(2πwh).
 */
function endCorrectionByQuadrature(w: number, h: number, n = 200000): number {
  const dy = h / n
  let s = 0
  for (let i = 0; i < n; i++) {
    const y = (i + 0.5) * dy
    s += (h - y) * (w * Math.asinh(w / y) - (Math.hypot(w, y) - y))
  }
  return (4 * s * dy) / (2 * Math.PI * w * h)
}

/** 면적 S 고정, 종횡비 r = w/h 인 사각 단면 */
const rect = (r: number, S: number, extra: Partial<PortCrossSection> = {}): PortCrossSection =>
  ({ shape: 'rect', width: Math.sqrt(S * r), height: Math.sqrt(S / r), ...extra }) as PortCrossSection

describe('사각 피스톤 끝단 보정 (무한 배플, 저주파)', () => {
  it('닫힌식 = 반해석 수치 적분 (1:1, 4:1, 20:1, 상대 1e-5)', () => {
    // 중점 규칙은 y=0 로그 특이점 첫 칸에서 ~(dy/h)·ln 오차, n = 2e5 에서 실측 2e-6
    for (const r of [1, 4, 20]) {
      const w = Math.sqrt(r) * 0.03
      const h = 0.03 / Math.sqrt(r)
      expect(Math.abs(rectPistonEndCorrection(w, h) / endCorrectionByQuadrature(w, h) - 1)).toBeLessThan(1e-5)
    }
  })

  it('정사각 단위변: 4ln(1+√2) − (4/3)(√2−1) 을 2π 로 나눈 값, 면적 등가 원 대비 −1.2% (±2%)', () => {
    const exact = (4 * Math.log(1 + Math.SQRT2) - (4 / 3) * (Math.SQRT2 - 1)) / (2 * Math.PI)
    expect(rectPistonEndCorrection(1, 1)).toBeCloseTo(exact, 12)
    // 등가 원 8a/(3π), a = 1/√π. 정사각은 원과 모양이 가까워 퍼텐셜 차가 작다 (실측 0.988)
    const eq = (8 / (3 * Math.PI)) / Math.sqrt(Math.PI)
    expect(Math.abs(rectPistonEndCorrection(1, 1) / eq - 1)).toBeLessThan(0.02)
  })

  it('면적 고정 시 종횡비가 커질수록 단조 감소, 슬롯 극한 (h/π)(ln(2w/h) + 1/2) 에 수렴', () => {
    const S = 0.002
    let prev = Infinity
    for (let r = 1; r <= 200; r *= 1.25) {
      const p = rect(r, S)
      if (p.shape !== 'rect') throw new Error()
      const d = portOuterEndCorrection(p)
      expect(d).toBeLessThan(prev)
      prev = d
    }
    // 극한식 오차는 O((h/w)²·ln) → 20:1 에서 0.4%, 100:1 에서 0.05%
    const err = (r: number) => {
      const p = rect(r, S)
      if (p.shape !== 'rect') throw new Error()
      const lim = (p.height / Math.PI) * (Math.log((2 * p.width) / p.height) + 0.5)
      return Math.abs(portOuterEndCorrection(p) / lim - 1)
    }
    expect(err(20)).toBeLessThan(0.005)
    expect(err(100)).toBeLessThan(0.001)
    expect(err(100)).toBeLessThan(err(20))
  })

  it('사각 안쪽 끝: flanged = 바깥과 같음, free = 원형 비 0.6133/0.8488', () => {
    const p = rect(8, 0.003)
    const out = portOuterEndCorrection(p)
    expect(portInnerEndCorrection({ ...p, innerEnd: 'flanged' })).toBe(out)
    expect(portInnerEndCorrection(p) / out).toBeCloseTo(PORT_END_CORRECTION.free / PORT_END_CORRECTION.flanged, 14)
    expect(portEndCorrection(p)).toBeCloseTo(portInnerEndCorrection(p) + out, 15)
  })
})

describe('사각 피스톤 방사 임피던스', () => {
  const w = 0.15
  const h = 0.012
  const z = rectPistonRadiationImpedance(w, h, air)

  it('저주파: 저항 = ρω²/(2πc) (모양 무관), 질량 = ρΔ/S (상대 1e-4 @ 5 Hz)', () => {
    // 다음 차수 보정은 (k·a_e)² ≈ 1e-5 수준
    const om = 2 * Math.PI * 5
    const zz = z(om)
    expect(zz.re / ((air.rho * om * om) / (2 * Math.PI * air.c))).toBeCloseTo(1, 4)
    expect(zz.im / om / rectPistonAirMassAcoustic(w, h, air)).toBeCloseTo(1, 4)
  })

  it('고주파: R → ρc/S, X → 0 (k·a_e = 200 에서 1%)', () => {
    const S = w * h
    const om = (200 * air.c) / Math.sqrt(S / Math.PI)
    const zz = z(om)
    expect(Math.abs(zz.re / ((air.rho * air.c) / S) - 1)).toBeLessThan(0.01)
    expect(Math.abs(zz.im) / ((air.rho * air.c) / S)).toBeLessThan(0.01)
  })
})

describe('원형 포트 불변 (비트 단위)', () => {
  const sections: PortCrossSection[] = [
    { shape: 'round', diameter: 0.05 },
    { shape: 'round', diameter: 0.0713, innerEnd: 'flanged', count: 3 },
  ]
  it('끝단 보정 = (k + 8/(3π))·a, 방사 = pistonRadiationImpedance(a)', () => {
    for (const p of sections) {
      if (p.shape !== 'round') throw new Error()
      const a = p.diameter / 2
      expect(portEndCorrection(p)).toBe((PORT_END_CORRECTION[p.innerEnd ?? 'free'] + PORT_END_CORRECTION.flanged) * a)
      expect(portInnerEndCorrection(p)).toBe(PORT_END_CORRECTION[p.innerEnd ?? 'free'] * a)
      const z1 = portRadiationImpedance(p, air)
      const z2 = pistonRadiationImpedance(portEquivalentRadius(p), air)
      for (const f of [1, 30, 300, 3000, 30000]) {
        expect(z1(2 * Math.PI * f).re).toBe(z2(2 * Math.PI * f).re)
        expect(z1(2 * Math.PI * f).im).toBe(z2(2 * Math.PI * f).im)
      }
    }
  })
})

describe('슬롯 튜닝', () => {
  const slot = { shape: 'rect', width: 0.15, height: 0.015 } as const

  it('portLengthForTuning ↔ portTuningFrequency 왕복 (1:1, 4:1, 10:1, 20:1, 끝 두 가지)', () => {
    for (const r of [1, 4, 10, 20]) {
      for (const innerEnd of ['free', 'flanged'] as const) {
        const s = rect(r, 0.0025, { innerEnd })
        const L = portLengthForTuning(35, 0.05, s)
        expect(L).toBeGreaterThan(0)
        expect(portTuningFrequency(0.05, { ...s, length: L } as PortGeometry)).toBeCloseTo(35, 9)
      }
    }
  })

  it('같은 슬롯·길이에서 면적 등가 원보다 끝단 보정이 작아 튜닝이 올라감', () => {
    const p: PortGeometry = { ...slot, length: 0.2 }
    const aeq = portEquivalentRadius(p)
    const old = (PORT_END_CORRECTION.free + PORT_END_CORRECTION.flanged) * aeq
    expect(portEndCorrection(p)).toBeLessThan(old)
    const Leff = p.length + portEndCorrection(p)
    const ref = (air.c / (2 * Math.PI)) * Math.sqrt((0.15 * 0.015) / (0.04 * Leff))
    expect(portTuningFrequency(0.04, p) / ref).toBeCloseTo(1, 12)
  })

  it('simulateVented 슬롯: 임피던스 두 봉우리 사이 최소점 = fb (±2%, QL=∞)', () => {
    // vented.test 와 같은 근거: 손실이 작으면 박스-포트 반공진 = fb
    const drv = driverFromTS({ name: 't', Re: 5.6, Fs: 40, Qms: 8, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }, air)
    const L = portLengthForTuning(32, 0.03, slot)
    const f = logFrequencies(8, 200, 400)
    const r = simulateVented({ driver: drv, Vb: 0.03, port: { ...slot, length: L }, QL: Infinity }, f)
    const y = r.impedanceMag
    const peaks: number[] = []
    for (let i = 1; i < y.length - 1; i++) if (y[i] > y[i - 1] && y[i] > y[i + 1]) peaks.push(i)
    expect(peaks.length).toBe(2)
    let im = peaks[0]
    for (let i = peaks[0]; i <= peaks[1]; i++) if (y[i] < y[im]) im = i
    expect(Math.abs(f[im] / 32 - 1)).toBeLessThan(0.02)
  })
})

describe('포트 벽 점성 경계층 손실', () => {
  it('μ(20 °C) = 1.81e-5 Pa·s (문헌 1.81~1.82e-5, ±1%)', () => {
    expect(Math.abs(airViscosity(air) / 1.814e-5 - 1)).toBeLessThan(0.01)
  })

  it('원형: R = (2L/(πa³))·√(ωρμ/2) (Kinsler 넓은 관), X = R', () => {
    const a = 0.025
    const L = 0.18
    const z = portWallImpedance({ shape: 'round', diameter: 2 * a, length: L }, air)
    const om = 2 * Math.PI * 40
    const ref = ((2 * L) / (Math.PI * a ** 3)) * Math.sqrt((om * air.rho * airViscosity(air)) / 2)
    expect(z(om).re / ref).toBeCloseTo(1, 12)
    expect(z(om).im).toBe(z(om).re)
  })

  it('같은 면적이면 둘레에 비례: 10:1 슬롯 / 정사각 = 11/(2√10) ≈ 1.74', () => {
    const S = 0.0025
    const sq = portWallImpedance({ ...rect(1, S), length: 0.2 } as PortGeometry, air)
    const sl = portWallImpedance({ ...rect(10, S), length: 0.2 } as PortGeometry, air)
    expect(sl(100).re / sq(100).re).toBeCloseTo(11 / (2 * Math.sqrt(10)), 12)
  })

  it('wallLoss 켜면 fb 에서 임피던스 최소가 올라감 (포트 Q 하강), 끄면 기존과 동일', () => {
    const drv = driverFromTS({ name: 't', Re: 5.6, Fs: 40, Qms: 8, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }, air)
    const slot = { shape: 'rect', width: 0.15, height: 0.01 } as const
    const port = { ...slot, length: portLengthForTuning(32, 0.03, slot) }
    const f = logFrequencies(20, 50, 200)
    const base = { driver: drv, Vb: 0.03, port, QL: Infinity }
    const a = simulateVented(base, f)
    const b = simulateVented({ ...base, wallLoss: false }, f)
    const c = simulateVented({ ...base, wallLoss: true }, f)
    expect(Array.from(b.impedanceMag)).toEqual(Array.from(a.impedanceMag))
    expect(Math.min(...c.impedanceMag)).toBeGreaterThan(Math.min(...a.impedanceMag))
  })
})
