import { describe, expect, it } from 'vitest'
import { ROOM_PRESETS } from '../editor/room/presets'
import { applyRoomPreset } from '../editor/room/roomOps'
import { roomAbsorption, roomExtraAbsorption } from '../room/geometry'
import { imageField } from '../room/images'
import { reflectionMagnitude } from '../room/materials'
import { roomResponse } from '../room/response'
import { imageArrivals, roomTransition } from '../room/timeDomain'
import { TWO_WAY_SEALED } from '../scene/examples'
import { solveScene, type SolvedRadiator } from '../scene/physics'
import type { FaceId, RoomSpec, RoomSurfaceMaterialId, SpeakerScene, Vec3 } from '../scene/types'
import { P_REF, STANDARD_AIR } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { airIntensityAttenuation } from '../room/airAbsorption'
import { rfft } from './fft'
import { bandDecayTimes, bandFilter, thirdOctaveCenters, thirdOctaveEnergy, thirdOctaveFromSamples } from './roomAnalysis'
import {
  diffuseCoherence,
  gaussianNoise,
  imageSpectrumCoarse,
  INTERAURAL_DISTANCE,
  octaveBandWeights,
  roomImpulse,
  sceneRoomImpulse,
  tailWeight,
  type SolveAt,
} from './roomImpulse'
import { sceneImpulse } from './sceneImpulse'

const FS = 48000
const air = STANDARD_AIR
const db = (x: number) => 10 * Math.log10(x)

const apartment = ROOM_PRESETS.find((p) => p.id === 'apartment')!
const LIVING = applyRoomPreset(TWO_WAY_SEALED, apartment)

const room6 = (m: RoomSurfaceMaterialId, floor: RoomSurfaceMaterialId = m): RoomSpec['surfaces'] => {
  const s: Record<FaceId, RoomSurfaceMaterialId> = { '-x': m, '+x': m, '-y': floor, '+y': m, '-z': m, '+z': m }
  return s
}

/**
 * 점음원 하나 (반지름 0 → 지향성·회절 없음) 의 가짜 풀이. U = U0·jω/(jω + ω_h)² (f_h = 20 Hz) →
 * jω·U = U0·(jω)²/(jω + ω_h)² ≈ U0 (f ≫ 20 Hz) 라 자유 공간 p = jωρU·e^{−jkr}/(4πr) 는 지연된 평탄 임펄스.
 * (U = U0/(jω) 그대로면 방 (0,0,0) 모드가 적분기라 직류 쪽이 발산 — 20 Hz 2차 고역 통과로 막는다)
 */
function monopoleSolver(position: Vec3, U0 = 1e-3): SolveAt {
  const wh = 2 * Math.PI * 20
  return (freqs) => {
    const n = freqs.length
    const uRe = new Float64Array(n)
    const uIm = new Float64Array(n)
    freqs.forEach((f, i) => {
      // U0 / (jω + ωh)² · ... : jω·U = U0·(jω)²/(jω + ωh)² → U = U0·jω/(jω + ωh)²
      const w = 2 * Math.PI * f
      // (jω + ωh)² = (ωh² − ω²) + 2jωωh
      const dr = wh * wh - w * w
      const di = 2 * w * wh
      const d2 = dr * dr + di * di
      // jω·U0 / (dr + j di) = U0·(jω)(dr − j di)/d2 = U0·(ω di + jω dr)/d2
      uRe[i] = (U0 * w * di) / d2
      uIm[i] = (U0 * w * dr) / d2
    })
    const r: SolvedRadiator = {
      connectorId: 'm',
      wayId: 'm',
      kind: 'driver',
      side: 'A',
      position,
      baffle: null,
      axis: [0, 0, 1],
      aperture: { kind: 'circle', radius: 0 },
      uRe,
      uIm,
    }
    return { freqs, air, radiators: [r], impedanceMag: new Float64Array(0), impedancePhase: new Float64Array(0), drivers: {}, channels: {}, ports: {}, prs: {} }
  }
}

