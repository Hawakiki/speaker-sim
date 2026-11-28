/**
 * 측정 리뷰어의 정직한 스펙표 (순수 함수, 무겁다 — 화면은 작업 스레드에서 부른다).
 *
 * 마이크: 기준 웨이 (editor/directivity spinAxes — 트위터·동축 HF) 음향 중심에서 지금 청취 방향으로 1 m.
 *   모든 측정 (감도·클리펠·교차) 은 장면 청취점을 이 점으로 옮긴 "측정 장면" 에서 한다.
 *
 * 정의 (리뷰어 기준 — 판정은 verdicts.ts 가 주장의 조건으로 이 값을 바꿔 비교):
 *   기준 대역 (refBand): 300 Hz–3 kHz (서브우퍼만 있는 장면은 20–300 Hz 안에서 청취창이 가장 큰 2 옥타브)
 *   ref = 청취창 (스피노라마 LW, 자유 공간 + 배플 회절, 1 m 환산) 기준 대역 평균 [dB]
 *   range3dB: 기준 대역 끝에서 바깥으로 걸어가며 LW ≥ ref − 3 dB 가 끊기지 않는 마지막 주파수 (−3 dB 점)
 *   rangeToleranceDb: 그 범위 안 |LW − ref| 최대 (±, 0.5 dB 올림 — 정직한 표기 "±x dB")
 *   f6: LW 가 처음 ref − 6 dB 이상이 되는 주파수 (아래에서)
 *   listeningWindowSd: LW 표준편차, 대역 = [max(300 Hz, f3 하한), min(10 kHz, f3 상한)] (1 옥타브보다 좁으면 range3dB 전체)
 *   감도: 2.83 V · 마이크 1 m · 반공간 (무한 배플), 기준 대역 평균. 자유 공간 + 회절 값도 함께 (판정용)
 *   임피던스: 최저 = 20 Hz–20 kHz 최솟값. 공칭 (IEC 60268-5 식) = 첫 공진 봉우리 위 최솟값이 공칭의 80 % 이상인
 *     가장 큰 표준값 (2·4·6·8·16 Ω)
 *   연속 정격 (powerRms): 분홍 잡음 (20 Hz–20 kHz, 크로스오버 통과) 을 계속 넣었을 때 정상 상태 코일 온도가
 *     어떤 유닛의 정격 온도 (= 정격 입력의 사인 정상 상태) 에 처음 닿는 입력 전압 V → V²/8 Ω (8 Ω 환산 W).
 *     패드 저항·코일의 발열 한계는 모델 밖 (저항으로 크게 깎는 설계는 정격이 아주 크게 나온다).
 *     액티브는 입력이 라인 레벨이라 내장 앰프 채널 = 유닛 정격으로 보고 그 합.
 *   클리펠 (scene/klippel measureDistortion, 반공간): 90 dB 레벨 = 감도로 1 m 90 dB 가 되는 한 레벨 (8 Ω 기준 W)
 *     thdAt90 = 그 레벨 THD 의 대역 최대 (톤 ∈ [max(100 Hz, f3 하한), min(10 kHz, f3 상한)]),
 *     maxSpl = 연속 최대 음압 (편심·열·코일 사망·포트 소음 중 먼저 걸리는 한계) 의 같은 대역 평균 (dB 평균)
 *   무게: parts.ts weightLines, 교차: editor/response/crossoverView 의 음향 교차 (자유 공간 + 회절, 마이크 1 m)
 *
 * 서브우퍼 판별 (sub ≠ null — 점수·리뷰가 서브 기준으로 바꾼다, scores.ts 머리 주석):
 *   ① 유닛이 전부 서브우퍼 역할 (동축 아님) — 크로스오버 없이 1 kHz 까지 내는 서브 (예제 다운파이어링 ±3 dB 45–335 Hz,
 *      사용자 다운파이어링 30–1061 Hz) 도 서브로 본다. 또는
 *   ② 중역을 못 냄: 청취창 500 Hz–2 kHz 평균 ≤ (20–300 Hz 안 가장 큰 2 옥타브 평균) − 12 dB. 웨이를 전부 200 Hz 아래로
 *      저역 통과시킨 우퍼는 2 차 (−12 dB/옥타브) 라도 1 kHz 에서 −28 dB 라 걸린다. 설계 모음의 풀레인지는 −6.7 dB
 *      (드비알레 짭) 까지, 진짜 서브는 −20 dB (다운파이어링 예제) · −40 dB (4차 밴드패스) 라 문턱 12 dB 는 빈틈 가운데.
 *   서브는 기준 대역도 저음 2 옥타브 (referenceBand). 서브 전용 측정:
 *     통과대역 = [max(20 Hz, ±3 dB 아래 끝), max(120 Hz, 2 × 아래 끝)] 의 청취창 σ (서브 크로스오버 80–120 Hz 까지가 서브 몫)
 *     저역 최대 음압 = 20–63 Hz 톤 연속 최대 음압의 음압 (Pa) 평균 [dB] (CEA-2010 이 20–31.5·40–63 Hz 를 Pa 로 평균하는 꼴)
 *     저역 왜곡 = 90 dB 레벨 THD 의 [max(20 Hz, f6), 120 Hz] 톤 최대
 */
