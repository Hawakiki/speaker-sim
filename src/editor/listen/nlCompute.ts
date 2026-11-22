/**
 * 비선형 듣기 계산 (작업 스레드와 메인 스레드 대체 경로가 같이 쓰는 순수 함수, M7-b 2단계).
 *
 *   엔진: createSceneEngine (축약 시간 영역 모델) → blueprint (이산화까지 끝낸 직렬화 값 — 워크릿이 그대로 다시 만든다).
 *   방사체 FIR: 청취점 음압 = Σ_j K_j ⊗ u_j (u_j = 엔진 출력 체적속도, timeDomain.sceneCorrection).
 *     무향: K_j(f) = sceneField 방사체 j 기여 / U_red,j 를 선형 격자 f_k = k·fs/N 에서 그대로 → spectrumToIr (듣기 IR 과 같은
 *       앞 지연·띠 제한 → 선형 경로와 시간 정렬). N 은 듣기 IR 의 N 에서 시작해 FIR 꼬리가 다 담길 때까지 두 배로.
 *     방 모드: 방사체 묶음 g 마다 실내 IR R_g (roomImpulse 를 그 묶음만 소리 내게 — 나머지 방사체 U = 0) 를 구해
 *       K_g = R_g / Σ_{j∈g} U_red,j (두 귀). 저역 모드·초기 반사는 U 에 선형이라 묶음 합 = 전체 IR 그대로.
 *       잔향 꼬리만 방사 파워 (U 의 제곱) 로 만들어 선형이 아니다 → 전체 꼬리 T 를 묶음 몫 |T_g| / Σ|T_h| 로 나눈다
 *       (같은 시드라 묶음 꼬리는 같은 잡음 × 크기 a_g(f) → 몫 = a_g/Σa_h, 합 = 전체 꼬리 그대로).
 *       묶음: 방사체가 ROOM_GROUP_LIMIT 개 이하면 하나씩. 넘으면 같은 신호를 내는 방사체끼리 (같은 모델·같은 단자의 같은 면,
 *       같은 챔버의 포트·PR) 합친다 — 근거: 같은 회로 신호면 u_j 가 서로 비례 (비선형도 같음) 해 Σu 하나로 정확,
 *       위치 차이는 R_g 가 그대로 담는다. 실내 IR 은 ≈ 1 s 라 컨볼버 하나가 무향보다 10 배쯤 무겁다 (비용 보고 참고).
 *   계기·움직임: 드라이버 변위 = 엔진 excursion, PR 변위·포트 체적속도 = 프로브 탭. 부호는 움직임 필터 (motion/transfer)
 *     와 저주파 한 점에서 맞춘다 (같은 회로라 크기도 몇 % 안 — 시험).
 *   코일 눌림 표: 드라이버마다 ΔT → 출력 dB (엔진 linearResponse(ΔT) 의 진동판 속도, 그 드라이버 음압 기여로 가중 평균).
 */
import { spectrumToIr, tailEnergyDb, trimImpulse } from '../../audio/impulse'
import { irfft, nextPow2, rfft } from '../../audio/fft'
import { roomImpulse } from '../../audio/roomImpulse'
import { solveScene, type FieldOptions, type SceneSolution } from '../../scene/physics'
import { createSceneEngine, sceneCorrection, type SceneEngine } from '../../scene/timeDomain'
import type { SpeakerScene } from '../../scene/types'
import { STANDARD_AIR } from '../../sim/air'
import type { EngineBlueprint, Spectrum } from '../../sim/nonlinear/engine'
import { motionSpectra, type MotionElement } from '../motion/transfer'
import { listenSpace, type ListenMode } from './compute'
import type { SpaceMode } from '../response/compute'

