import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { sourceImpedance } from '../sim/cable'
import { Complex } from '../sim/complex'
import { driverFromTS } from '../sim/driver'
import { simulateClosedBox } from '../sim/systems/closedBox'
import { simulatePassiveRadiator } from '../sim/systems/passiveRadiator'
import { simulateVented } from '../sim/systems/vented'
import {
  CABLE_FREQS,
  FREQS,
  cableSpec,
  evaluate,
  portGeometry,
  portLengthForTarget,
  prParams,
  type BoxType,
  type DesignParams,
} from './design'
import { DEFAULT_DESIGN } from './presets'

const D = DEFAULT_DESIGN
const BOXES: readonly BoxType[] = ['sealed', 'vented', 'pr', 'ib']

/** 로그 간격 FREQS 에서 f 에 가장 가까운 인덱스 */
const idx = (f: number) => FREQS.reduce((best, v, i) => (Math.abs(Math.log(v / f)) < Math.abs(Math.log(FREQS[best] / f)) ? i : best), 0)
/** [fLo, fHi] 안의 최댓값/최솟값 인덱스 */
function argExt(y: Float64Array, fLo: number, fHi: number, kind: 'max' | 'min'): number {
  let best = -1
  for (let i = 0; i < FREQS.length; i++) {
    if (FREQS[i] < fLo || FREQS[i] > fHi) continue
    if (best < 0 || (kind === 'max' ? y[i] > y[best] : y[i] < y[best])) best = i
  }
  return best
}

describe('evaluate: 네 형식', () => {
  it.each(BOXES)('%s: 예외 없이 유한한 결과, 형식별 추가 값', (box) => {
    const e = evaluate({ ...D, box })
    const r = e.response
    for (const a of [r.splDb, r.impedanceMag, r.excursionPeak]) {
      expect(a).toHaveLength(FREQS.length)
      expect(a.every(Number.isFinite)).toBe(true)
    }
    expect(e.closed !== null).toBe(box === 'sealed')
    expect(e.vented !== null).toBe(box === 'vented')
    expect(e.portVelocityPeak !== null).toBe(box === 'vented')
    expect(e.pr !== null).toBe(box === 'pr')
    expect(e.prExcursionPeak !== null).toBe(box === 'pr')
    expect(e.portVelocityPeak?.every(Number.isFinite) ?? true).toBe(true)
    expect(e.prExcursionPeak?.every(Number.isFinite) ?? true).toBe(true)
    for (const v of [e.cable.vsIdeal.f1k, e.cable.vsIdeal.f20k, e.cable.vsCopper.f1k, e.cable.vsCopper.f20k]) {
      expect(Number.isFinite(v)).toBe(true)
    }
  })

  it('흡음재는 밀폐·벤트·PR 모두 받는다', () => {
    for (const box of ['sealed', 'vented', 'pr'] as const) {
      expect(() => evaluate({ ...D, box, fill: 'wool', fillDensity: 12, fillPercent: 80 })).not.toThrow()
    }
  })

  it('불가능한 입력은 한국어 메시지로 throw', () => {
    expect(() => evaluate({ ...D, cableSpacingMm: 1 })).toThrow(/선간 거리/) // 2.5 mm² → 지름 1.78 mm
    expect(() => evaluate({ ...D, box: 'vented', portCount: 1.5 })).toThrow(/포트 개수/)
    expect(() => evaluate({ ...D, box: 'pr', prCount: 0 })).toThrow(/PR 개수/)
    expect(() => evaluate({ ...D, cableStranding: 'litz', cableStrands: 0 })).toThrow(/가닥 수/)
    expect(() => evaluate({ ...D, fill: 'polyester', fillPercent: 120 })).toThrow(/충전 비율/)
    // 섬유 밀도(폴리에스터 1380 kg/m³)를 넘는 충전 밀도 → boxFill 이 throw
    expect(() => evaluate({ ...D, fill: 'polyester', fillDensity: 2000 })).toThrow(/충전 밀도/)
  })
})

