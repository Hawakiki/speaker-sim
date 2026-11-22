import { describe, expect, it } from 'vitest'
import { TWO_WAY_SEALED } from '../scene/examples'
import type { SceneSolution, SolvedRadiator } from '../scene/physics'
import type { RoomFurniture, RoomSpec, Vec3 } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { airIntensityAttenuation, isoAirAttenuationDb } from './airAbsorption'
import { FURNITURE_ABSORPTION, FURNITURE_IDS, furnitureAbsorptionAt, furnitureArea } from './furniture'
import { absorptionArea, roomAbsorption, roomExtraAbsorption, roomSurface, roomVolume } from './geometry'
import { imageField } from './images'
import { OCTAVE_BANDS } from './materials'
import { roomModes } from './modes'
import { roomResponse, roomRt60 } from './response'
import { solveScene } from '../scene/physics'

const { c } = STANDARD_AIR

const LIVING: RoomSpec = {
  size: [4.2, 2.3, 5.4],
  origin: [-1.2, -0.6, -0.65],
  surfaces: { '-x': 'concrete', '+x': 'glass', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'concrete' },
}
const FURNISHED: readonly RoomFurniture[] = [
  { item: 'sofa', count: 1 },
  { item: 'rug', count: 1 },
  { item: 'bookshelf', count: 2 },
  { item: 'person', count: 2 },
]

describe('공기 흡음 (ISO 9613-1)', () => {
  // ISO 9613-2:1996 표 2 (ISO 9613-1 식으로 계산한 옥타브 감쇠, dB/km, 101.325 kPa). 표는 정확한 밴드 중심
  // 1000·10^{0.3k} Hz 에서의 값을 10 미만은 0.1 dB/km, 그 위는 유효숫자 3자리로 반올림 → 허용 0.05 + 0.3 %.
  const TABLE: readonly { t: number; h: number; db: readonly number[] }[] = [
    { t: 10, h: 70, db: [0.1, 0.4, 1.0, 1.9, 3.7, 9.7, 32.8, 117] },
    { t: 20, h: 70, db: [0.1, 0.3, 1.1, 2.8, 5.0, 9.0, 22.9, 76.6] },
    { t: 30, h: 70, db: [0.1, 0.3, 1.0, 3.1, 7.4, 12.7, 23.1, 59.3] },
    { t: 15, h: 20, db: [0.3, 0.6, 1.2, 2.7, 8.2, 28.2, 88.8, 202] },
    { t: 15, h: 50, db: [0.1, 0.5, 1.2, 2.2, 4.2, 10.8, 36.2, 129] },
  ]
  it.each(TABLE.map((r) => [`${r.t} °C ${r.h} %RH`, r] as const))('%s: ISO 9613-2 표 2 와 일치', (_, r) => {
    r.db.forEach((tab, k) => {
      const f = 1000 * 10 ** (0.3 * (k - 4))
      const calc = isoAirAttenuationDb(f, r.t, r.h) * 1000
      expect(Math.abs(calc - tab)).toBeLessThanOrEqual(0.05 + 0.003 * tab)
    })
  })

  it('세기 감쇠 m = α_dB/(10·log10 e), 방 조건 20 °C · 50 %RH, 주파수에 대해 증가', () => {
    for (const f of OCTAVE_BANDS) expect(airIntensityAttenuation(f) / (isoAirAttenuationDb(f, 20, 50) / (10 * Math.LOG10E))).toBeCloseTo(1, 12)
    for (let i = 1; i < OCTAVE_BANDS.length; i++)
      expect(airIntensityAttenuation(OCTAVE_BANDS[i])).toBeGreaterThan(airIntensityAttenuation(OCTAVE_BANDS[i - 1]))
  })
})

describe('가구·사람 흡음표', () => {
  it('모든 item 8 밴드, 0 이상, 63 Hz 는 1 kHz 의 15 % 미만 (가구는 저역을 거의 안 먹음)', () => {
    for (const id of FURNITURE_IDS) {
      const a = FURNITURE_ABSORPTION[id]
      expect(a).toHaveLength(OCTAVE_BANDS.length)
      for (const v of a) expect(v).toBeGreaterThanOrEqual(0)
      expect(a[0] / a[4]).toBeLessThan(0.15)
    }
    expect(furnitureAbsorptionAt('sofa', 1000)).toBe(FURNITURE_ABSORPTION.sofa[4])
    expect(furnitureArea(FURNISHED, 1000)).toBeCloseTo(1.6 + 1.3 + 2 * 0.3 + 2 * 0.43, 12)
    expect(furnitureArea(undefined, 1000)).toBe(0)
  })
})

