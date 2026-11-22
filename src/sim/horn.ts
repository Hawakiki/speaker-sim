/**
 * 혼·웨이브가이드 음향 (1차원 Webster 혼, 주파수 영역 ABCD).
 *
 * 생각
 *   혼 안 소리는 단면 S(x) 가 천천히 변하는 관을 따라가는 평면(에 가까운) 파 — Webster 혼 방정식
 *     (1/S)·d/dx(S·dp/dx) + k²p = 0
 *   원뿔 (S ∝ x²) 은 구면파 p = f(r)/r 로 정확히 풀린다. 그래서 임의 형상은 짧은 원뿔 조각 여럿으로 나눠
 *   조각마다 정확한 ABCD 를 곱한다 (Mapes-Riordan 1993, "Horn modeling with conical and cylindrical transmission-line
 *   elements", JAES 41(6)). 조각 경계에서 단면은 연속, 벽 기울기만 꺾인다 → 오차 ∝ 1/N² (horn.test 수렴 시험).
 *
 * 단면 규약
 *   - 가로 w (장착면 u) × 세로 h (v). 둥근 단면은 w = h 로 적는다 (넓이 πw²/4), 아니면 사각 (넓이 w·h).
 *   - 형상 곡선은 면마다 따로 적용한다: "등가 사각 치수" (넓이가 같은 정사각 변 w·√π/2 또는 사각 w, h) 를 면마다 키우고
 *     넓이 = 두 등가 치수의 곱. 둥근 목 → 사각 입이면 목의 등가 정사각에서 입 사각으로 가로·세로가 따로 자란다.
 *     (한계: 실제 사각 혼은 파면이 평면도 구면도 아니어서 1차원 Webster 가 근사 — 목 근처 고차 모드·벽 모서리 반사는 없다)
 *   - sections (구간 이어 붙이기) 가 있으면 그것이 S(x) 를 정하고 profile 은 지향성 기본값용 대표 형상.
 *     구간 시작 크기가 앞 구간 끝과 다르면 그 자리에서 단면이 계단으로 바뀐다 — 압력·체적속도 연속 (ABCD 단위 행렬).
 *     (한계: 계단 자리의 국소 질량 (불연속 끝단 보정) 은 넣지 않는다 — 확장실 투과 손실 해석해와 같은 가정)
 *
 * ABCD 규약은 mna.Circuit.twoPort 와 같다: 포트1 = 목 (입력), 포트2 = 입 (출력), 체적속도는 목 → 입 양수.
 */
import type { Air } from './air'
import { Complex } from './complex'
import { cascadeAbcd, shuntAbcd, uniformLineAbcd, type Abcd, type AbcdFn, type ImpedanceFn } from './mna'
import { pistonRadiationImpedance, rectPistonRadiationImpedance } from './radiation'
import { portLineConstants, type PortCrossSection } from './systems/vented'

// ---------------------------------------------------------------------------
// 형상 데이터 (scene/types.ts HornSpec·HornSection 과 같은 모양 — 구조적 타입이라 그대로 넘길 수 있다)
// ---------------------------------------------------------------------------

/** 혼 벽 모양 (scene/types.ts HornProfile 과 같은 집합) */
export type HornProfileId =
  | 'conical'
  | 'exponential'
  | 'hyperbolic'
  | 'tractrix'
  | 'oblateSpheroidal'
  | 'constantDirectivity'
  | 'spherical'

/** 구간 모양 (scene/types.ts HornSectionProfile 과 같은 집합) */
export type HornSectionProfileId = 'straight' | 'conical' | 'exponential' | 'hyperbolic'

export interface HornSectionShape {
  readonly profile: HornSectionProfileId
  readonly length: number
  readonly endWidth: number
  readonly endHeight: number
  readonly startWidth?: number
  readonly startHeight?: number
  readonly hyperbolicT?: number
}

/** 혼 형상 [m] (scene HornSpec 의 음향 부분) */
export interface HornShape {
  readonly profile: HornProfileId
  readonly throatDiameter: number
  readonly mouthWidth: number
  readonly mouthHeight: number
  readonly length: number
  readonly hyperbolicT?: number
  readonly sections?: readonly HornSectionShape[]
}

/** hyperbolic 기본 T (types.ts 주석) */
export const DEFAULT_HYPERBOLIC_T = 0.7
/** constantDirectivity: 목에서 이 비율 길이까지 지수, 그 뒤 곧은 벽 (Keele 1975 CD 혼의 "목 지수 + 원뿔 입" 꼴) */
export const CD_EXPONENTIAL_FRACTION = 1 / 3
/** 기본 원뿔 조각 수 (혼 전체, 곡선 구간에 길이 비례로 나눔). horn.test 의 수렴 시험이 근거 */
export const DEFAULT_HORN_SEGMENTS = 48

