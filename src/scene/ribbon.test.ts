/**
 * 리본·AMT 사각 개구 (DriverModel.geometry.ribbon) → 방사체 aperture 가 사각 피스톤.
 * 해석해: 무한 배플 사각 피스톤 w × h 의 원거리 지향 D = sinc(k·w/2·sinθ_u)·sinc(k·h/2·sinθ_v)
 *   (Kinsler, Fundamentals of Acoustics §7.4 / Beranek), 같은 Sd 의 원 피스톤은 2J₁(ka·sinθ)/(ka·sinθ).
 */
import { describe, expect, it } from 'vitest'
import { STANDARD_AIR } from '../sim/air'
import { besselJ } from '../sim/special'
import { DRIVER_LIBRARY, TWO_WAY_SEALED } from './examples'
import { mountPose } from './geometry'
import { buildSceneCircuit, sceneField, solveScene } from './physics'
import type { DriverModel, SpeakerScene, Vec3 } from './types'

const air = STANDARD_AIR
const model = (id: string) => DRIVER_LIBRARY.find((m) => m.id === id)!

/** 2웨이 예제의 트위터 자리에 모델 m */
function withTweeter(m: DriverModel): SpeakerScene {
  return {
    ...TWO_WAY_SEALED,
    connectors: TWO_WAY_SEALED.connectors.map((c) => (c.id === 'tweeter' ? { ...c, modelId: m.id } : c)),
    driverModels: [...TWO_WAY_SEALED.driverModels.filter((x) => x.id !== 'tw25'), m],
  }
}

/** 같은 T/S·Sd 에서 개구만 원 (geometry.ribbon 뺌) */
function asCircle(m: DriverModel): DriverModel {
  const { ribbon: _r, ...geometry } = m.geometry
  return { ...m, id: `${m.id}-circle`, geometry }
}

const sinc = (x: number) => (Math.abs(x) < 1e-12 ? 1 : Math.sin(x) / x)
/** 원 피스톤 2J₁(x)/x — special.besselJ (적분) 으로 따로 계산 (directivity.ts 의 유리 근사와 독립) */
const circ = (x: number) => (Math.abs(x) < 1e-9 ? 1 : (2 * besselJ(1, x)) / x)

/** 트위터 방사체 기여 크기 |p| 를 각도별로 (halfSpace, 음원에서 1 m, 장착면 u (가로) 또는 v (세로) 쪽으로 θ) */
function tweeterLevels(s: SpeakerScene, freqs: Float64Array, plane: 'u' | 'v', thetaDeg: number): Float64Array {
  const sol = solveScene(s, freqs, air)
  const j = sol.radiators.findIndex((r) => r.connectorId === 'tweeter')
  const r = sol.radiators[j]
  const pose = mountPose(s, s.connectors.find((c) => c.id === 'tweeter')!)
  const t = (thetaDeg * Math.PI) / 180
  const side = plane === 'u' ? pose.u : pose.v
  const dir: Vec3 = [0, 1, 2].map((i) => Math.cos(t) * pose.normal[i] + Math.sin(t) * side[i]) as unknown as Vec3
  const pt: Vec3 = [r.position[0] + dir[0], r.position[1] + dir[1], r.position[2] + dir[2]]
  const f = sceneField(sol, pt, { space: 'halfSpace' }).radiators[j]
  return Float64Array.from(f.re, (re, i) => Math.hypot(re, f.im[i]))
}

describe('리본 사각 개구 → 방사체 aperture', () => {
  it('geometry.ribbon 있으면 사각 (width = 장착면 u, height = v), 없으면 Sd 원', () => {
    const rb = model('rb60')
    const { probes } = buildSceneCircuit(withTweeter(rb), air)
    const a = probes.radiators.find((r) => r.connectorId === 'tweeter')!.aperture
    const pose = mountPose(withTweeter(rb), withTweeter(rb).connectors[1])
    expect(a).toEqual({ kind: 'rect', width: 0.01, height: 0.06, u: pose.u, v: pose.v })
    const c = buildSceneCircuit(withTweeter(asCircle(rb)), air).probes.radiators.find((r) => r.connectorId === 'tweeter')!
    expect(c.aperture).toEqual({ kind: 'circle', radius: Math.sqrt(rb.ts.Sd / Math.PI) })
  })

  // 같은 점까지 거리가 같아 (음원 중심에서 1 m) 축상 대비 비 = |D| 만 남음 → 해석식과 반올림 오차 (1e-9) 까지
  it('세로로 긴 리본 (10 × 60 mm): 수평·수직 지향 = 사각 피스톤 sinc 해석식, 같은 Sd 원보다 수평 넓고 수직 좁다', () => {
    const rb = model('rb60')
    const freqs = new Float64Array([4000, 8000, 16000])
    const k = (f: number) => (2 * Math.PI * f) / air.c
    const th = 30
    const s = Math.sin((th * Math.PI) / 180)
    const a = Math.sqrt(rb.ts.Sd / Math.PI)
    for (const [scene, isRect] of [
      [withTweeter(rb), true],
      [withTweeter(asCircle(rb)), false],
    ] as const) {
      const on = tweeterLevels(scene, freqs, 'u', 0)
      const hu = tweeterLevels(scene, freqs, 'u', th)
      const hv = tweeterLevels(scene, freqs, 'v', th)
      freqs.forEach((f, i) => {
        const wantU = isRect ? sinc((k(f) * 0.01 * s) / 2) : circ(k(f) * a * s)
        const wantV = isRect ? sinc((k(f) * 0.06 * s) / 2) : circ(k(f) * a * s)
        expect(hu[i] / on[i]).toBeCloseTo(Math.abs(wantU), 9)
        expect(hv[i] / on[i]).toBeCloseTo(Math.abs(wantV), 9)
      })
    }
    // 같은 Sd 원 대비: 가로 (u) 는 더 크고 (넓게 퍼짐), 세로 (v) 는 더 작다 (좁게 퍼짐) — 8·16 kHz, 30°
    const rect = { u: tweeterLevels(withTweeter(rb), freqs, 'u', th), v: tweeterLevels(withTweeter(rb), freqs, 'v', th) }
    const cir = tweeterLevels(withTweeter(asCircle(rb)), freqs, 'u', th)
    const onR = tweeterLevels(withTweeter(rb), freqs, 'u', 0)
    const onC = tweeterLevels(withTweeter(asCircle(rb)), freqs, 'u', 0)
    for (const i of [1, 2]) {
      expect(rect.u[i] / onR[i]).toBeGreaterThan(cir[i] / onC[i])
      expect(rect.v[i] / onR[i]).toBeLessThan(cir[i] / onC[i])
    }
    // 축상은 개구 모양과 무관 (D = 1, 회로·방사 임피던스는 둘 다 Sd 원) → 같은 값
    onR.forEach((v, i) => expect(v / onC[i]).toBeCloseTo(1, 12))
  })
})
