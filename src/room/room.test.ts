import { describe, expect, it } from 'vitest'
import { TWO_WAY_SEALED } from '../scene/examples'
import { sceneField, type SceneSolution, type SolvedRadiator } from '../scene/physics'
import type { FaceId, RoomSpec, Vec3 } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import {
  absorptionArea,
  fibonacciSphere,
  imagePoints,
  insideRoom,
  meanAbsorption,
  mirrorPoint,
  roomAbsorption,
  roomSurface,
  roomVolume,
  type AbsorptionFn,
} from './geometry'
import { imageField } from './images'
import { ABSORPTION, absorptionAt, interpBands, OCTAVE_BANDS, reflectionMagnitude, ROOM_MATERIAL_IDS } from './materials'
import { modalGreen, modalPair, modeCountEstimate, modeDecay, modeFrequency, roomModes } from './modes'
import { crossfadeWeight, roomResponse, roomRt60, simulateRoomScene } from './response'
import { eyringRt60, radiatedPower, reverberantPressureSquared, roomConstant, sabineRt60, schroederFrequency } from './reverb'

const air = STANDARD_AIR
const { rho, c } = air

/** 단극 하나 (체적속도 U 일정) 의 가짜 회로 풀이 — sceneField 자유 공간이면 p = jωρU e^{−jkr}/(4πr) */
function monopoles(freqs: Float64Array, sources: readonly { position: Vec3; U: number }[]): SceneSolution {
  const radiators: SolvedRadiator[] = sources.map((s, i) => ({
    connectorId: `m${i}`,
    wayId: `m${i}`,
    kind: 'driver',
    side: 'A',
    position: s.position,
    baffle: null,
    // 점음원 (반지름 0 → 지향성 없음, physics.withPointSources 와 같은 규약)
    axis: [0, 0, 1],
    aperture: { kind: 'circle', radius: 0 },
    uRe: new Float64Array(freqs.length).fill(s.U),
    uIm: new Float64Array(freqs.length),
  }))
  return { freqs, air, radiators, impedanceMag: new Float64Array(0), impedancePhase: new Float64Array(0), drivers: {}, channels: {}, ports: {}, prs: {} }
}

const constAlpha =
  (a: number): AbsorptionFn =>
  () =>
    a

const rigidRoom = (size: Vec3, material: RoomSpec['surfaces'][FaceId] = 'concrete'): RoomSpec => ({
  size,
  origin: [0, 0, 0],
  surfaces: { '-x': material, '+x': material, '-y': material, '+y': material, '-z': material, '+z': material },
})

describe('재질 흡음률', () => {
  it('모든 재질이 8 밴드, 0 < α ≤ 0.99', () => {
    for (const id of ROOM_MATERIAL_IDS) {
      expect(ABSORPTION[id]).toHaveLength(OCTAVE_BANDS.length)
      for (const a of ABSORPTION[id]) expect(a > 0 && a <= 0.99).toBe(true)
    }
  })

  it('로그 주파수 보간: 밴드 값 그대로, 밴드 사이 기하 평균 주파수에서 산술 평균, 표 밖은 끝 값', () => {
    const v = ABSORPTION.carpet
    OCTAVE_BANDS.forEach((f, i) => expect(interpBands(v, f)).toBeCloseTo(v[i], 12))
    expect(interpBands(v, Math.sqrt(500 * 1000))).toBeCloseTo((v[3] + v[4]) / 2, 12)
    expect(absorptionAt('carpet', 10)).toBe(v[0])
    expect(absorptionAt('carpet', 20000)).toBe(v[7])
  })

  it('|R| = √(1 − α)', () => {
    expect(reflectionMagnitude(0.36)).toBeCloseTo(0.8, 12)
    expect(reflectionMagnitude(0)).toBe(1)
  })
})