// ---------------------------------------------------------------------------
// 면별 형상 곡선 ρ(t) (t = x/L ∈ [0,1], ρ(0) = 1, ρ(1) = R = 끝 치수 / 시작 치수)
// ---------------------------------------------------------------------------

type Curve = (t: number) => number

function conicalCurve(R: number): Curve {
  return (t) => 1 + (R - 1) * t
}

/** 지수: S ∝ e^{mx} → 치수 ∝ R^t */
function exponentialCurve(R: number): Curve {
  return (t) => R ** t
}

/**
 * Salmon 쌍곡-지수: ρ = cosh(t·u) + T·sinh(t·u), ρ(1) = R.
 * e^u = y 로 두면 (1+T)y² − 2Ry + (1−T) = 0 → y = (R + √(R² − 1 + T²))/(1 + T). T = 1 이면 지수.
 * R < 1 (좁아지는 구간) 은 거울상 (끝에서 본 같은 곡선).
 */
function hyperbolicCurve(R: number, T: number): Curve {
  if (!(T >= 0 && T <= 1)) throw new Error(`hyperbolicT 는 0~1: ${T}`)
  if (R < 1) {
    const g = hyperbolicCurve(1 / R, T)
    return (t) => R * g(1 - t)
  }
  const u = Math.log((R + Math.sqrt(R * R - 1 + T * T)) / (1 + T))
  return (t) => Math.cosh(t * u) + T * Math.sinh(t * u)
}

/**
 * Geddes 납작 회전타원 (OS) 웨이브가이드: r(x) = √(r_t² + x²·tan²θ) (Geddes 1993, "Waveguides", JAES 41(6)).
 * 목에서 벽 기울기 0, 입 쪽으로 원뿔 각 θ 에 다가간다. 입 치수·길이로 tanθ 를 정함 → ρ = √(1 + (R² − 1)·t²).
 */
function oblateSpheroidalCurve(R: number): Curve {
  return (t) => Math.sqrt(1 + (R * R - 1) * t * t)
}

/**
 * 트랙트릭스 (Voigt 1927): 입 반지름 r_m 인 트랙트릭스 곡선. 입 평면에서 반지름 r 까지 축 거리
 *   z(r) = r_m·ln((r_m + √(r_m² − r²))/r) − √(r_m² − r²)      (입에서 벽이 축과 90°)
 * 곡선 자체 길이 z(r_t) 가 정해져 있으므로 축 방향만 spec 길이에 맞게 늘이거나 줄인다 (한계: 늘이면 엄밀한
 * 트랙트릭스가 아님 — 차단 주파수 c/(2π·r_m) 근처 성질만 대략 유지). 무차원 (r_t = 1, r_m = R).
 */
function tractrixCurve(R: number): Curve {
  if (R <= 1) return () => 1
  const z = (r: number) => {
    const q = Math.sqrt(Math.max(0, R * R - r * r))
    return R * Math.log((R + q) / r) - q
  }
  const Ln = z(1)
  return (t) => {
    if (t <= 0) return 1
    if (t >= 1) return R
    const target = Ln * (1 - t)
    let lo = 1
    let hi = R
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2
      if (z(mid) > target) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
}

/**
 * 정지향성 (CD): 목에서 CD_EXPONENTIAL_FRACTION 까지 지수 ρ = e^{βt}, 그 뒤 입까지 곧은 벽 (원뿔).
 * 이음점에서 치수·기울기 연속: β·e^{βt₁}·(1 − t₁) = R − e^{βt₁}  (좌변 − 우변은 β 에 단조 증가 → 이분법, 해 하나).
 * 입 쪽 곧은 벽 각이 덮는 각을 정한다 (Keele 1975, "What's so sacred about exponential horns?", AES 51st).
 */
function constantDirectivityCurve(R: number): Curve {
  if (R <= 1) return () => 1
  const t1 = CD_EXPONENTIAL_FRACTION
  const f = (b: number) => b * Math.exp(b * t1) * (1 - t1) - (R - Math.exp(b * t1))
  let lo = 0
  let hi = 1
  while (f(hi) < 0) hi *= 2
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2
    if (f(mid) < 0) lo = mid
    else hi = mid
  }
  const b = (lo + hi) / 2
  const r1 = Math.exp(b * t1)
  const slope = b * r1
  return (t) => (t <= t1 ? Math.exp(b * t) : r1 + slope * (t - t1))
}