/** 방 모드에서 방사체를 하나씩 두는 최대 개수 (넘으면 같은 신호끼리 묶음) */
export const ROOM_GROUP_LIMIT = 4
/** 무향 FIR 꼬리 기준 (끝 1/8 에너지) [dB] · 최대 N */
export const NL_FIR_TAIL_DB = -60
export const NL_FIR_MAX_N = 1 << 16
/** 엔진 블록 뉴턴 예산 [회/샘플] (넘으면 남은 샘플은 NL_DEGRADED_ITERATIONS 회까지) — 보통 2–4 회 */
export const NL_BLOCK_BUDGET = 8
export const NL_DEGRADED_ITERATIONS = 3
/**
 * 코일 눌림 표 ΔT [K] 격자: 0–300 K 는 20 K 간격, 그 위는 성기게 2000 K 까지 (코일은 사망 온도에서 끊기지만
 * 사망 온도를 구리 녹는점 근처로 적은 유닛도 표 안에 들게 넓게).
 */
export const COMPRESSION_TEMPS: readonly number[] = [
  ...Array.from({ length: 16 }, (_, i) => i * 20),
  400, 600, 800, 1000, 1500, 2000,
]

export interface NonlinearRequest {
  readonly kind: 'nonlinear'
  readonly id: number
  readonly scene: SpeakerScene
  readonly space: SpaceMode
  readonly fs: number
  /** 듣기 IR 앞 지연·N (선형 경로와 같게) */
  readonly preDelay: number
  readonly n: number
}

/** FIR 하나 (출력 묶음): 모노 또는 [왼쪽 귀, 오른쪽 귀] [Pa/(m³/s)] */
export interface NlGroup {
  readonly label: string
  /** 엔진 출력 (SceneEngine.radiators) 번호 */
  readonly radiators: readonly number[]
  readonly ir: Float32Array | readonly [Float32Array, Float32Array]
}

/** 엔진 드라이버 하나 (같은 드라이버 묶음이면 묶음 하나 — 변위·온도는 한 개 값) */
export interface NlDriver {
  /** 대표 웨이 id */
  readonly id: string
  /** 묶은 웨이 id 전부 (대표 포함) — 계기 행·온도 기억이 이걸로 짝을 찾는다 */
  readonly ids: readonly string[]
  readonly label: string
  readonly Xmax: number
  readonly xmech: number
  readonly powerRating: number
  /** 정격 온도 (과열 경고) · 사망 온도 [°C] (sim/nonlinear/failure), 사망 온도가 기본 추정값인지 */
  readonly coilRatedC: number
  readonly coilFailC: number
  readonly failDefault: boolean
  /** ΔT [K] → 출력 변화 [dB] (COMPRESSION_TEMPS 격자) */
  readonly compressionDb: Float64Array
}

export interface NlPort {
  readonly id: string
  readonly label: string
  /** 체적속도 탭 번호 (NonlinearSet.taps 색인) */
  readonly tap: number
  readonly area: number
  /** 바깥으로 소리 내는 방사체 번호 (바람 소리를 더할 곳). 챔버끼리 잇는 관은 −1 */
  readonly output: number
}

export interface NlPr {
  readonly id: string
  readonly label: string
  readonly tap: number
  readonly Xmax: number
}

/** 움직임 요소 → 엔진 신호 (sign: 움직임 필터 부호 규약에 맞추는 부호) */
export type NlMotionSource =
  | { readonly kind: 'driver'; readonly index: number; readonly sign: 1 | -1 }
  | { readonly kind: 'pr'; readonly tap: number; readonly sign: 1 | -1 }
  | { readonly kind: 'port'; readonly tap: number; readonly sign: 1 | -1; readonly area: number }

export interface NonlinearSet {
  readonly fs: number
  readonly preDelay: number
  readonly space: ListenMode
  readonly blueprint: EngineBlueprint
  /** 프로브 탭 (엔진 프로브 번호) */
  readonly taps: readonly number[]
  readonly groups: readonly NlGroup[]
  /** 방사체를 묶었는지 (방 모드: 같은 신호 묶음, 무향: 엔진 출력이 같은 방사체 — anechoicGroups) */
  readonly grouped: boolean
  readonly radiatorCount: number
  readonly drivers: readonly NlDriver[]
  readonly ports: readonly NlPort[]
  readonly prs: readonly NlPr[]
  readonly motion: { readonly elements: readonly MotionElement[]; readonly sources: readonly NlMotionSource[] }
  /** 도플러 기본 지연 [샘플] (FIR 에 이미 포함) */
  readonly latency: number
  /** FIR FFT 크기 · 계산 시간 [ms] */
  readonly n: number
  readonly ms: number
  readonly sceneName: string
}

