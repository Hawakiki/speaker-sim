import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { Complex } from '../sim/complex'
import { logFrequencies } from '../sim/sweep'
import { roomResponse } from '../room/response'
import { DRIVER_LIBRARY, TWO_WAY_SEALED } from './examples'
import {
  airViscosity,
  coincidenceFrequency,
  erodePolygon,
  frameEdgeStrength,
  GRILLE_MATERIAL_IDS,
  GRILLE_MATERIALS,
  grilleOpening,
  grilleTransmission,
  insertionLossDb,
  maaImpedance,
  normalTransmission,
  outlinePolygon,
  plateImpedance,
  pointInPolygon,
  polygonArea,
  polygonSelfIntersects,
  resolveGrilleMaterial,
  slitImpedance,
  stepFactor,
  type GrilleLayer,
  type Pt,
} from './grille'
import { sceneField, simulateScene, solveScene, type SceneOptions } from './physics'
import { spinorama } from './spinorama'
import type { DriverModel, Grille, SpeakerScene } from './types'

const rc = air.rho * air.c
const eta = airViscosity(air)

/** 순수 저항 막 (천 모델에서 질량 0, 기공 공기 질량 0) */
function resistiveLayer(R: number): GrilleLayer {
  const t = 1e-3
  return {
    ...resolveGrilleMaterial({ material: 'cloth', thickness: t }),
    info: { name: 'R', model: 'screen', thickness: t, flowResistivity: R / t, density: 0, porosity: Infinity },
  }
}

// ---------------------------------------------------------------------------
// 복소 Bessel (테스트 전용 급수) — Crandall 관 정확해와 Maa 근사 비교
// ---------------------------------------------------------------------------

/** J_n(z), n = 0/1, 급수 Σ (−1)^m (z/2)^{2m+n} / (m!(m+n)!) — |z| ≲ 12 에서 배정밀도로 충분 */
function besselJc(n: 0 | 1, z: Complex): Complex {
  const h = z.scale(0.5)
  const h2 = h.mul(h).neg()
  let term = n === 0 ? new Complex(1) : h
  let sum = term
  for (let m = 1; m < 80; m++) {
    term = term.mul(h2).scale(1 / (m * (m + n)))
    sum = sum.add(term)
    if (term.abs() < 1e-18 * sum.abs()) break
  }
  return sum
}

/** Crandall: 둥근 관 (지름 d, 길이 t) 의 비음향 임피던스 / σ, 끝단 보정 없음 */
function crandall(d: number, t: number, sigma: number, w: number): Complex {
  const k = (d / 2) * Math.sqrt((w * air.rho) / eta)
  const x = new Complex(k * Math.SQRT1_2, -k * Math.SQRT1_2) // k·√(−j)
  const ratio = besselJc(1, x).scale(2).div(x.mul(besselJc(0, x)))
  return new Complex(0, w * air.rho * t).div(new Complex(1).sub(ratio)).scale(1 / sigma)
}