import { spinAxes } from '../editor/directivity/compute'
import { crossoverView } from '../editor/response/crossoverView'
import { assignSlots, colorIds } from '../editor/response/series'
import { wayCards } from '../editor/wayCards'
import { measureDistortion, pinkNoiseCoilRise, type LimitKind } from '../scene/klippel'
import { HF_WAY_SUFFIX, simulateScene, solveScene, type SceneResponse } from '../scene/physics'
import { MAP_ANGLES, spinorama } from '../scene/spinorama'
import { createSceneEngine } from '../scene/timeDomain'
import type { SpeakerScene, Vec3 } from '../scene/types'
import { STANDARD_AIR as air } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { driverInfos, isActive, netVolume, weightLines, type DriverInfo, type WeightLine } from './parts'
import type { MeasuredSheet } from './types'

/** 측정 해상도: fast = 1/12 옥타브·클리펠 14 톤 (게임 기본), full = 1/24 옥타브·20 톤 */
export type MeasureDetail = 'fast' | 'full'

/** 진행률 (done/total 단계, stage = 화면 표시용 한국어 이름) */
export type ProgressFn = (done: number, total: number, stage: string) => void

export interface MeasureOptions {
  readonly detail?: MeasureDetail
  readonly onProgress?: ProgressFn
  /** 진행률 전체 단계 수에 더할 몫 (judgeRelease 가 판정·리뷰 단계를 이어 붙일 때) */
  readonly extraSteps?: number
}

/** measureScene 의 진행률 단계 수 */
export const MEASURE_STEPS = 6

const FAST_TONES = [20, 31.5, 40, 50, 63, 80, 100, 160, 250, 400, 630, 1000, 2500, 6300, 10000]
const FULL_TONES = [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 8000, 10000]

/** 표준 공칭 임피던스 [Ω] */
export const NOMINAL_STEPS = [2, 4, 6, 8, 16] as const
/** IEC 60268-5: 정격 임피던스 위 최솟값은 정격의 80 % 이상 */
export const IEC_MIN_RATIO = 0.8

/** 서브우퍼 전용 측정 (머리 주석) */
export interface SubMeasure {
  /** 통과대역 [Hz] */
  readonly band: readonly [number, number]
  /** 통과대역 청취창 표준편차 [dB] */
  readonly sd: number
  /** 20–63 Hz 연속 최대 음압 Pa 평균 [dB, 1 m] */
  readonly lfMaxSpl: number
  /** 저역 최대 음압에 쓴 톤 색인 (dist.tones) */
  readonly lfTones: readonly number[]
  /** 저역 90 dB THD 최대 [%] (NaN = 못 잼) 와 그 톤 색인 */
  readonly lfThd: number
  readonly lfThdTone: number
}