/** 부분 표본 보간 봉우리 위치 (포물선) */
function peakAt(x: Float64Array, from: number, to: number): number {
  let k = from
  for (let i = from; i < to; i++) if (Math.abs(x[i]) > Math.abs(x[k])) k = i
  const a = Math.abs(x[k - 1])
  const b = Math.abs(x[k])
  const c = Math.abs(x[k + 1])
  return k + (0.5 * (a - c)) / (a - 2 * b + c)
}

describe('도우미', () => {
  it('이음 구간 = roomResponse 와 같음 (거실·작은 방·흡음 방)', () => {
    for (const p of ROOM_PRESETS) {
      const s = applyRoomPreset(TWO_WAY_SEALED, p)
      const room = s.room!
      const freqs = logFrequencies(20, 2000, 12)
      const r = roomResponse(solveScene(s, freqs, air), room, s.listening.position)
      const t = roomTransition(room.size, roomAbsorption(room), air.c, roomExtraAbsorption(room))
      expect(t.fromHz, p.id).toBeCloseTo(r.transition.fromHz, 9)
      expect(t.toHz, p.id).toBeCloseTo(r.transition.toHz, 9)
      expect(t.limited).toBe(r.transition.limited)
      expect(t.schroederHz).toBeCloseTo(r.schroederHz, 9)
    }
  })

  it('옥타브 가중은 파워 상보 Σ B² = 1, 꼬리 가중 a² + (1 − w)² = 1', () => {
    for (const f of [10, 63, 90, 1000, 1414, 7999, 8000, 20000]) {
      const b = octaveBandWeights(f)
      expect(b.reduce((s, v) => s + v * v, 0)).toBeCloseTo(1, 12)
    }
    for (const w of [0, 0.3, 0.5, 1]) expect(tailWeight(w) ** 2 + (1 - w) ** 2).toBeCloseTo(1, 12)
  })

  it('가우스 잡음: 고정 시드면 같은 값, 평균 0·분산 1 (n = 10⁵, 표준 오차 0.003·0.0045 의 5 배)', () => {
    const a = gaussianNoise(100000, 7)
    expect(gaussianNoise(100000, 7)).toEqual(a)
    expect(gaussianNoise(100, 8)).not.toEqual(a.slice(0, 100))
    let m = 0
    let v = 0
    for (const x of a) m += x
    m /= a.length
    for (const x of a) v += (x - m) ** 2
    v /= a.length
    expect(Math.abs(m)).toBeLessThan(0.016)
    expect(Math.abs(v - 1)).toBeLessThan(0.023)
  })

  it('거울상 거친 격자 보간 ↔ 정확한 imageField (2웨이·거실, 1–16 kHz 복소 오차 < 2 %)', () => {
    const room = LIVING.room!
    const L = LIVING.listening.position
    const fine = Float64Array.from({ length: 400 }, (_, i) => 1000 + i * 37.3)
    const sol = solveScene(LIVING, fine, air)
    const alpha = roomAbsorption(room)
    const refl = (face: FaceId, f: number) => reflectionMagnitude(alpha(face, f))
    const airM = Float64Array.from(fine, (f) => airIntensityAttenuation(f))
    const field = { space: 'freeSpace' as const, diffraction: true }
    const dRef = 0.882
    const exact = imageField(sol, room, L, field, dRef, 2, refl, false, airM)
    const cf = Float64Array.from({ length: Math.ceil((fine[399] - fine[0]) / 25) + 1 }, (_, m, ) => fine[0] + m * ((fine[399] - fine[0]) / Math.ceil((fine[399] - fine[0]) / 25)))
    const approx = imageSpectrumCoarse(sol, solveScene(LIVING, cf, air), room, L, field, dRef, 2, refl, airM)
    let err = 0
    let ref = 0
    for (let i = 0; i < fine.length; i++) {
      let r = 0
      let q = 0
      for (const x of exact.radiators) {
        r += x.re[i]
        q += x.im[i]
      }
      err += (approx.re[i] - r) ** 2 + (approx.im[i] - q) ** 2
      ref += r * r + q * q
    }
    expect(Math.sqrt(err / ref)).toBeLessThan(0.02)
  })
})

