/**
 * 스피노라마 (ANSI/CTA-2034-A "Standard Method of Measurement for In-Home Loudspeakers" 의 곡선 묶음).
 *
 * 측정점: 회전 중심에서 거리 r 인 두 궤도, 10° 간격.
 *   수평 궤도 = 위 벡터 둘레 (−170…180°, 36점), 수직 궤도 = 옆 벡터 둘레 (같은 각도, 0°·180° 는 수평과 공유)
 *   → 서로 다른 방향 70개. 각도 부호: 수평 + = side = up × forward (기본 장면에서 +x), 수직 + = 위.
 * 거리: 기본 2 m 에서 계산하고 역제곱으로 1 m 환산 (SPL + 20·log₁₀ r). CTA-2034-A 는 원거리 측정을 1 m 기준 SPL 로
 *   보고한다 — 표준 본문은 유료라 직접 확인하지 못했고, 2 m 는 널리 쓰이는 측정 거리 (Klippel NFS 보고서 관례) 다.
 *   이 모델은 방사체마다 실제 경로 거리를 쓰므로 r 이 작을수록 웨이 사이 경로차 (근접 효과) 가 커진다.
 *
 * 곡선 (모두 압력 제곱 = 에너지 평균, 결과는 dB):
 *   On-axis: 0°
 *   Listening Window (LW): 수직 0°, ±10°, 수평 ±10°, ±20°, ±30° (9점)
 *   Early Reflections (ER) = 다음 5 성분 평균 (각 성분도 에너지 평균):
 *     바닥: 수직 −20°, −30°, −40° / 천장: 수직 40°, 50°, 60° / 앞벽: 수평 0°, ±10°, ±20°, ±30°
 *     옆벽: 수평 ±40°…±80° / 뒷벽: 수평 180°, ±90°
 *   Sound Power (SP): 70점 가중 평균 Σwᵢpᵢ²/Σwᵢ, 가중치 = 각 점이 대표하는 구면 넓이 (표준 부록 값,
 *     spinorama 프로젝트 analysis.py 의 sp_weigths 와 같은 값). 축에서 벌어진 각 |θ| 만의 함수, Σ = 0.99637 이라 Σw 로 나눈다.
 *   PIR (예상 실내 응답) = 0.12·LW + 0.44·ER + 0.44·SP (에너지 가중)
 *   ER DI = LW − ER, SP DI = LW − SP [dB]
 * 지향성 지도: 각 궤도 −180…180° (37줄, −180° = 180°) × 주파수, 축상 대비 dB.
 */
import { P_REF } from '../sim/air'
import { cross, dot, length, scale } from './geometry'
import { sceneField, type FieldOptions, type SceneSolution } from './physics'
import type { Vec3 } from './types'

/** 궤도 각도 [°] −170…180 (36개) */
export const ORBIT_ANGLES: readonly number[] = Array.from({ length: 36 }, (_, i) => -170 + 10 * i)
/**
 * 지향성 지도 각도 [°] −180…180, 5° 간격 (73개). CTA 곡선은 10° (SPIN_POINTS) 그대로.
 * 10° 면 교차 대역의 좁은 수직 로브·영점이 칸 사이에 숨어 −6 dB 경계가 계단처럼 꺾여 보였다.
 */
export const MAP_STEP_DEG = 5
export const MAP_ANGLES: readonly number[] = Array.from({ length: 360 / MAP_STEP_DEG + 1 }, (_, i) => -180 + MAP_STEP_DEG * i)

/** CTA-2034-A 음향 파워 가중치: 축에서 벌어진 각 0, 10, …, 90° (100…180° 는 180° − θ 와 같음) */
export const SP_WEIGHTS: readonly number[] = [
  0.000604486, 0.004730189, 0.008955027, 0.012387354, 0.014989611, 0.016868154, 0.018165962, 0.019006807, 0.019477809,
  0.019629668,
]

/** 축에서 벌어진 각 |θ| [°] (0…180) 의 SP 가중치 */
export function spWeight(angleDeg: number): number {
  const a = Math.abs(angleDeg) % 360
  const t = Math.round((a > 180 ? 360 - a : a) / 10)
  return SP_WEIGHTS[t <= 9 ? t : 18 - t]
}

export type Orbit = 'h' | 'v'

/** 측정점 하나 (궤도, 각도) */
export interface SpinPoint {
  readonly orbit: Orbit
  readonly angle: number
}

