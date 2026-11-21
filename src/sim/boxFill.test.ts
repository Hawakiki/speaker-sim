import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from './air'
import { filledBoxCompliance, filledBoxImpedance, fillRelaxationTime, type BoxFill } from './boxFill'
import { driverFromTS, thieleSmall } from './driver'
import { logFrequencies } from './sweep'
import { simulateClosedBox } from './systems/closedBox'

const Vb = 0.01
const C0 = Vb / (air.rho * air.c * air.c)
const poly: BoxFill = { material: 'polyester', packingDensity: 10, fraction: 1 }

function peakOf(f: Float64Array, y: Float64Array): { f: number; y: number } {
  let k = 0
  for (let i = 1; i < y.length; i++) if (y[i] > y[k]) k = i
  return { f: f[k], y: y[k] }
}

describe('흡음재 복소 컴플라이언스', () => {
  it('흡음재 없음 = 단열 Vb/ρc²', () => {
    const z = filledBoxImpedance(Vb, undefined, air)(2 * Math.PI * 50)
    expect(Math.abs(z.re)).toBe(0)
    expect(-z.im * 2 * Math.PI * 50 * C0).toBeCloseTo(1, 12)
    expect(filledBoxCompliance(Vb, { ...poly, fraction: 0 }, air)(100).re).toBeCloseTo(C0, 20)
  })

  it('저주파 극한 C0·(1 + (γ−1)φ), 고주파 극한 C0', () => {
    const half = filledBoxCompliance(Vb, { ...poly, fraction: 0.5 }, air)
    expect(half(1e-6).re / C0).toBeCloseTo(1 + 0.4 * 0.5, 9)
    expect(half(1e9).re / C0).toBeCloseTo(1, 6)
    // 완전 충전 저주파 = 등온 V/P0
    expect(filledBoxCompliance(Vb, poly, air)(1e-6).re).toBeCloseTo(Vb / air.P0, 15)
  })

  it('손실각 최대 위치 ωτ = √(1+a)  (tanδ = aωτ / (1 + a + ω²τ²))', () => {
    const tau = fillRelaxationTime(poly, air)
    const a = (air.gamma - 1) * poly.fraction
    const C = filledBoxCompliance(Vb, poly, air)
    let bestX = 0
    let best = -1
    for (let x = 0.2; x < 5; x += 0.001) {
      const c = C(x / tau)
      const tanD = -c.im / c.re
      if (tanD > best) {
        best = tanD
        bestX = x
      }
    }
    expect(bestX).toBeCloseTo(Math.sqrt(1 + a), 2)
  })

  it('수동 소자: 전 대역 Re{Z} ≥ 0', () => {
    const Z = filledBoxImpedance(Vb, poly, air)
    for (const f of logFrequencies(1, 40000, 12)) expect(Z(2 * Math.PI * f).re).toBeGreaterThanOrEqual(0)
  })

  it('폴리에스터 10 kg/m³ 전이 주파수가 수십 Hz ~ 수 kHz 사이', () => {
    const fc = 1 / (2 * Math.PI * fillRelaxationTime(poly, air))
    expect(fc).toBeGreaterThan(50)
    expect(fc).toBeLessThan(5000)
  })
})

describe('흡음재를 넣은 밀폐형', () => {
  const TS = { Re: 5.6, Fs: 40, Qms: 4, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }
  const drv = driverFromTS(TS, air)
  const f = logFrequencies(40, 100, 400)

  it('충전하면 fc 와 임피던스 피크가 내려간다', () => {
    const empty = peakOf(f, simulateClosedBox({ driver: drv, Vb }, f).impedanceMag)
    const filled = peakOf(f, simulateClosedBox({ driver: drv, Vb, fill: poly }, f).impedanceMag)
    expect(filled.f).toBeLessThan(empty.f)
    expect(filled.y).toBeLessThan(empty.y)
  })

  it('가는 섬유 완전 충전 (거의 등온) → fc = Fs·√(1 + Vas/(γ·Vb))', () => {
    const glass: BoxFill = { material: 'fiberglass', packingDensity: 50, fraction: 1 }
    const fc = thieleSmall(drv, air).Fs * Math.sqrt(1 + TS.Vas / (air.gamma * Vb))
    const pk = peakOf(f, simulateClosedBox({ driver: drv, Vb, fill: glass }, f).impedanceMag)
    expect(pk.f / fc).toBeCloseTo(1, 2)
  })
})
