import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { pistonR1X1 } from '../sim/radiation'
import { besselJ, gaussLegendre } from '../sim/special'
import { baffleEdgePaths } from './diffraction'
import {
  baffledPistonDI,
  besselJ1,
  circularPistonDirectivity,
  pistonDirectivity,
  PISTON_FIRST_NULL,
  type Aperture,
} from './directivity'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from './examples'
import type { Frame } from './geometry'
import { buildSceneCircuit, sceneField, solveScene, type FieldOptions, type SceneSolution, type SolvedRadiator } from './physics'
import type { Vec3 } from './types'

const Z: Vec3 = [0, 0, 1]

/** 원점·축 +z 방사체 하나, U = 1 m³/s (실수) 인 가짜 풀이 */
function oneRadiator(aperture: Aperture, freqs: Float64Array, baffle: Frame | null = null, position: Vec3 = [0, 0, 0]): SceneSolution {
  const nf = freqs.length
  const r: SolvedRadiator = {
    connectorId: 'x',
    wayId: 'x',
    kind: 'driver',
    side: 'A',
    position,
    baffle,
    axis: Z,
    aperture,
    uRe: new Float64Array(nf).fill(1),
    uIm: new Float64Array(nf),
  }
  const empty = new Float64Array(nf)
  return { freqs, air, radiators: [r], impedanceMag: empty, impedancePhase: empty, drivers: {}, channels: {}, ports: {}, prs: {} }
}

/** 점 하나의 |p|² (주파수별) */
function p2(sol: SceneSolution, point: Vec3, opts: FieldOptions = {}): Float64Array {
  const f = sceneField(sol, point, opts)
  return f.re.map((re, i) => re * re + f.im[i] * f.im[i])
}

/**
 * 반구 (θ = 0…π/2) 위 방사 파워 W = ∫|p|²/(ρc)·r²dΩ, 원형 피스톤은 축 대칭 → 2π∫…sinθ dθ.
 * 적분: θ 를 panels 구간 × 16점 Gauss–Legendre. ka = 10 에서 D² 는 반구에 곁엽 3개 → 구간마다 1/4 엽 미만이라
 * 16점 GL 은 배정밀도 근처까지 수렴 (panels 를 두 배로 해도 1e-12 아래로 같음).
 */
function hemispherePower(sol: SceneSolution, r: number, panels = 24, opts: FieldOptions = {}): Float64Array {
  const { x, w } = gaussLegendre(16)
  const out = new Float64Array(sol.freqs.length)
  const h = Math.PI / 2 / panels
  for (let p = 0; p < panels; p++)
    for (let i = 0; i < x.length; i++) {
      const th = (p + 0.5) * h + (h / 2) * x[i]
      const q = p2(sol, [r * Math.sin(th), 0, r * Math.cos(th)], opts)
      const wt = (h / 2) * w[i] * 2 * Math.PI * r * r * Math.sin(th)
      for (let k = 0; k < out.length; k++) out[k] += (wt * q[k]) / (air.rho * air.c)
    }
  return out
}

describe('Bessel J₁ 근사', () => {
  it('special.besselJ (사다리꼴, 배정밀도) 와 |차| < 2e-8 (x = 0…60)', () => {
    // Numerical Recipes 의 유리 근사 오차 표기 (< 1e-8) 에 여유 2배
    for (let x = 0; x <= 60; x += 0.0137) expect(Math.abs(besselJ1(x) - besselJ(1, x))).toBeLessThan(2e-8)
    expect(besselJ1(-2.5)).toBeCloseTo(-besselJ(1, 2.5), 8)
  })
})

