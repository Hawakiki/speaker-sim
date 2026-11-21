import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from './air'
import { driverFromTS, type TSParams } from './driver'
import { pistonAirMassMechanical } from './radiation'
import { logFrequencies } from './sweep'
import {
  prEquivalentVolume,
  prFreeResonance,
  prMovingMass,
  prTuningFrequency,
  simulatePassiveRadiator,
  type PassiveRadiatorParams,
} from './systems/passiveRadiator'

/** 가상의 6.5" 우퍼 (Le = 0) */
const TS: TSParams = { name: 'test65', Re: 5.6, Fs: 40, Qms: 8, Qes: 0.45, Vas: 0.02, Sd: 0.0132 }
const drv = driverFromTS(TS, air)
const Vb = 0.02
/** 가상의 8" PR: 자유 공진 ≈ 31.6 Hz, 튜닝 ≈ 47.8 Hz */
const PR: PassiveRadiatorParams = { Sd: 0.0214, Mmd: 0.06, Cms: 0.4e-3, Qms: 10 }

function localMins(y: Float64Array): number[] {
  const out: number[] = []
  for (let i = 1; i < y.length - 1; i++) if (y[i] < y[i - 1] && y[i] < y[i + 1]) out.push(i)
  return out
}

function argMin(y: Float64Array): number {
  let k = 0
  for (let i = 1; i < y.length; i++) if (y[i] < y[k]) k = i
  return k
}

describe('PR 공식', () => {
  it('총 질량 = Mmd + 추가 질량 + 양면 공기 질량, fp = fs,pr·√(1 + n·Vap/Vb)', () => {
    const pr: PassiveRadiatorParams = { ...PR, addedMass: 0.01 }
    const a = Math.sqrt(pr.Sd / Math.PI)
    const M = 0.06 + 0.01 + 2 * pistonAirMassMechanical(a, air)
    expect(prMovingMass(pr, air)).toBeCloseTo(M, 15)
    expect(prFreeResonance(pr, air) * 2 * Math.PI * Math.sqrt(M * pr.Cms)).toBeCloseTo(1, 12)
    const Vap = air.rho * air.c * air.c * pr.Sd ** 2 * pr.Cms
    expect(prEquivalentVolume(pr, air)).toBeCloseTo(Vap, 15)
    const fpRef = prFreeResonance(pr, air) * Math.sqrt(1 + (2 * Vap) / Vb)
    expect(prTuningFrequency(Vb, pr, 2, air) / fpRef).toBeCloseTo(1, 12)
  })
})

