import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { besselJ } from '../sim/special'
import { logFrequencies } from '../sim/sweep'
import type { Aperture } from './directivity'
import { TWO_WAY_SEALED } from './examples'
import { solveScene, type SceneSolution, type SolvedRadiator } from './physics'
import {
  EARLY_REFLECTIONS,
  LISTENING_WINDOW,
  MAP_ANGLES,
  SP_WEIGHTS,
  SPIN_POINTS,
  spinDirection,
  spinFrame,
  spinorama,
  spWeight,
} from './spinorama'
import type { Vec3 } from './types'

/** 원점·축 +z 방사체 하나, U = 1 m³/s 인 가짜 풀이 (directivity.test 와 같은 구성) */
function oneRadiator(aperture: Aperture, freqs: Float64Array): SceneSolution {
  const nf = freqs.length
  const r: SolvedRadiator = {
    connectorId: 'x',
    wayId: 'x',
    kind: 'driver',
    side: 'A',
    position: [0, 0, 0],
    baffle: null,
    axis: [0, 0, 1],
    aperture,
    uRe: new Float64Array(nf).fill(1),
    uIm: new Float64Array(nf),
  }
  const empty = new Float64Array(nf)
  return { freqs, air, radiators: [r], impedanceMag: empty, impedancePhase: empty, drivers: {}, channels: {}, ports: {}, prs: {} }
}

const maxAbs = (a: Float64Array, b: Float64Array) => a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0)

describe('각도 집합 · 가중치', () => {
  it('70 방향이 모두 다르고 단위 벡터, 0°·180° 는 두 궤도가 공유', () => {
    expect(SPIN_POINTS.length).toBe(70)
    const fr = spinFrame([0, 0, 1])
    const dirs = SPIN_POINTS.map((p) => spinDirection(fr, p))
    for (const d of dirs) expect(Math.hypot(...d)).toBeCloseTo(1, 14)
    for (let i = 0; i < dirs.length; i++)
      for (let j = i + 1; j < dirs.length; j++) expect(Math.hypot(...dirs[i].map((x, k) => x - dirs[j][k]))).toBeGreaterThan(0.17)
    // 수평 +90° = side (+x), 수직 +90° = 위 (+y)
    expect(spinDirection(fr, { orbit: 'h', angle: 90 })[0]).toBeCloseTo(1, 14)
    expect(spinDirection(fr, { orbit: 'v', angle: 90 })[1]).toBeCloseTo(1, 14)
  })

  it('곡선별 점 개수: LW 9, ER 바닥 3·천장 3·앞벽 7·옆벽 10·뒷벽 3', () => {
    expect(LISTENING_WINDOW.length).toBe(9)
    expect(Object.fromEntries(Object.entries(EARLY_REFLECTIONS).map(([k, v]) => [k, v.length]))).toEqual({
      floor: 3,
      ceiling: 3,
      front: 7,
      side: 10,
      rear: 3,
    })
  })

  it('SP 가중치: 대칭, |θ| 증가에 단조 증가 (0…90°), 70점 합 = 0.996375 (표준 값 그대로, 1 과 0.4 % 차)', () => {
    for (let a = 0; a <= 180; a += 10) expect(spWeight(a)).toBe(spWeight(-a))
    for (let a = 10; a <= 80; a += 10) expect(spWeight(180 - a)).toBe(spWeight(a))
    for (let i = 1; i < SP_WEIGHTS.length; i++) expect(SP_WEIGHTS[i]).toBeGreaterThan(SP_WEIGHTS[i - 1])
    const sum = SPIN_POINTS.reduce((s, p) => s + spWeight(p.angle), 0)
    expect(sum).toBeCloseTo(0.996374948, 9)
  })
})