describe('총 흡음 A_total = Σα·S + Σ n·A_item + 4mV', () => {
  const room: RoomSpec = { ...LIVING, furniture: FURNISHED }
  const V = roomVolume(room.size)
  const S = roomSurface(room.size)
  const alpha = roomAbsorption(room)
  const extra = roomExtraAbsorption(room)
  const total = (f: number) => absorptionArea(room.size, alpha, f) + furnitureArea(FURNISHED, f) + 4 * airIntensityAttenuation(f) * V

  it('RT60: Sabine = 24·ln10·V/(c·A_total), Eyring 은 ᾱ = A_total/S (상대 1e-12)', () => {
    const r = roomRt60(room.size, alpha, c, extra)
    OCTAVE_BANDS.forEach((f, i) => {
      const A = total(f)
      expect(r.sabine[i] / ((24 * Math.LN10 * V) / (c * A))).toBeCloseTo(1, 12)
      expect(r.eyring[i] / ((24 * Math.LN10 * V) / (-c * S * Math.log(1 - A / S)))).toBeCloseTo(1, 12)
    })
    // 가구가 중고역 잔향을 줄인다
    const empty = roomRt60(room.size, alpha, c)
    expect(r.eyring[4]).toBeLessThan(0.75 * empty.eyring[4])
  })

  it('모드 감쇠 증가량 = c·A_x(f_n)/(8V) — 축·접선·사선 모두 같은 크기', () => {
    const plain = roomModes(room.size, alpha, 200, c)
    const withX = roomModes(room.size, alpha, 200, c, { extra })
    expect(withX.length).toBe(plain.length)
    const kinds = new Set<string>()
    plain.forEach((m, i) => {
      expect(withX[i].n).toEqual(m.n)
      const f = Math.max(m.freq, 1)
      const dx = (c * extra(f)) / (8 * V)
      expect((withX[i].decay - m.decay) / dx).toBeCloseTo(1, 12)
      kinds.add(m.kind)
    })
    expect([...kinds].sort()).toEqual(['axial', 'oblique', 'tangential', 'zero'])
    // 저역에서 가구 몫은 작다: 50 Hz 근처 모드에서 감쇠 증가 < 30 % (흡음표 63 Hz 값이 작음)
    const i50 = plain.findIndex((m) => m.freq > 45)
    expect(withX[i50].decay / plain[i50].decay).toBeLessThan(1.3)
  })

  it('거울상: 공기 흡음은 경로 R 마다 진폭 e^{−mR/2}', () => {
    const freqs = Float64Array.from([1000, 4000, 8000, 16000])
    const src: Vec3 = [0, 1, 0]
    const rad: SolvedRadiator = {
      connectorId: 'm',
      wayId: 'm',
      kind: 'driver',
      side: 'A',
      position: src,
      baffle: null,
      axis: [0, 0, 1],
      aperture: { kind: 'circle', radius: 0 },
      uRe: new Float64Array(freqs.length).fill(1e-4),
      uIm: new Float64Array(freqs.length),
    }
    const sol: SceneSolution = {
      freqs,
      air: STANDARD_AIR,
      radiators: [rad],
      impedanceMag: new Float64Array(0),
      impedancePhase: new Float64Array(0),
      drivers: {},
      channels: {},
      ports: {},
      prs: {},
    }
    const box = { size: [10, 10, 10] as Vec3, origin: [-5, 0, -5] as Vec3 }
    const lis: Vec3 = [0, 1, 3]
    const floorOnly = (face: string) => (face === '-y' ? 1 : 0)
    const m = Float64Array.from(freqs, (f) => airIntensityAttenuation(f))
    const a = imageField(sol, box, lis, { space: 'freeSpace' }, 3, 1, floorOnly)
    const b = imageField(sol, box, lis, { space: 'freeSpace' }, 3, 1, floorOnly, true, m)
    const R = Math.hypot(3, 2) // 바닥 거울상 청취점 (0, −1, 3) 까지
    for (let i = 0; i < freqs.length; i++) {
      const ra = Math.hypot(a.radiators[0].re[i], a.radiators[0].im[i])
      const rb = Math.hypot(b.radiators[0].re[i], b.radiators[0].im[i])
      expect(rb / ra).toBeCloseTo(Math.exp(-0.5 * m[i] * R), 12)
    }
  })
})

describe('실내 응답: 가구 전후', () => {
  it('2웨이 · 거실: 30–200 Hz 레벨은 거의 그대로 (모드 영역), 중고역 확산음은 줄어듦', () => {
    const freqs = logFrequencies(20, 16000, 12)
    const sol = solveScene({ ...TWO_WAY_SEALED, room: LIVING }, freqs, STANDARD_AIR)
    const lis = TWO_WAY_SEALED.listening.position
    const a = roomResponse(sol, LIVING, lis)
    const b = roomResponse(sol, { ...LIVING, furniture: FURNISHED }, lis)
    // 무향 비교 곡선은 방·가구와 무관
    expect(Array.from(b.anechoicSplDb)).toEqual(Array.from(a.anechoicSplDb))
    // 모드 영역: 봉우리 높이가 조금 낮아질 뿐 — 30–100 Hz 에서 1/12 옥타브 점마다 차이 < 3 dB
    freqs.forEach((f, i) => {
      if (f >= 30 && f <= 100) expect(Math.abs(b.splDb[i] - a.splDb[i])).toBeLessThan(3)
    })
    // 1 kHz 위 확산 꼬리는 가구로 줄어든다
    freqs.forEach((f, i) => {
      if (f >= 1000) expect(b.diffuseSplDb[i]).toBeLessThan(a.diffuseSplDb[i])
    })
  })
})
