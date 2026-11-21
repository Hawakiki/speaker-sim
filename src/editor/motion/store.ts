/**
 * 움직임 상태 (모듈 하나 — 듣기 창이 쓰고 3D 뷰가 읽는다. 둘은 서로 다른 React 가지라 외부 저장소로).
 *   설정 (켬·배율) 과 지금 소스 (요소 목록) 는 useSyncExternalStore 로, 프레임 값은 useFrame 안에서 motionFrame() 으로 읽는다
 *   (프레임마다 React 렌더 없음).
 *   prefers-reduced-motion 이면 기본 꺼짐 (WCAG 2.3.3 — 사용자가 켤 수 있음).
 */
import { MotionBlocks } from './blocks'
import type { MotionElement } from './transfer'

/**
 * 배율: 실제 변위 × 이 값으로 그린다 (모든 요소 같은 배율 → 콘·PR·포트 사이 비율은 실제 그대로).
 *   'xmax' (기본) = 가장 큰 진동판이 자기 Xmax 에서 반지름의 XMAX_VIEW_FRACTION 만큼 움직이게 고정 →
 *     보통 음량에선 조금, Xmax 에 다가갈 때만 크게 (실제 몇 배 안 됨: 6.5" 우퍼 ×2 안팎)
 *   'auto' = 가장 크게 움직이는 진동판이 늘 AUTO_TARGET_M 쯤 보이게 (작은 움직임도 크게 — 실제보다 훨씬 과장)
 */
export type MotionScale = 'xmax' | 1 | 10 | 50 | 'auto'
export const MOTION_SCALES: readonly MotionScale[] = ['xmax', 1, 10, 50, 'auto']

/** 'xmax' 배율: Xmax 일 때 화면 변위 = 진동판 반지름 × 이 비율 */
export const XMAX_VIEW_FRACTION = 0.15

/** 'xmax' 배율 값: 반지름이 가장 큰 진동판 (드라이버·PR) 기준. 진동판이 없으면 null */
export function xmaxScale(elements: readonly MotionElement[]): number | null {
  let ref: MotionElement | null = null
  for (const e of elements) if (e.kind !== 'port' && e.xmax > 0 && e.radius > 0 && (!ref || e.radius > ref.radius)) ref = e
  return ref ? (XMAX_VIEW_FRACTION * ref.radius) / ref.xmax : null
}

/** 자동 배율 목표: 가장 크게 움직이는 진동판의 화면 변위 [m] (상자 0.3 m 에서 잘 보이는 크기) */
export const AUTO_TARGET_M = 0.015
/** 자동 배율 범위 */
export const AUTO_RANGE: readonly [number, number] = [1, 2000]
/** 자동 배율·Xmax 표시가 따라가는 시간 상수 [s] */
const AUTO_TAU_S = 0.6
const HOLD_TAU_S = 0.4
/** 이보다 작으면 "움직임 없음" 으로 보고 자동 배율을 그대로 둔다 [m] */
const QUIET_M = 1e-7

export interface MotionSettings {
  readonly enabled: boolean
  readonly scale: MotionScale
}

/** 지금 움직임을 내는 소스 (듣기 창) */
export interface MotionSource {
  readonly elements: readonly MotionElement[]
  /** 지금 들리는 시각 [s, 문맥 시간] */
  readonly heardTime: () => number
  readonly fs: number
}

/** 화면 프레임 하나의 값 (배율 적용 전, m) */
export interface MotionView {
  readonly elements: readonly MotionElement[]
  /** id → 요소 순번 */
  readonly index: ReadonlyMap<string, number>
  readonly min: Float32Array
  readonly max: Float32Array
  readonly last: Float32Array
  /** 최근 |x| 최대 (Xmax 표시, 천천히 줄어듦) */
  readonly hold: Float32Array
  /** 지금 쓸 배율 (자동이면 계산값) */
  readonly scale: number
  readonly live: boolean
}

/** 기본 켬 여부: 움직임 줄이기를 고른 사용자는 꺼짐 */
export function defaultMotionEnabled(matchMedia: ((q: string) => { matches: boolean }) | undefined): boolean {
  if (!matchMedia) return true
  try {
    return !matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return true
  }
}

type Listener = () => void

interface Live {
  readonly source: MotionSource
  readonly blocks: MotionBlocks
  readonly index: Map<string, number>
  readonly hold: Float32Array
  auto: number
  lastNow: number
  view: MotionView | null
  frameKey: number
}