export type NonlinearReply =
  | { readonly kind: 'nonlinear'; readonly id: number; readonly ok: true; readonly set: NonlinearSet }
  | { readonly kind: 'nonlinear'; readonly id: number; readonly ok: false; readonly error: string }

export interface NonlinearProgress {
  readonly kind: 'nlProgress'
  readonly id: number
  readonly fraction: number
}

const fieldOf = (space: ListenMode): FieldOptions =>
  space === 'halfSpace' ? { space: 'halfSpace' } : { space: 'freeSpace', diffraction: true }

/** 선형 격자 (k = 1…N/2) 스펙트럼 → FIR (직류 칸 0: K ∝ jω → 0) */
function gridIr(K: Spectrum, n: number, fs: number, preDelay: number): Float64Array {
  const h = n / 2
  const re = new Float64Array(h + 1)
  const im = new Float64Array(h + 1)
  re.set(K.re, 1)
  im.set(K.im, 1)
  return spectrumToIr({ re, im }, n, fs, preDelay)
}

/**
 * 무향 묶음: 엔진 출력이 같은 신호인 방사체끼리 (같은 프로브 = 묶은 포트·PR·드라이버, 도플러 없음 또는 같은 도플러).
 * 같은 신호 u 면 Σ_j K_j ⊗ u = K̄ ⊗ (Σ_j u_j), K̄ = (Σ_j K_j)/N — 렌더러가 묶음 방사체를 더하므로 정확한 등가 (바람 소리
 * 잡음은 포트마다 따로 더해지고 평균 K̄ 로 들림 — 잡음 세기 자체가 귀로 맞춘 값이라 위치별 차이는 무시).
 * 도플러 계수가 다른 방사체 (위치가 다른 같은 드라이버) 는 묶지 않는다.
 */
export function anechoicGroups(se: SceneEngine): number[][] {
  const map = new Map<string, number[]>()
  se.engine.spec.outputs.forEach((o, j) => {
    const doppler = se.engine.latency > 0 && o.motion ? `${o.motion.driver}:${o.motion.samplesPerMetre}` : '-'
    const k = `${o.probe}|${doppler}`
    const g = map.get(k)
    if (g) g.push(j)
    else map.set(k, [j])
  })
  return [...map.values()]
}

/** 무향 묶음별 FIR [Pa/(m³/s)] (K̄ = 묶음 K 평균) */
function anechoicFirs(scene: SpeakerScene, se: SceneEngine, groups: readonly (readonly number[])[], fs: number, n0: number, preDelay: number, field: FieldOptions) {
  for (let n = Math.max(4096, n0); ; n *= 2) {
    const freqs = new Float64Array(n / 2)
    for (let k = 1; k <= n / 2; k++) freqs[k - 1] = (k * fs) / n
    const corr = sceneCorrection(scene, se, freqs, field)
    const irs = groups.map((g) => {
      const re = new Float64Array(n / 2)
      const im = new Float64Array(n / 2)
      for (const j of g)
        for (let k = 0; k < n / 2; k++) {
          re[k] += corr.K[j].re[k] / g.length
          im[k] += corr.K[j].im[k] / g.length
        }
      return gridIr({ re, im }, n, fs, preDelay)
    })
    const tail = Math.max(-300, ...irs.map(tailEnergyDb))
    if (tail <= NL_FIR_TAIL_DB || n >= NL_FIR_MAX_N) return { n, irs: irs.map((h) => trimImpulse(h, preDelay + 64)) }
  }
}

