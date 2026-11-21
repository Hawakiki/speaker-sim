/**
 * 실내 임펄스 응답 (듣기 M6b) = 저역 모드 합 + 직접음·초기 반사 + 늦은 잔향 꼬리, 세 부분을 서로 다른 격자로 계산해 더한다.
 *
 *   주파수 영역에서는 room/response.ts roomResponse 와 같은 모델이다:
 *     H(f) = (1 − w)·P_lo + w·(P_direct + P_img) + a·T,   w = crossfadeWeight(f, f_a, f_b) (같은 이음 구간, room/timeDomain.ts)
 *   1) 저역 P_lo (간섭, 정확): 방사체별 jωρ·U·T_grille·G_modal (modes.ts) — 선형 격자 f_k = k·fs/N 의 f < f_b 칸만 계산.
 *      모드 감쇠가 길어서 N 은 가장 긴 모드 T60 부터 시작해 원형 겹침 검사 (impulse.autoImpulse, 끝 1/8 < −70 dB) 로 늘린다.
 *   2) 초기 P_direct + P_img (간섭): sceneField (지향성·회절·그릴) + 1~N 차 거울상 (images.ts, |R| 곱, 공기 감쇠, 같은 d_ref).
 *      f > f_a 칸만, 가장 늦은 N 차 반사를 덮는 짧은 격자 (보통 4–16 k) 로.
 *   3) 꼬리 T (합성): 옥타브 대역 b 마다 가우스 잡음 (고정 시드) × 지수 감쇠 e^{−3 ln10·t/T60_b} (옥타브 Eyring RT60,
 *      가구·공기 포함 — roomRt60) × 켜짐 창. 대역은 log f 위 cos²/sin² 로 나눈 파워 상보 필터 (Σ B_b² = 1, 위상 0).
 *      각 대역 포락은 Σ e² = 1 로 맞추므로 기댓값 E|T(f)|² = 1 → 크기 A(f) = √p²_late(f) 를 곱하면
 *      꼬리 에너지 스펙트럼 = 방 모듈의 늦은 확산 에너지 p²_late = 4ρcW(1 − ᾱ)^{N+1}/(Sᾱ) (reverb.ts) 와 같다.
 *      켜짐: N+1 차 거울상의 가장 짧은 경로 도착 → 1/r² 가중 평균 경로 도착 사이를 반 코사인으로 올린다.
 *        근거: p²_late 는 N+1 차부터의 반사 에너지 (Eyring 이산 반사 모델) 라서, 그 반사들이 실제로 오는 시각에서 시작해야
 *        초기 (1~N 차, 거울상) 와 시간에서 겹치지도 비지도 않는다. 같은 차수 안의 도착 시각 퍼짐을 창 길이로 쓴다.
 *   이음 가중 (주파수 영역 상보):
 *     P_lo 와 P_direct + P_img 는 같은 간섭 성분 (직접음 + 낮은 차수 반사) 을 두 방식으로 구한 것이라 진폭 상보 (1 − w, w) 로 잇는다
 *     → 직접음 크기가 이음 구간에서 그대로.
 *     모드 합 안의 늦은 몫 L 은 꼬리 T 와 상관이 없어서 (무작위 위상) 에너지가 (1 − w)²·E_L + a²·E_T 가 된다.
 *     roomResponse 의 에너지 혼합 (1 − w)·E_L + w·E_T 와 같게 (E_L ≈ E_T, 겹침 구간 일치도 = transition.mismatchDb) 하려면
 *     a² = 1 − (1 − w)² = w(2 − w). 꼬리는 고역 쪽 (w > 0) 에만 들어간다.
 *   세 부분은 같은 앞 지연 D 와 같은 띠 제한 (impulse.spectrumToIr) 으로 시간 신호가 된 뒤 0 을 채워 더한다.
 *   이음 가중 w 는 위상 0 필터라 앞뒤로 퍼진다 (f_a 가 낮을수록 길게) → 실내 IR 은 앞 지연을 길게
 *   (roomPreDelay, f_a 의 4 주기 이상) 잡는다. 같은 자리에 놓인 저역·초기 부분의 직접음 앞 울림은 합에서 서로 지운다
 *   (같은 직접음에 상보 가중 (1 − w) + w = 1).
 * 한계: 꼬리는 통계적 (방향 없음, 모든 청취점에서 같은 세기), 거울상에는 가구 가림 없음 (response.ts 와 같음), 한 짝 모노 IR.
 */