describe('벤트형', () => {
  const vented: DesignParams = { ...D, box: 'vented' }

  it('fb = Helmholtz (c/2π)·√(Sp / (Vb·(L + (0.6133 + 0.8488)·a)))', () => {
    const e = evaluate(vented)
    const a = D.portDiameterMm / 2000
    const Leff = D.portLengthCm / 100 + (0.6133 + 8 / (3 * Math.PI)) * a
    const ref = (air.c / (2 * Math.PI)) * Math.sqrt((Math.PI * a * a) / ((D.VbL / 1000) * Leff))
    // 같은 식의 다른 표기 → 부동소수 오차만
    expect(e.vented!.fb / ref).toBeCloseTo(1, 12)
  })

  it('목표 fb → 길이 → fb 왕복, 너무 굵은 포트는 음수 길이', () => {
    for (const fb of [30, 45, 60]) {
      const cm = portLengthForTarget(vented, fb)
      expect(cm).toBeGreaterThan(0)
      expect(evaluate({ ...vented, portLengthCm: cm }).vented!.fb).toBeCloseTo(fb, 9)
    }
    // L = n·Sp/(ρ·ωb²·Cab) − Δ: 첫 항 ∝ a², Δ ∝ a → 가는 포트·큰 박스·높은 fb 에서 음수.
    // 12 L, 120 Hz: Map ≈ 20.8 kg/m⁴ → 지름 2a < 2·1.46ρ/(π·Map) ≈ 54 mm 이면 음수
    const thin = { ...vented, portDiameterMm: 20 }
    expect(portLengthForTarget(thin, 120)).toBeLessThan(0)
    // 굵게 하거나 fb 를 낮추면 양수 (sim 주석의 "단면을 줄이라" 와 반대 방향이 맞음)
    expect(portLengthForTarget({ ...thin, portDiameterMm: 80 }, 120)).toBeGreaterThan(0)
    expect(portLengthForTarget(thin, 40)).toBeGreaterThan(0)
  })

  it('같은 박스·드라이버에서 fb 부근 SPL 이 밀폐형보다 크고, 진동판 편심 최소가 fb 근처', () => {
    const v = evaluate(vented)
    const s = evaluate({ ...D, box: 'sealed' })
    const fb = v.vented!.fb
    const i = idx(fb)
    // 밀폐형 fc ≈ 64 Hz 보다 아래인 fb ≈ 45 Hz 에서 포트 기여 → 수 dB 차이
    expect(v.response.splDb[i] - s.response.splDb[i]).toBeGreaterThan(3)
    // 손실(QL = 7)이 있으면 극값이 튜닝에서 몇 % 어긋난다 → ±8 % 안
    const iMin = argExt(v.response.excursionPeak, fb / 2, fb * 2, 'min')
    expect(FREQS[iMin] / fb).toBeGreaterThan(0.92)
    expect(FREQS[iMin] / fb).toBeLessThan(1.08)
    // 포트 속도 최대는 정렬에 따라 fb 아래로 내려간다 (이 작은 박스 정렬은 ≈ 0.77·fb) → 넓은 범위만 확인
    const iMax = argExt(v.portVelocityPeak!, 10, 20000, 'max')
    expect(FREQS[iMax] / fb).toBeGreaterThan(0.5)
    expect(FREQS[iMax] / fb).toBeLessThan(1.1)
  })
})

describe('패시브 라디에이터', () => {
  const pr: DesignParams = { ...D, box: 'pr' }

  it('fs,pr, fp 가 손으로 쓴 식과 일치', () => {
    const e = evaluate(pr)
    const Sd = D.prSdCm2 * 1e-4
    const a = Math.sqrt(Sd / Math.PI)
    const Mmp = (D.prMmdG + D.prAddedMassG) * 1e-3 + 2 * ((8 * air.rho * a ** 3) / 3)
    const Cms = D.prCmsMmPerN * 1e-3
    const fs = 1 / (2 * Math.PI * Math.sqrt(Mmp * Cms))
    const Vap = air.rho * air.c * air.c * Sd * Sd * Cms
    const fp = fs * Math.sqrt(1 + (D.prCount * Vap) / (D.VbL * 1e-3))
    expect(e.pr!.fsPr / fs).toBeCloseTo(1, 12)
    expect(e.pr!.fp / fp).toBeCloseTo(1, 12)
    expect(e.pr!.fp).toBeGreaterThan(e.pr!.fsPr)
  })

  it('fs,pr 에서 SPL 노치, 추가 질량은 fp 를 낮춤', () => {
    const e = evaluate(pr)
    const fs = e.pr!.fsPr
    // 노치: fs,pr ± 반 옥타브 안 최솟값이 fs,pr 의 ±3 % (48점/옥타브 = 1.45 % 간격 + PR 손실 Qms 6)
    const iMin = argExt(e.response.splDb, fs / Math.SQRT2, fs * Math.SQRT2, 'min')
    expect(FREQS[iMin] / fs).toBeGreaterThan(0.97)
    expect(FREQS[iMin] / fs).toBeLessThan(1.03)
    const heavier = evaluate({ ...pr, prAddedMassG: 50 })
    expect(heavier.pr!.fp).toBeLessThan(e.pr!.fp)
  })
})