describe('실내 IR — 아파트 거실 (가구 포함) · 2웨이 예제', () => {
  const vg = LIVING.drive.voltage
  const seeds = [1, 2, 3, 4]
  const runs = seeds.map((seed) => {
    const t0 = performance.now()
    const r = sceneRoomImpulse(LIVING, { fs: FS, seed })
    return { r, ms: performance.now() - t0 }
  })
  const r = runs[0].r
  const centers = thirdOctaveCenters(25, 16000)
  // 기준: roomResponse (1/192 옥타브 로그 격자) 의 1/3 옥타브 선형 주파수 평균
  const freqs = logFrequencies(15, 18000, 192)
  const ref = roomResponse(solveScene(LIVING, freqs, air), LIVING.room!, LIVING.listening.position)
  const eRef = thirdOctaveFromSamples(freqs, Array.from(ref.splDb, (d) => P_REF ** 2 * 10 ** (d / 10)), centers)
  // IR: 0 채움 8 배 (저역 대역 안 칸 수), 구동 전압 곱해 Pa
  const eIr = runs.map((x) => thirdOctaveEnergy(x.r.ir, FS, centers, vg, 8))

  it('계산 시간·길이 보고 (목표 3 s 미만 — 시험 기계 여유 2 배)', () => {
    const ms = runs.map((x) => x.ms)
    console.log(
      `[실내 IR] 거실 2웨이: 길이 ${r.ir.length} (${((r.ir.length / FS) * 1000).toFixed(0)} ms) · 저역 N=${r.lo.n} (${r.lo.bins} 칸, 모드 ${r.lo.modeCount}, 최장 T60 ${r.lo.maxModeT60.toFixed(2)} s, ${r.lo.ms.toFixed(0)} ms) · ` +
        `초기 N=${r.early.n} (${r.early.bins} 칸, 거울상 ${r.early.images}, 마지막 ${r.early.lastArrivalMs.toFixed(1)} ms, ${r.early.ms.toFixed(0)} ms) · ` +
        `꼬리 N=${r.tail.n} (켜짐 ${r.tail.startMs.toFixed(1)}–${r.tail.fullMs.toFixed(1)} ms, ${r.tail.ms.toFixed(0)} ms) · 합계 ${ms.map((v) => v.toFixed(0)).join('/')} ms`,
    )
    expect(r.lo.converged && r.early.converged).toBe(true)
    expect(Math.min(...ms)).toBeLessThan(6000)
    // 저역 모드 꼬리 자체 (끝 1/8 앞 1/8 구간) 는 −100 dB 아래 — 기준을 −60 dB 로 둔 이유 (앞 울림만 끝에 남음)
    const rr = roomImpulse((f) => solveScene(LIVING, f, air), LIVING.room!, LIVING.listening.position, { fs: FS, keepParts: true })
    const lo = rr.parts!.lo
    let tot = 0
    let win = 0
    for (let i = 0; i < lo.length; i++) {
      tot += lo[i] ** 2
      if (i >= lo.length * 0.75 && i < lo.length * 0.875) win += lo[i] ** 2
    }
    expect(db(win / tot)).toBeLessThan(-90)
  }, 30000)

  it('저역 (이음 아래 대역): 1/3 옥타브 에너지 = roomResponse 모드 합 ± 0.2 dB (둘 다 같은 간섭 합 — 남는 차는 봉우리 표본·IR 자름)', () => {
    centers.forEach((fc, i) => {
      if (fc * 2 ** (1 / 6) >= r.transition.fromHz) return
      expect(Math.abs(db(eIr[0][i] / eRef[i])), `${fc.toFixed(0)} Hz`).toBeLessThan(0.2)
    })
  })

  it('이음·고역 대역: 시드 4 개 평균 에너지 = roomResponse ± (0.5 dB + 3σ/√4), σ = 4.34/√(B·2τ) (꼬리 잡음 통계)', () => {
    // 꼬리 잡음의 대역 에너지는 자유도 ≈ B·2τ (τ = T60/13.8 에너지 시정수) 의 χ² → 상대 표준편차 1/√(B·2τ).
    // 직접음·초기 반사 (결정적) 몫이 있어 실제 퍼짐은 이보다 작다 (보수적). 0.5 dB = 이음 구간 E_L ≈ E_T 가정
    // (roomResponse 겹침 구간 일치도 transition.mismatchDb) + 로그 격자 거울상 간섭 표본 차.
    const bands = [63, 125, 250, 500, 1000, 2000, 4000, 8000]
    const t60At = (f: number) => {
      let k = 0
      while (k < bands.length - 1 && bands[k + 1] <= f) k++
      return r.rt60.eyring[k]
    }
    const rows: string[] = []
    centers.forEach((fc, i) => {
      if (fc * 2 ** (1 / 6) < r.transition.fromHz) return
      const mean = eIr.reduce((s, e) => s + e[i], 0) / eIr.length
      const B = fc * (2 ** (1 / 6) - 2 ** (-1 / 6))
      const sigma = 4.34 / Math.sqrt(B * 2 * (t60At(fc) / 13.8))
      const tol = 0.5 + Math.abs(ref.transition.mismatchDb) + (3 * sigma) / Math.sqrt(eIr.length)
      const d = db(mean / eRef[i])
      rows.push(`${fc.toFixed(0)} ${d.toFixed(2)}±${tol.toFixed(2)}`)
      expect(Math.abs(d), `${fc.toFixed(0)} Hz`).toBeLessThan(tol)
    })
    console.log(`[실내 IR] 1/3 옥타브 (IR − roomResponse) dB: ${rows.join(', ')}`)
  })

  it('잰 T20·T30 (옥타브 필터 + Schroeder 역적분) = 방 모듈 Eyring RT60 ± 10 % (500 Hz – 8 kHz)', () => {
    // ±10 %: 옆 대역 꼬리 (다른 T60) 가 측정 필터로 새는 몫 (이웃 옥타브 T60 차 ≤ 25 %, 측정 필터 옆 대역 이득 ≈ −18 dB)
    // + 잡음 꼬리의 감쇠 곡선 요동 (ISO 3382-2 의 한 IR 측정 불확도, 중역 몇 %).
    const bands = r.rt60.bands
    const rows: string[] = []
    bands.forEach((fc, b) => {
      const per = runs.map((x) => bandDecayTimes(x.r.ir, FS, fc))
      const t30 = per.reduce((s, v) => s + v.t30, 0) / per.length
      const t20 = per.reduce((s, v) => s + v.t20, 0) / per.length
      rows.push(`${fc}: T30 ${t30.toFixed(2)} T20 ${t20.toFixed(2)} / Eyring ${r.rt60.eyring[b].toFixed(2)} Sabine ${r.rt60.sabine[b].toFixed(2)}`)
      if (fc < 500) return
      for (const v of per) {
        expect(Math.abs(v.t30 / r.rt60.eyring[b] - 1), `${fc} T30`).toBeLessThan(0.1)
        expect(Math.abs(v.t20 / r.rt60.eyring[b] - 1), `${fc} T20`).toBeLessThan(0.1)
      }
    })
    console.log(`[실내 IR] 잰 감쇠 (시드 4 개 평균): ${rows.join(' | ')}`)
  })

  it('저역 (63·125 Hz) 감쇠는 모드 감쇠 — 가장 긴 모드 T60 을 넘지 않음 (Eyring 통계 밖)', () => {
    for (const fc of [63, 125]) {
      const { t30 } = bandDecayTimes(r.ir, FS, fc)
      // 측정 필터 울림 (옥타브 6차, 63 Hz 에서 ≈ 수십 ms) 여유 10 %
      expect(t30).toBeLessThan(r.lo.maxModeT60 * 1.1)
      expect(t30).toBeGreaterThan(r.rt60.eyring[0] * 0.8)
    }
  })

  it('결정적: 같은 시드면 같은 IR, 다른 시드는 꼬리만 다름 (직접음 구간 같음)', () => {
    const again = sceneRoomImpulse(LIVING, { fs: FS, seed: 1 })
    expect(again.ir).toEqual(r.ir)
    const other = runs[1].r.ir
    expect(other).not.toEqual(r.ir)
    // 꼬리 켜짐 전 (앞 지연 + 직접음 뒤 5 ms) 은 같아야 — 앞 끝 (이음 가중 퍼짐) 몫만 아주 작게 다를 수 있음
    const end = r.preDelay + Math.floor((r.tail.startMs / 1000) * FS) - 48
    let d = 0
    let e = 0
    for (let i = r.preDelay - 48; i < end; i++) {
      d += (other[i] - r.ir[i]) ** 2
      e += r.ir[i] ** 2
    }
    expect(db(d / e)).toBeLessThan(-40)
  })
})