describe('방 기하', () => {
  const room = { size: [4, 2.5, 5] as Vec3, origin: [-2, -0.5, -1] as Vec3 }

  it('거울상 개수 = 차수 k 마다 4k² + 2, 1차는 면 거울 반사와 같음', () => {
    const p: Vec3 = [0.3, 0.7, 1.2]
    const imgs = imagePoints(room, p, 3)
    expect(imgs.filter((x) => x.order === 1)).toHaveLength(6)
    expect(imgs.filter((x) => x.order === 2)).toHaveLength(18)
    expect(imgs.filter((x) => x.order === 3)).toHaveLength(38)
    const faces: FaceId[] = ['-x', '+x', '-y', '+y', '-z', '+z']
    for (const x of imgs.filter((y) => y.order === 1)) {
      const fi = x.hits.findIndex((h) => h === 1)
      const m = mirrorPoint(room, faces[fi], p)
      for (let a = 0; a < 3; a++) expect(x.point[a]).toBeCloseTo(m[a], 12)
    }
    // 반사 횟수 합 = 차수
    for (const x of imgs) expect(x.hits.reduce((s, h) => s + h, 0)).toBe(x.order)
  })

  it('안쪽 판정', () => {
    expect(insideRoom(room, [0, 0, 0])).toBe(true)
    expect(insideRoom(room, [0, -0.6, 0])).toBe(false)
    expect(insideRoom(room, [1.95, 0, 0], 0.1)).toBe(false)
  })

  it('Fibonacci 구면 점: 단위 길이, 무게 중심 ≈ 0', () => {
    const pts = fibonacciSphere(128)
    for (const p of pts) expect(Math.hypot(...p)).toBeCloseTo(1, 12)
    const m = [0, 1, 2].map((a) => pts.reduce((s, p) => s + p[a], 0) / pts.length)
    for (const x of m) expect(Math.abs(x)).toBeLessThan(0.01)
  })
})

