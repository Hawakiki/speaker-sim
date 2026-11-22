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
 *
 * 혼 (Aperture.horn, aperturePattern): 입이 파장보다 작은 저주파는 입 크기 피스톤, Keele 의 패턴 유지 하한
 *   f_l ≈ K/(θ·W) 위는 설계 덮는 각의 빔, 그 사이 부드러운 전이. 사각 입은 가로·세로를 따로. 에너지 정규화 g(k)
 *   (hornGain) 로 축상 레벨 = 방사 파워 + 혼의 실제 DI. 근사 한계는 "한 면의 혼 지향"·hornGain 주석.
 *   그릴 프레임 회절 (grille.ts) 은 아직 pistonPattern (입 피스톤) 을 쓴다.
 */
import type { Air } from '../sim/air'
import { pistonR1X1 } from '../sim/radiation'
import { gaussLegendre } from '../sim/special'
import type { Vec3 } from './types'

/**
 * 방사 개구: 원 (드라이버·PR·둥근 포트·둥근 혼 입) 또는 사각 (사각·슬롯 포트·사각 혼 입, width = u 방향).
 * horn 이 있으면 입 피스톤 지향성에서 혼의 설계 빔으로 넘어가는 혼 지향성 (aperturePattern).
 */
export type Aperture =
  | { readonly kind: 'circle'; readonly radius: number; readonly horn?: HornBeam }
  | {
      readonly kind: 'rect'
      readonly width: number
      readonly height: number
      readonly u: Vec3
      readonly v: Vec3
      readonly horn?: HornBeam
    }

/**
 * 혼 빔 (입 개구에 붙는 지향성 정보). 각은 rad, 파수 k = 2πf/c [1/m].
 * 덮는 각 = −6 dB 전폭 (업계 관례 정의). [0] = u (가로), [1] = v (세로). 둥근 입은 두 값의 평균 하나로 본다.
 */
export interface HornBeam {
  readonly coverage: readonly [number, number]
  /** 패턴 유지 하한 (Keele): 이 아래는 입 피스톤 지향성 */
  readonly lowerK: readonly [number, number]
  /** 목 지향 상한: 이 위로 덮는 각이 ∝ 1/f 로 좁아진다 (목 피스톤이 덮는 각보다 좁아짐) */
  readonly upperK: readonly [number, number]
}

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
  return aperturePattern(src.aperture, s1, s2, k)
}

/**
 * 무한 배플 원형 피스톤의 축상 지향 지수 [dB] (Kinsler, Fundamentals of Acoustics — 배플 피스톤 방사 파워):
 *   DI = 10·log₁₀[(ka)² / (1 − J₁(2ka)/(ka))]   (저주파 → 10·log₁₀2 = 3 dB, 반공간 단극)
 */
export function baffledPistonDI(ka: number): number {
  if (ka < 1e-3) return 10 * Math.log10(2 / (1 - (ka * ka) / 6))
  return 10 * Math.log10((ka * ka) / (1 - besselJ1(2 * ka) / ka))
}

// ---------------------------------------------------------------------------
// 혼 지향성
// ---------------------------------------------------------------------------

/**
 * Keele 의 패턴 유지 하한 상수 K [m·°·Hz]: f_l ≈ K/(θ·W) (θ 덮는 각 [°], W 그 면의 입 폭 [m]).
 * Keele 1975 ("What's so sacred about exponential horns?", AES 51st) — 입 폭 W 인 피스톤의 −6 dB 폭이 θ 와 같아지는 주파수.
 * (사각 피스톤 −6 dB 반폭 sin(θ/2) = 3.79/(kW) 를 작은 각으로 풀면 θ·W·f ≈ 2.37×10⁴ — 같은 자릿수)
 */
export const KEELE_K = 2.5e4

const LN2 = Math.LN2
const DEG = Math.PI / 180

/**
 * 혼 빔 만들기.
 *   coverageDeg: 설계 덮는 각 [°] (가로, 세로)
 *   mouth: 입 폭 [m] (가로, 세로) — 패턴 유지 하한 f_l = K/(θ·W)
 *   throatDiameter: 목 지름 [m] — 상한 f_u = K/(θ·d_t) (목이 같은 각으로 좁아지는 곳. 같은 Keele 관계를 목에 쓴 근사)
 */
export function makeHornBeam(
  coverageDeg: readonly [number, number],
  mouth: readonly [number, number],
  throatDiameter: number,
  air: Air,
): HornBeam {
  const toK = (f: number) => (2 * Math.PI * f) / air.c
  const cov = [coverageDeg[0], coverageDeg[1]] as const
  for (const c of cov) if (!(c > 0 && c <= 360)) throw new Error(`덮는 각은 0~360°: ${c}`)
  return {
    coverage: [cov[0] * DEG, cov[1] * DEG],
    lowerK: [toK(KEELE_K / (cov[0] * mouth[0])), toK(KEELE_K / (cov[1] * mouth[1]))],
    upperK: [toK(KEELE_K / (cov[0] * throatDiameter)), toK(KEELE_K / (cov[1] * throatDiameter))],
  }
}