/** 방 모드 묶음 (방사체 번호 목록) */
export function roomGroups(scene: SpeakerScene, se: SceneEngine): number[][] {
  const rads = se.radiators
  if (rads.length <= ROOM_GROUP_LIMIT) return rads.map((_, i) => [i])
  const key = (i: number): string => {
    const r = rads[i]
    const c = scene.connectors.find((x) => x.id === r.connectorId)
    if (c?.kind === 'driver') {
      const hf = r.wayId !== r.connectorId
      const t = hf && c.hfTerminals ? c.hfTerminals : c.terminals
      const front = c.reversed ? 'B' : 'A'
      return `d|${c.modelId}|${hf ? 'hf' : 'lf'}|${t.plus}|${t.minus}|${r.side === front ? 'f' : 'r'}|${c.horn ? c.id : ''}`
    }
    if (c?.kind === 'port' || c?.kind === 'pr') {
      const inner = c.sideA.kind === 'chamber' ? c.sideA : c.sideB
      return `${c.kind}|${inner.kind === 'chamber' ? inner.chamberId : c.id}`
    }
    return `x|${i}`
  }
  const map = new Map<string, number[]>()
  rads.forEach((_, i) => {
    const k = key(i)
    const g = map.get(k)
    if (g) g.push(i)
    else map.set(k, [i])
  })
  return [...map.values()]
}

function radiatorLabel(scene: SpeakerScene, se: SceneEngine, j: number): string {
  const r = se.radiators[j]
  const c = scene.connectors.find((x) => x.id === r.connectorId)
  const base = c?.name ?? r.connectorId
  return r.wayId !== r.connectorId ? `${base} HF` : base
}

/** 묶음만 소리 내는 풀이 (나머지 방사체 U = 0) */
function maskSolution(sol: SceneSolution, keep: ReadonlySet<number>): SceneSolution {
  return {
    ...sol,
    radiators: sol.radiators.map((r, i) =>
      keep.has(i) ? r : { ...r, uRe: new Float64Array(r.uRe.length), uIm: new Float64Array(r.uIm.length) },
    ),
  }
}

/** 두 실수 신호 → FFT (길이 n) */
const spec = (x: ArrayLike<number>, n: number) => rfft(x, n)

/**
 * 방 모드 묶음별 FIR (두 귀). 반환 irs[g] = [왼쪽, 오른쪽].
 * onProgress: 0~1 (묶음 수 + 1 회의 실내 IR 계산)
 */