describe('재질 막 임피던스', () => {
  it('순수 저항 막: T₀ = 1/(1 + R/2ρc) (해석해)', () => {
    for (const R of [5, 50, 412, 2000]) {
      const T = normalTransmission(resistiveLayer(R), 1000, air)
      expect(T.re).toBeCloseTo(1 / (1 + R / (2 * rc)), 12)
      expect(T.im).toBeCloseTo(0, 12)
    }
  })

  // Maa 는 근사 오차를 "몇 %" 로 적는다. 여기서 잰 최대 오차는 저항 6.7 % (k = 10), 3.6 % (질량, k ≈ 4) → 허용 7 %
  it('Maa 식 핵심 항 ≈ Crandall 정확해 (둥근 관 진동 흐름, 오차 < 7 %)', () => {
    const d = 0.2e-3
    const t = 0.2e-3
    const sigma = 0.01
    for (const k of [0.3, 1, 2, 4, 7, 10]) {
      const w = (k / (d / 2)) ** 2 * (eta / air.rho)
      // 끝단 보정을 뺀 Maa 핵심 항: maaImpedance(간섭 보정 없음) − 끝단 항
      const z = maaImpedance(d, t, sigma, w, air, false)
      const Rend = ((32 * eta * t) / (sigma * d * d)) * (Math.SQRT2 / 32) * k * (d / t)
      const Xend = ((w * air.rho * t) / sigma) * 0.85 * (d / t)
      const core = new Complex(z.re - Rend, z.im - Xend)
      const exact = crandall(d, t, sigma, w)
      expect(Math.abs(core.re / exact.re - 1)).toBeLessThan(0.07)
      expect(Math.abs(core.im / exact.im - 1)).toBeLessThan(0.07)
    }
  })

  it('Maa 저주파 극한: Poiseuille 저항 32ηt/(σd²), 질량 (4/3)ρt/σ + 끝단', () => {
    const d = 1e-3
    const t = 1e-3
    const sigma = 0.2
    // 끝단 저항 항 ∝ k ∝ √ω 가 1e-5 아래로 내려가는 주파수
    const w = 2 * Math.PI * 1e-6
    const z = maaImpedance(d, t, sigma, w, air, false)
    expect(z.re / ((32 * eta * t) / (sigma * d * d))).toBeCloseTo(1, 4)
    expect(z.im / ((w * air.rho * (t * (4 / 3) + 0.85 * d)) / sigma)).toBeCloseTo(1, 4)
  })

  it('구멍 간섭 보정: 끝단 질량이 Fok/Ingard 계수 1 − 1.47√σ + 0.47σ^1.5 만큼 준다', () => {
    const d = 2e-3
    const t = 1e-3
    const sigma = 0.3
    const w = 2 * Math.PI * 1000
    const a = maaImpedance(d, t, sigma, w, air, true)
    const b = maaImpedance(d, t, sigma, w, air, false)
    const psi = 1 - 1.47 * Math.sqrt(sigma) + 0.47 * sigma ** 1.5
    const endFull = ((w * air.rho * t) / sigma) * 0.85 * (d / t)
    expect(b.im - a.im).toBeCloseTo(endFull * (1 - psi), 6)
    expect(a.re).toBe(b.re)
  })

  it('슬릿 저주파: 12ηt/(σw²) (평행판 Poiseuille) + 끝단 저항', () => {
    const wd = 6e-3
    const t = 0.012
    const sigma = 0.3
    const w = 2 * Math.PI * 0.001
    const z = slitImpedance(wd, t, sigma, w, air)
    const expected = ((12 * eta * t) / (wd * wd) + 0.5 * Math.sqrt(2 * w * air.rho * eta)) / sigma
    expect(z.re / expected).toBeCloseTo(1, 3)
  })

  it('슬릿 고주파: tanh → 1 전개 jωρt(1 + 1/s + 1/s²) 의 저항 (2t/w)·√(ωρη/2) + 4ηt/w²', () => {
    const wd = 6e-3
    const t = 0.012
    const sigma = 1 - 1e-9 // 끝단 질량 0 근처
    const w = 2 * Math.PI * 20000
    const z = slitImpedance(wd, t, sigma, w, air)
    const end = 0.5 * Math.sqrt(2 * w * air.rho * eta)
    const s = (wd / 2) * Math.sqrt((w * air.rho) / eta) // ≈ 280 → 다음 항 (1/s³) 상대 크기 < 1e-4
    expect(s).toBeGreaterThan(200)
    const R = ((2 * t) / wd) * Math.sqrt((w * air.rho * eta) / 2) + (4 * eta * t) / (wd * wd)
    expect((z.re - end) / R).toBeCloseTo(1, 4)
  })

  it('판 질량 법칙: TL = 10·log₁₀(1 + (ωm/2ρc)²) (수직 입사, 해석해)', () => {
    for (const id of ['solidWood', 'glass'] as const) {
      const L = resolveGrilleMaterial({ material: id })
      const m = (GRILLE_MATERIALS[id].density ?? 0) * L.thickness
      for (const f of [100, 1000, 5000]) {
        const w = 2 * Math.PI * f
        const TL = -20 * Math.log10(normalTransmission(L, f, air).abs())
        expect(TL).toBeCloseTo(10 * Math.log10(1 + ((w * m) / (2 * rc)) ** 2), 9)
      }
    }
  })

  it('판 일치 주파수: f = f_c/sin²θ 에서 질량·강성이 상쇄 → Z = 손실 저항만', () => {
    const L = resolveGrilleMaterial({ material: 'glass' })
    const fc = coincidenceFrequency(L, air)
    // 판유리 경험식 f_c ≈ 12.8/t[mm] kHz 와 10 % 안
    expect(Math.abs(fc / (12800 / 4) - 1)).toBeLessThan(0.1)
    const st = Math.sin(Math.PI / 3)
    const f = fc / (st * st)
    const z = plateImpedance(L, 2 * Math.PI * f, st, air)
    expect(Math.abs(z.im / z.re)).toBeLessThan(1e-6)
  })

  it('순금 메쉬 = 금속 메쉬 (비트 단위 같은 투과)', () => {
    const a = resolveGrilleMaterial({ material: 'goldMesh' })
    const b = resolveGrilleMaterial({ material: 'metalMesh' })
    for (const f of [50, 1000, 12345, 20000])
      for (const c of [1, 0.7, 0.2]) {
        const ta = grilleTransmission(a, f, c, 0.015, air)
        const tb = grilleTransmission(b, f, c, 0.015, air)
        expect(ta.re).toBe(tb.re)
        expect(ta.im).toBe(tb.im)
      }
  })
})