// ---------------------------------------------------------------------------
// 조각 (piece): 연속 단면 구간 하나
// ---------------------------------------------------------------------------

/** 연속 단면 구간 [x0, x1] — 경계에서 앞 조각과 단면이 다를 수 있다 (계단) */
export interface HornPiece {
  readonly x0: number
  readonly x1: number
  /** 등가 사각 치수 [m] (넓이 = 곱) */
  dims(x: number): readonly [number, number]
  /** 양 끝이 모두 둥근가 (벽 손실 둘레 계산용) */
  readonly round: boolean
  /** 원뿔 조각 하나로 정확한가 (곧은 관, 둥근 원뿔) */
  readonly exact: boolean
  /**
   * 넓이 보정 함수 (기본 1): spherical 은 Webster 넓이 = 구면 파면 넓이라 평면 단면 (몸통 부피용) 과 다르다.
   * flatFactor(x) = 평면 단면 / Webster 넓이.
   */
  readonly flatFactor?: (x: number) => number
  /** 시작·끝이 둥근 단면인가 (hornSectionSize: 등가 치수 → 실제 가로·세로) */
  readonly roundStart: boolean
  readonly roundEnd: boolean
}

const SQRT_PI_2 = Math.sqrt(Math.PI) / 2

/** 실제 치수 (w, h) → 등가 사각 치수 (넓이 같게). w = h 면 원 */
function equivalentDims(w: number, h: number): readonly [number, number] {
  return w === h ? [w * SQRT_PI_2, w * SQRT_PI_2] : [w, h]
}

function checkPositive(name: string, v: number): void {
  if (!(v > 0 && Number.isFinite(v))) throw new Error(`혼 ${name} 은 양수: ${v}`)
}

/** 구간 길이 합 (sections 가 있으면 그 합, 아니면 length) [m] */
export function hornPathLength(shape: HornShape): number {
  return shape.sections && shape.sections.length > 0 ? shape.sections.reduce((s, x) => s + x.length, 0) : shape.length
}

/**
 * 혼 → 조각 목록 (목 → 입 순서).
 * spherical (구면파 혼): 파면을 구면 조각으로 보고 그 넓이가 경로 길이를 따라 지수로 커진다고 둔다
 *   (Webster 넓이 = 파면 넓이, 입 파면 = 반구 2·S_입 — 벽이 입에서 축과 90°).
 *   근거: 구면 파면 가정의 혼 설계 (Le Cléac'h 1998 "spherical wave" 혼, Holland·Fahy·Morfey 1991 JAES 39(5) 의 단일 파라미터 파).
 *   한계: 입 바깥으로 말리는 테두리 (rollback) 는 모델 밖 — 입에서 방사 임피던스로 끝난다.
 *   평면 단면 (몸통 부피) 은 Webster 넓이 × 1/(1 + t) (목 1 → 입 ½) 로 근사.
 */