function roomFirs(
  scene: SpeakerScene,
  se: SceneEngine,
  groups: readonly (readonly number[])[],
  fs: number,
  preDelay: number,
  onProgress: (f: number) => void,
) {
  const room = scene.room
  if (!room) throw new Error('장면에 방이 없습니다')
  const listener = scene.listening.position
  const vg = scene.drive.voltage
  const solveAt = (f: Float64Array) => solveScene(scene, f, STANDARD_AIR)
  const opts = { fs, preDelay, earTails: true, keepParts: true } as const
  const steps = groups.length + 1
  const total = roomImpulse(solveAt, room, listener, { ...opts, onProgress: (p) => onProgress(p.fraction / steps) })
  const parts = groups.map((g, gi) => {
    const keep = new Set(g)
    const r = roomImpulse((f) => maskSolution(solveAt(f), keep), room, listener, {
      ...opts,
      onProgress: (p) => onProgress((gi + 1 + p.fraction) / steps),
    })
    if (!r.parts) throw new Error('실내 IR 부분이 없습니다')
    return r.parts
  })
  if (!total.parts) throw new Error('실내 IR 부분이 없습니다')
  const tp = total.parts
  // 공통 격자: 가장 긴 부분의 두 배 (K = R/U 의 원형 겹침 여유)
  let len = Math.max(tp.tail.length, tp.tailRight?.length ?? 0)
  for (const p of parts) len = Math.max(len, p.lo.length, p.early.length, p.tail.length, p.tailRight?.length ?? 0)
  const n = Math.min(1 << 18, nextPow2(2 * len))
  const h = n / 2
  // 꼬리 몫: share_g = |T_g| / Σ|T_h| (귀마다)
  const ears = [
    { tot: spec(tp.tail, n), groups: parts.map((p) => spec(p.tail, n)) },
    { tot: spec(tp.tailRight ?? tp.tail, n), groups: parts.map((p) => spec(p.tailRight ?? p.tail, n)) },
  ]
  const freqs = new Float64Array(h)
  for (let k = 1; k <= h; k++) freqs[k - 1] = (k * fs) / n
  const red = se.engine.linearResponse(freqs).outputs
  const out = groups.map((g, gi) => {
    const lo = spec(parts[gi].lo, n)
    const early = spec(parts[gi].early, n)
    // 묶음 축약 체적속도 Σ U_red,j
    const ur = new Float64Array(h)
    const ui = new Float64Array(h)
    for (const j of g)
      for (let k = 0; k < h; k++) {
        ur[k] += red[j].re[k]
        ui[k] += red[j].im[k]
      }
    let mx = 0
    for (let k = 0; k < h; k++) mx = Math.max(mx, Math.hypot(ur[k], ui[k]))
    const eps2 = (1e-5 * mx) ** 2
    return ears.map((ear) => {
      const re = new Float64Array(h + 1)
      const im = new Float64Array(h + 1)
      for (let k = 1; k <= h; k++) {
        let sum = 0
        for (const s of ear.groups) sum += Math.hypot(s.re[k], s.im[k])
        const share = sum > 0 ? Math.hypot(ear.groups[gi].re[k], ear.groups[gi].im[k]) / sum : 0
        // R_g = (lo + early + share·T) / Vg  [Pa/V] — roomImpulse 는 구동 전압 기준 [Pa]
        const rr = (lo.re[k] + early.re[k] + share * ear.tot.re[k]) / vg
        const ri = (lo.im[k] + early.im[k] + share * ear.tot.im[k]) / vg
        const a = ur[k - 1]
        const b = ui[k - 1]
        const d = a * a + b * b + eps2
        re[k] = (rr * a + ri * b) / d
        im[k] = (ri * a - rr * b) / d
      }
      // 부분 IR 은 이미 앞 지연·띠 제한 포함 → 그대로 역 FFT (spectrumToIr 를 쓰면 띠 제한을 한 번 더 곱함)
      return trimImpulse(irfft(re, im, n), preDelay + 64)
    })
  })
  return { n, irs: out }
}

/** 드라이버별 코일 눌림 표 */
function compressionTables(scene: SpeakerScene, se: SceneEngine, field: FieldOptions): Float64Array[] {
  const nf = 48
  const freqs = Float64Array.from({ length: nf }, (_, i) => 20 * 1000 ** (i / (nf - 1)))
  const corr = sceneCorrection(scene, se, freqs, field)
  const eng = se.engine
  const base = eng.linearResponse(freqs, se.drivers.map(() => 0)).probes
  return se.drivers.map((d, di) => {
    const pU = eng.spec.drivers[di].pU
    // 가중치 = 이 드라이버 방사체들의 음압 기여 |Σ K_j U_red,j|²
    const w = new Float64Array(nf)
    se.radiators.forEach((r, j) => {
      if (!d.members.includes(r.wayId)) return
      for (let i = 0; i < nf; i++) {
        const K = corr.K[j]
        const U = corr.reduced[j]
        w[i] += Math.hypot(K.re[i] * U.re[i] - K.im[i] * U.im[i], K.re[i] * U.im[i] + K.im[i] * U.re[i]) ** 2
      }
    })
    let ws = 0
    for (const v of w) ws += v
    return Float64Array.from(COMPRESSION_TEMPS, (dT) => {
      if (dT === 0 || !(ws > 0)) return 0
      const rise = se.drivers.map((_, k) => (k === di ? dT : 0))
      const p = eng.linearResponse(freqs, rise).probes[pU]
      let s = 0
      for (let i = 0; i < nf; i++) {
        const a2 = base[pU].re[i] ** 2 + base[pU].im[i] ** 2
        if (a2 > 0) s += (w[i] * (p.re[i] ** 2 + p.im[i] ** 2)) / a2
      }
      return 10 * Math.log10(s / ws)
    })
  })
}