describe('그릴–배플 틈', () => {
  it('얇은 막 + 틈: T = T₀/(1 − R·e^{−2jks}), R = Z/(Z + 2ρc) (해석해와 같음)', () => {
    const Rf = 300
    const L = resistiveLayer(Rf)
    const s = 0.02
    for (const f of [500, 3000, 7000]) {
      const k = (2 * Math.PI * f) / air.c
      const T0 = 1 / (1 + Rf / (2 * rc))
      const R = Rf / (Rf + 2 * rc)
      const e = new Complex(Math.cos(2 * k * s), -Math.sin(2 * k * s))
      const ref = new Complex(T0).div(new Complex(1).sub(e.scale(R)))
      const T = grilleTransmission(L, f, 1, s, air)
      expect(T.re).toBeCloseTo(ref.re, 12)
      expect(T.im).toBeCloseTo(ref.im, 12)
    }
  })

  it('빗살: f = c/(4s) 에서 최대 손실 1/(1 + Z/ρc), f = c/(2s) 에서 손실 0', () => {
    const Rf = 200
    const L = resistiveLayer(Rf)
    const s = 0.015
    const fMax = air.c / (4 * s)
    const fZero = air.c / (2 * s)
    expect(grilleTransmission(L, fMax, 1, s, air).abs()).toBeCloseTo(1 / (1 + Rf / rc), 12)
    expect(grilleTransmission(L, fZero, 1, s, air).abs()).toBeCloseTo(1, 12)
    // 촘촘한 격자에서 |T| 최솟값 위치 = c/(4s)
    const fs = logFrequencies(1000, 10000, 2000)
    let iMin = 0
    for (let i = 1; i < fs.length; i++)
      if (grilleTransmission(L, fs[i], 1, s, air).abs() < grilleTransmission(L, fs[iMin], 1, s, air).abs()) iMin = i
    expect(Math.abs(fs[iMin] / fMax - 1)).toBeLessThan(0.002)
  })

  it('틈 0 이면 얇은 막은 투명 (속도원이 그대로 민다) — 막힌 판은 예외 (τ)', () => {
    expect(grilleTransmission(resistiveLayer(800), 5000, 1, 0, air).abs()).toBeCloseTo(1, 12)
    const wood = resolveGrilleMaterial({ material: 'solidWood' })
    expect(grilleTransmission(wood, 1000, 1, 0, air).abs()).toBeCloseTo(normalTransmission(wood, 1000, air).abs(), 12)
  })

  it('콘 깊이 분포는 빗살을 얕게 한다 (반사 평균 |r̄| < 1)', () => {
    const L = resistiveLayer(300)
    const s = 0.015
    const f = air.c / (4 * s)
    const flat = grilleTransmission(L, f, 1, s, air).abs()
    const cone = grilleTransmission(L, f, 1, s, air, [{ fraction: 0.5, spread: 0.04 }]).abs()
    expect(cone).toBeGreaterThan(flat)
  })

  // 대표값 근거: 얇은 폴리 천의 측정 응답 차 ±0.5 dB (grille.ts 재질 표 주석)
  it('천 그릴 손실 < 0.5 dB (≤ 10 kHz, 틈 5–25 mm, 평평한 배플 최악 조건)', () => {
    const L = resolveGrilleMaterial({ material: 'cloth' })
    for (const s of [0.005, 0.01, 0.015, 0.02, 0.025])
      for (const f of logFrequencies(20, 10000, 48)) expect(insertionLossDb(L, f, s, air)).toBeLessThan(0.5)
  })

  it('모든 재질이 유한한 투과를 낸다 (20 Hz–20 kHz, 여러 각도)', () => {
    for (const id of GRILLE_MATERIAL_IDS) {
      const L = resolveGrilleMaterial({ material: id })
      for (const f of logFrequencies(20, 20000, 6))
        for (const c of [1, 0.5, 0.1, -0.3]) {
          const T = grilleTransmission(L, f, c, 0.015, air)
          expect(Number.isFinite(T.re) && Number.isFinite(T.im)).toBe(true)
          // 질량 막 + 틈 공기 = Helmholtz 공진 (속도원이 밀면 키운다): 나무 살 +8.8 dB @ 12 kHz, 타공판 +4.8 dB 가 최대
          expect(T.abs()).toBeLessThan(3)
        }
    }
  })
})