import type { EdgeDiffractionOptions } from '../scene/diffraction'
import { grilleTransmission } from '../scene/grille'
import { sceneField, solveScene, type FieldOptions, type SceneSolution } from '../scene/physics'
import type { RoomSpec, SpeakerScene, Vec3 } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { airIntensityAttenuation } from '../room/airAbsorption'
import {
  imagePoints,
  meanAbsorption,
  ROOM_FACES,
  roomAbsorption,
  roomExtraAbsorption,
  roomSurface,
  type RoomBox,
} from '../room/geometry'
import { imageField, type ReflectionFn } from '../room/images'
import { OCTAVE_BANDS, reflectionMagnitude } from '../room/materials'
import { modalGreen, modalPair, modeT60, roomModes } from '../room/modes'
import { crossfadeWeight, roomPlacementIssues, roomRt60 } from '../room/response'
import { radiatedPower, reverberantPressureSquared } from '../room/reverb'
import { imageArrivals, roomTransition, type RoomTransition } from '../room/timeDomain'
import { nextPow2, rfft } from './fft'
import { autoImpulse, spectrumToIr, trimImpulse, type ComplexSpectrum } from './impulse'

/** 주파수 배열 → 회로 풀이 (장면이면 solveScene) */
export type SolveAt = (freqs: Float64Array) => SceneSolution

export type RoomStage = 'modes' | 'early' | 'tail' | 'mix'

export interface RoomProgress {
  readonly stage: RoomStage
  /** 전체 진행 0~1 (단계 무게는 대략적인 계산 시간 비율) */
  readonly fraction: number
}

export interface RoomImpulseOptions {
  readonly fs: number
  /** 앞 지연 [샘플] (기본 roomPreDelay(f_a, fs) — 더 짧게 주면 그 값으로 올린다) */
  readonly preDelay?: number
  /** 간섭으로 계산할 거울상 최대 차수 (기본 2, roomResponse 와 같음) */
  readonly maxOrder?: number
  /** 꼬리 잡음 시드 (기본 1) */
  readonly seed?: number
  /** 최대 N (기본 2^18) */
  readonly maxN?: number
  readonly edges?: EdgeDiffractionOptions
  /** 음향 파워 구면 점 개수 (기본 128, roomResponse 와 같음) */
  readonly spherePoints?: number
  readonly onProgress?: (p: RoomProgress) => void
  /** 부분별 IR 도 돌려줌 (시험·분석용) */
  readonly keepParts?: boolean
  /**
   * 오른쪽 귀용 IR 도 만든다 (irRight): 저역 모드·초기 반사는 같고, 늦은 잔향 꼬리만 두 귀 사이 확산음장
   * 상관 γ(f) = sin(kd)/(kd) (d = INTERAURAL_DISTANCE) 를 갖게 섞는다. 기본 false (한 짝 모노).
   */
  readonly earTails?: boolean
}

/**
 * 두 귀 사이 실효 거리 [m] (확산음장 상관용). 머리 너비 ≈ 0.15 m 에 머리 둘레로 도는 경로를 더한 대략값.
 * 머리 그림자는 상관을 더 낮추는데 (Jeub 등 2009 의 두 귀 확산음장 상관 모형), 여기선 자유 공간 두 점 식을 써서
 * 실제보다 조금 더 상관된 (= 덜 넓게 들리는) 보수적 근사.
 */
export const INTERAURAL_DISTANCE = 0.18

/** 확산음장에서 거리 d 인 두 점의 음압 상관 γ = sin(kd)/(kd) (Cook 등 1955) */
export function diffuseCoherence(f: number, c: number, d: number = INTERAURAL_DISTANCE): number {
  const x = (2 * Math.PI * f * d) / c
  return x < 1e-9 ? 1 : Math.sin(x) / x
}

export interface RoomImpulsePart {
  /** 이 부분을 계산한 FFT 크기 */
  readonly n: number
  /** 다듬은 길이 [샘플] */
  readonly length: number
  /** 원형 겹침 지표 [dB] (끝 1/8 에너지) */
  readonly tailDb: number
  readonly converged: boolean
  readonly ms: number
}

