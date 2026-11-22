/**
 * 실내 응답 = 저역 모드 합 ↔ 고역 (직접음 + 거울상 + 확산 꼬리) 를 슈뢰더 주파수 근처에서 이어 붙인다.
 *
 *   저역 (f ≤ f_b): 방사체마다 체적속도 U 의 단극 (저역에서 상자는 무지향) → p_j = jωρ·U_j·G_modal(r|r_j)
 *     직접음·벽 근처 패임 (SBIR)·모드 봉우리가 모두 이 합 하나에 들어 있다.
 *     그릴이 덮은 방사체는 U × 그릴 투과 T (청취 방향, 고역 sceneField 와 같은 값 — 프레임 회절은 저역에서 0 이라 뺌).
 *   고역 (f ≥ f_a): 직접음 sceneField (자유 공간 + 배플 회절) + 1~N 차 거울상 (images.ts) → 간섭 성분,
 *     그 위에 N+1 차부터의 확산 에너지 p²_late (reverb.ts) 를 비간섭 (에너지) 로 더한다.
 *   이음: f_a = f_S/√2 ~ f_b = f_S·√2 (슈뢰더 주파수 중심 한 옥타브) 에서 로그 주파수 코사인 크로스페이드 w(f).
 *     방사체별 간섭 성분: (1 − w)·p_lo + w·p_hi (복소, 크로스오버 그래프용)
 *     합계 에너지: (1 − w)·|Σp_lo|² + w·(|Σp_hi|² + p²_late)   (확산음은 위상이 없어 에너지로만 섞는다)
 *   겹침 구간 일치도: 그 구간에서 두 방식의 파워 평균 레벨 차 [dB] 를 보고한다.
 * 모드 개수가 maxModes 를 넘으면 (작고 딱딱한 방 — 슈뢰더 주파수가 높음) 모드 상한을 낮추고 이음 구간도 그만큼 내린다.
 * 총 흡음 A_total(f) = Σα_i·S_i + Σ count·A_item(f) + 4mV (가구·사람 furniture.ts, 공기 airAbsorption.ts):
 *   잔향 (Sabine·Eyring)·확산 꼬리·모드 감쇠 (가구·공기 몫은 모든 모드에 c·A_x/(8V)) 에 같이 들어간다.
 *   거울상에는 공기 흡음만 (가구 가림은 모델 밖). 직접음·무향 비교 곡선은 공기 흡음 없음.
 */
import { P_REF, STANDARD_AIR, type Air } from '../sim/air'
import type { EdgeDiffractionOptions } from '../scene/diffraction'
import { grilleTransmission } from '../scene/grille'
import { sceneField, solveScene, type FieldOptions, type RadiatorContribution, type SceneSolution } from '../scene/physics'
import type { FaceId, RoomSpec, SpeakerScene, Vec3 } from '../scene/types'
import { airIntensityAttenuation } from './airAbsorption'
import {
  insideRoom,
  meanAbsorption,
  roomAbsorption,
  roomExtraAbsorption,
  roomSurface,
  roomVolume,
  totalAbsorptionArea,
  type AbsorptionFn,
  type ExtraAbsorptionFn,
  type RoomBox,
} from './geometry'
import { imageField } from './images'
import { OCTAVE_BANDS, reflectionMagnitude } from './materials'
import {
  modalGreen,
  modalPair,
  modeCountEstimate,
  modeShape,
  modeT60,
  roomModes,
  type ModeKind,
  type RoomMode,
} from './modes'
import { eyringRt60, radiatedPower, reverberantPressureSquared, sabineRt60, schroederFrequency } from './reverb'

export interface RoomOptions {
  /** 간섭으로 계산할 거울상 최대 차수 (기본 2 — 1차 6개 + 2차 18개) */
  readonly maxOrder?: number
  /** 배플 회절 이산화 (sceneField) */
  readonly edges?: EdgeDiffractionOptions
  /** 음향 파워 적분 구면 점 개수 (기본 128) */
  readonly spherePoints?: number
  /** 모드 최대 개수 (기본 8000) */
  readonly maxModes?: number
  /** 모드 상한 = 이음 상한 f_b × 이 배수 (기본 3) */
  readonly modeFactor?: number
  /** 모드 목록에 넣을 상한 주파수 [Hz] (기본 300) */
  readonly listMaxFreq?: number
}