/**
 * 한 면의 혼 지향 (정규화 전): (1 − α)·D_피스톤 + α·G(θ/θ_h)
 *   α = 1/(1 + (k_l/k)⁴)   — 패턴 유지 하한 근처 약 ±½ 옥타브에서 부드럽게 넘어감
 *   θ_h = (덮는 각/2)/(1 + (k/k_u)⁴)^¼  — G(1) = ½ (−6 dB), 상한 위로 ∝ 1/f
 *   (상한 반 옥타브 아래까지는 설계 각 그대로 — 0.5·f_u 에서 1.5 % 좁아짐)
 *   G(t) = 2^{−E(t)}, E = t⁴ (t ≤ 1), 1 + 4(t − 1) (t > 1) — hornBeamShape
 * 빔 모양 (가정): 정지향성 혼은 덮는 각 안을 고르게 덮도록 설계한다 (Keele 1975 CD 혼) → 꼭대기가 평평하고 (½ 덮는 각
 * 에서 −0.4 dB) 덮는 각 밖은 θ_h 의 ¼ 마다 −6 dB 로 떨어지는 지수 꼬리 (t = 1 에서 기울기 연속, 90° 혼이면 90° 에서 −30 dB).
 * 근거: 같은 −6 dB 폭에서 DI 가 Molloy 의 닫힌식 Q = 180°/asin(sin(θ_u/2)·sin(θ_v/2)) (덮는 각 안 균일·밖 0 인 빔)
 * 쪽으로 온다 — 가우스 빔 (G = 2^{−t²}) 은 꼭대기가 뾰족해 덮는 각과 무관하게 +2.5 dB, 이 모양은 +1.4 dB.
 * 남는 차이는 정의 차 (−6 dB 에서 매끈하게 줄어드는 빔은 벽돌 빔보다 DI 가 늘 높다). 허리 좁아짐·곁엽은 없다.
 * (구현은 hornState 가 파수마다 α·θ_h 를 미리 계산하고 hornRaw 가 점마다 합친다)
 */
export function hornBeamShape(t: number): number {
  const a = Math.abs(t)
  const e = a <= 1 ? a * a * a * a : 1 + 4 * (a - 1)
  return Math.exp(-LN2 * e)
}

/** 한 파수에서 면마다 정해지는 값 (점마다 다시 계산하지 않음): α_i, 1/θ_h, 정규화 g */
interface HornState {
  readonly a0: number
  readonly a1: number
  readonly h0: number
  readonly h1: number
  g: number
}

function hornState(a: Aperture, beam: HornBeam, k: number): HornState {
  // 원은 축 대칭 — 두 면 값의 평균 하나
  const avg = (p: readonly [number, number]) => (a.kind === 'circle' ? [(p[0] + p[1]) / 2, (p[0] + p[1]) / 2] : p)
  const cov = avg(beam.coverage)
  const lo = avg(beam.lowerK)
  const up = avg(beam.upperK)
  const alpha = (i: 0 | 1) => 1 / (1 + (lo[i] / k) ** 4)
  const inv = (i: 0 | 1) => (1 + (k / up[i]) ** 4) ** 0.25 / (cov[i] / 2)
  return { a0: alpha(0), a1: alpha(1), h0: inv(0), h1: inv(1), g: 1 }
}

/**
 * 정규화 전 혼 지향. 방향은 개구 좌표 성분 (x = d̂·u, y = d̂·v, 앞쪽 z = √(1 − x² − y²) ≥ 0).
 *   사각: 면마다 따로 (θ_u = atan2(x, z), θ_v = atan2(y, z)) 곱 — 피스톤 부분은 sinc(k·w/2·x)·sinc(k·h/2·y) 와 같다
 *   원: 축 대칭, 덮는 각 = 두 값 평균
 * 면 하나: (1 − α)·D_피스톤 + α·G(θ/θ_h) (위 "한 면의 혼 지향" 설명)
 */
function hornRaw(a: Aperture, st: HornState, x: number, y: number, k: number): number {
  if (a.kind === 'circle') {
    const s = Math.min(1, Math.hypot(x, y))
    const theta = Math.asin(s)
    const pist = circularPistonDirectivity(k * a.radius * s)
    return (1 - st.a0) * pist + st.a0 * hornBeamShape(theta * st.h0)
  }
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
  const tu = Math.atan2(Math.abs(x), z)
  const tv = Math.atan2(Math.abs(y), z)
  const du = (1 - st.a0) * sinc((k * a.width * x) / 2) + st.a0 * hornBeamShape(tu * st.h0)
  const dv = (1 - st.a1) * sinc((k * a.height * y) / 2) + st.a1 * hornBeamShape(tv * st.h1)
  return du * dv
}