describe('실내 IR — 기하 해석해 (점음원)', () => {
  // 4 × 3 × 5 m, 바닥만 콘크리트, 나머지는 저역 흡음 200 mm (250 Hz 위 α = 0.99 → |R| = 0.1)
  const room: RoomSpec = { size: [4, 3, 5], origin: [0, 0, 0], surfaces: room6('bassTrap', 'concrete') }
  const src: Vec3 = [2, 1.0, 1.5]
  const lis: Vec3 = [2, 1.2, 3.5]
  const solve = monopoleSolver(src)
  const r = roomImpulse(solve, room, lis, { fs: FS, keepParts: true })
  // 1 kHz 위만 (저역 모드·이음 몫 빼고 날카로운 봉우리)
  const hp = (x: Float64Array) => {
    const y = bandFilter(x, FS, 8000, 3.5)
    return y
  }

  it('직접음 도착: d_ref = 기하 거리, 봉우리 = 앞 지연 자리 (±0.25 샘플)', () => {
    const d = Math.hypot(lis[0] - src[0], lis[1] - src[1], lis[2] - src[2])
    expect(r.referenceDistance).toBeCloseTo(d, 12)
    const y = hp(r.ir)
    expect(Math.abs(peakAt(y, r.preDelay - 20, r.preDelay + 20) - r.preDelay)).toBeLessThan(0.25)
  })

  it('첫 바닥 반사 지연 = (|L′ − S| − |L − S|)/c (거울상 L′ = 바닥에 비친 청취점), ±0.25 샘플', () => {
    const d = Math.hypot(lis[0] - src[0], lis[1] - src[1], lis[2] - src[2])
    const d1 = Math.hypot(lis[0] - src[0], -lis[1] - src[1], lis[2] - src[2])
    const delay = ((d1 - d) / air.c) * FS
    // 해석: 2.81 ms 늦음. 다른 1차 반사 (천장·옆벽·앞뒤벽) 는 더 늦고 |R| = 0.1
    const first = imageArrivals(room, lis, src, 1)
    expect(first.minPath).toBeCloseTo(d1, 9)
    const y = hp(r.ir)
    const at = peakAt(y, r.preDelay + 20, r.preDelay + Math.round(delay * 1.5))
    expect(Math.abs(at - r.preDelay - delay)).toBeLessThan(0.25)
    // 크기: |R|·d/d1. 2–8 kHz 대역 (콘크리트 α = 0.05 → |R| = 0.975, 공기 4 kHz 0.03 dB/m × 3 m ≈ 1 %)
    // 봉우리 둘레 ±0.5 ms 에너지 비 (부분 표본 지연이라 한 샘플 값은 쓰지 않음) — ±5 %
    const z = bandFilter(r.ir, FS, 4000, 2)
    const energy = (c: number) => {
      let e = 0
      for (let i = Math.round(c) - 24; i <= Math.round(c) + 24; i++) e += z[i] ** 2
      return e
    }
    const ratio = Math.sqrt(energy(at) / energy(r.preDelay))
    expect(Math.abs(ratio / (Math.sqrt(1 - 0.05) * (d / d1)) - 1)).toBeLessThan(0.05)
  })

  it('결정적 (같은 시드 → 같은 IR)', () => {
    expect(roomImpulse(solve, room, lis, { fs: FS }).ir).toEqual(r.ir)
  })
})