/** 모드 목록 항목 (화면용) */
export interface RoomModeInfo {
  readonly n: readonly [number, number, number]
  readonly freq: number
  readonly kind: Exclude<ModeKind, 'zero'>
  /** 모드 감쇠 시간 T60 [s] */
  readonly t60: number
  /** 청취점·스피커 중심의 모드 모양 곱 |ψ(청취)·ψ(스피커)| (0 = 이 자리에서 안 들림, 1 = 최대) */
  readonly coupling: number
}

/** 1차 반사 (면 하나에 한 번) */
export interface FirstReflection {
  readonly face: FaceId
  /** 직접음보다 늦게 오는 시간 [ms] */
  readonly delayMs: number
  /** 직접음 대비 레벨 [dB] (1–4 kHz 파워 평균, 반사 계수·지향성 포함) */
  readonly levelDb: number
  /** 경로차로 생기는 첫 빗살 패임 주파수 c/(2Δ) [Hz] */
  readonly firstNotchHz: number
}

export interface RoomResponse {
  readonly freqs: Float64Array
  /** 실내 SPL [dB re 20 µPa] (확산음 포함) */
  readonly splDb: Float64Array
  /** 간섭 성분 합의 위상 [rad] (기준 referenceDistance) */
  readonly splPhase: Float64Array
  readonly referenceDistance: number
  /** 방사체별 간섭 성분 (모드 + 직접음 + 거울상). splDb 합계와 달리 확산음 없음 */
  readonly radiators: readonly RadiatorContribution[]
  /** 무향 (자유 공간 + 배플 회절) SPL — 비교용 */
  readonly anechoicSplDb: Float64Array
  /** 확산 꼬리 (N+1 차부터) SPL [dB] — 이음 구간 아래는 −Infinity */
  readonly diffuseSplDb: Float64Array
  /** 자유 공간 음향 파워 W [W] (f ≥ f_a 만, 아래는 0) */
  readonly powerW: Float64Array
  readonly modes: readonly RoomModeInfo[]
  /** 계산에 넣은 모드 개수 ((0,0,0) 포함) */
  readonly modeCount: number
  /** 모드 상한 주파수 [Hz] */
  readonly modeMaxFreq: number
  readonly rt60: { readonly bands: readonly number[]; readonly sabine: readonly number[]; readonly eyring: readonly number[] }
  /** 슈뢰더 주파수 [Hz] (Eyring T60 500 Hz·1 kHz 평균 기준) */
  readonly schroederHz: number
  readonly transition: {
    readonly fromHz: number
    readonly toHz: number
    /** 겹침 구간 파워 평균 레벨 차: 고역 방식 − 모드 합 [dB] */
    readonly mismatchDb: number
    /** 모드 개수 상한 때문에 이음 구간을 내렸는지 */
    readonly limited: boolean
  }
  readonly reflections: readonly FirstReflection[]
  readonly maxOrder: number
  readonly timingMs: { readonly modes: number; readonly images: number; readonly power: number; readonly total: number }
}

/** 음향 파워 적분용 배플 가장자리 요소 길이 [m] */
const POWER_SEGMENT = 0.03

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** 확산음 파워 표본 간격 [점/옥타브] */
const POWER_PER_OCTAVE = 6

/** [i0, i1) 에서 대략 perOctave 간격 인덱스 (양 끝 포함) */
function coarseIndices(freqs: Float64Array, i0: number, i1: number, perOctave: number): number[] {
  const out = [i0]
  for (let i = i0 + 1; i < i1 - 1; i++) if (Math.log2(freqs[i] / freqs[out[out.length - 1]]) >= 1 / perOctave - 1e-9) out.push(i)
  if (i1 - 1 > i0) out.push(i1 - 1)
  return out
}