/** 움직임 요소 → 엔진 신호 (부호는 저주파 한 점에서 움직임 필터와 맞춤) */
function motionSources(scene: SpeakerScene, se: SceneEngine, taps: number[]) {
  const freqs = Float64Array.from({ length: 12 }, (_, i) => 20 * 100 ** (i / 11))
  const spectra = motionSpectra(scene, freqs, STANDARD_AIR)
  const lin = se.engine.linearResponse(freqs).probes
  const tapOf = (probe: number) => {
    let i = taps.indexOf(probe)
    if (i < 0) i = taps.push(probe) - 1
    return i
  }
  const sources: NlMotionSource[] = spectra.map((s) => {
    const e = s.element
    let probe: number
    let area = 1
    let kind: NlMotionSource['kind']
    let index = -1
    if (e.kind === 'driver') {
      index = se.drivers.findIndex((d) => d.members.includes(e.id))
      if (index < 0) throw new Error(`${e.id}: 엔진에 드라이버 없음`)
      probe = se.engine.spec.drivers[index].pX
      kind = 'driver'
    } else if (e.kind === 'pr') {
      const p = se.prs.find((x) => x.id === e.id)
      if (!p) throw new Error(`${e.id}: 엔진에 PR 없음`)
      probe = p.probe
      kind = 'pr'
    } else {
      const p = se.ports.find((x) => x.id === e.id)
      if (!p) throw new Error(`${e.id}: 엔진에 포트 없음`)
      probe = p.probe
      area = p.area
      kind = 'port'
    }
    // 가장 크게 움직이는 주파수에서 Re(엔진·conj(필터)) 부호. 포트: x = U/(jω·S)
    let best = 0
    let dotRe = 0
    freqs.forEach((f, i) => {
      const m = Math.hypot(s.re[i], s.im[i])
      if (m <= best) return
      best = m
      let ar = lin[probe].re[i]
      let ai = lin[probe].im[i]
      if (kind === 'port') {
        const w = 2 * Math.PI * f * area
        const t = ar
        ar = ai / w
        ai = -t / w
      }
      dotRe = ar * s.re[i] + ai * s.im[i]
    })
    const sign: 1 | -1 = dotRe < 0 ? -1 : 1
    if (kind === 'driver') return { kind, index, sign }
    if (kind === 'pr') return { kind, tap: tapOf(probe), sign }
    return { kind: 'port', tap: tapOf(probe), sign, area }
  })
  return { elements: spectra.map((s) => s.element), sources }
}