export interface RoomImpulse {
  readonly fs: number
  /** 실내 IR (solve 가 주는 단위 — 장면이면 [Pa] (구동 전압 기준), sceneRoomImpulse 는 [Pa/V]) */
  readonly ir: Float64Array
  readonly preDelay: number
  /** 위상 기준 거리 d_ref [m] (가장 가까운 방사체, 빼 낸 공통 지연 = d_ref/c) */
  readonly referenceDistance: number
  readonly lo: RoomImpulsePart & { readonly bins: number; readonly modeCount: number; readonly maxModeT60: number }
  readonly early: RoomImpulsePart & { readonly bins: number; readonly images: number; readonly lastArrivalMs: number }
  readonly tail: {
    readonly n: number
    readonly length: number
    /** 켜짐 시작·끝 (직접음 뒤) [ms] */
    readonly startMs: number
    readonly fullMs: number
    /** 대역별로 쓴 T60 [s] (OCTAVE_BANDS 순서, Eyring) */
    readonly t60: readonly number[]
    readonly ms: number
  }
  readonly transition: RoomTransition
  readonly rt60: { readonly bands: readonly number[]; readonly sabine: readonly number[]; readonly eyring: readonly number[] }
  readonly maxOrder: number
  readonly seed: number
  readonly ms: number
  /** earTails 일 때 오른쪽 귀 IR (ir = 왼쪽 귀). 꼬리만 다르고 같은 앞 지연 */
  readonly irRight?: Float64Array
  /** keepParts 일 때 부분별 IR (같은 앞 지연). tailRight 는 earTails 일 때만 */
  readonly parts?: {
    readonly lo: Float64Array
    readonly early: Float64Array
    readonly tail: Float64Array
    readonly tailRight?: Float64Array
  }
}

/** 실내 IR 최소 앞 지연 [샘플]: 48 kHz 에서 21 ms (듣기 창의 다른 경로도 이 값 — 시간 정렬) */
export const ROOM_PRE_DELAY = 1024
/**
 * 앞 지연에 담을 이음 가중 퍼짐 [f_a 주기 수]. w(f) (log f 코사인, f_a ~ 2f_a) 의 위상 0 임펄스 응답은 대략 1/f_a 규모로 퍼지고
 * 2차 도함수가 끊겨 대수적으로 준다 — 거실 (f_a = 178 Hz) 실측: 4 주기 (22 ms) 밖 에너지 ≈ −70 dB.
 */
export const PRE_DELAY_PERIODS = 4

/** 이음 아래 끝 f_a 에 맞춘 앞 지연 [샘플] = max(ROOM_PRE_DELAY, ⌈PRE_DELAY_PERIODS·fs/f_a⌉) */
export const roomPreDelay = (fa: number, fs: number): number =>
  Math.max(ROOM_PRE_DELAY, Math.ceil((PRE_DELAY_PERIODS * fs) / Math.max(fa, 1)))

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** 확산음 파워 표본 간격 [점/옥타브] (response.ts 와 같음) */
const POWER_PER_OCTAVE = 6
/** 파워 적분용 배플 가장자리 요소 길이 [m] (response.ts 와 같음) */
const POWER_SEGMENT = 0.03
/** 꼬리 길이 = 켜짐 끝 + 이 배수 × T60 (1.4·60 = 84 dB 아래까지) */
const TAIL_T60_SPAN = 1.4
/** 저역 부분 원형 겹침 기준 [dB] (호출부 주석) */
const LO_TAIL_DB = -60
/**
 * 거울상 전달 함수 거친 격자 간격 [Hz]. 경로 지연 e^{−jkR} 을 뺀 나머지 (피스톤 지향성·배플 가장자리 회절·그릴) 는
 * 직접 경로 대비 추가 지연이 배플 크기 정도 (≲ 0.5 m → 1.5 ms) 라 25 Hz 간격이면 위상 한 칸 ≤ 13° →
 * 선형 보간 크기 오차 ≤ 1 − cos(6.5°) ≈ 0.6 % (1 m 배플이라도 2.6 %). 테스트가 정확한 imageField 와 비교한다.
 */
export const IMAGE_COARSE_HZ = 25

/** mulberry32 → [0, 1) (고정 시드, 결정적) */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 표준 정규 잡음 n 개 (Box–Muller) */
export function gaussianNoise(n: number, seed: number): Float64Array {
  const r = rng(seed)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i += 2) {
    const u = Math.max(r(), 1e-300)
    const v = r()
    const m = Math.sqrt(-2 * Math.log(u))
    out[i] = m * Math.cos(2 * Math.PI * v)
    if (i + 1 < n) out[i + 1] = m * Math.sin(2 * Math.PI * v)
  }
  return out
}

/**
 * 옥타브 대역 파워 상보 가중 B_b(f) (OCTAVE_BANDS 순서): 이웃 중심 c_i ~ c_{i+1} 사이 t = log2(f/c_i) 에서
 * B_i = cos(πt/2), B_{i+1} = sin(πt/2) → Σ B_b² = 1. 첫 중심 아래·끝 중심 위는 그 대역 하나가 1.
 */