/** 고른 주파수 인덱스만 남긴 풀이 (복사) */
function pickSolution(sol: SceneSolution, idx: readonly number[]): SceneSolution {
  const take = (a: Float64Array) => Float64Array.from(idx, (i) => a[i])
  return { ...sol, freqs: take(sol.freqs), radiators: sol.radiators.map((r) => ({ ...r, uRe: take(r.uRe), uIm: take(r.uIm) })) }
}

/** 주파수 범위 [i0, i1) 만 남긴 풀이 (부분 배열이라 복사 없음) */
function sliceSolution(sol: SceneSolution, i0: number, i1: number): SceneSolution {
  return {
    ...sol,
    freqs: sol.freqs.subarray(i0, i1),
    radiators: sol.radiators.map((r) => ({ ...r, uRe: r.uRe.subarray(i0, i1), uIm: r.uIm.subarray(i0, i1) })),
  }
}

/** 로그 주파수 코사인 크로스페이드 w(f): f ≤ a → 0, f ≥ b → 1 */
export function crossfadeWeight(f: number, a: number, b: number): number {
  if (f <= a) return 0
  if (f >= b) return 1
  const t = Math.log(f / a) / Math.log(b / a)
  return 0.5 * (1 - Math.cos(Math.PI * t))
}

/**
 * 옥타브별 RT60 (Sabine·Eyring). extra = 면에 붙지 않은 흡음 (가구·공기, geometry.roomExtraAbsorption) —
 * Sabine 은 A_total, Eyring 은 ᾱ = A_total/S. 없으면 면 흡음만.
 */
export function roomRt60(size: Vec3, alpha: AbsorptionFn, c: number, extra?: ExtraAbsorptionFn) {
  const V = roomVolume(size)
  const S = roomSurface(size)
  const bands = [...OCTAVE_BANDS]
  return {
    bands,
    sabine: bands.map((f) => sabineRt60(V, totalAbsorptionArea(size, alpha, f, extra), c)),
    eyring: bands.map((f) => eyringRt60(V, S, meanAbsorption(size, alpha, f, extra), c)),
  }
}

/** 슈뢰더 주파수 [Hz]: 중역 (500 Hz·1 kHz) Eyring T60 평균 */
export function roomSchroeder(size: Vec3, alpha: AbsorptionFn, c: number, extra?: ExtraAbsorptionFn): number {
  const V = roomVolume(size)
  const S = roomSurface(size)
  const t =
    (eyringRt60(V, S, meanAbsorption(size, alpha, 500, extra), c) + eyringRt60(V, S, meanAbsorption(size, alpha, 1000, extra), c)) / 2
  return schroederFrequency(t, V)
}

/** 장면 안 방사체·청취점이 방 안에 있는지 (밖이면 이유 목록) */
export function roomPlacementIssues(sol: SceneSolution, room: RoomBox, listener: Vec3): string[] {
  const out: string[] = []
  if (!insideRoom(room, listener)) out.push('청취점이 방 밖에 있습니다')
  for (const r of sol.radiators) if (!insideRoom(room, r.position)) out.push(`${r.wayId}: 음원이 방 밖에 있습니다`)
  return out
}

/**
 * 실내 응답. sol = solveScene 결과 (청취 위치와 무관), room = 방 사양, listener = 청취점 (월드).
 * 방사체·청취점이 방 밖이면 Error.
 */