/** 판정·점수·리뷰가 쓰는 측정 전체 (MeasuredSheet 는 이것의 요약) */
export interface Measurement {
  readonly sheet: MeasuredSheet
  /** 서브우퍼면 서브 전용 측정, 아니면 null */
  readonly sub: SubMeasure | null
  /** 청취점을 마이크 (기준 1 m) 로 옮긴 장면 */
  readonly scene: SpeakerScene
  readonly active: boolean
  readonly mic: Vec3
  /** 가청 격자 (10 Hz–20 kHz) */
  readonly freqs: Float64Array
  /** 청취창 [dB, 2.83 V·1 m 환산] */
  readonly lw: Float64Array
  readonly ref: number
  readonly refBand: readonly [number, number]
  /** 초음파 포함 정면 응답 (자유 공간 + 회절, 10 Hz–48 kHz) 과 그 기준 대역 평균 */
  readonly wide: { readonly freqs: Float64Array; readonly db: Float64Array; readonly ref: number }
  /** 반공간 2.83 V 응답 (마이크 1 m) */
  readonly half: SceneResponse
  readonly sensHalf: number
  readonly sensFree: number
  /** 공칭 판정에 쓰는 "첫 공진 위" 최솟값 [Ω] */
  readonly zMinAbove: number
  /** 클리펠 */
  readonly dist: {
    readonly tones: Float64Array
    /** 90 dB 레벨 [W, 8 Ω] */
    readonly w90: number
    readonly thd90: Float64Array
    /** 톤별 연속 최대 음압 [dB, 1 m] 과 먼저 걸리는 한계 종류 */
    readonly envelope: Float64Array
    readonly limitKind: readonly (LimitKind | null)[]
    /** 판정 대역 톤 색인 */
    readonly band: readonly number[]
    /** 90 dB 레벨에서 코일이 죽는 톤이 있음 */
    readonly deathAt90: boolean
    /** 톤별 연속 최대 음압의 입력 [V RMS] (8 Ω 환산 W = V²/8) */
    readonly volts: Float64Array
    /** 톤별 먼저 걸리는 한계의 주인 (웨이·포트·PR id) */
    readonly limitId: readonly (string | null)[]
    /** 90 dB 레벨에서 코일이 죽는 톤과 웨이 id */
    readonly death90: readonly { readonly f: number; readonly id: string }[]
  }
  /** 지향성 요약 (스피노라마 지도, 축상 대비 dB — 기준 축이 없으면 null) */
  readonly directivity: {
    /** 지도 줄 각도 [°] (MAP_ANGLES) */
    readonly angles: readonly number[]
    readonly horizontal: readonly Float64Array[]
    readonly vertical: readonly Float64Array[]
    /** 음향 출력 지향 지수 [dB] */
    readonly spDi: Float64Array
  } | null
  /** 유닛별 정격 입력 [W] (8 Ω 환산 시스템 입력) */
  readonly powerByDriver: readonly { readonly id: string; readonly watts: number }[]
  readonly weight: readonly WeightLine[]
  /** 설계 차단 주파수 (카드) */
  readonly designCutoffs: readonly number[]
  readonly drivers: readonly DriverInfo[]
  /** 2.83 V 에서 웨이별 최대 편심 / Xmax 를 주파수마다 (반공간 격자) — 웨이 id → 비 */
  readonly excursionRatio: Readonly<Record<string, Float64Array>>
  readonly volume: number
  /** 반공간 저음 −3 dB [Hz] (철의 법칙) */
  readonly f3Half: number
  /** 계산 시간 [ms] */
  readonly ms: number
}