describe('(a) 원형 피스톤 D(θ)', () => {
  const a = 0.05
  const src = { axis: Z, aperture: { kind: 'circle', radius: a } as const }
  it('축상 D(0) = 1 (모든 ka)', () => {
    for (const k of [0, 1, 10, 100, 1000]) expect(pistonDirectivity(src, Z, k)).toBe(1)
    expect(circularPistonDirectivity(0)).toBe(1)
  })
  it('첫 영점 ka·sinθ = 3.8317 (J₁ 첫 영점), 그 앞은 양수·뒤는 음수 (곁엽 = 위상 반전)', () => {
    expect(Math.abs(circularPistonDirectivity(PISTON_FIRST_NULL))).toBeLessThan(1e-8)
    expect(circularPistonDirectivity(PISTON_FIRST_NULL - 0.01)).toBeGreaterThan(0)
    expect(circularPistonDirectivity(PISTON_FIRST_NULL + 0.01)).toBeLessThan(0)
    // ka = 6 → sinθ = 3.8317/6 → θ ≈ 39.7° 에서 sceneField 음압도 0
    const ka = 6
    const k = ka / a
    const th = Math.asin(PISTON_FIRST_NULL / ka)
    const f = Float64Array.of((k * air.c) / (2 * Math.PI))
    const sol = oneRadiator(src.aperture, f)
    const on = p2(sol, [0, 0, 3])[0]
    const nul = p2(sol, [3 * Math.sin(th), 0, 3 * Math.cos(th)])[0]
    expect(nul / on).toBeLessThan(1e-15)
  })
  it('작은 x 급수 (|x| < 0.1) 와 유리 근사 구간이 special.besselJ 와 1e-9 안 (경계 연속)', () => {
    // 유리 근사 J₁ 의 작은 x 상대 오차 ~1e-10 → D 오차 1e-9 이하
    for (const x of [1e-6, 1e-3, 0.05, 0.0999999, 0.1, 0.1000001, 0.5]) {
      const ref = x < 1e-5 ? 1 - (x * x) / 8 : (2 * besselJ(1, x)) / x
      expect(Math.abs(circularPistonDirectivity(x) - ref), `x=${x}`).toBeLessThan(1e-9)
    }
  })
})

describe('사각 피스톤 D = sinc·sinc', () => {
  const ap: Aperture = { kind: 'rect', width: 0.2, height: 0.04, u: [1, 0, 0], v: [0, 1, 0] }
  const src = { axis: Z, aperture: ap }
  it('축상 1, u 방향 첫 영점 k·w/2·sinθ = π, v 방향은 k·h/2·sinθ = π', () => {
    const k = 100 // k·w/2 = 10
    expect(pistonDirectivity(src, Z, k)).toBe(1)
    const su = Math.PI / (k * 0.1)
    expect(Math.abs(pistonDirectivity(src, [su, 0, Math.sqrt(1 - su * su)], k))).toBeLessThan(1e-12)
    // v 방향은 h 가 작아 같은 각도에서 거의 1: sinc(k·h/2·sinθ) = sinc(2·0.314)
    const dv = pistonDirectivity(src, [0, su, Math.sqrt(1 - su * su)], k)
    expect(dv).toBeCloseTo(Math.sin(0.02 * k * su) / (0.02 * k * su), 12)
    const k2 = 400 // k·h/2 = 8 → 영점 sinθ = π/8
    const sv = Math.PI / (k2 * 0.02)
    expect(Math.abs(pistonDirectivity(src, [0, sv, Math.sqrt(1 - sv * sv)], k2))).toBeLessThan(1e-12)
  })
  it('저주파 반구 파워 = |U|²·ρω²/(2πc) (모양과 무관한 배플 피스톤 저주파 극한, k·a_e = 0.02 → 상대 1e-4)', () => {
    // 상대 차 ≈ (k·a_e)²/4 ~ 1e-4 (원형 R₁ 다음 항과 같은 차수)
    const f = Float64Array.of((0.02 / Math.sqrt((0.2 * 0.04) / Math.PI)) * (air.c / (2 * Math.PI)))
    const sol = oneRadiator(ap, f)
    // 사각은 축 대칭이 아님 → 방위각도 적분 (φ 16점 × 8 구간)
    const { x, w } = gaussLegendre(16)
    let W = 0
    const r = 5
    const nT = 8
    const nP = 8
    for (let a = 0; a < nT; a++)
      for (let i = 0; i < 16; i++) {
        const th = (Math.PI / 2) * ((a + 0.5 + x[i] / 2) / nT)
        const wt = (Math.PI / 2 / nT / 2) * w[i]
        for (let b = 0; b < nP; b++)
          for (let j = 0; j < 16; j++) {
            const ph = 2 * Math.PI * ((b + 0.5 + x[j] / 2) / nP)
            const wp = ((2 * Math.PI) / nP / 2) * w[j]
            const q = p2(sol, [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)])[0]
            W += (wt * wp * q * r * r * Math.sin(th)) / (air.rho * air.c)
          }
      }
    const om = 2 * Math.PI * f[0]
    expect(W / ((air.rho * om * om) / (2 * Math.PI * air.c)) - 1).toBeLessThan(2e-4)
    expect(W / ((air.rho * om * om) / (2 * Math.PI * air.c)) - 1).toBeGreaterThan(-2e-4)
  })
})