describe('방 모드 (해석해)', () => {
  const size: Vec3 = [5, 2.4, 3.7]

  it('모드 주파수 f = c/2·√((nx/Lx)² + (ny/Ly)² + (nz/Lz)²), 오름차순, 개수 ≈ Kuttruff 근사', () => {
    const modes = roomModes(size, constAlpha(0.05), 200, c)
    expect(modes[0].n).toEqual([0, 0, 0])
    expect(modes[1].n).toEqual([1, 0, 0])
    expect(modes[1].freq).toBeCloseTo(c / (2 * 5), 10)
    const m = modes.find((x) => x.n[0] === 2 && x.n[1] === 1 && x.n[2] === 1)!
    expect(m.freq).toBeCloseTo((c / 2) * Math.sqrt((2 / 5) ** 2 + (1 / 2.4) ** 2 + (1 / 3.7) ** 2), 10)
    expect(m.kind).toBe('oblique')
    for (let i = 1; i < modes.length; i++) expect(modes[i].freq).toBeGreaterThanOrEqual(modes[i - 1].freq)
    // 개수 근사식은 평균 개수 (계단 함수의 매끈한 근사) — 200 Hz 에서 ±10 % 안
    const n = modes.length - 1
    expect(n / modeCountEstimate(size, 200, c)).toBeGreaterThan(0.9)
    expect(n / modeCountEstimate(size, 200, c)).toBeLessThan(1.1)
  })

  it('모드 감쇠: 사선 모드 = Sabine δ = cA/(8V), 축 모드는 평행 벽 몫이 절반', () => {
    const alpha: AbsorptionFn = (face) => (face === '-y' ? 0.3 : 0.05)
    const V = roomVolume(size)
    const A = absorptionArea(size, alpha, 100)
    expect(modeDecay(size, [1, 1, 1], 100, alpha, c)).toBeCloseTo((c * A) / (8 * V), 12)
    // (1,0,0): x 벽 가중 2, 나머지 1 → c/(16V)·(2A_x + A_y + A_z)
    const Ax = 2 * 0.05 * size[1] * size[2]
    const Ay = (0.3 + 0.05) * size[0] * size[2]
    const Az = 2 * 0.05 * size[0] * size[1]
    expect(modeDecay(size, [1, 0, 0], 100, alpha, c)).toBeCloseTo((c / (16 * V)) * (2 * Ax + Ay + Az), 12)
  })

  it('첫 모드 아래 거의 딱딱한 방 = 압력 챔버 |p| ≈ ρc²|U|/(ωV)', () => {
    // f = 3 Hz, 첫 모드 34 Hz. 0 아닌 모드의 준정적 몫과 직접음 근장 항이 (ω/ω₁)²·… ≈ 1 % 수준 → 허용 3 %
    const modes = roomModes(size, constAlpha(0.001), 600, c)
    const src: Vec3 = [1.1, 0.4, 0.6]
    const rcv: Vec3 = [3.6, 1.2, 2.9]
    const pair = modalPair(modes, size, src, rcv, c)
    const U = 1e-3
    for (const f of [2, 3, 5]) {
      const w = 2 * Math.PI * f
      const g = modalGreen(pair, w)
      const p = w * rho * U * Math.hypot(g.re, g.im)
      expect(p / ((rho * c * c * U) / (w * roomVolume(size)))).toBeCloseTo(1, 1)
      expect(Math.abs(p / ((rho * c * c * U) / (w * roomVolume(size))) - 1)).toBeLessThan(0.03)
    }
  })

  it('음원이 x 가운데면 홀수 x 모드가 안 들린다 (ψ = cos(nπ/2) = 0)', () => {
    const modes = roomModes(size, constAlpha(0.05), 300, c)
    const even = modes.filter((m) => m.n[0] % 2 === 0)
    const src: Vec3 = [size[0] / 2, 0.5, 0.7]
    const rcv: Vec3 = [1.3, 1.1, 2.6]
    const all = modalPair(modes, size, src, rcv, c)
    const ev = modalPair(even, size, src, rcv, c)
    for (const f of [34.3, 50, 68.6, 120]) {
      const w = 2 * Math.PI * f
      const a = modalGreen(all, w)
      const b = modalGreen(ev, w)
      expect(Math.hypot(a.re - b.re, a.im - b.im) / Math.hypot(a.re, a.im)).toBeLessThan(1e-9)
    }
    // 음원을 옮기면 (1,0,0) 에서 차이가 커진다 (검사가 헛돌지 않음)
    const off = modalPair(modes, size, [1.0, 0.5, 0.7], rcv, c)
    const offEven = modalPair(even, size, [1.0, 0.5, 0.7], rcv, c)
    const w1 = 2 * Math.PI * modeFrequency(size, [1, 0, 0], c)
    const a = modalGreen(off, w1)
    const b = modalGreen(offEven, w1)
    expect(Math.hypot(a.re - b.re, a.im - b.im) / Math.hypot(a.re, a.im)).toBeGreaterThan(0.3)
  })

  it('작은 딱딱한 방: 거울상 합 = 모드 합 (매질 손실로 둘 다 수렴하는 같은 그린 함수)', () => {
    // 딱딱한 벽 + 모든 모드 같은 δ 는 매질 파수 k² = (ω² − 2jδω)/c² 와 같다 (분모 c²(k_n² − k²) = ω_n² − ω² + 2jδω).
    // 거울상: G = Σ e^{−jkR}/(4πR) (|R| = 1, 모든 거울상). Im k ≈ δ/c 라 반지름 110 m 밖 꼬리 < 0.2 %.
    // 모드: 4 kHz 까지 창 없이 — 잘라내기 오차 ≈ (2/π)/(K·r) × 직접음 몫 < 0.5 %. 허용 1 %.
    const L: Vec3 = [2.0, 1.6, 1.3]
    const delta = 40
    const modes = roomModes(L, constAlpha(0), 4000, c, { taperFrom: 1, decay: () => delta })
    const src: Vec3 = [0.55, 0.45, 0.4]
    const rcv: Vec3 = [1.45, 1.05, 0.85]
    const pair = modalPair(modes, L, src, rcv, c)
    const Rmax = 110
    const nmax = Math.ceil(Rmax / Math.min(...L)) + 1
    for (const f of [40, 70, 100]) {
      const w = 2 * Math.PI * f
      // k = √(ω² − 2jδω)/c, Im k < 0 (감쇠)
      const zr = w * w
      const zi = -2 * delta * w
      const mag = Math.sqrt(Math.hypot(zr, zi))
      const ang = Math.atan2(zi, zr) / 2
      const kr = (mag * Math.cos(ang)) / c
      const ki = (mag * Math.sin(ang)) / c
      let gr = 0
      let gi = 0
      // 거울상 격자를 직접 (imagePoints 는 낮은 차수용이라 여기서는 1차원 식으로 전개)
      const img1 = (u: number, Lx: number, m: number) => m * Lx + (m % 2 === 0 ? u : Lx - u)
      for (let mx = -nmax * 2; mx <= nmax * 2; mx++) {
        const dx = img1(rcv[0], L[0], mx) - src[0]
        if (Math.abs(dx) > Rmax) continue
        for (let my = -nmax * 2; my <= nmax * 2; my++) {
          const dy = img1(rcv[1], L[1], my) - src[1]
          if (Math.abs(dy) > Rmax) continue
          for (let mz = -nmax * 2; mz <= nmax * 2; mz++) {
            const dz = img1(rcv[2], L[2], mz) - src[2]
            const R = Math.sqrt(dx * dx + dy * dy + dz * dz)
            if (R > Rmax) continue
            // e^{−jkR} = e^{−j·kr·R}·e^{ki·R}
            const a = Math.exp(ki * R) / (4 * Math.PI * R)
            gr += a * Math.cos(kr * R)
            gi -= a * Math.sin(kr * R)
          }
        }
      }
      const g = modalGreen(pair, w)
      const err = Math.hypot(g.re - gr, g.im - gi) / Math.hypot(gr, gi)
      expect(err, `${f} Hz`).toBeLessThan(0.01)
    }
  })
})

