/**
 * 피스톤 지향성 (원거리, 강체 평면 피스톤).
 *
 *   원형 반지름 a:      D(θ) = 2J₁(ka·sinθ)/(ka·sinθ)              (Kinsler, Fundamentals of Acoustics §7.4)
 *   사각 w×h (면 u, v): D = sinc(k·w/2·(d̂·u))·sinc(k·h/2·(d̂·v))    (d̂·u = sinθ·cosφ, d̂·v = sinθ·sinφ)
 *   D 는 실수 (곁엽은 부호가 바뀐다 = 위상 180°). 축상 D = 1 이라 축상 레벨은 점음원과 같다.
 *
 * 한계 (의도적 단순화)
 *   - 돔·콘은 같은 Sd 의 평면 피스톤으로 본다. 실제 돔은 고역에서 이보다 넓게, 깊은 콘은 조금 좁게 퍼진다.
 *   - 진동판 속도는 균일 (브레이크업의 링별 속도 분포로 만드는 지향성은 없음).
 *   - 동축 HF 는 LF 콘이 만드는 웨이브가이드 효과 없이 자기 Sd 의 피스톤.
 *   - 근거리 (r ≲ a²/λ) 의 피스톤 근접장 간섭은 없다 — 원거리 패턴을 모든 거리에 쓴다.
 */
import type { Vec3 } from './types'

/** 방사 개구: 원 (드라이버·PR·둥근 포트) 또는 사각 (사각·슬롯 포트, width = u 방향) */
export type Aperture =
  | { readonly kind: 'circle'; readonly radius: number }
  | { readonly kind: 'rect'; readonly width: number; readonly height: number; readonly u: Vec3; readonly v: Vec3 }

/** 피스톤 음원: 축 (진동판이 바깥을 보는 단위 법선) + 개구 */
export interface PistonSource {
  readonly axis: Vec3
  readonly aperture: Aperture
}

/**
 * 장착면 뒤쪽 (축과 90° 넘게 벌어진 방향) 처리.
 *   sphere: 그대로 (원·사각 피스톤 패턴은 θ 와 180°−θ 가 같다 — 배플 없는 4π 피스톤 근사)
 *   baffle: θ 를 90° 로 고정 — 무한 배플 가정 (halfSpace) 에서 배플 평면 뒤 점은 원래 없는 점이다.
 *     그런 점 (옆면 유닛을 앞에서 듣기, 방 반사의 거울상 점) 이 생기면 스치는 방향 (90°) 값을 쓴다:
 *     평면을 넘을 때 연속이고, 저주파 (D → 1) 에서는 이전 2π 단극 결과와 같다.
 */
export type BackHalf = 'sphere' | 'baffle'

/**
 * Bessel J₁(x) 유리 근사 (Numerical Recipes 2판 bessj1, |오차| < 1e-8).
 * special.besselJ (사다리꼴 적분) 은 정확하지만 x 에 비례해 느려서, 지향성처럼 점·주파수·가장자리 요소마다
 * 부르는 곳에는 이 근사를 쓴다 (directivity.test 에서 besselJ 와 비교).
 */
export function besselJ1(x: number): number {
  const ax = Math.abs(x)
  if (ax < 8) {
    const y = x * x
    const n = x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.4826 + y * -30.16036606)))))
    const d = 144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))))
    return n / d
  }
  const z = 8 / ax
  const y = z * z
  const xx = ax - 2.356194491
  const p = 1.0 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * -0.240337019e-6)))
  const q = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)))
  const r = Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * p - z * Math.sin(xx) * q)
  return x < 0 ? -r : r
}

/**
 * 원형 피스톤 지향 함수 2J₁(x)/x (x = ka·sinθ).
 * |x| < 0.1 은 급수 1 − x²/8 + x⁴/192 − x⁶/9216 (다음 항 x⁸/737280 < 2e-14) — 유리 근사의 작은 x 상대 오차를 피함.
 */
export function circularPistonDirectivity(x: number): number {
  if (Math.abs(x) < 0.1) {
    const y = x * x
    return 1 - y / 8 + (y * y) / 192 - (y * y * y) / 9216
  }
  return (2 * besselJ1(x)) / x
}

/** sinc(x) = sin(x)/x */
export function sinc(x: number): number {
  if (Math.abs(x) < 1e-4) return 1 - (x * x) / 6
  return Math.sin(x) / x
}

/** 첫 영점 ka·sinθ = j₁,₁ (J₁ 의 첫 양의 영점) */
export const PISTON_FIRST_NULL = 3.8317059702075125

/**
 * 방향별 기하 인자 (주파수 무관): D = pattern(k·s1, k·s2).
 *   원: s1 = a·sinθ (s2 = 0),  사각: s1 = (w/2)·(d̂·u), s2 = (h/2)·(d̂·v)
 * dir 은 음원 → 점 방향 (단위 벡터가 아니어도 됨, 길이 0 이면 축 방향으로 봄).
 */
export function pistonFactors(src: PistonSource, dir: Vec3, back: BackHalf = 'sphere'): readonly [number, number] {
  const L = Math.hypot(dir[0], dir[1], dir[2])
  if (!(L > 1e-12)) return [0, 0]
  let d: Vec3 = [dir[0] / L, dir[1] / L, dir[2] / L]
  const n = src.axis
  const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
  if (back === 'baffle' && c < 0) {
    // 배플 평면으로 투영 (θ = 90°, 같은 방위각). 축과 정확히 반대면 방위각이 없음 → 원은 sinθ = 1 로 충분
    const t: Vec3 = [d[0] - c * n[0], d[1] - c * n[1], d[2] - c * n[2]]
    const tl = Math.hypot(t[0], t[1], t[2])
    d = tl > 1e-12 ? [t[0] / tl, t[1] / tl, t[2] / tl] : d
    if (src.aperture.kind === 'circle') return [src.aperture.radius, 0]
  }
  const a = src.aperture
  if (a.kind === 'circle') {
    const cc = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
    return [a.radius * Math.sqrt(Math.max(0, 1 - cc * cc)), 0]
  }
  const du = d[0] * a.u[0] + d[1] * a.u[1] + d[2] * a.u[2]
  const dv = d[0] * a.v[0] + d[1] * a.v[1] + d[2] * a.v[2]
  return [(a.width / 2) * du, (a.height / 2) * dv]
}

/** 개구 모양 + 기하 인자 + 파수 k [1/m] → D (실수, 축상 1) */
export function pistonPattern(kind: Aperture['kind'], s1: number, s2: number, k: number): number {
  return kind === 'circle' ? circularPistonDirectivity(k * s1) : sinc(k * s1) * sinc(k * s2)
}

/** 편의: 방향 하나·파수 하나의 D */
export function pistonDirectivity(src: PistonSource, dir: Vec3, k: number, back: BackHalf = 'sphere'): number {
  const [s1, s2] = pistonFactors(src, dir, back)
  return pistonPattern(src.aperture.kind, s1, s2, k)
}

/**
 * 무한 배플 원형 피스톤의 축상 지향 지수 [dB] (Kinsler, Fundamentals of Acoustics — 배플 피스톤 방사 파워):
 *   DI = 10·log₁₀[(ka)² / (1 − J₁(2ka)/(ka))]   (저주파 → 10·log₁₀2 = 3 dB, 반공간 단극)
 */
export function baffledPistonDI(ka: number): number {
  if (ka < 1e-3) return 10 * Math.log10(2 / (1 - (ka * ka) / 6))
  return 10 * Math.log10((ka * ka) / (1 - besselJ1(2 * ka) / ka))
}