describe('실내 IR → 무향 수렴', () => {
  /** 1/3 옥타브 레벨 차 최댓값 [dB] (from–to Hz) */
  const maxDiff = (a: Float64Array, b: Float64Array, from: number, to: number) => {
    const c = thirdOctaveCenters(from, to)
    const ea = thirdOctaveEnergy(a, FS, c)
    const eb = thirdOctaveEnergy(b, FS, c)
    return Math.max(...c.map((_, i) => Math.abs(db(ea[i] / eb[i]))))
  }

  const dead: SpeakerScene = { ...LIVING, room: { ...LIVING.room!, surfaces: room6('bassTrap'), furniture: [] } }
  const t0 = performance.now()
  const rr = sceneRoomImpulse(dead, { fs: FS })
  const deadMs = performance.now() - t0
  const an = sceneImpulse(dead, { fs: FS, space: 'freeSpaceDiffraction', preDelay: rr.preDelay })

  it('아주 흡음된 방 (모든 면 저역 흡음 200 mm): 300 Hz – 16 kHz 1/3 옥타브가 무향 ± 1 dB', () => {
    // 250 Hz 위 |R| = 0.1, 반사 경로가 더 길어 직접음 대비 ≤ −20 dB → 간섭 물결 ≤ 20·log10(1.1) = 0.83 dB (대역 평균은 더 작음).
    // 늦은 꼬리 (1 − ᾱ)³/ᾱ ≈ 10⁻⁶ → 무시. 저역 (< 300 Hz) 은 α 가 작아 (63 Hz 0.4) 모드가 남는다.
    console.log(
      `[실내 IR] 흡음 방: f_a ${rr.transition.fromHz.toFixed(0)} Hz, 앞 지연 ${rr.preDelay}, 저역 N ${rr.lo.n}, 초기 N ${rr.early.n}, 길이 ${rr.ir.length}, ${deadMs.toFixed(0)} ms`,
    )
    expect(maxDiff(rr.ir, an.ir, 300, 16000)).toBeLessThan(1)
    // 직접음 시각 정렬: 같은 앞 지연 → 첫 2 ms 의 상호 상관 봉우리가 0 지연
    const y = bandFilter(rr.ir, FS, 4000, 2)
    const z = bandFilter(an.ir, FS, 4000, 2)
    let best = 0
    let lag = 0
    for (let l = -10; l <= 10; l++) {
      let s2 = 0
      for (let i = rr.preDelay; i < rr.preDelay + 96; i++) s2 += y[i] * (z[i + l] ?? 0)
      if (s2 > best) {
        best = s2
        lag = l
      }
    }
    expect(lag).toBe(0)
  })

  it('흡음 방은 2 kHz 옥타브에서 직접음 뒤 30 ms 이후 에너지 비 < −25 dB (거실은 > −10 dB)', () => {
    const late = (x: Float64Array, p: number) => {
      let a = 0
      let t = 0
      x.forEach((v, i) => {
        t += v * v
        if (i > p + 0.03 * FS) a += v * v
      })
      return a / t
    }
    expect(db(late(bandFilter(rr.ir, FS, 2000, 2), rr.preDelay))).toBeLessThan(-25)
    const liv = sceneRoomImpulse(LIVING, { fs: FS })
    expect(db(late(bandFilter(liv.ir, FS, 2000, 2), liv.preDelay))).toBeGreaterThan(-10)
  }, 30000)
})