describe('잔향 시간 · 확산음 (해석해)', () => {
  it('Sabine T = 0.161·V/A, Eyring ≤ Sabine (작은 ᾱ 에서 거의 같음)', () => {
    const room = rigidRoom([5, 2.5, 4], 'concrete')
    const r = roomRt60(room.size, roomAbsorption(room), c)
    const V = 50
    const A = absorptionArea(room.size, roomAbsorption(room), 500)
    // 24·ln10/c = 0.16102 (c = 343.2 m/s) — 교과서 0.161 과 0.1 % 안
    expect(r.sabine[3] / ((0.161 * V) / A)).toBeCloseTo(1, 2)
    expect(sabineRt60(V, A, c)).toBe(r.sabine[3])
    for (let i = 0; i < r.bands.length; i++) expect(r.eyring[i]).toBeLessThanOrEqual(r.sabine[i])
    // ᾱ = 0.03: Eyring/Sabine = ᾱ/(−ln(1 − ᾱ)) = 0.985
    const S = roomSurface(room.size)
    expect(eyringRt60(V, S, 0.03, c) / sabineRt60(V, 0.03 * S, c)).toBeCloseTo(0.03 / -Math.log(0.97), 10)
  })

  it('슈뢰더 주파수 2000·√(T/V)', () => {
    expect(schroederFrequency(0.5, 50)).toBeCloseTo(200, 10)
  })

  it('음향 파워 (Fibonacci 구면 적분) = 단극 해석해 ρω²|U|²/(4πc), 확산음 = 4ρcW/R', () => {
    const freqs = Float64Array.from([100, 1000, 5000])
    const sol = monopoles(freqs, [{ position: [0.2, 0.3, -0.1], U: 1e-4 }])
    const W = radiatedPower(sol, [0.2, 0.3, -0.1], 5, { space: 'freeSpace' }, 128)
    freqs.forEach((f, i) => {
      const w = 2 * Math.PI * f
      expect(W[i] / ((rho * w * w * 1e-8) / (4 * Math.PI * c))).toBeCloseTo(1, 10)
    })
    // 중심이 어긋나도 (구 안에 음원) 거의 같음 — 128 점 표본 오차 < 1 %
    const W2 = radiatedPower(sol, [0, 0, 0], 5, { space: 'freeSpace' }, 128)
    for (let i = 0; i < 3; i++) expect(Math.abs(W2[i] / W[i] - 1)).toBeLessThan(0.01)
    const S = 85
    const a = 0.2
    expect(reverberantPressureSquared(W[1], S, a, rho, c, 0) / ((4 * rho * c * W[1]) / roomConstant(S, a))).toBeCloseTo(1, 12)
    // N 차까지 거울상으로 뺐으면 (1 − ᾱ)^N 배
    expect(reverberantPressureSquared(W[1], S, a, rho, c, 2) / reverberantPressureSquared(W[1], S, a, rho, c, 0)).toBeCloseTo(0.8 ** 2, 12)
  })
})