const idx = (f: ArrayLike<number>, lo: number, hi: number) => {
  const out: number[] = []
  for (let i = 0; i < f.length; i++) if (f[i] >= lo && f[i] <= hi) out.push(i)
  return out
}
const mean = (a: ArrayLike<number>, ii: readonly number[]) => (ii.length ? ii.reduce((s, i) => s + a[i], 0) / ii.length : NaN)
const sd = (a: ArrayLike<number>, ii: readonly number[]) => {
  const m = mean(a, ii)
  return Math.sqrt(ii.reduce((s, i) => s + (a[i] - m) ** 2, 0) / Math.max(1, ii.length))
}
/** 주파수 f 에서 곡선 값 (로그 주파수 선형 보간, 격자 밖은 끝 값) */
export function curveAt(freqs: ArrayLike<number>, db: ArrayLike<number>, f: number): number {
  const n = freqs.length
  if (f <= freqs[0]) return db[0]
  if (f >= freqs[n - 1]) return db[n - 1]
  let i = 1
  while (freqs[i] < f) i++
  const t = Math.log(f / freqs[i - 1]) / Math.log(freqs[i] / freqs[i - 1])
  return db[i - 1] + t * (db[i] - db[i - 1])
}

/** 서브우퍼만 있는 장면 (유닛 역할) */
const subOnly = (drivers: readonly DriverInfo[]) => drivers.length > 0 && drivers.every((d) => d.model.role === 'subwoofer' && !d.model.coaxial)

/** 서브 판별 ② 문턱: 중역이 저음보다 이만큼 [dB] 이상 작으면 서브 */
export const SUB_MID_DEFICIT_DB = 12

/** 20–300 Hz 안 가장 큰 2 옥타브 창 평균 [dB] 과 그 창 */
function loudestBassWindow(freqs: Float64Array, lw: Float64Array): { db: number; band: [number, number] } {
  let band: [number, number] = [40, 160]
  let best = -Infinity
  for (let lo = 20; lo * 4 <= 300; lo *= 2 ** (1 / 6)) {
    const m = mean(lw, idx(freqs, lo, lo * 4))
    if (m > best) {
      best = m
      band = [lo, lo * 4]
    }
  }
  return { db: best, band }
}

/** 서브우퍼인가 (머리 주석 ①·②) */
export function isSubwoofer(drivers: readonly DriverInfo[], freqs: Float64Array, lw: Float64Array): boolean {
  if (drivers.length === 0) return false
  if (subOnly(drivers)) return true
  const mid = mean(lw, idx(freqs, 500, 2000))
  return Number.isFinite(mid) && mid <= loudestBassWindow(freqs, lw).db - SUB_MID_DEFICIT_DB
}

/** 기준 대역 */
function referenceBand(freqs: Float64Array, lw: Float64Array, sub: boolean): [number, number] {
  return sub ? loudestBassWindow(freqs, lw).band : [300, 3000]
}

/** −3 dB 범위 (기준 대역 끝에서 바깥으로) */
function walkRange(freqs: Float64Array, db: Float64Array, ref: number, band: readonly [number, number], drop: number): [number, number] {
  const ii = idx(freqs, band[0], band[1])
  let lo = ii[0]
  while (lo > 0 && db[lo - 1] >= ref - drop) lo--
  let hi = ii[ii.length - 1]
  while (hi < freqs.length - 1 && db[hi + 1] >= ref - drop) hi++
  return [freqs[lo], freqs[hi]]
}

/** 청취점을 p 로 옮긴 장면 */
const withListener = (scene: SpeakerScene, p: Vec3): SpeakerScene => ({ ...scene, listening: { ...scene.listening, position: p } })
const atVoltage = (scene: SpeakerScene, v: number): SpeakerScene => ({ ...scene, drive: { ...scene.drive, voltage: v } })