describe('흡음재', () => {
  it('밀폐형에 흡음재를 채우면 임피던스 봉우리(fc)가 내려감 — 등온 극한 √((1+α/γ)/(1+α)) 까지', () => {
    const base: DesignParams = { ...D, box: 'sealed', LeMH: 0 }
    const empty = evaluate(base).response
    const full = evaluate({ ...base, fill: 'polyester', fillDensity: 10, fillPercent: 100 }).response
    const fEmpty = FREQS[argExt(empty.impedanceMag, 20, 200, 'max')]
    const fFull = FREQS[argExt(full.impedanceMag, 20, 200, 'max')]
    const alpha = D.VasL / D.VbL
    const isoRatio = Math.sqrt((1 + alpha / air.gamma) / (1 + alpha)) // ≈ 0.90
    // 폴리에스터 10 kg/m³ 의 τ ≈ 0.35 ms → fc 에서 ωτ ≈ 0.13 으로 거의 등온.
    // 스윕 간격 1.45 % 두 칸 + 남은 단열 성분 → 아래 −2 %, 위 +4 %
    expect(fFull / fEmpty).toBeGreaterThan(isoRatio * 0.98)
    expect(fFull / fEmpty).toBeLessThan(isoRatio * 1.04)
  })
})

describe('앰프 · 케이블', () => {
  it('루프 저항 = 2·l·ρ/A, 앰프 저항 = 8/DF', () => {
    const e = evaluate(D)
    expect(e.cable.loopRdc).toBeCloseTo((2 * 3 * 1.7241e-8) / 2.5e-6, 12)
    expect(e.cable.ampRout).toBe(8 / D.dampingFactor)
  })

  it.each(BOXES)('%s: 0 Ω 대비 차이 = 분압 20·log10|Z/(Z + Zs)| (해석해)', (box) => {
    // SPL 은 단자 전압에 비례(선형) → 소스 임피던스 효과는 정확히 분압비
    const p: DesignParams = { ...D, box, cableMaterial: 'aluminum', cableLengthM: 10, dampingFactor: 20 }
    const e = evaluate(p)
    // 단자 임피던스 Z 는 소스와 무관 → 이상 소스로 따로 푼 Z 를 쓴다
    const zs = sourceImpedance(cableSpec(p), { dampingFactor: p.dampingFactor }, air)
    const ideal = idealAt(p)
    for (const [k, key] of [
      [0, 'f1k'],
      [1, 'f20k'],
    ] as const) {
      const w = 2 * Math.PI * CABLE_FREQS[k]
      const z = Complex.polar(ideal.impedanceMag[k], ideal.impedancePhase[k])
      const ref = 20 * Math.log10(z.abs() / z.add(zs(w)).abs())
      // 두 번 푼 선형계 차 → 부동소수 오차만 (1e-9 dB)
      expect(e.cable.vsIdeal[key]).toBeCloseTo(ref, 9)
    }
  })

  it('7N 과 4N 케이블의 SPL 차이 < 0.001 dB (전 대역)', () => {
    const a = evaluate({ ...D, cablePurity: '7N' }).response
    const b = evaluate({ ...D, cablePurity: '4N' }).response
    let worst = 0
    for (let i = 0; i < FREQS.length; i++) worst = Math.max(worst, Math.abs(a.splDb[i] - b.splDb[i]))
    expect(worst).toBeLessThan(0.001)
    expect(worst).toBeGreaterThan(0) // 0 은 아님 (비저항이 0.5 % 다름)
  })

  it('표준 구리: 단선·연선 모두 구리 대비 정확히 0, 동결 처리는 결과를 바꾸지 않음', () => {
    for (const s of ['solid', 'stranded'] as const) {
      const e = evaluate({ ...D, cableMaterial: 'copper', cablePurity: 'standard', cableStranding: s })
      expect(e.cable.vsCopper).toEqual({ f1k: 0, f20k: 0 })
    }
    const silver = evaluate({ ...D, cableMaterial: 'silver' })
    const cryo = evaluate({ ...D, cableMaterial: 'silver', cableCryo: true })
    expect(cryo.cable).toEqual(silver.cable)
    expect(cryo.response.splDb).toEqual(silver.response.splDb)
    expect(silver.cable.vsCopper.f1k).toBeGreaterThan(0) // 은이 더 잘 통함
  })
})

/** 이상 소스(Rg = 0)에서 CABLE_FREQS 응답 — 형식별 sim 함수를 직접 호출 (evaluate 를 거치지 않음) */
function idealAt(p: DesignParams) {
  const driver = driverFromTS(
    { Re: p.Re, Le: p.LeMH * 1e-3, Fs: p.Fs, Qms: p.Qms, Qes: p.Qes, Vas: p.VasL * 1e-3, Sd: p.SdCm2 * 1e-4 },
    air,
  )
  const Vb = p.VbL * 1e-3
  const drive = { Vg: p.Vg, Rg: 0, distance: 1 }
  switch (p.box) {
    case 'ib':
      return simulateClosedBox({ driver, Vb: null }, CABLE_FREQS, air, drive)
    case 'sealed':
      return simulateClosedBox({ driver, Vb }, CABLE_FREQS, air, drive)
    case 'vented':
      return simulateVented({ driver, Vb, port: portGeometry(p), QL: p.QL }, CABLE_FREQS, air, drive)
    case 'pr':
      return simulatePassiveRadiator({ driver, Vb, pr: prParams(p), count: p.prCount, QL: p.QL }, CABLE_FREQS, air, drive)
  }
}
