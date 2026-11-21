import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from './air'
import { Complex } from './complex'
import { coneRadius, driverFromTS } from './driver'
import { Circuit, GND } from './mna'
import { pistonAirMassAcoustic, pistonRadiationImpedance } from './radiation'
import { logFrequencies } from './sweep'
import { addDriver } from './systems/driverCircuit'
import { addAmplifier, computeResponse, DEFAULT_DRIVE } from './systems/response'
import {
  addBoxAir,
  boxCompliance,
  buildVented,
  portArea,
  portInnerEndCorrection,
  portLengthForTuning,
  portLineTuningFrequency,
  portPipeFrequency,
  portRadiationImpedance,
  portTubeAbcd,
  portTuningFrequency,
  portWallImpedance,
  simulateVented,
  type PortGeometry,
} from './systems/vented'

const drv = driverFromTS({ name: 't', Re: 5.6, Fs: 40, Qms: 8, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }, air)

/** 전송선 도입 전 buildVented 와 같은 집중 정수 회로 (관 = 질량 ρ(L + Δin)/S, 무손실, n = 1) */
function lumpedVented(Vb: number, port: PortGeometry) {
  const c = new Circuit()
  const source = addAmplifier(c, DEFAULT_DRIVE)
  const { coneVelocity } = addDriver(c, drv, air, { elecPlus: 'spk+', front: 'front', rear: 'rear' }, 'drv')
  const a = coneRadius(drv)
  const front = c.impedance('front', GND, pistonRadiationImpedance(a, air), 'Zrad.front')
  c.inductor('rear', 'box', pistonAirMassAcoustic(a, air), 'Mab')
  const Cab = boxCompliance(Vb, air)
  addBoxAir(c, 'box', Cab, 2 * Math.PI * portTuningFrequency(Vb, port, air), Infinity, Infinity, 'box')
  c.inductor('box', 'mouth', (air.rho * (port.length + portInnerEndCorrection(port))) / portArea(port))
  const zrad = portRadiationImpedance(port, air)
  const pb = c.impedance('mouth', GND, zrad)
  return { circuit: c, probes: { source, terminal: 'spk+', coneVelocity, radiators: [{ branch: front, label: 'f' }, { branch: pb, label: 'p' }] } }
}

/** |Z| 의 fb 부근 국소 최소 주파수 (촘촘한 격자) */
function impedanceMin(z: Float64Array, f: Float64Array): number {
  let im = -1
  for (let i = 1; i < f.length - 1; i++) if (z[i] < z[i - 1] && z[i] < z[i + 1] && (im < 0 || z[i] < z[im])) im = i
  return f[im]
}

/** 박스 압력 → 포트 입구 체적속도 전달 |U_mouth / p_box| 의 봉우리 (주파수, Q = f / −3 dB 대역폭, 높이) */
function pipePeaks(Vb: number, port: PortGeometry, wallLoss: boolean) {
  const { circuit, port: mouth } = buildVented({ driver: drv, Vb, port, QL: Infinity, wallLoss }, air)
  const f1 = portPipeFrequency(port, air)
  const f = logFrequencies(0.5 * f1, 2.6 * f1, 1600)
  const y = Array.from(f, (x) => {
    const s = circuit.solve(2 * Math.PI * x)
    return s.current(mouth).abs() / s.voltage('box').abs()
  })
  const out: { f: number; Q: number; h: number }[] = []
  for (let i = 1; i < f.length - 1; i++) {
    if (!(y[i] > y[i - 1] && y[i] > y[i + 1])) continue
    let lo = i
    while (lo > 0 && y[lo] > y[i] / Math.SQRT2) lo--
    let hi = i
    while (hi < f.length - 1 && y[hi] > y[i] / Math.SQRT2) hi++
    out.push({ f: f[i], Q: f[i] / (f[hi] - f[lo]), h: y[i] })
  }
  return { f1, peaks: out }
}

const ROUND = { shape: 'round', diameter: 0.05 } as const
const SLOT = { shape: 'rect', width: 0.15, height: 0.012 } as const