export function hornPieces(shape: HornShape): HornPiece[] {
  checkPositive('throatDiameter', shape.throatDiameter)
  const sections = shape.sections ?? []
  if (sections.length > 0) {
    const out: HornPiece[] = []
    let x = 0
    let prev: readonly [number, number] = [shape.throatDiameter, shape.throatDiameter]
    for (const [i, s] of sections.entries()) {
      checkPositive(`구간 ${i} length`, s.length)
      checkPositive(`구간 ${i} endWidth`, s.endWidth)
      checkPositive(`구간 ${i} endHeight`, s.endHeight)
      const sw = s.startWidth ?? prev[0]
      const sh = s.startHeight ?? prev[1]
      checkPositive(`구간 ${i} startWidth`, sw)
      checkPositive(`구간 ${i} startHeight`, sh)
      // 곧은 관: 단면 일정 = 끝 크기 (시작 크기가 다르면 그 차이는 앞 구간과의 계단으로 본다)
      const start = s.profile === 'straight' ? equivalentDims(s.endWidth, s.endHeight) : equivalentDims(sw, sh)
      const end = equivalentDims(s.endWidth, s.endHeight)
      const round = (s.profile === 'straight' || sw === sh) && s.endWidth === s.endHeight
      const curve = (R: number): Curve => {
        switch (s.profile) {
          case 'straight':
            return () => 1
          case 'conical':
            return conicalCurve(R)
          case 'exponential':
            return exponentialCurve(R)
          case 'hyperbolic':
            return hyperbolicCurve(R, s.hyperbolicT ?? DEFAULT_HYPERBOLIC_T)
        }
      }
      const cu = curve(end[0] / start[0])
      const cv = curve(end[1] / start[1])
      const x0 = x
      const L = s.length
      out.push({
        x0,
        x1: x0 + L,
        dims: (xx) => {
          const t = Math.min(1, Math.max(0, (xx - x0) / L))
          return [start[0] * cu(t), start[1] * cv(t)]
        },
        round,
        exact: s.profile === 'straight' || (s.profile === 'conical' && round),
        roundStart: s.profile === 'straight' ? s.endWidth === s.endHeight : sw === sh,
        roundEnd: s.endWidth === s.endHeight,
      })
      x += L
      prev = [s.endWidth, s.endHeight]
    }
    return out
  }

  const L = shape.length
  checkPositive('length', L)
  checkPositive('mouthWidth', shape.mouthWidth)
  checkPositive('mouthHeight', shape.mouthHeight)
  const t0 = equivalentDims(shape.throatDiameter, shape.throatDiameter)
  const round = shape.mouthWidth === shape.mouthHeight
  let m = equivalentDims(shape.mouthWidth, shape.mouthHeight)
  let flatFactor: ((x: number) => number) | undefined
  if (shape.profile === 'spherical') {
    // 입 파면 = 반구: 넓이 2·S_입 → 등가 치수 √2 배
    m = [m[0] * Math.SQRT2, m[1] * Math.SQRT2]
    flatFactor = (x) => 1 / (1 + Math.min(1, Math.max(0, x / L)))
  }
  const curve = (R: number): Curve => {
    switch (shape.profile) {
      case 'conical':
        return conicalCurve(R)
      case 'exponential':
      case 'spherical':
        return exponentialCurve(R)
      case 'hyperbolic':
        return hyperbolicCurve(R, shape.hyperbolicT ?? DEFAULT_HYPERBOLIC_T)
      case 'tractrix':
        return tractrixCurve(R)
      case 'oblateSpheroidal':
        return oblateSpheroidalCurve(R)
      case 'constantDirectivity':
        return constantDirectivityCurve(R)
    }
  }
  const cu = curve(m[0] / t0[0])
  const cv = curve(m[1] / t0[1])
  return [
    {
      x0: 0,
      x1: L,
      dims: (x) => {
        const t = Math.min(1, Math.max(0, x / L))
        return [t0[0] * cu(t), t0[1] * cv(t)]
      },
      round,
      exact: shape.profile === 'conical' && round,
      ...(flatFactor ? { flatFactor } : {}),
      roundStart: true,
      roundEnd: round,
    },
  ]
}

/**
 * 목에서 x [m] 자리 단면의 실제 크기 [가로 (u), 세로 (v)] [m] — 화면용 (editor/horn/section.hornSection 과 같은 꼴).
 *   둥근 단면은 지름 (가로 = 세로), 사각은 변. 둥근 목 → 사각 입처럼 모양이 바뀌는 조각은 등가 치수에
 *   원 ↔ 사각 계수 (2/√π ↔ 1) 를 조각 안 위치로 기하 보간해 곱한다 (양 끝은 정확, 가운데 넓이는 근사).
 *   spherical 은 평면 단면 (몸통 부피와 같은 근사, hornPieces 주석).
 * 계단 자리에서는 뒤 (입 쪽) 조각 값. x 는 [0, 경로 길이] 로 자른다.
 */
export function hornSectionSize(shape: HornShape, x: number): readonly [number, number] {
  const ps = hornPieces(shape)
  const p = ps.find((q) => x < q.x1) ?? ps[ps.length - 1]
  const xx = Math.min(p.x1, Math.max(p.x0, x))
  const [w, h] = p.dims(xx)
  const t = p.x1 > p.x0 ? (xx - p.x0) / (p.x1 - p.x0) : 1
  const k0 = p.roundStart ? 1 / SQRT_PI_2 : 1
  const k1 = p.roundEnd ? 1 / SQRT_PI_2 : 1
  const k = k0 ** (1 - t) * k1 ** t * (p.flatFactor ? Math.sqrt(p.flatFactor(xx)) : 1)
  return [w * k, h * k]
}

/** 조각 안 x 의 Webster 넓이 [m²] */
function pieceArea(p: HornPiece, x: number): number {
  const [w, h] = p.dims(x)
  return w * h
}