const listeners = new Set<Listener>()
let settings: MotionSettings = {
  enabled: defaultMotionEnabled(typeof window !== 'undefined' ? window.matchMedia?.bind(window) : undefined),
  scale: 'xmax',
}
let live: Live | null = null
let sourceState: { source: MotionSource | null } = { source: null }
/** 프레임 작업 시간 [ms] 지수 평균 (보고·화면 표시) */
let workMs = 0
let frameWork = 0

const emit = () => {
  for (const l of listeners) l()
}

export function subscribeMotion(l: Listener): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getMotionSettings = (): MotionSettings => settings
export const getMotionSource = (): { source: MotionSource | null } => sourceState

export function setMotionSettings(next: Partial<MotionSettings>): void {
  settings = { ...settings, ...next }
  emit()
}

/** 소스 바꾸기 (null = 움직임 없음 → 모든 진동판 쉼) */
export function setMotionSource(source: MotionSource | null): void {
  if (source) {
    const n = source.elements.length
    live = {
      source,
      blocks: new MotionBlocks(n, source.fs),
      index: new Map(source.elements.map((e, i) => [e.id, i] as const)),
      hold: new Float32Array(n),
      auto: live?.auto ?? 50,
      lastNow: Number.NaN,
      view: null,
      frameKey: Number.NaN,
    }
  } else live = null
  sourceState = { source }
  emit()
}

/** 워크릿 묶음 넣기 (소스가 바뀐 뒤 도착한 옛 묶음은 요소 수 검사로 버림) */
export function pushMotionBatch(source: MotionSource, b: Parameters<MotionBlocks['push']>[0]): void {
  if (live?.source === source) live.blocks.push(b)
}

/** 자동 배율 목표값 (가장 크게 움직이는 진동판 기준, 없으면 포트) */
export function autoScaleTarget(elements: readonly MotionElement[], hold: ArrayLike<number>): number | null {
  let m = 0
  let mp = 0
  elements.forEach((e, i) => {
    if (e.kind === 'port') mp = Math.max(mp, hold[i])
    else m = Math.max(m, hold[i])
  })
  const x = m > QUIET_M ? m : mp
  if (!(x > QUIET_M)) return null
  return Math.min(AUTO_RANGE[1], Math.max(AUTO_RANGE[0], AUTO_TARGET_M / x))
}

/**
 * 화면 프레임 값 (같은 key 면 한 번만 계산 — 요소마다 useFrame 에서 불러도 됨).
 * @param key 프레임 식별 (r3f clock.elapsedTime)
 */
export function motionFrame(key: number): MotionView | null {
  const L = live
  if (!L || !settings.enabled) return null
  if (L.frameKey === key && L.view) return L.view
  const t0 = performance.now()
  // 새 프레임: 지난 프레임의 합을 평균에 넣는다
  if (Number.isFinite(L.frameKey)) workMs = workMs * 0.95 + frameWork * 0.05
  frameWork = 0
  L.frameKey = key
  const s = L.blocks.sample(L.source.heardTime())
  const now = t0 / 1000
  const dt = Number.isFinite(L.lastNow) ? Math.min(0.5, Math.max(0, now - L.lastNow)) : 0
  L.lastNow = now
  const decay = Math.exp(-dt / HOLD_TAU_S)
  for (let i = 0; i < L.hold.length; i++) {
    const a = Math.max(Math.abs(s.min[i]), Math.abs(s.max[i]))
    L.hold[i] = Math.max(a, L.hold[i] * decay)
  }
  const target = autoScaleTarget(L.source.elements, L.hold)
  if (target !== null) {
    // 로그 축에서 따라감 (크게 바뀌어도 부드럽게)
    const k = 1 - Math.exp(-dt / AUTO_TAU_S)
    L.auto = Math.exp(Math.log(L.auto) + (Math.log(target) - Math.log(L.auto)) * (dt > 0 ? k : 1))
  }
  const scale =
    settings.scale === 'auto' ? L.auto : settings.scale === 'xmax' ? (xmaxScale(L.source.elements) ?? 1) : settings.scale
  L.view = { elements: L.source.elements, index: L.index, min: s.min, max: s.max, last: s.last, hold: L.hold, scale, live: s.live }
  addMotionWork(performance.now() - t0)
  return L.view
}

/** 이 프레임의 작업 시간에 더한다 (요소 갱신도 부른다 — 프레임당 합을 보고) */
export function addMotionWork(ms: number): void {
  frameWork += ms
}

/** 프레임당 움직임 작업 시간 [ms] (최근 프레임들의 지수 평균, 계수 0.05 ≈ 20 프레임) */
export const motionWorkMs = (): number => workMs

/** 자동 배율 지금 값 (화면 표시) */
export const motionAutoScale = (): number | null => live?.auto ?? null