export function octaveBandWeights(f: number): Float64Array {
  const b = OCTAVE_BANDS
  const out = new Float64Array(b.length)
  if (!(f > b[0])) {
    out[0] = 1
    return out
  }
  const last = b.length - 1
  if (f >= b[last]) {
    out[last] = 1
    return out
  }
  let i = 0
  while (f >= b[i + 1]) i++
  const t = Math.log2(f / b[i]) / Math.log2(b[i + 1] / b[i])
  out[i] = Math.cos((Math.PI * t) / 2)
  out[i + 1] = Math.sin((Math.PI * t) / 2)
  return out
}

/** 꼬리 가중 a(f) = √(w(2 − w)) (머리 주석: 모드 합의 늦은 몫이 (1 − w)² 로 줄어든 만큼 채움) */
export const tailWeight = (w: number): number => Math.sqrt(Math.max(0, w * (2 - w)))

/** 로그 표본 (xs 오름차순, ys > 0) → x 에서 log–log 선형 보간 (끝 밖은 끝 값) */
function logInterp(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length
  if (n === 0) return 0
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let i = 0
  while (x > xs[i + 1]) i++
  const t = Math.log(x / xs[i]) / Math.log(xs[i + 1] / xs[i])
  const a = ys[i]
  const b = ys[i + 1]
  return a > 0 && b > 0 ? Math.exp(Math.log(a) * (1 - t) + Math.log(b) * t) : a * (1 - t) + b * t
}

/**
 * 1~maxOrder 차 거울상 반사음 합 (방사체 합, 위상 기준 dRef) — images.ts imageField 와 같은 식을 거친 격자 보간으로.
 *   거울상 점 P, 방사체 j (거리 R_j): imageField 의 기여 = Π|R|^h · e^{−m·R_j/2} · U_j · H_j(f) · e^{−jk(R_j − d_ref)}.
 *   H_j (U = 1, 경로 지연을 뺀 sceneField) 만 거친 격자 (IMAGE_COARSE_HZ) 에서 계산해 복소 선형 보간하고,
 *   U_j·지연·반사 계수·공기 감쇠는 고운 격자에서 정확히 곱한다.
 * sol = 고운 격자 풀이 (U 를 씀), coarse = 같은 장면의 거친 격자 풀이 (U 는 쓰지 않음). airM = sol.freqs 마다 공기 m [1/m].
 */
export function imageSpectrumCoarse(
  sol: SceneSolution,
  coarse: SceneSolution,
  room: RoomBox,
  listener: Vec3,
  field: FieldOptions,
  dRef: number,
  maxOrder: number,
  reflection: ReflectionFn,
  airM: Float64Array,
): ComplexSpectrum {
  const F = sol.freqs
  const C = coarse.freqs
  const nf = F.length
  const nc = C.length
  const { c } = sol.air
  const unit: SceneSolution = {
    ...coarse,
    radiators: coarse.radiators.map((r) => ({ ...r, uRe: new Float64Array(nc).fill(1), uIm: new Float64Array(nc) })),
  }
  // 고운 칸 → 거친 칸 보간 위치
  const i0 = new Int32Array(nf)
  const tt = new Float64Array(nf)
  for (let i = 0, k = 0; i < nf; i++) {
    while (k < nc - 2 && C[k + 1] < F[i]) k++
    i0[i] = k
    tt[i] = nc > 1 ? Math.min(1, Math.max(0, (F[i] - C[k]) / (C[k + 1] - C[k]))) : 0
  }
  const R = ROOM_FACES.map((face) => Float64Array.from(F, (f) => reflection(face, f)))
  const re = new Float64Array(nf)
  const im = new Float64Array(nf)
  const hr = new Float64Array(nc)
  const hi = new Float64Array(nc)
  for (const img of imagePoints(room, listener, maxOrder)) {
    const fld = sceneField(unit, img.point, field, 0)
    const gain = new Float64Array(nf).fill(1)
    img.hits.forEach((h, fi) => {
      if (h === 0) return
      for (let i = 0; i < nf; i++) gain[i] *= R[fi][i] ** h
    })
    fld.radiators.forEach((cj, j) => {
      const q = sol.radiators[j].position
      const Rj = Math.hypot(img.point[0] - q[0], img.point[1] - q[1], img.point[2] - q[2])
      // 경로 지연 빼기: H = p·e^{+jkR}
      for (let m = 0; m < nc; m++) {
        const ph = ((2 * Math.PI * C[m]) / c) * Rj
        const cs = Math.cos(ph)
        const sn = Math.sin(ph)
        hr[m] = cj.re[m] * cs - cj.im[m] * sn
        hi[m] = cj.re[m] * sn + cj.im[m] * cs
      }
      const u = sol.radiators[j]
      for (let i = 0; i < nf; i++) {
        const k = i0[i]
        const t = tt[i]
        const k1 = Math.min(k + 1, nc - 1)
        const xr = hr[k] * (1 - t) + hr[k1] * t
        const xi = hi[k] * (1 - t) + hi[k1] * t
        // × U
        const ar = xr * u.uRe[i] - xi * u.uIm[i]
        const ai = xr * u.uIm[i] + xi * u.uRe[i]
        // × e^{−jk(R − dRef)} × 반사·공기
        const g = gain[i] * Math.exp(-0.5 * airM[i] * Rj)
        const ph = (-(2 * Math.PI * F[i]) / c) * (Rj - dRef)
        const cs = Math.cos(ph) * g
        const sn = Math.sin(ph) * g
        re[i] += ar * cs - ai * sn
        im[i] += ar * sn + ai * cs
      }
    })
  }
  return { re, im }
}