describe('(b)(c) 무한 배플 원형 피스톤: 반구 적분 파워 = |U|²·Re{Z_rad}, 축상 DI = Kinsler', () => {
  const a = 0.08
  const kas = [0.1, 0.3, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10]
  const freqs = Float64Array.from(kas, (ka) => ((ka / a) * air.c) / (2 * Math.PI))
  const sol = oneRadiator({ kind: 'circle', radius: a }, freqs)
  const r = 7
  const W = hemispherePower(sol, r)
  const S = Math.PI * a * a

  it('W = (ρc/S)·R₁(2ka) (pistonR1X1, special.besselJ) — 상대 1e-6', () => {
    // 허용오차: GL 적분은 1e-12 수준 (panels 24 vs 48 비교), 나머지는 besselJ1 근사 1e-8 가 D² 에 2배로 → 1e-6 은 여유
    const W48 = hemispherePower(sol, r, 48)
    kas.forEach((ka, i) => {
      const ref = ((air.rho * air.c) / S) * pistonR1X1(ka).R1
      expect(Math.abs(W[i] / ref - 1), `ka=${ka}`).toBeLessThan(1e-6)
      expect(Math.abs(W48[i] / W[i] - 1)).toBeLessThan(1e-12)
    })
  })

  it('축상 DI = 10·log₁₀[(ka)²/(1 − J₁(2ka)/(ka))] (Kinsler) — 1e-5 dB, 저주파 → 3 dB', () => {
    const on = p2(sol, [0, 0, r])
    kas.forEach((ka, i) => {
      const di = 10 * Math.log10((4 * Math.PI * r * r * on[i]) / (air.rho * air.c) / W[i])
      const kinsler = 10 * Math.log10((ka * ka) / (1 - besselJ(1, 2 * ka) / ka))
      expect(Math.abs(di - kinsler), `ka=${ka}`).toBeLessThan(1e-5)
      expect(Math.abs(baffledPistonDI(ka) - kinsler)).toBeLessThan(1e-6)
    })
    // 저주파 극한: (ka)²/(1 − J₁(2ka)/ka) = 2/(1 − (ka)²/6 + …) → 3.0103 dB
    expect(baffledPistonDI(1e-4)).toBeCloseTo(10 * Math.log10(2), 7)
  })
})

describe('장면 방사체의 축·개구', () => {
  it('2웨이: 우퍼·트위터 = Sd 원, 축 = 앞면 법선 +z', () => {
    const { probes } = buildSceneCircuit(TWO_WAY_SEALED, air)
    for (const r of probes.radiators) {
      const c = TWO_WAY_SEALED.connectors.find((x) => x.id === r.connectorId)!
      const m = TWO_WAY_SEALED.driverModels.find((x) => c.kind === 'driver' && x.id === c.modelId)!
      expect(r.aperture).toEqual({ kind: 'circle', radius: Math.sqrt(m.ts.Sd / Math.PI) })
      expect(r.axis).toEqual([0, 0, 1])
    }
  })

  it('숨은 우퍼 동축: HF = 동축 Sd 원, 슬롯 = 단면 w×h 사각 (u = 면 오른쪽, v = 위)', () => {
    const { probes } = buildSceneCircuit(HIDDEN_WOOFER_COAX, air)
    const hf = probes.radiators.find((r) => r.wayId?.endsWith('#hf'))!
    const coax = HIDDEN_WOOFER_COAX.driverModels.find((m) => m.coaxial)!.coaxial!
    expect(hf.aperture).toEqual({ kind: 'circle', radius: Math.sqrt(coax.ts.Sd / Math.PI) })
    const slot = probes.radiators.find((r) => r.kind === 'port')!
    const con = HIDDEN_WOOFER_COAX.connectors.find((c) => c.id === slot.connectorId)!
    if (con.kind !== 'port' || con.crossSection.shape !== 'rect') throw new Error('슬롯')
    expect(slot.aperture).toEqual({ kind: 'rect', width: con.crossSection.width, height: con.crossSection.height, u: [1, 0, 0], v: [0, 1, 0] })
    expect(slot.axis).toEqual([0, 0, 1])
  })

  it('6.5" 우퍼 (반공간): 10 kHz 에서 60° 는 축상보다 20 dB 넘게 작고, 200 Hz 에서는 0.1 dB 안', () => {
    const f = Float64Array.of(200, 10000)
    const sol = solveScene(TWO_WAY_SEALED, f, air)
    const w = { ...sol, radiators: sol.radiators.filter((r) => r.connectorId === 'woofer') }
    const c = w.radiators[0].position
    const at = (deg: number): Vec3 => [c[0] + 2 * Math.sin((deg * Math.PI) / 180), c[1], c[2] + 2 * Math.cos((deg * Math.PI) / 180)]
    const on = p2(w, at(0))
    const off = p2(w, at(60))
    expect(Math.abs(10 * Math.log10(off[0] / on[0]))).toBeLessThan(0.1)
    expect(10 * Math.log10(off[1] / on[1])).toBeLessThan(-20)
  })
})