/**
 * 목에서 x [m] 떨어진 곳의 Webster 넓이 [m²] (파면 넓이). 계단 자리에서는 뒤 (입 쪽) 조각 값.
 * x 는 [0, 경로 길이] 로 자른다.
 */
export function hornArea(shape: HornShape, x: number): number {
  const ps = hornPieces(shape)
  const p = ps.find((q) => x < q.x1) ?? ps[ps.length - 1]
  return pieceArea(p, Math.min(p.x1, Math.max(p.x0, x)))
}

/** 목 넓이 [m²] (첫 조각 시작) */
export function hornThroatArea(shape: HornShape): number {
  const p = hornPieces(shape)[0]
  return pieceArea(p, p.x0)
}

/** 입 쪽 마지막 Webster 넓이 [m²] (spherical 은 파면 = 2·입 평면 넓이) */
export function hornEndArea(shape: HornShape): number {
  const ps = hornPieces(shape)
  const p = ps[ps.length - 1]
  return pieceArea(p, p.x1)
}

/** 입 평면 넓이 [m²]: 둥근 입 (w = h) πw²/4, 사각 w·h — 방사·지향성 개구 */
export function hornMouthArea(shape: HornShape): number {
  return shape.mouthWidth === shape.mouthHeight
    ? (Math.PI * shape.mouthWidth * shape.mouthWidth) / 4
    : shape.mouthWidth * shape.mouthHeight
}

/** 조각 위 함수 적분 (Simpson, 조각마다 n 칸) */
function integratePieces(ps: readonly HornPiece[], a: number, b: number, f: (p: HornPiece, x: number) => number, n = 64): number {
  let s = 0
  for (const p of ps) {
    const lo = Math.max(a, p.x0)
    const hi = Math.min(b, p.x1)
    if (!(hi > lo)) continue
    const h = (hi - lo) / n
    let acc = f(p, lo) + f(p, hi)
    for (let i = 1; i < n; i++) acc += (i % 2 === 1 ? 4 : 2) * f(p, lo + i * h)
    s += (acc * h) / 3
  }
  return s
}

/**
 * 혼 몸통 공기 부피 [m³] = ∫ S_평면(x) dx (x ∈ [from, to], 기본 전체). 벽 두께는 무시.
 * spherical 은 평면 단면 근사 (hornPieces 주석).
 */
export function hornVolume(shape: HornShape, from = 0, to = hornPathLength(shape)): number {
  return integratePieces(hornPieces(shape), from, to, (p, x) => pieceArea(p, x) * (p.flatFactor ? p.flatFactor(x) : 1))
}

/**
 * 혼 안 공기의 저주파 음향 질량 [kg/m⁴] = ρ·∫ dx / S(x) (끝단 보정 제외, 비압축 극한).
 * 누설 기준 공진 (physics.acousticLoad) 처럼 저주파 집중 정수가 필요할 때 쓴다.
 */
export function hornAcousticMass(shape: HornShape, air: Air): number {
  return air.rho * integratePieces(hornPieces(shape), 0, hornPathLength(shape), (p, x) => 1 / pieceArea(p, x))
}

/**
 * 등가 지수 혼 차단 주파수 [Hz]: 같은 목·끝 넓이·길이의 지수 혼 f_c = c·m/(4π), m = ln(S_끝/S_목)/L.
 * 지수가 아닌 형상에도 "이 크기·길이로 어디까지 내려가나" 의 어림 기준 (현실성 판정·지향성 기본값용).
 */
export function hornCutoffFrequency(shape: HornShape, air: Air): number {
  const L = hornPathLength(shape)
  const m = Math.log(hornEndArea(shape) / hornThroatArea(shape)) / L
  return m > 0 ? (air.c * m) / (4 * Math.PI) : 0
}

// ---------------------------------------------------------------------------
// 원뿔 조각 ABCD
// ---------------------------------------------------------------------------

const ONE = new Complex(1, 0)
const J = new Complex(0, 1)

/** 복소 cos, sin */
function ccos(z: Complex): Complex {
  return new Complex(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im))
}
function csin(z: Complex): Complex {
  return new Complex(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im))
}

/** (sin u − u·cos u) — 작은 |u| 는 급수 u³/3 − u⁵/30 + u⁷/840 (상쇄 피함) */
function sinMinusUCos(u: Complex, s: Complex, c: Complex): Complex {
  if (u.abs() < 0.05) {
    const u2 = u.mul(u)
    const u3 = u2.mul(u)
    return u3.scale(1 / 3).sub(u3.mul(u2).scale(1 / 30)).add(u3.mul(u2).mul(u2).scale(1 / 840))
  }
  return s.sub(u.mul(c))
}