/** 실내 IR. solveAt = 주파수 → 회로 풀이, room = 방 사양, listener = 청취점 (월드). 방 밖이면 Error */
export function roomImpulse(solveAt: SolveAt, room: RoomSpec, listener: Vec3, options: RoomImpulseOptions): RoomImpulse {
  const t0 = now()
  const { fs } = options
  const maxOrder = options.maxOrder ?? 2
  const seed = options.seed ?? 1
  const maxN = options.maxN ?? 1 << 18
  const progress = options.onProgress ?? (() => {})

  // 방사체 위치·공기·그릴은 주파수와 무관 → 한 점 풀이로 미리 본다
  const probe = solveAt(Float64Array.of(1000))
  const issues = roomPlacementIssues(probe, room, listener)
  if (issues.length > 0) throw new Error(issues[0])
  const { rho, c } = probe.air
  const air = probe.air
  const size = room.size
  const S = roomSurface(size)
  const alpha = roomAbsorption(room)
  const extra = roomExtraAbsorption(room)
  const trans = roomTransition(size, alpha, c, extra)
  const { fromHz: fa, toHz: fb } = trans
  const preDelay = Math.max(options.preDelay ?? 0, roomPreDelay(fa, fs))
  const rt60 = roomRt60(size, alpha, c, extra)
  const field: FieldOptions = { space: 'freeSpace', diffraction: true, edges: options.edges }
  const dist = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  const dRef = probe.radiators.length > 0 ? Math.min(...probe.radiators.map((r) => dist(listener, r.position))) : 0
  const local = (p: Vec3): Vec3 => [p[0] - room.origin[0], p[1] - room.origin[1], p[2] - room.origin[2]]
  const rcv = local(listener)

  // 단계 무게 (2웨이·거실 실측 비율 근처)
  const W_LO = 0.2
  const W_EARLY = 0.6
  const W_TAIL = 0.15

  // ---- 1) 저역 모드 합 ----
  const tl = now()
  const modes = roomModes(size, alpha, trans.modeMaxFreq, c, { extra })
  let maxModeT60 = 0
  for (const m of modes) if (m.freq <= fb) maxModeT60 = Math.max(maxModeT60, modeT60(m.decay))
  let loBins = 0
  let loCalls = 0
  const evalLo = (freqs: Float64Array): ComplexSpectrum[] => {
    const nf = freqs.length
    const re = new Float64Array(nf)
    const im = new Float64Array(nf)
    const idx: number[] = []
    for (let i = 0; i < nf; i++) if (freqs[i] > 0 && freqs[i] < fb) idx.push(i)
    loBins += idx.length
    if (idx.length > 0) {
      const sol = solveAt(Float64Array.from(idx, (i) => freqs[i]))
      sol.radiators.forEach((r) => {
        const pair = modalPair(modes, size, local(r.position), rcv, c)
        // 그릴 투과: roomResponse 저역과 같은 청취 방향 하나의 cosθ
        const gl = r.grille
        let cosT = 1
        if (gl) {
          const L = dist(listener, r.position)
          if (L > 0)
            cosT =
              ((listener[0] - r.position[0]) * r.axis[0] +
                (listener[1] - r.position[1]) * r.axis[1] +
                (listener[2] - r.position[2]) * r.axis[2]) /
              L
        }
        for (let m = 0; m < idx.length; m++) {
          const i = idx[m]
          const f = freqs[i]
          const w = 2 * Math.PI * f
          const g = modalGreen(pair, w)
          let ur = r.uRe[m]
          let ui = r.uIm[m]
          if (gl) {
            const T = grilleTransmission(gl.layer, f, cosT, gl.standoff, air, gl.reflectors)
            const tr = ur * T.re - ui * T.im
            ui = ur * T.im + ui * T.re
            ur = tr
          }
          // p = jωρU·G, 위상 기준 e^{+jk·d_ref}, 이음 가중 (1 − w)
          const sr = -w * rho * ui
          const si = w * rho * ur
          const pr = sr * g.re - si * g.im
          const pi = sr * g.im + si * g.re
          const ph = (w / c) * dRef
          const k = 1 - crossfadeWeight(f, fa, fb)
          const cs = Math.cos(ph) * k
          const sn = Math.sin(ph) * k
          re[i] += pr * cs - pi * sn
          im[i] += pr * sn + pi * cs
        }
      })
    }
    loCalls++
    progress({ stage: 'modes', fraction: W_LO * (1 - 0.5 ** loCalls) })
    return [{ re, im }]
  }
  progress({ stage: 'modes', fraction: 0 })
  const loMin = Math.min(maxN, Math.max(4096, nextPow2(Math.ceil(maxModeT60 * fs) + preDelay)))
  // 원형 겹침 기준 −60 dB: 끝 1/8 에는 이음 가중 (1 − w) 의 위상 0 앞 울림 중 앞 지연 밖 몫 (≈ −70 dB, 거실 실측) 이
  // 접혀 들어와 −70 dB 기준을 못 넘는다 (겹침이 아니라 음수 시간). 모드 꼬리 자체는 그 격자에서 −140 dB 아래 (테스트).
  const lo = autoImpulse(evalLo, { fs, minN: loMin, maxN, preDelay, tailDb: LO_TAIL_DB })
  const loMs = now() - tl

  // ---- 2) 직접음 + 초기 반사 ----
  const te = now()
  const center: Vec3 = [0, 1, 2].map(
    (a) => probe.radiators.reduce((s, r) => s + r.position[a], 0) / Math.max(1, probe.radiators.length),
  ) as unknown as Vec3
  const lastN = imageArrivals(room, listener, center, maxOrder)
  // 반사 경로 끝 + 스피커 자체 응답 여유 (f > f_a 라 짧음, 15 ms) 가 끝 1/8 앞에 오게. 모자라면 autoImpulse 가 늘린다
  const lastArrival = Math.max(0, lastN.maxPath - dRef) / c
  const earlyMin = Math.min(maxN, Math.max(4096, nextPow2(Math.ceil(((lastArrival + 0.015) * fs + preDelay) * (8 / 7)))))
  const reflection = (face: Parameters<typeof alpha>[0], f: number) => reflectionMagnitude(alpha(face, f))
  let earlyBins = 0
  let earlyCalls = 0
  const evalEarly = (freqs: Float64Array): ComplexSpectrum[] => {
    const nf = freqs.length
    const re = new Float64Array(nf)
    const im = new Float64Array(nf)
    const idx: number[] = []
    for (let i = 0; i < nf; i++) if (freqs[i] > fa) idx.push(i)
    earlyBins += idx.length
    if (idx.length > 0) {
      const sub = Float64Array.from(idx, (i) => freqs[i])
      const sol = solveAt(sub)
      const direct = sceneField(sol, listener, field, dRef)
      const airM = Float64Array.from(sub, (f) => airIntensityAttenuation(f))
      // 거친 격자가 고운 칸보다 충분히 적을 때만 보간 (짧은 격자는 그대로 정확히)
      const span = sub[sub.length - 1] - sub[0]
      const nc = Math.ceil(span / IMAGE_COARSE_HZ) + 1
      let img: ComplexSpectrum
      if (nc * 2 < sub.length) {
        const cf = Float64Array.from({ length: nc }, (_, m) => sub[0] + (span * m) / (nc - 1))
        img = imageSpectrumCoarse(sol, solveAt(cf), room, listener, field, dRef, maxOrder, reflection, airM)
      } else {
        const x = imageField(sol, room, listener, field, dRef, maxOrder, reflection, false, airM)
        img = { re: new Float64Array(sub.length), im: new Float64Array(sub.length) }
        for (const r of x.radiators)
          for (let m = 0; m < sub.length; m++) {
            img.re[m] += r.re[m]
            img.im[m] += r.im[m]
          }
      }
      for (let m = 0; m < idx.length; m++) {
        const w = crossfadeWeight(sub[m], fa, fb)
        re[idx[m]] = w * (direct.re[m] + img.re[m])
        im[idx[m]] = w * (direct.im[m] + img.im[m])
      }
    }
    earlyCalls++
    progress({ stage: 'early', fraction: W_LO + W_EARLY * (1 - 0.5 ** earlyCalls) })
    return [{ re, im }]
  }
  const early = autoImpulse(evalEarly, { fs, minN: earlyMin, maxN, preDelay })
  const earlyMs = now() - te

  // ---- 3) 늦은 잔향 꼬리 ----
  const tt = now()
  progress({ stage: 'tail', fraction: W_LO + W_EARLY })
  // 늦은 확산 에너지 p²_late(f): 파워 W 를 ≈ 1/6 옥타브 표본에서만 (roomResponse 와 같음)
  const fTop = fs / 2
  const coarse: number[] = []
  for (let f = fa; f < fTop; f *= 2 ** (1 / POWER_PER_OCTAVE)) coarse.push(f)
  coarse.push(fTop)
  const powSol = solveAt(Float64Array.from(coarse))
  const powerField: FieldOptions = { ...field, edges: { segmentLength: POWER_SEGMENT, ...options.edges } }
  const Wc = probe.radiators.length > 0 ? radiatedPower(powSol, center, 5, powerField, options.spherePoints ?? 128) : new Float64Array(coarse.length)
  const lateC = coarse.map((f, i) => reverberantPressureSquared(Wc[i], S, meanAbsorption(size, alpha, f, extra), rho, c, maxOrder))
  // 켜짐: N+1 차 거울상 도착
  const next = imageArrivals(room, listener, center, maxOrder + 1)
  const tStart = Math.max(0, next.minPath - dRef) / c
  const tFull = Math.max(tStart + 1 / fs, Math.max(0, next.meanPath - dRef) / c)
  // 고역 (f > f_a) 에 닿는 대역만 꼬리 길이에 넣는다
  const bands = OCTAVE_BANDS
  const t60 = rt60.eyring
  let t60Max = 0
  bands.forEach((_, b) => {
    const upper = b < bands.length - 1 ? bands[b + 1] : Infinity
    if (upper > fa) t60Max = Math.max(t60Max, t60[b])
  })
  const tailLen = Math.ceil((tFull + TAIL_T60_SPAN * t60Max) * fs)
  const nT = Math.min(maxN, Math.max(4096, nextPow2(tailLen + preDelay + 1024)))
  const len = Math.min(tailLen, nT - preDelay - 1024)
  const h = nT / 2
  const bw = Array.from({ length: h + 1 }, (_, k) => octaveBandWeights((k * fs) / nT))
  const x = new Float64Array(len)
  // 대역별 정규화 잡음 × 지수 감쇠의 합 (스펙트럼). 시드가 다르면 서로 상관 없는 꼬리
  const bandTail = (seedBase: number) => {
    const tRe = new Float64Array(h + 1)
    const tIm = new Float64Array(h + 1)
    bands.forEach((_, b) => {
      const upper = b < bands.length - 1 ? bands[b + 1] : Infinity
      if (upper <= fa) return
      const noise = gaussianNoise(len, (seedBase * 1000003 + b * 7919) >>> 0)
      const kd = (3 * Math.LN10) / t60[b]
      let e2 = 0
      for (let n = 0; n < len; n++) {
        const t = n / fs
        let e = 0
        if (t >= tStart) {
          const ramp = t >= tFull ? 1 : 0.5 * (1 - Math.cos((Math.PI * (t - tStart)) / (tFull - tStart)))
          e = ramp * Math.exp(-kd * (t - tFull))
        }
        x[n] = e * noise[n]
        e2 += e * e
      }
      const g = e2 > 0 ? 1 / Math.sqrt(e2) : 0
      const X = rfft(x, nT)
      for (let k = 0; k <= h; k++) {
        const wb = bw[k][b] * g
        if (wb === 0) continue
        tRe[k] += wb * X.re[k]
        tIm[k] += wb * X.im[k]
      }
    })
    return { re: tRe, im: tIm }
  }
  const A = bandTail(seed)
  // 오른쪽 귀: R = γA + √(1−γ²)B (A, B 는 같은 에너지 스펙트럼의 무상관 꼬리) → E|R|² = E|A|², 상관 = γ
  const B = options.earTails ? bandTail((seed + 0x9e3779b9) >>> 0) : null
  const rRe = B ? new Float64Array(h + 1) : null
  const rIm = B ? new Float64Array(h + 1) : null
  for (let k = 0; k <= h; k++) {
    const f = (k * fs) / nT
    const w = crossfadeWeight(f, fa, fb)
    const a = f > 0 ? tailWeight(w) * Math.sqrt(logInterp(coarse, lateC, f)) : 0
    if (B && rRe && rIm) {
      const g = diffuseCoherence(f, c)
      const q = Math.sqrt(Math.max(0, 1 - g * g))
      rRe[k] = a * (g * A.re[k] + q * B.re[k])
      rIm[k] = a * (g * A.im[k] + q * B.im[k])
    }
    A.re[k] *= a
    A.im[k] *= a
  }
  const tailIr = trimImpulse(spectrumToIr(A, nT, fs, preDelay), preDelay + 64)
  const tailRightIr = rRe && rIm ? trimImpulse(spectrumToIr({ re: rRe, im: rIm }, nT, fs, preDelay), preDelay + 64) : null
  const tailMs = now() - tt

  // ---- 합치기 ----
  progress({ stage: 'mix', fraction: W_LO + W_EARLY + W_TAIL })
  const mix = (tail: Float64Array) => {
    const total = Math.max(lo.ir.length, early.ir.length, tail.length)
    const sum = new Float64Array(total)
    for (const part of [lo.ir, early.ir, tail]) for (let i = 0; i < part.length; i++) sum[i] += part[i]
    return trimImpulse(sum, preDelay + 64)
  }
  const ir = mix(tailIr)
  const irRight = tailRightIr ? mix(tailRightIr) : null
  progress({ stage: 'mix', fraction: 1 })

  return {
    fs,
    ir,
    preDelay,
    referenceDistance: dRef,
    lo: {
      n: lo.n,
      length: lo.ir.length,
      tailDb: lo.tailDb,
      converged: lo.converged,
      ms: loMs,
      bins: loBins,
      modeCount: modes.length,
      maxModeT60,
    },
    early: {
      n: early.n,
      length: early.ir.length,
      tailDb: early.tailDb,
      converged: early.converged,
      ms: earlyMs,
      bins: earlyBins,
      // 차수 k 마다 4k² + 2 개 (geometry.imagePoints)
      images: Array.from({ length: maxOrder }, (_, k) => 4 * (k + 1) ** 2 + 2).reduce((a, b) => a + b, 0),
      lastArrivalMs: lastArrival * 1000,
    },
    tail: { n: nT, length: tailIr.length, startMs: tStart * 1000, fullMs: tFull * 1000, t60: [...t60], ms: tailMs },
    transition: trans,
    rt60,
    maxOrder,
    seed,
    ms: now() - t0,
    ...(irRight ? { irRight } : {}),
    ...(options.keepParts
      ? { parts: { lo: lo.ir, early: early.ir, tail: tailIr, ...(tailRightIr ? { tailRight: tailRightIr } : {}) } }
      : {}),
  }
}