const GL_MU = gaussLegendre(32)
const GL_PHI = gaussLegendre(24)
/** 개구별 기억: 마지막 k (한 주파수의 가장자리 요소들이 연달아 부름) + k → 상태 표 */
interface StateMemo {
  lastK: number
  last: HornState | null
  readonly byK: Map<number, HornState>
}
const stateCache = new WeakMap<Aperture, StateMemo>()

/**
 * 혼 지향의 에너지 정규화 g(k): 반구 위 ∫D² dΩ 가 같은 입 피스톤과 같도록 (= 회로가 입 방사 임피던스로 내보낸 파워를
 * 지향 패턴이 바꾸지 않음). 피스톤 기준값은 배플 피스톤 파워에서 닫힌식:
 *   ∫_반구 D_피스톤² dΩ = 4π²·R₁(2k·a_e)/(k²·S)   (원은 정확, 사각은 면적 등가 원 R₁ — rectPistonRadiationImpedance 와 같은 근사)
 * 혼 쪽 적분은 μ = cosθ 32점 × φ 24점 Gauss–Legendre (사각은 ¼ 대칭). 빔이 넓으면 (덮는 각 > 입 피스톤 폭) g < 1
 * → 축상 레벨이 파워 + 실제 DI 로 정해진다 (피스톤 DI 가 아님). 저주파 (α → 0) 는 g → 1.
 * 결과는 개구 객체·k 별로 기억한다 (같은 풀이에서 여러 점을 계산하는 지향성·스피노라마 — 개구 객체가 같다).
 */
export function hornGain(a: Aperture, k: number): number {
  return a.horn ? stateOf(a, a.horn, k).g : 1
}

function stateOf(a: Aperture, beam: HornBeam, k: number): HornState {
  let m = stateCache.get(a)
  if (!m) {
    m = { lastK: NaN, last: null, byK: new Map() }
    stateCache.set(a, m)
  }
  if (k === m.lastK && m.last) return m.last
  let st = m.byK.get(k)
  if (!st) {
    st = hornState(a, beam, k)
    st.g = normalization(a, st, k)
    m.byK.set(k, st)
  }
  m.lastK = k
  m.last = st
  return st
}

function normalization(a: Aperture, st: HornState, k: number): number {
  const S = a.kind === 'circle' ? Math.PI * a.radius * a.radius : a.width * a.height
  const ae = Math.sqrt(S / Math.PI)
  const ref = (4 * Math.PI * Math.PI * pistonR1X1(k * ae).R1) / (k * k * S)
  let I = 0
  for (let i = 0; i < GL_MU.x.length; i++) {
    const mu = 0.5 + 0.5 * GL_MU.x[i]
    const wmu = 0.5 * GL_MU.w[i]
    const sn = Math.sqrt(Math.max(0, 1 - mu * mu))
    if (a.kind === 'circle') {
      const d = hornRaw(a, st, sn, 0, k)
      I += 2 * Math.PI * wmu * d * d
      continue
    }
    for (let j = 0; j < GL_PHI.x.length; j++) {
      const phi = (Math.PI / 4) * (1 + GL_PHI.x[j])
      const wphi = (Math.PI / 4) * GL_PHI.w[j]
      const d = hornRaw(a, st, sn * Math.cos(phi), sn * Math.sin(phi), k)
      I += 4 * wmu * wphi * d * d
    }
  }
  return I > 0 ? Math.sqrt(ref / I) : 1
}

/**
 * 개구 하나의 지향 D (실수, 축상 = 혼이면 g(k), 아니면 1). s1, s2 = pistonFactors 의 기하 인자.
 *   혼 없음: pistonPattern 그대로.
 *   혼: s1, s2 에서 방향 성분을 되찾아 (원 sinθ = s1/a, 사각 x = s1/(w/2), y = s2/(h/2)) hornRaw × hornGain.
 *   (앞뒤 구분은 인자에 없어 앞쪽으로 본다 — 장착면 뒤는 halfSpace 'baffle' 투영 또는 회절의 그림자 판정이 처리)
 */
export function aperturePattern(a: Aperture, s1: number, s2: number, k: number): number {
  const beam = a.horn
  if (!beam) return pistonPattern(a.kind, s1, s2, k)
  const st = stateOf(a, beam, k)
  if (a.kind === 'circle') {
    if (!(a.radius > 0)) return 1
    return hornRaw(a, st, s1 / a.radius, 0, k) * st.g
  }
  const x = Math.max(-1, Math.min(1, s1 / (a.width / 2)))
  const y = Math.max(-1, Math.min(1, s2 / (a.height / 2)))
  return hornRaw(a, st, x, y, k) * st.g
}