/** 마이크 자리 (기준 웨이 1 m) */
export function micPoint(scene: SpeakerScene): Vec3 {
  const ax = spinAxes(scene)
  if (!ax) return scene.listening.position
  const n = Math.hypot(...ax.forward)
  return [ax.center[0] + ax.forward[0] / n, ax.center[1] + ax.forward[1] / n, ax.center[2] + ax.forward[2] / n]
}

/** 측정 전체 */
export function measureScene(scene0: SpeakerScene, options: MeasureOptions = {}): Measurement {
  const t0 = performance.now()
  const full = options.detail === 'full'
  const drivers = driverInfos(scene0)
  const active = isActive(scene0)
  const mic = micPoint(scene0)
  const scene = atVoltage(withListener(scene0, mic), 2.83)
  const freqs = logFrequencies(10, 20000, full ? 24 : 12)
  const total = MEASURE_STEPS + (options.extraSteps ?? 0)
  let done = 0
  const step = (stage: string) => options.onProgress?.(done++, total, stage)

  // --- 청취창 (스피노라마) --------------------------------------------------
  step('스피노라마 (마이크 70 방향)')
  const ax = spinAxes(scene)
  let lw: Float64Array
  let directivity: Measurement['directivity'] = null
  if (ax) {
    const sol = solveScene(scene, freqs, air)
    const sp = spinorama(sol, { center: ax.center, forward: ax.forward, up: [0, 1, 0], mapDetail: 'coarse' })
    lw = sp.listeningWindow
    directivity = { angles: MAP_ANGLES, horizontal: sp.horizontalMap, vertical: sp.verticalMap, spDi: sp.spDi }
  } else lw = simulateScene(scene, freqs, air, { space: 'freeSpace', diffraction: true }).splDb
  const isSub = isSubwoofer(drivers, freqs, lw)
  const refBand = referenceBand(freqs, lw, isSub)
  const refI = idx(freqs, refBand[0], refBand[1])
  const ref = mean(lw, refI)
  const range3dB = walkRange(freqs, lw, ref, refBand, 3)
  const inRange = idx(freqs, range3dB[0], range3dB[1])
  const tolNeed = Math.max(...inRange.map((i) => Math.abs(lw[i] - ref)))
  const rangeToleranceDb = Math.max(3, Math.ceil(tolNeed * 2) / 2)
  let f6 = freqs[freqs.length - 1]
  for (let i = 0; i < freqs.length; i++)
    if (lw[i] >= ref - 6) {
      f6 = freqs[i]
      break
    }
  let sdBand = idx(freqs, Math.max(300, range3dB[0]), Math.min(10000, range3dB[1]))
  if (sdBand.length < 2 || freqs[sdBand[sdBand.length - 1]] / freqs[sdBand[0]] < 2) sdBand = inRange
  const listeningWindowSd = sd(lw, sdBand)

  // --- 초음파 포함 정면 (고해상도·넓은 범위 주장) -----------------------------
  step('초음파 응답 (48 kHz 까지)')
  const wideF = logFrequencies(10, 48000, 6)
  const wideR = simulateScene(scene, wideF, air, { space: 'freeSpace', diffraction: true })
  const wide = { freqs: wideF, db: wideR.splDb, ref: mean(wideR.splDb, idx(wideF, refBand[0], refBand[1])) }

  // --- 감도·임피던스·편심 (반공간 2.83 V) ------------------------------------
  step('감도·임피던스')
  const half = simulateScene(scene, freqs, air, { space: 'halfSpace' })
  const free = simulateScene(scene, freqs, air, { space: 'freeSpace', diffraction: true })
  const sensHalf = mean(half.splDb, refI)
  const sensFree = mean(free.splDb, refI)
  const zi = idx(freqs, 20, 20000)
  const Z = half.impedanceMag
  const impedanceMin = Math.min(...zi.map((i) => Z[i]))
  // 첫 공진 봉우리: 10–300 Hz 안 최대 (없으면 20 Hz 부터)
  const pk = idx(freqs, 10, 300).reduce((a, i) => (Z[i] > Z[a] ? i : a), idx(freqs, 10, 300)[0])
  const zMinAbove = Math.min(...zi.filter((i) => i >= pk).map((i) => Z[i]))
  const impedanceNominal = [...NOMINAL_STEPS].reverse().find((r) => zMinAbove >= IEC_MIN_RATIO * r) ?? 2
  const excursionRatio: Record<string, Float64Array> = {}
  for (const [id, d] of Object.entries(half.drivers)) {
    const xm = xmaxOfWay(scene, id)
    if (xm > 0) excursionRatio[id] = d.excursionPeak.map((x) => x / xm)
  }

  // --- 연속 정격 (분홍 잡음 → 정격 온도) -------------------------------------
  step('연속 정격 (분홍 잡음 → 코일 온도)')
  const se = createSceneEngine(scene, { fs: 48000, thermal: false })
  const rated = se.drivers.map((d) => d.nl.powerRating * (d.nl.thermal.rthVc + d.nl.thermal.rthMag))
  const rise1 = pinkNoiseCoilRise(se, 1)
  const powerByDriver = se.drivers.map((d, k) => {
    let v = rise1[k] > 0 ? Math.sqrt(rated[k] / rise1[k]) : Infinity
    if (Number.isFinite(v)) {
      // 한 번 더 (Re(T) 상승으로 전력이 V² 보다 덜 늘어나는 몫)
      const r = pinkNoiseCoilRise(se, v)[k]
      if (r > 0) v *= Math.sqrt(rated[k] / r)
    }
    return { id: d.id, watts: (v * v) / 8 }
  })
  const finite = powerByDriver.map((p) => p.watts).filter(Number.isFinite)
  // 액티브: 입력은 라인 레벨이라 "8 Ω 입력 W" 가 없다 → 내장 앰프 채널을 유닛 정격에 맞췄다고 보고 그 합
  const powerRms = active ? se.drivers.reduce((a, d) => a + d.nl.powerRating, 0) : finite.length ? Math.min(...finite) : 0

  // --- 클리펠 (반공간) --------------------------------------------------------
  step('클리페 왜곡·최대 음압')
  const w90 = Math.min(1000, Math.max(1e-3, 10 ** ((90 - sensHalf) / 10)))
  const tones = full ? FULL_TONES : FAST_TONES
  const dm = measureDistortion(scene, { levels: [w90], tones, space: 'halfSpace', imdLevels: [] })
  const lv = dm.levels[0]
  const tb = (lo: number, hi: number) => [...dm.tones.keys()].filter((i) => dm.tones[i] >= lo && dm.tones[i] <= hi)
  let band = tb(Math.max(100, range3dB[0]), Math.min(10000, range3dB[1]))
  if (band.length === 0) band = tb(range3dB[0] / 1.5, range3dB[1] * 1.5)
  if (band.length === 0) band = [...dm.tones.keys()]
  const thdBand = band.filter((i) => Number.isFinite(lv.thd[i]))
  const thdAt90 = thdBand.length ? 100 * Math.max(...thdBand.map((i) => lv.thd[i])) : NaN
  const maxSpl = mean(dm.maxSpl.envelope, band)
  const limitKind = [...dm.tones.keys()].map((i) => dm.maxSpl.limits[dm.maxSpl.limiting[i]]?.kind ?? null)
  const limitId = [...dm.tones.keys()].map((i) => dm.maxSpl.limits[dm.maxSpl.limiting[i]]?.id ?? null)
  const deathAt90 = Array.from(lv.coilDeath).some((k) => k >= 0)
  const death90 = [...dm.tones.keys()].filter((i) => lv.coilDeath[i] >= 0).map((i) => ({ f: dm.tones[i], id: dm.drivers[lv.coilDeath[i]]?.id ?? '' }))

  // --- 서브 전용 (머리 주석) ----------------------------------------------------
  let sub: SubMeasure | null = null
  if (isSub) {
    const lo = Math.max(20, range3dB[0])
    const band: [number, number] = [lo, Math.max(120, 2 * lo)]
    const lfTones = tb(20, 63).filter((i) => Number.isFinite(dm.maxSpl.envelope[i]))
    const pa = lfTones.reduce((a, i) => a + 10 ** (dm.maxSpl.envelope[i] / 20), 0) / Math.max(1, lfTones.length)
    const thdT = tb(Math.max(20, f6), 120).filter((i) => Number.isFinite(lv.thd[i]))
    const lfThdTone = thdT.length ? thdT.reduce((a, i) => (lv.thd[i] > lv.thd[a] ? i : a)) : -1
    sub = {
      band,
      sd: sd(lw, idx(freqs, band[0], band[1])),
      lfMaxSpl: lfTones.length ? 20 * Math.log10(pa) : NaN,
      lfTones,
      lfThd: lfThdTone >= 0 ? 100 * lv.thd[lfThdTone] : NaN,
      lfThdTone,
    }
  }

  // --- 무게·교차 ---------------------------------------------------------------
  step('무게·교차')
  const weight = weightLines(scene, drivers)
  const weightKg = weight.reduce((a, w) => a + w.kg, 0)
  const cards = wayCards(scene)
  const xv = crossoverView(scene, free, cards, assignSlots(new Map(), colorIds(scene)))
  const crossoverHz = xv.crosses.map((c) => c.f)
  const designCutoffs = [...new Set(xv.groups.flatMap((g) => g.designCutoffs))].sort((a, b) => a - b)

  // --- 철의 법칙용 반공간 f3 ----------------------------------------------------
  const volume = netVolume(scene)
  const bassRef = mean(half.splDb, idx(freqs, 2 * f6, 4 * f6))
  let f3Half = f6
  for (let i = 0; i < freqs.length; i++)
    if (half.splDb[i] >= bassRef - 3) {
      f3Half = freqs[i]
      break
    }

  const sheet: MeasuredSheet = {
    range3dB,
    f6,
    sensitivity2V83: sensHalf,
    impedanceNominal,
    impedanceMin,
    powerRms,
    maxSpl,
    thdAt90,
    weightKg,
    crossoverHz,
    listeningWindowSd,
    rangeToleranceDb,
    sensitivityFree: sensFree,
    thdLevelWatts: w90,
    active,
    ...(sub
      ? { subwoofer: true, passband: sub.band, passbandSd: sub.sd, ...(Number.isFinite(sub.lfMaxSpl) ? { lfMaxSpl: sub.lfMaxSpl } : {}), ...(Number.isFinite(sub.lfThd) ? { lfThdAt90: sub.lfThd } : {}) }
      : {}),
  }
  return {
    sheet,
    sub,
    scene,
    active,
    mic,
    freqs,
    lw,
    ref,
    refBand,
    wide,
    half,
    sensHalf,
    sensFree,
    zMinAbove,
    dist: { tones: dm.tones, w90, thd90: lv.thd, envelope: dm.maxSpl.envelope, limitKind, band, deathAt90, volts: dm.maxSpl.volts, limitId, death90 },
    directivity,
    powerByDriver,
    weight,
    designCutoffs,
    drivers,
    excursionRatio,
    volume,
    f3Half,
    ms: performance.now() - t0,
  }
}

/** 웨이 id → Xmax [m] (동축 HF 는 접미사) */
function xmaxOfWay(scene: SpeakerScene, wayId: string): number {
  const hf = wayId.endsWith(HF_WAY_SUFFIX)
  const cid = hf ? wayId.slice(0, -HF_WAY_SUFFIX.length) : wayId
  const c = scene.connectors.find((x) => x.id === cid)
  if (c?.kind !== 'driver') return 0
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  return (hf ? m?.coaxial?.ts.Xmax : m?.ts.Xmax) ?? 0
}