/** 300 Hz–3 kHz 에너지 평균 |H| (IR 의 DFT) — sceneImpulse.passbandPa 와 같은 정의 */
export function passbandLevel(ir: ArrayLike<number>, fs: number, band: readonly [number, number] = [300, 3000]): number {
  const n = nextPow2(ir.length)
  const s = rfft(ir, n)
  let ps = 0
  let pc = 0
  for (let k = 1; k <= n / 2; k++) {
    const f = (k * fs) / n
    if (f < band[0] || f > band[1]) continue
    ps += s.re[k] ** 2 + s.im[k] ** 2
    pc++
  }
  return pc > 0 ? Math.sqrt(ps / pc) : 0
}

/** 장면 → 실내 IR [Pa/V] (구동 전압으로 나눔). 방이 없으면 Error */
export function sceneRoomImpulse(
  scene: SpeakerScene,
  options: RoomImpulseOptions & { readonly listener?: Vec3 },
): RoomImpulse & { readonly passbandPa: number } {
  if (!scene.room) throw new Error('장면에 방이 없습니다')
  const r = roomImpulse((f) => solveScene(scene, f, STANDARD_AIR), scene.room, options.listener ?? scene.listening.position, options)
  const vg = scene.drive.voltage
  const ir = r.ir.map((v) => v / vg)
  const irRight = r.irRight?.map((v) => v / vg)
  return { ...r, ir, ...(irRight ? { irRight } : {}), passbandPa: passbandLevel(ir, r.fs) }
}