describe('전송선 포트: 저주파 극한', () => {
  it('관 부피가 작으면 (V_tube/Vb 0.35 %) 기존 집중 정수와 같음: fb·3 아래 SPL ±0.05 dB, |Z| 최소 ±0.5 %', () => {
    // 남는 차이는 관 공기 압축성 ≈ V_tube/(6Vb) = 0.06 % 와 (kL)²/6 (3fb 에서 1e-3) 뿐
    const Vb = 0.01414
    const port: PortGeometry = { shape: 'round', diameter: 0.03, length: portLengthForTuning(40, Vb, { shape: 'round', diameter: 0.03 }) }
    expect((portArea(port) * port.length) / Vb).toBeLessThan(0.004)
    const f = logFrequencies(10, 120, 48)
    const line = simulateVented({ driver: drv, Vb, port, QL: Infinity }, f)
    const { circuit, probes } = lumpedVented(Vb, port)
    const ref = computeResponse(circuit, probes, f, air, DEFAULT_DRIVE)
    for (let i = 0; i < f.length; i++) expect(Math.abs(line.splDb[i] - ref.splDb[i])).toBeLessThan(0.05)
    const ff = logFrequencies(30, 55, 3000)
    const zl = simulateVented({ driver: drv, Vb, port, QL: Infinity }, ff).impedanceMag
    const zr = computeResponse(circuit, probes, ff, air, DEFAULT_DRIVE).impedanceMag
    expect(Math.abs(impedanceMin(zl, ff) / impedanceMin(zr, ff) - 1)).toBeLessThan(0.005)
    expect(Math.abs(impedanceMin(zl, ff) / 40 - 1)).toBeLessThan(0.005)
  })

  it('관 공기 압축성: |Z| 최소 = portLineTuningFrequency (±0.1 %), 이동 ≈ −V_tube/(6Vb)', () => {
    // 긴 목 Helmholtz (kL·tan kL = SL/V) 의 1차 보정. ±0.1 % = 집중 회로 자체의 |Z| 최소 − fb 차 (≤ 0.03 %) + 2차 항
    const cases = [
      { Vb: 0.01414, d: 0.05, fb: 40 },
      { Vb: 0.03, d: 0.1, fb: 35 }, // V_tube/Vb 15 % (긴 굵은 포트) → −2.3 %
      { Vb: 0.05, d: 0.075, fb: 30 },
      { Vb: 0.02, d: 0.05, fb: 50 },
    ]
    for (const cs of cases) {
      const sec = { shape: 'round', diameter: cs.d } as const
      const port: PortGeometry = { ...sec, length: portLengthForTuning(cs.fb, cs.Vb, sec) }
      const f = logFrequencies(cs.fb * 0.85, cs.fb * 1.1, 4000)
      const fm = impedanceMin(simulateVented({ driver: drv, Vb: cs.Vb, port, QL: Infinity }, f).impedanceMag, f)
      expect(Math.abs(fm / portLineTuningFrequency(cs.Vb, port, air) - 1)).toBeLessThan(0.001)
      // 보정식 자체는 간단식 −V_t/(6Vb) 와 ±15 % 안 (끝단 보정이 압력 가중을 조금 줄여 w ≈ 0.32 < 1/3)
      const simple = -(portArea(port) * port.length) / (6 * cs.Vb)
      expect(Math.abs((portLineTuningFrequency(cs.Vb, port, air) / cs.fb - 1) / simple - 1)).toBeLessThan(0.15)
      expect(fm).toBeLessThan(cs.fb)
    }
  })

  it('wallLoss 관: 저주파 직렬 B = jωρ(L + Δin)/S + portWallImpedance (J 의 집중 벽 손실, ±0.2 %)', () => {
    // 분포 선의 B = z·L·shc(γL) ≈ z·L·(1 + (γL)²/6): 20 Hz, L 0.25 m 에서 (kL)²/6 ≈ 1.4e-3
    const port: PortGeometry = { ...SLOT, length: 0.25 }
    const w = 2 * Math.PI * 20
    const B = portTubeAbcd(port, air, { wallLoss: true })(w).B
    const ref = new Complex(0, (w * air.rho * (port.length + portInnerEndCorrection(port))) / portArea(port)).add(
      portWallImpedance(port, air)(w),
    )
    expect(B.sub(ref).abs() / ref.abs()).toBeLessThan(0.002)
    // 저항만 보면 1 %: shc 의 허수부 (손실 × (kL)²/3) 가 큰 질량 리액턴스와 곱해져 실수부에 더해짐 (실측 +0.4 %)
    expect(Math.abs(B.re / ref.re - 1)).toBeLessThan(0.01)
  })
})