/** 서로 다른 70 방향: 수평 36 + 수직 34 (0°·180° 는 수평 쪽 하나만) */
export const SPIN_POINTS: readonly SpinPoint[] = [
  ...ORBIT_ANGLES.map((angle) => ({ orbit: 'h' as const, angle })),
  ...ORBIT_ANGLES.filter((a) => a !== 0 && a !== 180).map((angle) => ({ orbit: 'v' as const, angle })),
]

const h = (angle: number): SpinPoint => ({ orbit: 'h', angle })
const v = (angle: number): SpinPoint => ({ orbit: 'v', angle })

/** 청취창 9점 */
export const LISTENING_WINDOW: readonly SpinPoint[] = [h(0), v(10), v(-10), h(10), h(-10), h(20), h(-20), h(30), h(-30)]

/** 초기 반사 5 성분 */
export const EARLY_REFLECTIONS = {
  floor: [v(-20), v(-30), v(-40)],
  ceiling: [v(40), v(50), v(60)],
  front: [h(0), h(10), h(-10), h(20), h(-20), h(30), h(-30)],
  side: [40, 50, 60, 70, 80].flatMap((a) => [h(a), h(-a)]),
  rear: [h(180), h(90), h(-90)],
} as const satisfies Record<string, readonly SpinPoint[]>

export type EarlyPart = keyof typeof EARLY_REFLECTIONS

/** PIR 가중치 (LW, ER, SP) */
export const PIR_WEIGHTS = { lw: 0.12, er: 0.44, sp: 0.44 } as const

export interface SpinoramaOptions {
  /** 회전 중심 [m] (월드) */
  readonly center: Vec3
  /** 0° 방향 (정규화함) */
  readonly forward: Vec3
  /** 위쪽 (forward 에 직교화함). 기본 [0, 1, 0] */
  readonly up?: Vec3
  /** 음장 옵션. 기본 freeSpace + diffraction */
  readonly field?: FieldOptions
  /** 측정 거리 [m]. 기본 2 */
  readonly distance?: number
  /**
   * 지도 세밀도. fine (기본) = 5° 줄마다 음장 계산, coarse = CTA 10° 점만 계산하고 사이 5° 줄은 dB 선형 보간
   * (빠른 첫 그림용 — 곡선·DI 는 둘이 같다)
   */
  readonly mapDetail?: 'fine' | 'coarse'
  /**
   * 점별 |p|²·r² 기억 (coarse → fine 두 단계에서 이미 계산한 점을 다시 쓰려고).
   * 같은 sol·center·forward·up·field·distance 에서만 같은 Map 을 넘길 것.
   */
  readonly pointCache?: Map<string, Float64Array>
}

export interface Spinorama {
  readonly freqs: Float64Array
  /** 측정 거리 [m] (곡선은 1 m 환산) */
  readonly distance: number
  /** 실제로 쓴 좌표축 (정규 직교) */
  readonly frame: { readonly forward: Vec3; readonly up: Vec3; readonly side: Vec3 }
  /** 곡선 [dB re 20 µPa, 1 m 환산] */
  readonly onAxis: Float64Array
  readonly listeningWindow: Float64Array
  readonly earlyReflections: Float64Array
  readonly soundPower: Float64Array
  readonly pir: Float64Array
  /** 초기 반사 성분별 [dB] */
  readonly early: Readonly<Record<EarlyPart, Float64Array>>
  /** 지향 지수 [dB] */
  readonly erDi: Float64Array
  readonly spDi: Float64Array
  /** 지향성 지도: MAP_ANGLES 줄 × 주파수, 축상 대비 [dB] */
  readonly horizontalMap: readonly Float64Array[]
  readonly verticalMap: readonly Float64Array[]
}

const norm = (a: Vec3): Vec3 => scale(a, 1 / length(a))