describe('분석 함수', () => {
  // ISO 3382-2 부록 (차단 잡음법 한 번 측정) 표준 불확도: σ(T30) ≈ 0.55·T·√(2.52/(B·T)) ≈ 3.9 %,
  // σ(T20) ≈ 0.88·T·√(2.9/(B·T)) ≈ 6.7 % (B = 707 Hz, T = 0.7 s). 역적분은 이보다 작다 → 1σ 를 허용오차로.
  it('지수 감쇠 잡음의 T30·T20 = 만든 T60 (±4 % · ±7 %, 1 kHz 옥타브)', () => {
    const T = 0.7
    const n = FS * 2
    const g = gaussianNoise(n, 3)
    const x = g.map((v, i) => v * Math.exp((-3 * Math.LN10 * (i / FS)) / T))
    const { t30, t20 } = bandDecayTimes(x, FS, 1000)
    expect(Math.abs(t30 / T - 1)).toBeLessThan(0.04)
    expect(Math.abs(t20 / T - 1)).toBeLessThan(0.07)
  })

  it('대역 필터 중심 이득 1, 반전력점 f_c·2^{±1/2} 에서 −3 dB', () => {
    const n = 1 << 14
    const d = new Float64Array(n)
    d[n / 2] = 1
    const y = bandFilter(d, FS, 1000)
    const s = rfft(y, 1 << 15)
    const at = (f: number) => {
      const k = Math.round((f * (1 << 15)) / FS)
      return s.re[k] ** 2 + s.im[k] ** 2
    }
    expect(db(at(1000))).toBeCloseTo(0, 1)
    expect(db(at(1000 * Math.SQRT2))).toBeCloseTo(-3.01, 0)
  })
})