describe('모양 기하', () => {
  it('둥근 사각 깎기: 모서리 반지름 < 폭이면 안쪽은 뾰족한 사각 (정확한 erosion)', () => {
    const outer = outlinePolygon({ kind: 'rect', width: 0.2, height: 0.3, cornerRadius: 0.01 })
    const inner = erodePolygon(outer, 0.015)!
    expect(inner).not.toBeNull()
    expect(polygonArea(inner)).toBeCloseTo((0.2 - 0.03) * (0.3 - 0.03), 8)
  })

  it('둥근 사각 깎기: 반지름 > 폭이면 반지름 r − w 의 둥근 사각', () => {
    const outer = outlinePolygon({ kind: 'rect', width: 0.2, height: 0.3, cornerRadius: 0.04 }, 32)
    const inner = erodePolygon(outer, 0.015)!
    const r = 0.025
    const exact = (0.2 - 0.03) * (0.3 - 0.03) - (4 - Math.PI) * r * r
    expect(Math.abs(polygonArea(inner) / exact - 1)).toBeLessThan(2e-3)
  })

  it('오목 별: 안쪽 윤곽이 꼬이지 않고 모든 점이 바깥 경계에서 폭만큼 떨어진다', () => {
    const star: Pt[] = Array.from({ length: 10 }, (_, i) => {
      const a = Math.PI / 2 + (i * Math.PI) / 5
      const r = i % 2 === 0 ? 0.15 : 0.07
      return [r * Math.cos(a), r * Math.sin(a)]
    })
    expect(polygonSelfIntersects(star)).toBe(false)
    const inner = erodePolygon(star, 0.01)
    expect(inner).not.toBeNull()
    expect(polygonSelfIntersects(inner!)).toBe(false)
    expect(pointInPolygon([0, 0], inner!)).toBe(true)
    // 폭이 너무 넓으면 열린 곳이 없음
    expect(erodePolygon(star, 0.08)).toBeNull()
  })

  it('자기 교차 다각형 (나비넥타이) 검출', () => {
    expect(polygonSelfIntersects([[0, 0], [1, 1], [1, 0], [0, 1]])).toBe(true)
    expect(polygonSelfIntersects([[0, 0], [1, 0], [1, 1], [0, 1]])).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 장면
// ---------------------------------------------------------------------------

const TW: DriverModel = {
  ...DRIVER_LIBRARY.find((d) => d.id === 'tw25')!,
  geometry: { ...DRIVER_LIBRARY.find((d) => d.id === 'tw25')!.geometry, acousticCenterDepth: 0 },
}

/** 0.3 × 0.3 배플 위 트위터 (uv), 축상 2 m */
function tweeterScene(uv: readonly [number, number], grilles?: Grille[]): SpeakerScene {
  return {
    version: 1,
    name: 'tw',
    enclosures: [{ id: 'box', name: 'box', size: [0.3, 0.3, 0.25], position: [0, 0, 0], yawDeg: 0, wall: 0.018, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 't',
        name: 't',
        kind: 'driver',
        modelId: 'tw25',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'amp', minus: 'gnd' },
      },
    ],
    network: { ampNode: 'amp', parts: [] },
    drive: { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null },
    listening: { position: [uv[0], uv[1], 0.125 + 2] },
    driverModels: [TW],
    ...(grilles ? { grilles } : {}),
  }
}

/** 0.3 × 0.3 면 전체를 덮는 사각 그릴, 안쪽 개구 반폭 = 0.15 − frameWidth */
function rectGrille(over: Partial<Grille> = {}): Grille {
  return {
    id: 'g',
    name: 'g',
    enclosureId: 'box',
    face: '+z',
    center: [0, 0],
    shape: { kind: 'rect', width: 0.3, height: 0.3, cornerRadius: 0 },
    material: { material: 'cloth' },
    standoff: 0.015,
    frameWidth: 0.015,
    frameEdgeRadius: 0,
    attached: true,
    ...over,
  }
}

/** 투명 막 (R = 0) 으로 프레임 회절만: 그릴 장면 / 같은 막 프레임 폭 0 장면 의 dB 비 */
const CLEAR = { material: 'metalMesh', openArea: 0.999999, holeSize: 0.05, thickness: 1e-6 } as const

/** 프레임이 만든 축상 잔물결 = (프레임 있음 − 프레임 폭 0) dB 의 최대 − 최소 */
function frameRipple(scene: SpeakerScene, g: Grille, f: Float64Array, opts: SceneOptions = {}): number {
  const a = simulateScene({ ...scene, grilles: [g] }, f, air, opts).splDb
  const b = simulateScene({ ...scene, grilles: [{ ...g, frameWidth: 0 }] }, f, air, opts).splDb
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < f.length; i++) {
    const d = a[i] - b[i]
    lo = Math.min(lo, d)
    hi = Math.max(hi, d)
  }
  return hi - lo
}

/**
 * 프레임 회절음 에너지 비 = mean_f |p_frame − p_bare|² / |p_bare|² (복소 차 — 잔물결 꼭짓점 위치와 무관한 세기 척도).
 * 두 장면은 방사체 기하가 같아 위상 기준 거리도 같다.
 */
function frameEnergy(scene: SpeakerScene, g: Grille, f: Float64Array): number {
  const a = simulateScene({ ...scene, grilles: [g] }, f, air)
  const b = simulateScene({ ...scene, grilles: [{ ...g, frameWidth: 0 }] }, f, air)
  const p = (r: typeof a, i: number) => new Complex(Math.cos(r.splPhase[i]), Math.sin(r.splPhase[i])).scale(10 ** (r.splDb[i] / 20))
  let s = 0
  for (let i = 0; i < f.length; i++) {
    const pb = p(b, i)
    s += p(a, i).sub(pb).abs() ** 2 / pb.abs() ** 2
  }
  return s / f.length
}

describe('그릴 장면', () => {
  const f = logFrequencies(200, 20000, 24)

  it('attached: false = 그릴 없음 (비트 단위, halfSpace·freeSpace+회절)', () => {
    const base = TWO_WAY_SEALED
    const off = { ...base, grilles: [{ ...rectGrille({ enclosureId: 'box', shape: { kind: 'rect', width: 0.2, height: 0.34, cornerRadius: 0 } }), attached: false }] }
    for (const opts of [{}, { space: 'freeSpace', diffraction: true }] as SceneOptions[]) {
      const a = simulateScene(base, f, air, opts)
      const b = simulateScene(off, f, air, opts)
      expect(Array.from(b.splDb)).toEqual(Array.from(a.splDb))
      expect(Array.from(b.splPhase)).toEqual(Array.from(a.splPhase))
    }
    const empty = simulateScene({ ...base, grilles: [] }, f, air)
    expect(Array.from(empty.splDb)).toEqual(Array.from(simulateScene(base, f, air).splDb))
  })

  it('개구 밖 방사체에는 그릴이 걸리지 않는다', () => {
    const g = rectGrille({ shape: { kind: 'rect', width: 0.1, height: 0.1, cornerRadius: 0 }, center: [0.09, 0.09], material: { material: 'solidWood' } })
    const sol = solveScene(tweeterScene([-0.08, -0.08], [g]), f, air)
    expect(sol.radiators[0].grille).toBeUndefined()
    const sol2 = solveScene(tweeterScene([0.09, 0.09], [g]), f, air)
    expect(sol2.radiators[0].grille?.grilleId).toBe('g')
  })

  it('프레임 회절 극한: standoff → 0, frameWidth → 0 이면 효과 → 0 (연속)', () => {
    const s = tweeterScene([0, 0.1])
    const g = rectGrille({ material: CLEAR })
    const full = frameEnergy(s, g, f)
    expect(full).toBeGreaterThan(1e-5)
    // 작은 값에서 에너지가 줄어드는 차수: h → 0 이면 S ∝ h² (에너지 ∝ h⁴), w → 0 이면 W ∝ w (에너지 ∝ w²)
    const h1 = frameEnergy(s, { ...g, standoff: 1e-3 }, f)
    const h2 = frameEnergy(s, { ...g, standoff: 1e-4 }, f)
    const w1 = frameEnergy(s, { ...g, frameWidth: 1e-3 }, f)
    const w2 = frameEnergy(s, { ...g, frameWidth: 1e-4 }, f)
    expect(h2).toBeLessThan(full * 1e-6)
    expect(h2 / h1).toBeLessThan(2e-3)
    expect(w2).toBeLessThan(full * 1e-3)
    expect(w2 / w1).toBeLessThan(0.02)
    // 세기 함수 자체도 0 으로 연속
    expect(Math.hypot(frameEdgeStrength(100, 0, 0).re, frameEdgeStrength(100, 0, 0).im)).toBe(0)
    expect(stepFactor(100, 0.05, 0)).toBe(0)
    // πN ≈ k·h²/(2ρ) = 100·1e-12/0.1 = 1e-9
    expect(stepFactor(100, 0.05, 1e-6)).toBeLessThan(1.01e-9)
  })

  it('프레임 회절 극한: 모서리가 둥글수록 고역 회절이 약하다', () => {
    const s = tweeterScene([0, 0.1])
    const fh = logFrequencies(4000, 20000, 24)
    const e0 = frameEnergy(s, rectGrille({ material: CLEAR }), fh)
    const e3 = frameEnergy(s, rectGrille({ material: CLEAR, frameEdgeRadius: 0.003 }), fh)
    const e10 = frameEnergy(s, rectGrille({ material: CLEAR, frameEdgeRadius: 0.01 }), fh)
    const e20 = frameEnergy(s, rectGrille({ material: CLEAR, frameEdgeRadius: 0.02 }), fh)
    expect(e3).toBeLessThan(e0)
    expect(e10).toBeLessThan(e3)
    expect(e20).toBeLessThan(e10)
    for (const k of [50, 100, 300]) {
      const a = frameEdgeStrength(k, 0.015, 0)
      const c = frameEdgeStrength(k, 0.015, 0.01)
      expect(Math.hypot(c.re, c.im)).toBeLessThan(Math.hypot(a.re, a.im))
    }
  })

  it('프레임 회절 극한: 진동판에서 멀수록 약하다', () => {
    // (a) 트위터를 위쪽 프레임 (안쪽 모서리 v = 0.135) 가까이 → 아래로 (가운데는 네 변이 같은 거리라 겹쳐 더해지므로 뺌)
    const g = rectGrille({ material: CLEAR })
    const e = [0.115, 0.09, 0.05].map((v) => frameEnergy(tweeterScene([0, v]), g, f))
    for (let i = 1; i < e.length; i++) expect(e[i]).toBeLessThan(e[i - 1])
    // (b) 가운데 트위터를 둘러싼 정사각 프레임의 안쪽 반폭 a 를 키움 (모양이 같고 거리만 다름)
    const fw = 0.015
    const c = [0.03, 0.06, 0.12].map((a) =>
      frameEnergy(tweeterScene([0, 0]), rectGrille({ material: CLEAR, shape: { kind: 'rect', width: 2 * (a + fw), height: 2 * (a + fw), cornerRadius: 0 } }), f),
    )
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeLessThan(c[i - 1])
    // 턱 인자 S 도 거리에 단조 감소
    expect(stepFactor(200, 0.1, 0.015)).toBeLessThan(stepFactor(200, 0.02, 0.015))
  })

  it('15 mm 날카로운 프레임, 트위터 20 mm 옆: 축상 잔물결 (문헌 1–3 dB 보다 작게 나옴 — 보고서 참고)', () => {
    const r = frameRipple(tweeterScene([0, 0.115]), rectGrille({ material: CLEAR }), logFrequencies(1000, 20000, 48))
    expect(r).toBeGreaterThan(0.2)
    expect(r).toBeLessThan(3)
  })

  it('방·스피노라마가 그릴 장면에서 돈다', () => {
    const g: Grille = {
      ...rectGrille({ shape: { kind: 'rect', width: 0.2, height: 0.34, cornerRadius: 0.01 } }),
      material: { material: 'sculptedFoam' },
    }
    const scene: SpeakerScene = { ...TWO_WAY_SEALED, grilles: [g] }
    const fr = logFrequencies(100, 16000, 6)
    const sol = solveScene(scene, fr, air)
    expect(sol.radiators.every((r) => r.grille)).toBe(true)
    const spin = spinorama(sol, { center: [0, 0.17, 0.12], forward: [0, 0, 1], distance: 2 })
    expect(spin.onAxis.every(Number.isFinite)).toBe(true)
    const room = roomResponse(
      sol,
      {
        size: [4, 2.5, 5],
        origin: [-2, 0, -1],
        surfaces: { '-x': 'gypsum', '+x': 'gypsum', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'curtain' },
      },
      scene.listening.position,
      { spherePoints: 32, maxOrder: 1 },
    )
    expect(room.splDb.every(Number.isFinite)).toBe(true)
  })

  it('막힌 판 그릴은 1 kHz 에서 20 dB 넘게 막는다, 천은 0.5 dB 안', () => {
    const fk = Float64Array.of(1000)
    const bare = simulateScene(tweeterScene([0, 0]), fk, air).splDb[0]
    const wood = simulateScene(tweeterScene([0, 0], [rectGrille({ material: { material: 'solidWood' }, frameWidth: 0 })]), fk, air).splDb[0]
    const cloth = simulateScene(tweeterScene([0, 0], [rectGrille({ frameWidth: 0 })]), fk, air).splDb[0]
    expect(bare - wood).toBeGreaterThan(20)
    expect(Math.abs(bare - cloth)).toBeLessThan(0.5)
  })

  describe('방: 저역 모드 합에도 같은 T', () => {
    const ROOM = {
      size: [4, 2.5, 5],
      origin: [-2, 0, -1],
      surfaces: { '-x': 'gypsum', '+x': 'gypsum', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'curtain' },
    } as const
    const fr = logFrequencies(20, 2000, 12)
    const opts = { spherePoints: 32, maxOrder: 1 }
    const face = { kind: 'rect', width: 0.2, height: 0.34, cornerRadius: 0 } as const

    for (const material of ['solidWood', 'glass'] as const) {
      it(`${material}: 모드 대역 방사체별 기여 = 그릴 없음 × T, 고역 직접음도 같은 T`, () => {
        const g = rectGrille({ shape: face, frameWidth: 0, material: { material } })
        const bareSol = solveScene(TWO_WAY_SEALED, fr, air)
        const sol = solveScene({ ...TWO_WAY_SEALED, grilles: [g] }, fr, air)
        const L = TWO_WAY_SEALED.listening.position
        const bare = roomResponse(bareSol, ROOM, L, opts)
        const with_ = roomResponse(sol, ROOM, L, opts)
        const dBare = sceneField(bareSol, L, { space: 'freeSpace', diffraction: true })
        const dWith = sceneField(sol, L, { space: 'freeSpace', diffraction: true })
        let checked = 0
        sol.radiators.forEach((r, j) => {
          const gl = r.grille!
          const d = [L[0] - r.position[0], L[1] - r.position[1], L[2] - r.position[2]]
          const cosT = (d[0] * r.axis[0] + d[1] * r.axis[1] + d[2] * r.axis[2]) / Math.hypot(d[0], d[1], d[2])
          for (let i = 0; i < fr.length; i++) {
            const T = grilleTransmission(gl.layer, fr[i], cosT, gl.standoff, air, gl.reflectors)
            // 고역 직접음 (프레임 없음): sceneField 비 = T (모든 주파수)
            const hb = new Complex(dBare.radiators[j].re[i], dBare.radiators[j].im[i])
            const hw = new Complex(dWith.radiators[j].re[i], dWith.radiators[j].im[i])
            expect(hw.div(hb).sub(T).abs() / T.abs()).toBeLessThan(1e-9)
            if (fr[i] >= bare.transition.fromHz) continue
            // 이음 아래 (가중치 0): 방사체 기여 = 모드 합 → 비 = T
            const b = new Complex(bare.radiators[j].re[i], bare.radiators[j].im[i])
            const w = new Complex(with_.radiators[j].re[i], with_.radiators[j].im[i])
            expect(w.div(b).sub(T).abs() / T.abs()).toBeLessThan(1e-9)
            checked++
          }
        })
        expect(checked).toBeGreaterThan(10)
        // 합계도 저역에서 투과 손실만큼 내려간다 (두 방사체의 T 가 거의 같음 → 1 dB 안)
        const i100 = fr.findIndex((x) => x >= 100)
        const T100 = sol.radiators[0].grille!
        const loss = -20 * Math.log10(grilleTransmission(T100.layer, fr[i100], 1, T100.standoff, air).abs())
        expect(loss).toBeGreaterThan(5)
        expect(Math.abs(bare.splDb[i100] - with_.splDb[i100] - loss)).toBeLessThan(1)
      })
    }

    it('attached: false 면 방 응답이 비트 단위 같다', () => {
      const g = { ...rectGrille({ shape: face, material: { material: 'solidWood' } }), attached: false }
      const a = roomResponse(solveScene(TWO_WAY_SEALED, fr, air), ROOM, TWO_WAY_SEALED.listening.position, opts)
      const b = roomResponse(solveScene({ ...TWO_WAY_SEALED, grilles: [g] }, fr, air), ROOM, TWO_WAY_SEALED.listening.position, opts)
      expect(Array.from(b.splDb)).toEqual(Array.from(a.splDb))
      expect(Array.from(b.splPhase)).toEqual(Array.from(a.splPhase))
    })
  })

  it('그릴 개구 계산: 면 전체 사각 − 프레임 폭', () => {
    const o = grilleOpening(rectGrille())!
    expect(polygonArea(o)).toBeCloseTo(0.27 * 0.27, 10)
  })
})