export function computeNonlinear(req: NonlinearRequest, onProgress?: (fraction: number) => void): NonlinearReply {
  const t0 = performance.now()
  try {
    const { scene, fs } = req
    const space = listenSpace(scene, req.space)
    // 같은 요소 묶기 (정확한 등가 — timeDomain.mergePlan): 같은 포트·PR·드라이버 (크로스오버 복사본 포함) 를 하나로 푼다
    const se = createSceneEngine(scene, {
      fs,
      thermal: true,
      doppler: true,
      merge: true,
    })
    const field = fieldOf(space)
    const taps: number[] = []
    const label = (j: number) => radiatorLabel(scene, se, j)
    let groups: NlGroup[]
    let n: number
    let grouped = false
    if (space === 'room') {
      const gs = roomGroups(scene, se)
      grouped = gs.some((g) => g.length > 1)
      const r = roomFirs(scene, se, gs, fs, req.preDelay, (f) => onProgress?.(0.9 * f))
      n = r.n
      groups = gs.map((g, i) => ({
        label: g.map(label).join(' + '),
        radiators: g,
        ir: [Float32Array.from(r.irs[i][0]), Float32Array.from(r.irs[i][1])] as const,
      }))
    } else {
      onProgress?.(0)
      const gs = anechoicGroups(se)
      grouped = gs.some((g) => g.length > 1)
      const r = anechoicFirs(scene, se, gs, fs, req.n, req.preDelay, field)
      n = r.n
      groups = r.irs.map((h, i) => ({ label: gs[i].map(label).join(' + '), radiators: gs[i], ir: Float32Array.from(h) }))
    }
    onProgress?.(0.92)
    const comp = compressionTables(scene, se, fieldOf(space === 'room' ? 'freeSpaceDiffraction' : space))
    const name = (id: string) => scene.connectors.find((c) => c.id === id)?.name ?? id
    const drivers: NlDriver[] = se.drivers.map((d, i) => ({
      id: d.id,
      ids: d.members,
      label: d.id === d.connectorId ? d.members.map(name).join(' · ') : `${name(d.connectorId)} HF`,
      Xmax: d.Xmax,
      xmech: d.nl.xmech,
      powerRating: d.nl.powerRating,
      coilRatedC: d.nl.coilRatedC,
      coilFailC: d.nl.coilFailC,
      failDefault: d.nl.defaults.coilFail,
      compressionDb: comp[i],
    }))
    const ports: NlPort[] = se.ports.map((p) => {
      let t = taps.indexOf(p.probe)
      if (t < 0) t = taps.push(p.probe) - 1
      return { id: p.id, label: name(p.id), tap: t, area: p.area, output: se.radiators.findIndex((r) => r.connectorId === p.id) }
    })
    const prs: NlPr[] = se.prs.map((p) => {
      let t = taps.indexOf(p.probe)
      if (t < 0) t = taps.push(p.probe) - 1
      return { id: p.id, label: name(p.id), tap: t, Xmax: p.Xmax }
    })
    const motion = motionSources(scene, se, taps)
    onProgress?.(1)
    // 보호가 줄일 입력 → 드라이버 연결은 여기서 (워크릿이 켤 때 선형 응답을 다시 풀지 않게 blueprint 에 담김)
    se.engine.computeFeed()
    const blueprint = se.engine.blueprint()
    const set: NonlinearSet = {
      fs,
      preDelay: req.preDelay,
      space,
      blueprint: {
        ...blueprint,
        options: { ...blueprint.options, blockBudget: NL_BLOCK_BUDGET, degradedIterations: NL_DEGRADED_ITERATIONS },
      },
      taps,
      groups,
      grouped,
      radiatorCount: se.radiators.length,
      drivers,
      ports,
      prs,
      motion,
      latency: se.engine.latency,
      n,
      ms: performance.now() - t0,
      sceneName: scene.name,
    }
    return { kind: 'nonlinear', id: req.id, ok: true, set }
  } catch (e) {
    return { kind: 'nonlinear', id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** postMessage 로 복사 없이 넘길 버퍼 (FIR 만 — blueprint 행렬은 작아 복사) */
export function nonlinearTransfer(r: NonlinearReply): ArrayBuffer[] {
  if (!r.ok) return []
  const out: ArrayBuffer[] = []
  for (const g of r.set.groups) {
    if (g.ir instanceof Float32Array) out.push(g.ir.buffer as ArrayBuffer)
    else out.push(g.ir[0].buffer as ArrayBuffer, g.ir[1].buffer as ArrayBuffer)
  }
  return out
}

/** 코일 눌림 [dB] (표 선형 보간, 범위 밖은 끝값) */
export function compressionAt(table: Float64Array, dT: number): number {
  const T = COMPRESSION_TEMPS
  const x = Math.max(0, dT)
  let i = 0
  while (i < T.length - 2 && x > T[i + 1]) i++
  const t = Math.min(1, (x - T[i]) / (T[i + 1] - T[i]))
  return table[i] * (1 - t) + table[i + 1] * t
}