describe('전송선 포트: 관 공명', () => {
  for (const [name, sec] of [['원형', ROUND], ['슬롯', SLOT]] as const) {
    it(`${name}: |U_입구/p_박스| 첫 봉우리 = c/(2·Leff) (±3 %), 둘째 ≈ 2f1 (±5 %)`, () => {
      // Leff = L + Δin + Δout (저주파 끝단 보정). 실제 봉우리는 조금 위 (원형 +1.4 %, 슬롯 +0.6 %):
      // 바깥 방사 리액턴스 X₁(2ka) 가 ka 따라 선형보다 덜 늘어 유효 Δout 이 짧아지고, 안쪽 끝단을 집중 질량으로 둔 것
      // (jZ0·kΔ < 선 연장 jZ0·tan kΔ) 도 같은 방향. 둘째·셋째 모드는 ka 가 더 커서 더 위로 (원형 2f1 의 +4 %).
      const Vb = 0.03
      const port: PortGeometry = { ...sec, length: portLengthForTuning(35, Vb, sec) }
      const { f1, peaks } = pipePeaks(Vb, port, false)
      expect(peaks.length).toBeGreaterThanOrEqual(2)
      expect(Math.abs(peaks[0].f / f1 - 1)).toBeLessThan(0.03)
      expect(peaks[0].f).toBeGreaterThan(f1)
      expect(Math.abs(peaks[1].f / (2 * f1) - 1)).toBeLessThan(0.05)
      // 응답 배열: 포트 SPL 과 포트 속도도 같은 곳에서 국소 최대, 우퍼 앞면보다는 한참 아래 (박스가 중역 압력을 거의 안 만듦)
      const f = logFrequencies(0.8 * f1, 1.2 * f1, 400)
      const r = simulateVented({ driver: drv, Vb, port }, f)
      const argmax = (y: Float64Array) => y.reduce((m, v, i) => (v > y[m] ? i : m), 0)
      expect(Math.abs(f[argmax(r.portSplDb)] / peaks[0].f - 1)).toBeLessThan(0.005)
      expect(Math.abs(f[argmax(r.portVelocityPeak)] / peaks[0].f - 1)).toBeLessThan(0.005)
      const k = argmax(r.portSplDb)
      expect(r.portSplDb[k]).toBeGreaterThan(r.portSplDb[0] + 10)
      expect(r.portSplDb[k]).toBeLessThan(r.frontSplDb[k])
    })

    it(`${name}: 벽 손실이 있으면 공명 Q·높이 감소, 주파수는 거의 그대로`, () => {
      const Vb = 0.03
      const port: PortGeometry = { ...sec, length: portLengthForTuning(35, Vb, sec) }
      const a = pipePeaks(Vb, port, false).peaks[0]
      const b = pipePeaks(Vb, port, true).peaks[0]
      expect(b.Q).toBeLessThan(a.Q)
      expect(b.h).toBeLessThan(a.h)
      expect(Math.abs(b.f / a.f - 1)).toBeLessThan(0.01)
    })
  }

  it('챔버↔챔버 관 (안쪽 끝단 양쪽): 양 끝 압력 0 일 때 공명 (B = 0) = c/(2·(L + 2Δin)) (±1 %)', () => {
    // 양 끝 단락 → I2 = V1/B, B = 0 이 반파장 공명. 집중 질량 끝단 vs 선 연장 차이는 (kΔ)³ → 0.1 % 수준
    const port: PortGeometry = { ...ROUND, length: 0.2 }
    const ref = air.c / (2 * (port.length + 2 * portInnerEndCorrection(port)))
    const t = portTubeAbcd(port, air, { innerEnds: 2 })
    let lo = 0.7 * ref
    let hi = 1.3 * ref
    const sign = (f: number) => Math.sign(t(2 * Math.PI * f).B.im)
    expect(sign(lo)).toBe(1)
    expect(sign(hi)).toBe(-1)
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (sign(mid) > 0) lo = mid
      else hi = mid
    }
    expect(Math.abs(lo / ref - 1)).toBeLessThan(0.01)
  })
})