describe('패시브 라디에이터', () => {
  const f0 = prFreeResonance(PR)
  const fp = prTuningFrequency(Vb, PR)

  it('PR 자체 공진에서 SPL 노치 (현실적 손실 Qms=10, QL=7: ±2%, 양옆보다 5 dB 이상 낮음)', () => {
    // 박스 노드: U_total = U_cone + U_pr = −Y_box·p_b, PR 직렬 공진(Z_pr → R)에서 p_b → 0 → 널.
    // 깊이는 Y_box·R_pr 로 제한되므로 손실이 있으면 얕아지고 위치도 조금 밀림 (실측 −0.9%).
    const f = logFrequencies(15, 120, 800)
    const r = simulatePassiveRadiator({ driver: drv, Vb, pr: PR }, f)
    const k = argMin(r.splDb)
    expect(Math.abs(f[k] / f0 - 1)).toBeLessThan(0.02)
    const side = simulatePassiveRadiator({ driver: drv, Vb, pr: PR }, new Float64Array([f0 / 1.25, f0 * 1.25]))
    expect(side.splDb[0] - r.splDb[k]).toBeGreaterThan(5)
    expect(side.splDb[1] - r.splDb[k]).toBeGreaterThan(5)
  })

  it('무손실 (Rms=0, QL=∞) 이면 자체 공진에서 깊은 널 (±0.5%, 40 dB 이상)', () => {
    // 남는 저항은 PR 바깥 방사 저항 (ka)² 차수뿐 → 사실상 완전 상쇄
    const pr: PassiveRadiatorParams = { Sd: PR.Sd, Mmd: PR.Mmd, Cms: PR.Cms, Rms: 0 }
    const f = logFrequencies(25, 40, 4000)
    const r = simulatePassiveRadiator({ driver: drv, Vb, pr, QL: Infinity }, f)
    const k = argMin(r.splDb)
    expect(Math.abs(f[k] / f0 - 1)).toBeLessThan(0.005)
    const sideF = new Float64Array([f0 / 1.25, f0 * 1.25])
    const side = simulatePassiveRadiator({ driver: drv, Vb, pr, QL: Infinity }, sideF)
    expect(side.splDb[0] - r.splDb[k]).toBeGreaterThan(40)
    expect(side.splDb[1] - r.splDb[k]).toBeGreaterThan(40)
  })

  it('임피던스 두 봉우리 사이 최소점 = fp (기본 손실 Qms=10, QL=7: ±2%)', () => {
    const f = logFrequencies(8, 200, 400)
    const r = simulatePassiveRadiator({ driver: drv, Vb, pr: PR }, f)
    const mins = localMins(r.impedanceMag)
    expect(mins.length).toBe(1)
    expect(Math.abs(f[mins[0]] / fp - 1)).toBeLessThan(0.02)
  })

  it('PR 질량을 늘리면 fp 가 단조 감소 (저손실: 해석식과 ±1%, 현실 손실: 단조성만)', () => {
    // 손실(PR Rms, 누설)이 있으면 벤트형과 같은 이유로 fp ≠ Fs 일 때 임피던스 최소점이 밀린다
    // (Qms=10, 추가 0.2 kg → +5%). 그래서 해석식 비교는 Qms=100, QL=∞ 에서 한다.
    const f = logFrequencies(8, 200, 400)
    for (const lossy of [false, true]) {
      let prevSim = Infinity
      let prevFp = Infinity
      for (const addedMass of [0, 0.02, 0.05, 0.1, 0.2]) {
        const pr: PassiveRadiatorParams = { ...PR, Qms: lossy ? 10 : 100, addedMass }
        const fpa = prTuningFrequency(Vb, pr)
        const r = simulatePassiveRadiator({ driver: drv, Vb, pr, QL: lossy ? 7 : Infinity }, f)
        const mins = localMins(r.impedanceMag)
        expect(mins.length).toBe(1)
        const fs = f[mins[0]]
        if (!lossy) expect(Math.abs(fs / fpa - 1)).toBeLessThan(0.01)
        expect(fpa).toBeLessThan(prevFp)
        expect(fs).toBeLessThan(prevSim)
        prevFp = fpa
        prevSim = fs
      }
    }
  })

  it('PR 편심: 저역에서 체적 변위 비 = Cap′/(Cap′ + Cab), Cap′ = Cap/(1 − (f/f0)²) (QL=∞, 상대 1e-3)', () => {
    // 박스 노드에서 콘이 밀어낸 체적이 박스 공기와 PR 스프링에 컴플라이언스 비로 나뉨.
    // PR 질량은 Z_pr = (1 − ω²/ω0²)/(jωCap) 로 Cap 을 키우는 효과.
    const f = new Float64Array([1, 2, 5])
    const r = simulatePassiveRadiator({ driver: drv, Vb, pr: PR, QL: Infinity }, f)
    const Cab = Vb / (air.rho * air.c * air.c)
    const Cap = prEquivalentVolume(PR) / (air.rho * air.c * air.c)
    for (let i = 0; i < f.length; i++) {
      const CapEff = Cap / (1 - (f[i] / f0) ** 2)
      const ratio = (r.prExcursionPeak[i] * PR.Sd) / (r.excursionPeak[i] * drv.Sd)
      expect(ratio / (CapEff / (CapEff + Cab))).toBeCloseTo(1, 3)
    }
  })
})