/** 원뿔 조각 매질 상수: 파수 k (복소 — 손실이면 Im < 0) 와 ρc (복소 특성 임피던스 × 넓이) */
export interface ConeMedium {
  readonly k: Complex
  readonly rhoC: Complex
}

/** 무손실 공기: k = ω/c, ρc */
export function losslessMedium(air: Air, omega: number): ConeMedium {
  return { k: new Complex(omega / air.c, 0), rhoC: new Complex(air.rho * air.c, 0) }
}

/**
 * 벽 경계층 손실이 있는 매질 (portLineConstants 와 같은 Kirchhoff 넓은 관 근사, 단면 cs 기준):
 *   k = −j·√(z·y),  ρc = S·√(z/y)   (무손실이면 ω/c, ρc 로 돌아감)
 */
export function lossyMedium(cs: PortCrossSection, air: Air, omega: number): ConeMedium {
  const { z, y } = portLineConstants(cs, air, omega, true)
  const S = cs.shape === 'round' ? (Math.PI * cs.diameter * cs.diameter) / 4 : cs.width * cs.height
  const g = csqrt(z.mul(y))
  return { k: g.mul(new Complex(0, -1)), rhoC: csqrt(z.div(y)).scale(S) }
}

function csqrt(u: Complex): Complex {
  const r = u.abs()
  if (r === 0) return new Complex(0, 0)
  const re = Math.sqrt((r + u.re) / 2)
  const im = Math.sqrt(Math.max(0, (r - u.re) / 2))
  return new Complex(re, u.im < 0 ? -im : im)
}

/**
 * 원뿔 조각 (목 쪽 넓이 S1 → 입 쪽 S2, 축 길이 l) 의 정확한 ABCD (구면파 p = f(r)/r).
 *   x1, x2 = 꼭짓점에서 두 끝까지 거리 (x1 = l·r1/(r2 − r1), r ∝ √S. 좁아지면 음수 — 식은 그대로 성립)
 *   A = (x2/x1)·cos kl − sin kl/(k·x1)
 *   B = j·ρc·sin kl / √(S1·S2)
 *   C = j·(1/ρc)·[√(S1·S2)·sin kl + (S1/x1²)·(sin kl − kl·cos kl)/k²]
 *   D = (x1/x2)·cos kl + sin kl/(k·x2)
 * (식은 구면파 일반해의 두 끝 값으로 직접 유도 — Mapes-Riordan 1993 과 같은 결과, AD − BC = 1.)
 * 곧은 관 (S1 = S2) 은 균일 전송선 (uniformLineAbcd 와 같음): A = D = cos kl, B = j(ρc/S) sin kl, C = j(S/ρc) sin kl.
 * 손실 매질은 k, ρc 를 복소로 (lossyMedium) — 같은 식.
 */
export function conicalSegmentAbcd(S1: number, S2: number, l: number, m: ConeMedium): Abcd {
  const u = m.k.scale(l)
  const c = ccos(u)
  const s = csin(u)
  const r1 = Math.sqrt(S1)
  const r2 = Math.sqrt(S2)
  if (Math.abs(r2 - r1) <= 1e-12 * Math.max(r1, r2)) {
    const S = Math.sqrt(S1 * S2)
    return { A: c, B: J.mul(m.rhoC).mul(s).scale(1 / S), C: J.mul(s).div(m.rhoC).scale(S), D: c }
  }
  const x1 = (l * r1) / (r2 - r1)
  const x2 = (l * r2) / (r2 - r1)
  const k = m.k
  const S12 = r1 * r2
  const q = sinMinusUCos(u, s, c).div(k.mul(k))
  return {
    A: c.scale(x2 / x1).sub(s.div(k.scale(x1))),
    B: J.mul(m.rhoC).mul(s).scale(1 / S12),
    C: J.mul(s.scale(S12).add(q.scale(S1 / (x1 * x1)))).div(m.rhoC),
    D: c.scale(x1 / x2).add(s.div(k.scale(x2))),
  }
}

// ---------------------------------------------------------------------------
// 혼 전체 ABCD
// ---------------------------------------------------------------------------

export interface HornAbcdOptions {
  /** 원뿔 조각 수 (곡선 조각에 길이 비례로, 조각마다 최소 4). 기본 DEFAULT_HORN_SEGMENTS */
  readonly segments?: number
  /** 벽 경계층 손실 (lossyMedium). 기본 false */
  readonly wallLoss?: boolean
}