describe('곡선', () => {
  const F = logFrequencies(100, 20000, 6)

  it('작은 단극 (개구 0, freeSpace 회절 없음): 모든 곡선 = 축상, DI = 0 dB, 지도 = 0 dB (1e-9)', () => {
    const s = spinorama(oneRadiator({ kind: 'circle', radius: 0 }, F), {
      center: [0, 0, 0],
      forward: [0, 0, 1],
      field: { space: 'freeSpace' },
    })
    for (const c of [s.listeningWindow, s.earlyReflections, s.soundPower, s.pir, ...Object.values(s.early)])
      expect(maxAbs(c, s.onAxis)).toBeLessThan(1e-9)
    for (const d of [s.erDi, s.spDi]) for (const x of d) expect(Math.abs(x)).toBeLessThan(1e-9)
    for (const row of [...s.horizontalMap, ...s.verticalMap]) for (const x of row) expect(Math.abs(x)).toBeLessThan(1e-9)
    // 1 m 환산: 4π 단극 |p| = ωρ|U|/(4π·1 m)
    F.forEach((f, i) => {
      const p = (2 * Math.PI * f * air.rho) / (4 * Math.PI)
      expect(s.onAxis[i]).toBeCloseTo(20 * Math.log10(p / 20e-6), 9)
    })
  })

  it('측정 거리와 무관 (원거리 단일 음원, 1 m 환산 역제곱)', () => {
    const sol = oneRadiator({ kind: 'circle', radius: 0.05 }, F)
    const a = spinorama(sol, { center: [0, 0, 0], forward: [0, 0, 1], field: { space: 'freeSpace' }, distance: 2 })
    const b = spinorama(sol, { center: [0, 0, 0], forward: [0, 0, 1], field: { space: 'freeSpace' }, distance: 7 })
    expect(maxAbs(a.soundPower, b.soundPower)).toBeLessThan(1e-9)
    expect(maxAbs(a.onAxis, b.onAxis)).toBeLessThan(1e-9)
  })

  it('PIR = 0.12·LW + 0.44·ER + 0.44·SP (에너지), DI = LW − ER / LW − SP', () => {
    const s = spinorama(oneRadiator({ kind: 'circle', radius: 0.08 }, F), { center: [0, 0, 0], forward: [0, 0, 1] })
    const e = (x: number) => 10 ** (x / 10)
    s.pir.forEach((x, i) => {
      const ref = 0.12 * e(s.listeningWindow[i]) + 0.44 * e(s.earlyReflections[i]) + 0.44 * e(s.soundPower[i])
      expect(e(x) / ref).toBeCloseTo(1, 12)
      expect(s.spDi[i]).toBeCloseTo(s.listeningWindow[i] - s.soundPower[i], 12)
      expect(s.erDi[i]).toBeCloseTo(s.listeningWindow[i] - s.earlyReflections[i], 12)
    })
  })

  it('지도: 0° 줄은 0 dB, −180° 줄 = 180° 줄, 5° 간격 73개 (CTA 10° 점 포함)', () => {
    const s = spinorama(oneRadiator({ kind: 'circle', radius: 0.08 }, F), { center: [0, 0, 0], forward: [0, 0, 1] })
    expect(MAP_ANGLES.length).toBe(73)
    expect(MAP_ANGLES[1] - MAP_ANGLES[0]).toBe(5)
    expect(s.horizontalMap.length).toBe(73)
    const zero = MAP_ANGLES.indexOf(0)
    const last = MAP_ANGLES.length - 1
    for (const m of [s.horizontalMap, s.verticalMap]) {
      for (const x of m[zero]) expect(x).toBe(0)
      expect(Array.from(m[0])).toEqual(Array.from(m[last]))
    }
  })

  it('피스톤 (freeSpace, 앞뒤 대칭 4π): CTA SP − 축상 vs 촘촘한 구면 적분 −DI_Kinsler', () => {
    // 4π 피스톤 (D(θ) = D(180° − θ)) 의 구면 평균 |D|² = ∫₀^{π/2} D² sinθ dθ = (2/(ka)²)(1 − J₁(2ka)/ka) — 정확해
    const a = 0.08
    const kas = [0.1, 0.5, 1, 2, 3, 4, 5, 6, 8, 10]
    const freqs = Float64Array.from(kas, (ka) => ((ka / a) * air.c) / (2 * Math.PI))
    const s = spinorama(oneRadiator({ kind: 'circle', radius: a }, freqs), {
      center: [0, 0, 0],
      forward: [0, 0, 1],
      field: { space: 'freeSpace' },
    })
    // CTA 가중은 두 궤도 위 70점의 넓이 근사라 축 대칭 패턴에서도 정확하지 않다: 축 가까이 (10°–30°) 점에
    // 축 대칭 띠 넓이보다 큰 몫을 준다 (|θ| = 10° 4점 합 4w/Σw = 0.0190 vs 띠 sin10°·sin5° = 0.0151).
    // 그래서 빔이 좁아질수록 (ka ≳ 2) CTA SP 가 정확해보다 높다. 측정: ka ≤ 1 은 0.04 dB 이하, 최대 0.62 dB (ka = 4).
    // 허용: ka ≤ 1 → 0.05 dB, 그 위 → +0.0 … +0.7 dB (부호 고정: 항상 CTA 가 높음)
    kas.forEach((ka, i) => {
      const exact = 10 * Math.log10((2 / (ka * ka)) * (1 - besselJ(1, 2 * ka) / ka))
      const gap = s.soundPower[i] - s.onAxis[i] - exact
      if (ka <= 1) expect(Math.abs(gap), `ka=${ka}`).toBeLessThan(0.05)
      else {
        expect(gap, `ka=${ka}`).toBeGreaterThan(0)
        expect(gap, `ka=${ka}`).toBeLessThan(0.7)
      }
    })
  })

  it('회전 중심·0° 방향: 축상 = 중심 + forward·r 점의 음압 (1 m 환산), forward 길이와 무관', () => {
    const sol = oneRadiator({ kind: 'circle', radius: 0.05 }, F)
    const fwd: Vec3 = [0.3, 0.2, 1]
    const a = spinorama(sol, { center: [0, 0, 0], forward: fwd, distance: 3, field: { space: 'freeSpace' } })
    const b = spinorama(sol, { center: [0, 0, 0], forward: [0.6, 0.4, 2], distance: 3, field: { space: 'freeSpace' } })
    expect(maxAbs(a.onAxis, b.onAxis)).toBeLessThan(1e-12)
    // 축에서 벗어난 방향이라 D(θ) 가 들어감: θ = 축 (0,0,1) 과 fwd 사이
    const cos = 1 / Math.hypot(...fwd)
    F.forEach((f, i) => {
      const x = ((2 * Math.PI * f) / air.c) * 0.05 * Math.sqrt(1 - cos * cos)
      const D = (2 * besselJ(1, x)) / x
      const p = (2 * Math.PI * f * air.rho * Math.abs(D)) / (4 * Math.PI)
      expect(a.onAxis[i]).toBeCloseTo(20 * Math.log10(p / 20e-6), 6)
    })
  })
})