describe('두 귀 잔향 꼬리 (earTails)', () => {
  it('확산음장 상관 γ = sin(kd)/(kd): 0 Hz 에서 1, 첫 영점 f = c/(2d)', () => {
    expect(diffuseCoherence(0, air.c)).toBe(1)
    const f0 = air.c / (2 * INTERAURAL_DISTANCE)
    expect(Math.abs(diffuseCoherence(f0, air.c))).toBeLessThan(1e-12)
    expect(diffuseCoherence(f0 / 2, air.c)).toBeCloseTo(2 / Math.PI, 12)
  })

  const r = roomImpulse((f) => solveScene(LIVING, f, air), LIVING.room!, LIVING.listening.position, {
    fs: FS,
    earTails: true,
    keepParts: true,
  })
  const L = r.parts!.tail
  const R = r.parts!.tailRight!

  it('저역 모드·초기 반사는 두 귀가 같고 꼬리만 다름 (ir − irRight = 꼬리 차)', () => {
    const irR = r.irRight!
    // 네 IR 은 끝의 아주 작은 꼬리를 저마다 따로 다듬는다 (trimImpulse: 자른 점 cut 뒤 15 % + 32 칸을 코사인으로 줄임)
    // → 길이 len 에서 cut ≈ (len − 32)/1.15. 모든 IR 의 줄임 구간 앞까지만 정확히 같아야 한다
    const lens = [r.ir.length, irR.length, L.length, R.length]
    const exact = Math.floor((Math.min(...lens) - 32) / 1.15) - 1
    let worst = 0
    for (let i = 0; i < exact; i++) worst = Math.max(worst, Math.abs(r.ir[i] - irR[i] - (L[i] - R[i])))
    // 덧셈 순서만 다른 같은 값 → 반올림 수준 (IR 최댓값 대비 1e-12)
    const peak = Math.max(...Array.from(r.ir, Math.abs))
    expect(exact).toBeGreaterThan(0.8 * Math.min(...lens))
    expect(worst).toBeLessThan(1e-12 * peak)
    // 줄임 구간은 다듬기 기준 (끝 에너지 아주 작음) 아래라 차이도 작다 (최댓값 대비 1e-4)
    for (let i = exact; i < Math.max(r.ir.length, irR.length); i++) {
      const d = (r.ir[i] ?? 0) - (irR[i] ?? 0) - ((L[i] ?? 0) - (R[i] ?? 0))
      expect(Math.abs(d)).toBeLessThan(1e-4 * peak)
    }
    // 끄면 오른쪽 IR 없음 (이전과 같은 모노)
    const mono = roomImpulse((f) => solveScene(LIVING, f, air), LIVING.room!, LIVING.listening.position, { fs: FS })
    expect(mono.irRight).toBeUndefined()
    expect(mono.ir).toEqual(r.ir)
  }, 30000)

  it('꼬리 1/3 옥타브 (시드 4개 모음): 두 귀 에너지가 같고 상관이 γ 를 따른다', () => {
    const bands = [500, 630, 800, 1000, 1250, 2000, 4000, 8000]
    const acc = bands.map(() => ({ aa: 0, bb: 0, ab: 0, g: 0 }))
    for (const seed of [1, 2, 3, 4]) {
      const x = seed === 1 ? r : roomImpulse((f) => solveScene(LIVING, f, air), LIVING.room!, LIVING.listening.position, { fs: FS, seed, earTails: true, keepParts: true })
      const tl = x.parts!.tail
      const tr = x.parts!.tailRight!
      const n = 1 << Math.ceil(Math.log2(Math.max(tl.length, tr.length)))
      const A = rfft(tl, n)
      const B = rfft(tr, n)
      bands.forEach((fc, j) => {
        let g = 0
        let cnt = 0
        for (let k = 1; k <= n / 2; k++) {
          const f = (k * FS) / n
          if (f < fc * 2 ** (-1 / 6) || f > fc * 2 ** (1 / 6)) continue
          acc[j].aa += A.re[k] ** 2 + A.im[k] ** 2
          acc[j].bb += B.re[k] ** 2 + B.im[k] ** 2
          acc[j].ab += A.re[k] * B.re[k] + A.im[k] * B.im[k]
          g += diffuseCoherence(f, air.c)
          cnt++
        }
        acc[j].g = g / cnt
      })
    }
    // 무작위 오차 근거: 꼬리가 T60 ≈ 0.8 s 로 감쇠해 스펙트럼이 ≈ 1/(π·T60/6.9) Hz 폭으로 이웃 칸끼리 닮음 →
    // 독립 칸 ≈ 칸 수 / 7 (500 Hz 1/3 옥타브 한 시드 ≈ 22, 4시드 ≈ 90). 에너지 비 표준편차 ≈ 4.34·√(2/90) ≈ 0.65 dB
    // → 허용 1.5 dB (2σ 남짓), 상관 표준편차 ≈ (1 − γ²)/√90 ≤ 0.11 → 허용 0.15. 실측 (4시드): 에너지 ±0.9 dB, 상관 ±0.08
    bands.forEach((fc, j) => {
      const a = acc[j]
      expect(Math.abs(db(a.bb / a.aa)), `${fc} Hz 에너지`).toBeLessThan(1.5)
      expect(Math.abs(a.ab / Math.sqrt(a.aa * a.bb) - a.g), `${fc} Hz 상관`).toBeLessThan(0.15)
    })
    // 고역은 거의 무상관 (그래서 두 귀에 다른 잔향 = 머리 밖으로 퍼짐), 500 Hz 는 아직 꽤 닮음
    const coh = (fc: number) => acc[bands.indexOf(fc)].ab / Math.sqrt(acc[bands.indexOf(fc)].aa * acc[bands.indexOf(fc)].bb)
    expect(Math.abs(coh(4000))).toBeLessThan(0.1)
    expect(coh(500)).toBeGreaterThan(0.45)
  }, 60000)
})