describe('거울상 반사 (기하 해석해)', () => {
  it('바닥 반사만: 지연 Δ/c, 첫 빗살 패임 c/(2Δ)', () => {
    // 음원 높이 h_s, 청취 높이 h_l, 수평 거리 d → 반사 경로 √(d² + (h_s + h_l)²)
    const hs = 0.8
    const hl = 1.1
    const d = 2.5
    const room = { size: [6, 3, 6] as Vec3, origin: [-3, 0, -1] as Vec3 }
    const src: Vec3 = [0, hs, 0]
    const lis: Vec3 = [0, hl, d]
    const direct = Math.hypot(d, hl - hs)
    const refl = Math.hypot(d, hl + hs)
    const delta = refl - direct
    const fNotch = c / (2 * delta)
    const freqs = logFrequencies(fNotch * 0.8, fNotch * 1.25, 2000)
    const sol = monopoles(freqs, [{ position: src, U: 1e-4 }])
    const dir = sceneField(sol, lis, { space: 'freeSpace' })
    const img = imageField(sol, room, lis, { space: 'freeSpace' }, dir.referenceDistance, 1, (face) => (face === '-y' ? 1 : 0))
    const floor = img.images.find((x) => x.hits[2] === 1)!
    expect(floor.path).toBeCloseTo(refl, 12)
    expect(((refl - direct) / c) * 1000).toBeCloseTo(((floor.path - dir.referenceDistance) / c) * 1000, 12)
    // 직접음 대비 |p_total/p_direct| = |1 + (r_d/r_r)·e^{−jkΔ}| 의 최소 = 패임 (kΔ = π).
    // (|p| 자체는 jω 때문에 주파수에 따라 커져 최소가 살짝 아래로 밀린다 → 비로 본다.) 격자 1/2000 옥타브 → 0.035 % 안
    let best = 0
    let bestRatio = Infinity
    for (let i = 0; i < freqs.length; i++) {
      const m = Math.hypot(dir.re[i] + img.radiators[0].re[i], dir.im[i] + img.radiators[0].im[i])
      const ratio = m / Math.hypot(dir.re[i], dir.im[i])
      if (ratio < bestRatio) {
        bestRatio = ratio
        best = i
      }
    }
    expect(freqs[best] / fNotch).toBeCloseTo(1, 3)
    // 패임 깊이 = 1 − r_d/r_r (반사가 거리만큼 작음)
    expect(bestRatio).toBeCloseTo(1 - direct / refl, 5)
  })
})