/** 원뿔 조각 하나: 두 끝 넓이, 길이, 손실 계산용 중앙 단면 */
export interface ConeSegment {
  readonly S1: number
  readonly S2: number
  readonly length: number
  readonly mid: PortCrossSection
}

/** 혼 → 원뿔 조각 목록 (목 → 입). 계단 자리에는 조각이 없다 (넓이만 바뀜 = 단위 행렬) */
export function hornSegments(shape: HornShape, segments = DEFAULT_HORN_SEGMENTS): ConeSegment[] {
  if (!(Number.isInteger(segments) && segments >= 1)) throw new Error(`segments 는 1 이상 정수: ${segments}`)
  const ps = hornPieces(shape)
  const total = ps.reduce((s, p) => s + (p.x1 - p.x0), 0)
  const out: ConeSegment[] = []
  for (const p of ps) {
    const len = p.x1 - p.x0
    const n = p.exact ? 1 : Math.max(4, Math.ceil((segments * len) / total))
    for (let i = 0; i < n; i++) {
      const xa = p.x0 + (len * i) / n
      const xb = p.x0 + (len * (i + 1)) / n
      const [wm, hm] = p.dims((xa + xb) / 2)
      const mid: PortCrossSection = p.round ? { shape: 'round', diameter: (2 * wm) / Math.sqrt(Math.PI) } : { shape: 'rect', width: wm, height: hm }
      out.push({ S1: pieceArea(p, xa), S2: pieceArea(p, xb), length: xb - xa, mid })
    }
  }
  return out
}

/**
 * 혼 2단자쌍 (포트1 = 목, 포트2 = 입 쪽 끝 넓이): 원뿔 조각 ABCD 의 곱 (주파수마다).
 * 입 방사는 넣지 않는다 (입 ↔ GND 에 hornMouthImpedance 를 따로).
 */
export function hornAbcd(shape: HornShape, air: Air, opts: HornAbcdOptions = {}): AbcdFn {
  const segs = hornSegments(shape, opts.segments ?? DEFAULT_HORN_SEGMENTS)
  const wallLoss = opts.wallLoss ?? false
  return (w) => {
    const lossless = losslessMedium(air, w)
    return cascadeAbcd(...segs.map((g) => conicalSegmentAbcd(g.S1, g.S2, g.length, wallLoss ? lossyMedium(g.mid, air, w) : lossless)))
  }
}

// ---------------------------------------------------------------------------
// 입 방사
// ---------------------------------------------------------------------------

/**
 * 플랜지 없는 원관 끝 방사 임피던스 [Pa·s/m³] (Levine & Schwinger 1948 정확해의 근사식,
 * Silva·Guillemain·Kergomard·Mallaroni·Norris 2009, "Approximation formulae for the acoustic radiation impedance
 * of a cylindrical pipe", JSV 322):
 *   |R| = (1 + 0.2·ka − 0.084·(ka)²) / (1 + 0.2·ka + (0.5 − 0.084)·(ka)²)
 *   δ/a = 0.6133·(1 + 0.044·(ka)²)/(1 + 0.19·(ka)²) − 0.02·sin²(2ka)
 *   R = −|R|·e^{−2jkδ},  Z = (ρc/S)·(1 + R)/(1 − R)
 * 저주파: Re Z → (ρc/S)·(ka)²/4 (플랜지의 절반), 질량 끝단 보정 0.6133a. 근사식은 ka ≲ 3.5 에서 L–S 와 잘 맞고,
 * 그 위는 |R| 이 0 에 가까워 (|R|(3.5) ≈ 0.1) Z → ρc/S. 식의 분자가 음수가 되는 곳 (ka ≈ 4.8 위) 은 |R| = 0 으로 자른다.
 */
export function unflangedPipeRadiationImpedance(radius: number, air: Air): ImpedanceFn {
  const S = Math.PI * radius * radius
  const z0 = (air.rho * air.c) / S
  return (omega) => {
    const k = omega / air.c
    const ka = k * radius
    if (ka < 1e-4) return new Complex((z0 * ka * ka) / 4, z0 * ka * 0.6133)
    const ka2 = ka * ka
    const mag = Math.max(0, (1 + 0.2 * ka - 0.084 * ka2) / (1 + 0.2 * ka + (0.5 - 0.084) * ka2))
    const delta = radius * (0.6133 * ((1 + 0.044 * ka2) / (1 + 0.19 * ka2)) - 0.02 * Math.sin(2 * ka) ** 2)
    const R = Complex.polar(-mag, -2 * k * delta)
    return ONE.add(R).div(ONE.sub(R)).scale(z0)
  }
}