/** forward·up → 정규 직교 좌표축 (up 이 forward 와 거의 나란하면 다른 축으로 대신) */
export function spinFrame(forward: Vec3, up: Vec3 = [0, 1, 0]): { forward: Vec3; up: Vec3; side: Vec3 } {
  if (!(length(forward) > 1e-12)) throw new Error('0° 방향이 0 벡터')
  const f = norm(forward)
  let u0 = up
  if (Math.abs(dot(norm(u0), f)) > 0.999) u0 = Math.abs(f[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  const u = norm([u0[0] - dot(u0, f) * f[0], u0[1] - dot(u0, f) * f[1], u0[2] - dot(u0, f) * f[2]])
  return { forward: f, up: u, side: cross(u, f) }
}

/** 측정 방향 (단위 벡터) */
export function spinDirection(frame: { forward: Vec3; up: Vec3; side: Vec3 }, p: SpinPoint): Vec3 {
  const t = (p.angle * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  const o = p.orbit === 'h' ? frame.side : frame.up
  return [c * frame.forward[0] + s * o[0], c * frame.forward[1] + s * o[1], c * frame.forward[2] + s * o[2]]
}

const keyOf = (p: SpinPoint) => {
  const a = p.angle === -180 ? 180 : p.angle
  // 0°·180° 는 두 궤도가 같은 방향
  return a === 0 || a === 180 ? `h${a}` : `${p.orbit}${a}`
}

const toDb = (x: number) => 10 * Math.log10(x / (P_REF * P_REF))

/** 회로 풀이 → 스피노라마 (점 70개 × 주파수) */
export function spinorama(sol: SceneSolution, options: SpinoramaOptions): Spinorama {
  const r = options.distance ?? 2
  if (!(r > 0)) throw new Error(`측정 거리는 양수: ${r}`)
  const field: FieldOptions = options.field ?? { space: 'freeSpace', diffraction: true }
  const frame = spinFrame(options.forward, options.up)
  const nf = sol.freqs.length
  const c = options.center
  // 1 m 환산 (역제곱): |p|²·r²
  const r2 = r * r

  // 점별 |p|²·r² — CTA 70 점 + 지도용 촘촘한 각도는 필요할 때 계산해 기억
  const p2 = options.pointCache ?? new Map<string, Float64Array>()
  const get = (p: SpinPoint): Float64Array => {
    const key = keyOf(p)
    const hit = p2.get(key)
    if (hit) return hit
    const d = spinDirection(frame, p)
    const f = sceneField(sol, [c[0] + r * d[0], c[1] + r * d[1], c[2] + r * d[2]], field)
    const e = new Float64Array(nf)
    for (let i = 0; i < nf; i++) e[i] = (f.re[i] * f.re[i] + f.im[i] * f.im[i]) * r2
    p2.set(key, e)
    return e
  }
  for (const p of SPIN_POINTS) get(p)

  /** 에너지 평균 (가중치 없으면 산술) */
  const mean = (pts: readonly SpinPoint[], w?: (p: SpinPoint) => number) => {
    const out = new Float64Array(nf)
    let W = 0
    for (const p of pts) {
      const wi = w ? w(p) : 1
      W += wi
      const e = get(p)
      for (let i = 0; i < nf; i++) out[i] += wi * e[i]
    }
    for (let i = 0; i < nf; i++) out[i] /= W
    return out
  }

  const on = get(h(0))
  const lw = mean(LISTENING_WINDOW)
  const parts = Object.fromEntries(
    (Object.keys(EARLY_REFLECTIONS) as EarlyPart[]).map((k) => [k, mean(EARLY_REFLECTIONS[k])]),
  ) as Record<EarlyPart, Float64Array>
  const er = new Float64Array(nf)
  const keys = Object.keys(parts) as EarlyPart[]
  for (const k of keys) for (let i = 0; i < nf; i++) er[i] += parts[k][i] / keys.length
  const sp = mean(SPIN_POINTS, (p) => spWeight(p.angle))
  const pir = new Float64Array(nf)
  for (let i = 0; i < nf; i++) pir[i] = PIR_WEIGHTS.lw * lw[i] + PIR_WEIGHTS.er * er[i] + PIR_WEIGHTS.sp * sp[i]

  const db = (e: Float64Array) => e.map(toDb)
  const lwDb = db(lw)
  const erDb = db(er)
  const spDb = db(sp)
  const mapOf = (orbit: Orbit) =>
    MAP_ANGLES.map((a) => {
      const row = (deg: number) => get({ orbit, angle: deg }).map((x, i) => 10 * Math.log10(x / on[i]))
      if (options.mapDetail !== 'coarse' || a % 10 === 0) return row(a)
      // 10° 두 줄 사이 dB 평균 (5° 는 정확히 가운데)
      const lo = row(a - 5)
      const hi = row(a + 5)
      return lo.map((x, i) => (x + hi[i]) / 2)
    })

  return {
    freqs: sol.freqs,
    distance: r,
    frame,
    onAxis: db(on),
    listeningWindow: lwDb,
    earlyReflections: erDb,
    soundPower: spDb,
    pir: db(pir),
    early: Object.fromEntries(keys.map((k) => [k, db(parts[k])])) as Record<EarlyPart, Float64Array>,
    erDi: lwDb.map((x, i) => x - erDb[i]),
    spDi: lwDb.map((x, i) => x - spDb[i]),
    horizontalMap: mapOf('h'),
    verticalMap: mapOf('v'),
  }
}