describe('장착면 뒤쪽 · 4π · 회절', () => {
  const a = 0.05
  const f = Float64Array.of(500, 3000, 10000)
  const sol = oneRadiator({ kind: 'circle', radius: a }, f)

  it('halfSpace: 장착면 뒤 점은 θ = 90° 값 (같은 거리, 평면을 넘을 때 연속)', () => {
    const r = 2
    const side = p2(sol, [r, 0, 0])
    for (const th of [100, 135, 179]) {
      const t = (th * Math.PI) / 180
      const q = p2(sol, [r * Math.sin(t), 0, r * Math.cos(t)])
      f.forEach((_, i) => expect(q[i] / side[i]).toBeCloseTo(1, 12))
    }
    const just = p2(sol, [r * Math.sin(1.5707), 0, r * Math.cos(1.5707)])
    f.forEach((_, i) => expect(just[i] / side[i]).toBeCloseTo(1, 6))
  })

  it('freeSpace (회절 없음): 4π 단극 × D(θ), 앞뒤 대칭 D(θ) = D(180° − θ)', () => {
    const r = 2
    const opts: FieldOptions = { space: 'freeSpace' }
    const fwd = p2(sol, [r * Math.sin(0.5), 0, r * Math.cos(0.5)], opts)
    const bwd = p2(sol, [r * Math.sin(0.5), 0, -r * Math.cos(0.5)], opts)
    const half = p2(sol, [r * Math.sin(0.5), 0, r * Math.cos(0.5)])
    f.forEach((_, i) => {
      expect(bwd[i] / fwd[i]).toBeCloseTo(1, 12)
      expect(half[i] / fwd[i]).toBeCloseTo(4, 12) // 2π 대 4π → 음압 2배
    })
  })

  it('배플 회절: 음원이 배플 평면 위면 가장자리 항 = 점음원 가장자리 항 × D(90°) = 2J₁(ka)/(ka) 정확히', () => {
    const frame: Frame = { center: [0, 0, 0], normal: Z, u: [1, 0, 0], v: [0, 1, 0], halfExtents: [0.12, 0.2] }
    const L: Vec3 = [0.3, 0.1, 1.5]
    const piston = { axis: Z, aperture: { kind: 'circle', radius: a } as const }
    const pt = baffleEdgePaths(frame, [0, 0.05, 0], L, {}, undefined)
    const ps = baffleEdgePaths(frame, [0, 0.05, 0], L, {}, piston)
    const dir: Vec3 = [L[0], L[1] - 0.05, L[2]]
    for (const fx of f) {
      const k = (2 * Math.PI * fx) / air.c
      const dRef = 1.4
      const g0 = pt.transfer(k, dRef)
      const g1 = ps.transfer(k, dRef)
      // 직접음 부분 (2π, 거리 d, 위상 −k(d − dRef))
      const ph = -k * (pt.direct - dRef)
      const dirRe = Math.cos(ph) / (2 * Math.PI * pt.direct)
      const dirIm = Math.sin(ph) / (2 * Math.PI * pt.direct)
      const Dd = pistonDirectivity(piston, dir, k)
      const De = (2 * besselJ(1, k * a)) / (k * a)
      expect(g1.re - Dd * dirRe).toBeCloseTo(De * (g0.re - dirRe), 9)
      expect(g1.im - Dd * dirIm).toBeCloseTo(De * (g0.im - dirIm), 9)
    }
  })
})