export function roomResponse(sol: SceneSolution, room: RoomSpec, listener: Vec3, options: RoomOptions = {}): RoomResponse {
  const t0 = now()
  const issues = roomPlacementIssues(sol, room, listener)
  if (issues.length > 0) throw new Error(issues[0])
  const { freqs, air } = sol
  const { rho, c } = air
  const nf = freqs.length
  const nr = sol.radiators.length
  const size = room.size
  const S = roomSurface(size)
  const alpha = roomAbsorption(room)
  // 가구·사람 + 공기 (4mV): 잔향·확산음·모드 감쇠에 같은 A_x(f)
  const extra = roomExtraAbsorption(room)
  const maxOrder = options.maxOrder ?? 2
  const field: FieldOptions = { space: 'freeSpace', diffraction: true, edges: options.edges }

  // ---- 통계량 · 이음 구간 ----
  const rt60 = roomRt60(size, alpha, c, extra)
  const fS = roomSchroeder(size, alpha, c, extra)
  const modeFactor = options.modeFactor ?? 3
  const maxModes = options.maxModes ?? 8000
  let fb = fS * Math.SQRT2
  let fMode = fb * modeFactor
  let limited = false
  if (modeCountEstimate(size, fMode, c) > maxModes) {
    // 개수 근사식을 이분법으로 풀어 상한을 낮춘다
    let lo = 1
    let hi = fMode
    for (let k = 0; k < 60; k++) {
      const mid = Math.sqrt(lo * hi)
      if (modeCountEstimate(size, mid, c) > maxModes) hi = mid
      else lo = mid
    }
    fMode = lo
    fb = fMode / modeFactor
    limited = true
  }
  const fa = fb / 2
  // 이음 구간 경계 인덱스: 저역 = f ≤ fb, 고역 = f ≥ fa
  let iLoEnd = 0
  while (iLoEnd < nf && freqs[iLoEnd] <= fb) iLoEnd++
  let iHi = 0
  while (iHi < nf && freqs[iHi] < fa) iHi++

  // ---- 직접음 (무향 비교 + 고역 직접음) ----
  const direct = sceneField(sol, listener, field)
  const dRef = direct.referenceDistance

  // ---- 저역: 모드 합 ----
  const tm = now()
  const modes = roomModes(size, alpha, fMode, c, { extra })
  const local = (p: Vec3): Vec3 => [p[0] - room.origin[0], p[1] - room.origin[1], p[2] - room.origin[2]]
  const rcv = local(listener)
  const loRe = sol.radiators.map(() => new Float64Array(nf))
  const loIm = sol.radiators.map(() => new Float64Array(nf))
  sol.radiators.forEach((r, j) => {
    const pair = modalPair(modes, size, local(r.position), rcv, c)
    // 그릴 (scene/grille.ts): 체적속도에 막·틈 투과 T 를 곱한다. 각도는 고역 직접음 (sceneField) 과 같은 청취 방향 →
    // 이음 구간 위·아래가 같은 T (축상 청취면 수직 입사). 모드 합은 방향이 없어서 이 하나의 값으로 근사.
    const gl = r.grille
    let cosT = 1
    if (gl) {
      const d: Vec3 = [listener[0] - r.position[0], listener[1] - r.position[1], listener[2] - r.position[2]]
      const L = Math.hypot(d[0], d[1], d[2])
      if (L > 0) cosT = (d[0] * r.axis[0] + d[1] * r.axis[1] + d[2] * r.axis[2]) / L
    }
    for (let i = 0; i < iLoEnd; i++) {
      const w = 2 * Math.PI * freqs[i]
      const g = modalGreen(pair, w)
      // p = jωρU·G, 위상 기준을 직접음과 같게 e^{+jk·dRef}
      let ur = r.uRe[i]
      let ui = r.uIm[i]
      if (gl) {
        const T = grilleTransmission(gl.layer, freqs[i], cosT, gl.standoff, air, gl.reflectors)
        const tr = ur * T.re - ui * T.im
        ui = ur * T.im + ui * T.re
        ur = tr
      }
      const sr = -w * rho * ui
      const si = w * rho * ur
      const pr = sr * g.re - si * g.im
      const pi = sr * g.im + si * g.re
      const ph = (w / c) * dRef
      const cs = Math.cos(ph)
      const sn = Math.sin(ph)
      loRe[j][i] = pr * cs - pi * sn
      loIm[j][i] = pr * sn + pi * cs
    }
  })
  const modesMs = now() - tm

  // ---- 고역: 거울상 + 확산 꼬리 ----
  const ti = now()
  const hiSol = sliceSolution(sol, iHi, nf)
  const reflection = (face: FaceId, f: number) => reflectionMagnitude(alpha(face, f))
  // 공기 흡음: 반사 경로에만 e^{−mR/2}. 직접음은 그대로 둔다 — 무향 비교 곡선 (다른 공간 모드와 같은 무손실 자유 공간)
  // 과의 차이가 "방이 더한 몫" 만 되게. 대가: 실내 곡선 직접음이 e^{−m·d/2} 만큼 크다 (3 m 에서 8 kHz 0.3 dB, 20 kHz 1.6 dB).
  const airM = Float64Array.from(hiSol.freqs, (f) => airIntensityAttenuation(f))
  const img = imageField(hiSol, room, listener, field, dRef, maxOrder, reflection, true, airM)
  const imagesMs = now() - ti

  const tp = now()
  const center: Vec3 = [0, 1, 2].map((a) => sol.radiators.reduce((s, r) => s + r.position[a], 0) / Math.max(1, nr)) as unknown as Vec3
  // 파워는 구면 평균이라 회절 이산화를 굵게 (요소 안 경로 적분이 sinc 로 들어가 오차가 작다) — 계산 시간 ≈ 1/3
  const powerField: FieldOptions = { ...field, edges: { segmentLength: POWER_SEGMENT, ...options.edges } }
  const powerW = new Float64Array(nf)
  if (nr > 0 && iHi < nf) {
    // 확산음은 통계량 (밴드 평균 개념) 이라 파워를 ≈ 1/6 옥타브 간격 표본에서만 구하고 log f 에 대해 dB 선형 보간
    const pick = coarseIndices(freqs, iHi, nf, POWER_PER_OCTAVE)
    const sub = pickSolution(sol, pick)
    const Wc = radiatedPower(sub, center, 5, powerField, options.spherePoints ?? 128)
    let k = 0
    for (let i = iHi; i < nf; i++) {
      while (k < pick.length - 2 && freqs[pick[k + 1]] < freqs[i]) k++
      const f0 = freqs[pick[k]]
      const f1 = freqs[pick[Math.min(k + 1, pick.length - 1)]]
      const t = f1 > f0 ? Math.min(1, Math.max(0, Math.log(freqs[i] / f0) / Math.log(f1 / f0))) : 0
      const w0 = Wc[k]
      const w1 = Wc[Math.min(k + 1, pick.length - 1)]
      powerW[i] = w0 > 0 && w1 > 0 ? Math.exp(Math.log(w0) * (1 - t) + Math.log(w1) * t) : w0 * (1 - t) + w1 * t
    }
  }
  const powerMs = now() - tp
  const lateSq = new Float64Array(nf)
  for (let i = iHi; i < nf; i++)
    lateSq[i] = reverberantPressureSquared(powerW[i], S, meanAbsorption(size, alpha, freqs[i], extra), rho, c, maxOrder)

  // ---- 합치기 ----
  const radiators: RadiatorContribution[] = sol.radiators.map((r) => ({
    connectorId: r.connectorId,
    wayId: r.wayId,
    kind: r.kind,
    side: r.side,
    re: new Float64Array(nf),
    im: new Float64Array(nf),
    splDb: new Float64Array(nf),
  }))
  const splDb = new Float64Array(nf)
  const splPhase = new Float64Array(nf)
  const anechoicSplDb = new Float64Array(nf)
  const diffuseSplDb = new Float64Array(nf)
  let bandLo = 0
  let bandHi = 0
  let bandN = 0
  for (let i = 0; i < nf; i++) {
    const w = crossfadeWeight(freqs[i], fa, fb)
    let loR = 0
    let loI = 0
    let hiR = 0
    let hiI = 0
    for (let j = 0; j < nr; j++) {
      const lr = i < iLoEnd ? loRe[j][i] : 0
      const li = i < iLoEnd ? loIm[j][i] : 0
      const k = i - iHi
      const hr = i >= iHi ? direct.radiators[j].re[i] + img.radiators[j].re[k] : 0
      const hi = i >= iHi ? direct.radiators[j].im[i] + img.radiators[j].im[k] : 0
      const out = radiators[j]
      out.re[i] = (1 - w) * lr + w * hr
      out.im[i] = (1 - w) * li + w * hi
      out.splDb[i] = 20 * Math.log10(Math.hypot(out.re[i], out.im[i]) / P_REF)
      loR += lr
      loI += li
      hiR += hr
      hiI += hi
    }
    const eLo = loR * loR + loI * loI
    const eHi = hiR * hiR + hiI * hiI + lateSq[i]
    const e = (1 - w) * eLo + w * eHi
    splDb[i] = 10 * Math.log10(e / (P_REF * P_REF))
    let cr = 0
    let ci = 0
    for (const r of radiators) {
      cr += r.re[i]
      ci += r.im[i]
    }
    splPhase[i] = Math.atan2(ci, cr)
    anechoicSplDb[i] = 20 * Math.log10(Math.hypot(direct.re[i], direct.im[i]) / P_REF)
    diffuseSplDb[i] = 10 * Math.log10(lateSq[i] / (P_REF * P_REF))
    if (freqs[i] >= fa && freqs[i] <= fb) {
      bandLo += eLo
      bandHi += eHi
      bandN++
    }
  }
  const mismatchDb = bandN > 0 ? 10 * Math.log10(bandHi / bandLo) : NaN

  // ---- 모드 목록 ----
  const listMax = options.listMaxFreq ?? 300
  const centerLocal = local(center)
  const modeList: RoomModeInfo[] = modes
    .filter((m): m is RoomMode & { kind: Exclude<ModeKind, 'zero'> } => m.kind !== 'zero' && m.freq <= listMax)
    .slice(0, 200)
    .map((m) => ({
      n: m.n,
      freq: m.freq,
      kind: m.kind,
      t60: modeT60(m.decay),
      coupling: Math.abs(modeShape(size, m.n, rcv) * modeShape(size, m.n, centerLocal)),
    }))

  // ---- 1차 반사 목록 (1–4 kHz 파워 평균) ----
  const dDirect = direct.referenceDistance
  const reflections: FirstReflection[] = img.images
    .filter((x) => x.order === 1)
    .map((x) => {
      const fi = x.hits.findIndex((h) => h > 0)
      const face = (['-x', '+x', '-y', '+y', '-z', '+z'] as const)[fi]
      let eR = 0
      let eD = 0
      for (let i = iHi; i < nf; i++) {
        if (freqs[i] < 1000 || freqs[i] > 4000) continue
        const k = i - iHi
        eR += x.re[k] * x.re[k] + x.im[k] * x.im[k]
        eD += direct.re[i] * direct.re[i] + direct.im[i] * direct.im[i]
      }
      const delta = x.path - dDirect
      return {
        face,
        delayMs: (delta / c) * 1000,
        levelDb: eD > 0 && eR > 0 ? 10 * Math.log10(eR / eD) : -Infinity,
        firstNotchHz: delta > 0 ? c / (2 * delta) : Infinity,
      }
    })
    .sort((a, b) => a.delayMs - b.delayMs)

  return {
    freqs,
    splDb,
    splPhase,
    referenceDistance: dRef,
    radiators,
    anechoicSplDb,
    diffuseSplDb,
    powerW,
    modes: modeList,
    modeCount: modes.length,
    modeMaxFreq: fMode,
    rt60,
    schroederHz: fS,
    transition: { fromHz: fa, toHz: fb, mismatchDb, limited },
    reflections,
    maxOrder,
    timingMs: { modes: modesMs, images: imagesMs, power: powerMs, total: now() - t0 },
  }
}

/** 장면 → 회로 풀이 → 실내 응답 (편의 함수). 방이 없으면 Error */
export function simulateRoomScene(
  scene: SpeakerScene,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  options: RoomOptions & { readonly listener?: Vec3 } = {},
): { readonly solution: SceneSolution; readonly room: RoomResponse } {
  if (!scene.room) throw new Error('장면에 방이 없습니다')
  const solution = solveScene(scene, freqs, air)
  return { solution, room: roomResponse(solution, scene.room, options.listener ?? scene.listening.position, options) }
}