describe('실내 응답 (합성)', () => {
  const LIVING: RoomSpec = {
    size: [4.2, 2.3, 5.4],
    origin: [-1.2, -0.6, -0.65],
    surfaces: { '-x': 'concrete', '+x': 'glass', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'concrete' },
  }

  it('크로스페이드 가중치: 끝에서 0/1, 기하 평균에서 ½, 단조', () => {
    expect(crossfadeWeight(100, 141, 283)).toBe(0)
    expect(crossfadeWeight(300, 141, 283)).toBe(1)
    expect(crossfadeWeight(Math.sqrt(141 * 283), 141, 283)).toBeCloseTo(0.5, 12)
  })

  it('2웨이 예제 · 아파트 거실: 유한한 결과, 저역 실내 이득, 고역 ≥ 직접음, 이음 구간 일치 ±6 dB', () => {
    const freqs = logFrequencies(10, 20000, 24)
    const scene = { ...TWO_WAY_SEALED, room: LIVING }
    const { room: r } = simulateRoomScene(scene, freqs)
    for (const x of r.splDb) expect(Number.isFinite(x)).toBe(true)
    // 압력 챔버: 10 Hz 에서 실내/무향 ≈ 4πr·c²/(ω²V) (≈ +16 dB). 22 Hz 근처에 앞벽 1/4 파장 패임이 있어
    // (청취점이 +z 벽에서 3.75 m → c/(4·3.75)) 10 Hz 도 조금 끌려 내려온다 → +10 dB 이상만 확인
    const i10 = 0
    expect(r.splDb[i10]).toBeGreaterThan(r.anechoicSplDb[i10] + 10)
    // 고역은 확산 에너지가 더해져 평균적으로 직접음 이상 (2–8 kHz 파워 평균)
    let eR = 0
    let eA = 0
    freqs.forEach((f, i) => {
      if (f >= 2000 && f <= 8000) {
        eR += 10 ** (r.splDb[i] / 10)
        eA += 10 ** (r.anechoicSplDb[i] / 10)
      }
    })
    expect(eR).toBeGreaterThan(eA)
    // 이음 구간: 같은 물리를 다른 근사로 본 것 — 단극 대 배플 회절·통계 근사 차이로 몇 dB (근거: 구간 1 옥타브 평균)
    expect(Math.abs(r.transition.mismatchDb)).toBeLessThan(6)
    expect(r.schroederHz).toBeGreaterThan(100)
    expect(r.schroederHz).toBeLessThan(400)
    expect(r.reflections).toHaveLength(6)
    // 바닥 반사: 스피커 높이 + 청취 높이 경로
    const floor = r.reflections.find((x) => x.face === '-y')!
    expect(floor.delayMs).toBeGreaterThan(0)
    expect(r.modes[0].freq).toBeCloseTo(c / (2 * 5.4), 6)
  })

  it('방사체별 간섭 성분 합 = 간섭 합 위상, 방 밖 청취점은 Error', () => {
    const freqs = logFrequencies(20, 2000, 6)
    const scene = { ...TWO_WAY_SEALED, room: LIVING }
    const { solution, room: r } = simulateRoomScene(scene, freqs)
    for (let i = 0; i < freqs.length; i++) {
      const re = r.radiators.reduce((s, x) => s + x.re[i], 0)
      const im = r.radiators.reduce((s, x) => s + x.im[i], 0)
      expect(Math.atan2(im, re)).toBeCloseTo(r.splPhase[i], 10)
    }
    expect(() => roomResponse(solution, LIVING, [0, 0.3, 6])).toThrow(/청취점/)
  })

  it('흡음 처리가 많을수록 RT60·확산음이 작다', () => {
    const hard = rigidRoom([4, 2.5, 5], 'concrete')
    const soft = rigidRoom([4, 2.5, 5], 'absorber')
    const a = roomRt60(hard.size, roomAbsorption(hard), c)
    const b = roomRt60(soft.size, roomAbsorption(soft), c)
    for (let i = 0; i < a.bands.length; i++) expect(b.eyring[i]).toBeLessThan(a.eyring[i])
    expect(meanAbsorption(soft.size, roomAbsorption(soft), 1000)).toBeCloseTo(0.99, 6)
  })
})