describe('2웨이 예제 성능', () => {
  it('70점 × 1/24 옥타브 10 Hz–20 kHz (freeSpace + 회절) 계산 시간, 수평 30°·60° 값', () => {
    const F = logFrequencies(10, 20000, 24)
    const sol = solveScene(TWO_WAY_SEALED, F, air)
    const tw = sol.radiators.find((r) => r.connectorId === 'tweeter')!
    const L = TWO_WAY_SEALED.listening.position
    const opts = { center: tw.position, forward: [L[0] - tw.position[0], L[1] - tw.position[1], L[2] - tw.position[2]] as Vec3 }
    spinorama(sol, opts) // 워밍업 (JIT)
    const t0 = performance.now()
    const s = spinorama(sol, opts)
    const ms = performance.now() - t0
    const t1 = performance.now()
    solveScene(TWO_WAY_SEALED, F, air)
    const solveMs = performance.now() - t1
    const pick = (fx: number) => F.findIndex((x) => x >= fx)
    const row = (deg: number) => s.horizontalMap[MAP_ANGLES.indexOf(deg)]
    const pts = [500, 1000, 2000, 5000, 10000].map((fx) => {
      const i = pick(fx)
      return `${fx} Hz: 30° ${row(30)[i].toFixed(1)} / 60° ${row(60)[i].toFixed(1)} dB`
    })
    const range = (a: Float64Array) => `${Math.min(...a).toFixed(1)}…${Math.max(...a).toFixed(1)}`
    console.info(`[perf] 스피노라마 2웨이: ${F.length} 점 × 70 방향, ${ms.toFixed(0)} ms (+ 회로 ${solveMs.toFixed(0)} ms)`)
    console.info(`[spin] 2웨이 수평 (축상 대비) ${pts.join(', ')}`)
    console.info(`[spin] SP DI ${range(s.spDi)} dB, ER DI ${range(s.erDi)} dB`)
    expect(s.onAxis.length).toBe(F.length)
    // 목표 Worker 안 1 s 미만. CI 편차 감안해 실패 기준은 넉넉히
    expect(ms).toBeLessThan(2000)
    // 저역은 무지향 (DI ≈ 0, 회절 배플 스텝 위로는 조금 +), 고역은 트위터가 좁아져 DI 가 커진다
    expect(Math.abs(s.spDi[pick(30)])).toBeLessThan(0.5)
    expect(s.spDi[pick(15000)]).toBeGreaterThan(4)
  })
})
