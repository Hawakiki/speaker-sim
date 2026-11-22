import { describe, expect, it } from 'vitest'
import { P_REF, STANDARD_AIR as air } from './air'
import { Complex } from './complex'
import { driverFromTS, movingMassWithoutAir, thieleSmall, coneRadius, type TSParams } from './driver'
import { Circuit, GND } from './mna'
import { pistonAirMassMechanical, pistonRadiationImpedance } from './radiation'
import { logFrequencies } from './sweep'
import { simulateClosedBox } from './systems/closedBox'
import { addDriver } from './systems/driverCircuit'

/** 가상의 6.5" 우퍼 (Le = 0 → 해석해와 직접 비교) */
const TS: TSParams = { name: 'test65', Re: 5.6, Fs: 40, Qms: 4, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }
const drv = driverFromTS(TS, air)
const ts = thieleSmall(drv, air)

function peakOf(f: Float64Array, y: Float64Array): { f: number; y: number } {
  let k = 0
  for (let i = 1; i < y.length; i++) if (y[i] > y[k]) k = i
  return { f: f[k], y: y[k] }
}

describe('T/S 파라미터', () => {
  it('왕복 변환', () => {
    expect(ts.Fs).toBeCloseTo(TS.Fs, 10)
    expect(ts.Qms).toBeCloseTo(TS.Qms, 10)
    expect(ts.Qes).toBeCloseTo(TS.Qes, 10)
    expect(ts.Vas).toBeCloseTo(TS.Vas, 12)
    expect(ts.Qts).toBeCloseTo((4 * 0.45) / 4.45, 12)
  })

  it('Mmd = Mms − 양면 공기 질량', () => {
    const air2 = 2 * pistonAirMassMechanical(coneRadius(drv), air)
    expect(movingMassWithoutAir(drv, air) + air2).toBeCloseTo(drv.Mms, 15)
  })

  it('감도 공식 = 질량 제어 영역 음압 ρ·Sd·Bl·Vg/(2π·r·Re·Mms)', () => {
    const p = (air.rho * drv.Sd * drv.Bl * 2.83) / (2 * Math.PI * drv.Re * drv.Mms)
    expect(ts.sensitivity2V83).toBeCloseTo(20 * Math.log10(p / P_REF), 6)
  })
})

describe('무한 배플', () => {
  it('임피던스 피크: Fs 에서 Re·(1 + Qms/Qes)', () => {
    const f = logFrequencies(25, 65, 400)
    const r = simulateClosedBox({ driver: drv, Vb: null }, f)
    const pk = peakOf(f, r.impedanceMag)
    expect(pk.f / TS.Fs).toBeCloseTo(1, 2)
    expect(pk.y / (TS.Re * (1 + TS.Qms / TS.Qes))).toBeCloseTo(1, 2)
  })
})

describe('밀폐형', () => {
  const Vb = 0.01 // α = 2
  const alpha = TS.Vas / Vb
  const fc = TS.Fs * Math.sqrt(1 + alpha)
  const Qtc = ts.Qts * Math.sqrt(1 + alpha)

  it('임피던스 피크 = fc = Fs·√(1+α)', () => {
    const f = logFrequencies(50, 90, 400)
    const r = simulateClosedBox({ driver: drv, Vb }, f)
    expect(peakOf(f, r.impedanceMag).f / fc).toBeCloseTo(1, 2)
  })

  it('SPL = 2차 하이패스 해석해 (10 ~ 200 Hz, ±0.1 dB)', () => {
    const f = logFrequencies(10, 200, 24)
    const r = simulateClosedBox({ driver: drv, Vb }, f)
    const pMass = (air.rho * drv.Sd * drv.Bl * 2.83) / (2 * Math.PI * drv.Re * drv.Mms)
    for (let i = 0; i < f.length; i++) {
      const s = new Complex(0, f[i] / fc)
      const s2 = s.mul(s)
      const h = s2.div(s2.add(s.scale(1 / Qtc)).add(1))
      const ref = 20 * Math.log10((pMass * h.abs()) / P_REF)
      expect(Math.abs(r.splDb[i] - ref)).toBeLessThan(0.1)
    }
  })

  it('편심 = 해석해 x = (Bl·Vg/Re) / |Mms·s² + (Rms + Bl²/Re)·s + 1/Cmt|', () => {
    const f = new Float64Array([10, 30, 70, 150])
    const r = simulateClosedBox({ driver: drv, Vb }, f)
    const Cmt = drv.Cms / (1 + alpha)
    for (let i = 0; i < f.length; i++) {
      const w = 2 * Math.PI * f[i]
      const s = new Complex(0, w)
      const den = s
        .mul(s)
        .scale(drv.Mms)
        .add(s.scale(drv.Rms + (drv.Bl * drv.Bl) / drv.Re))
        .add(1 / Cmt)
      const x = (Math.SQRT2 * ((drv.Bl * 2.83) / drv.Re)) / den.abs()
      expect(r.excursionPeak[i] / x).toBeCloseTo(1, 2)
    }
  })

  it('Le 가 있으면 고역 임피던스 ≈ |Re + jωLe|', () => {
    const withLe = driverFromTS({ ...TS, Le: 0.5e-3 }, air)
    const f = new Float64Array([10000])
    const r = simulateClosedBox({ driver: withLe, Vb }, f)
    const zc = Math.hypot(TS.Re, 2 * Math.PI * 10000 * 0.5e-3)
    expect(r.impedanceMag[0] / zc).toBeCloseTo(1, 2)
  })
})

describe('드라이버 − 단자 노드', () => {
  it('+/− 를 바꿔 배선하면 음압 위상이 180° 뒤집히고 크기는 같다', () => {
    const w = 2 * Math.PI * 200
    const run = (plus: string, minus: string) => {
      const c = new Circuit()
      c.voltageSource('amp', GND, 1)
      const a = coneRadius(drv)
      addDriver(c, drv, air, { elecPlus: plus, elecMinus: minus, front: 'f', rear: 'r' }, 'd')
      const front = c.impedance('f', GND, pistonRadiationImpedance(a, air))
      c.impedance('r', GND, pistonRadiationImpedance(a, air))
      return c.solve(w).current(front)
    }
    const normal = run('amp', GND)
    const flipped = run(GND, 'amp')
    expect(flipped.abs() / normal.abs()).toBeCloseTo(1, 12)
    expect(flipped.add(normal).abs() / normal.abs()).toBeLessThan(1e-12)
  })
})