/**
 * 혼 입 방사 임피던스 [Pa·s/m³].
 *   flanged (입이 배플면과 같은 높이 — 매립 혼, 혼 통로): 무한 배플 피스톤. 둥근 입 pistonRadiationImpedance,
 *     사각 입 rectPistonRadiationImpedance (면적 등가 원 꼴 + 사각 피스톤의 정확한 저주파 질량).
 *   unflanged (입이 장착면 밖으로 튀어나옴): 플랜지 없는 관 끝 (unflangedPipeRadiationImpedance), 사각 입은 면적 등가 원.
 * 한계: 실제 혼 입은 벽이 기울어 있어 (파면이 평면이 아님) 관 끝 해석과 다르다 — 입 반사의 크기만 맞추는 근사.
 */
export function hornMouthImpedance(shape: HornShape, flanged: boolean, air: Air): ImpedanceFn {
  const round = shape.mouthWidth === shape.mouthHeight
  if (flanged) {
    return round ? pistonRadiationImpedance(shape.mouthWidth / 2, air) : rectPistonRadiationImpedance(shape.mouthWidth, shape.mouthHeight, air)
  }
  return unflangedPipeRadiationImpedance(Math.sqrt(hornMouthArea(shape) / Math.PI), air)
}

/**
 * 입 (또는 목) 이 챔버로 열릴 때의 저주파 끝단 질량 [kg/m⁴] = ρ·Δ/S (vented.PORT_END_CORRECTION 과 같은 계수).
 *   flanged 8a/(3π), free 0.6133a (a = 면적 등가 반지름 — 사각은 근사)
 */
export function openEndMass(area: number, flanged: boolean, air: Air): number {
  const a = Math.sqrt(area / Math.PI)
  return (air.rho * (flanged ? 8 / (3 * Math.PI) : 0.6133) * a) / area
}

// ---------------------------------------------------------------------------
// 압축 드라이버 앞부분
// ---------------------------------------------------------------------------

/** 압축 드라이버 앞부분 (scene CompressionSection 과 같은 모양) */
export interface CompressionShape {
  /** 출구 지름 [m] */
  readonly exitDiameter: number
  /** 압축 챔버 부피 [m³] */
  readonly chamberVolume: number
  /** 위상 플러그 평균 길이 [m] */
  readonly phasePlugLength: number
}

/** 압축비 = Sd / 출구 면적 */
export function compressionRatio(Sd: number, c: CompressionShape): number {
  return Sd / ((Math.PI * c.exitDiameter * c.exitDiameter) / 4)
}

/**
 * 압축 드라이버 앞부분 2단자쌍 (포트1 = 진동판 앞, 포트2 = 출구 = 혼 목):
 *   [분로 컴플라이언스 Cc = Vc/(ρc²)] · [위상 플러그 = 출구 지름 곧은 관, 길이 phasePlugLength]
 * 진동판 앞 얇은 틈 (압축 챔버) 은 압력이 균일한 집중 컴플라이언스 — 고역에서 출구 저항 ρc/S_e 와 만나
 * f ≈ c·S_e/(2π·Vc) 위로 출력이 줄어든다 (압축 드라이버 고역 한계의 하나).
 * 위상 플러그는 실제로 여러 고리 틈 (같은 경로 길이) 이지만 평균 길이·출구 넓이의 관 하나로 근사 (틈의 큰 벽 손실·
 * 틈 공명은 모델 밖). 저주파에서 플러그는 질량 ρ·l/S_e 를 더한다.
 */
export function compressionAbcd(c: CompressionShape, air: Air, opts: { readonly wallLoss?: boolean } = {}): AbcdFn {
  checkPositive('exitDiameter', c.exitDiameter)
  checkPositive('chamberVolume', c.chamberVolume)
  if (!(c.phasePlugLength >= 0)) throw new Error(`phasePlugLength 는 0 이상: ${c.phasePlugLength}`)
  const Cc = c.chamberVolume / (air.rho * air.c * air.c)
  const cs: PortCrossSection = { shape: 'round', diameter: c.exitDiameter }
  const wallLoss = opts.wallLoss ?? false
  return (w) => {
    const { z, y } = portLineConstants(cs, air, w, wallLoss)
    return cascadeAbcd(shuntAbcd(new Complex(0, w * Cc)), uniformLineAbcd(z, y, c.phasePlugLength))
  }
}
