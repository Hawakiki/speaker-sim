/**
 * 큰 신호 드라이버 파라미터: 비선형 곡선 Bl(x)·Kms(x)·Le(x), 기계 한계, 정격 입력, 열 회로 (scene NonlinearSpec 해석).
 *
 * 정규화: u = x / Xmax (x = 진동판 변위 [m], 앞 = +). 곡선 값은 작은 신호 값으로 나눈 비 (u = 0 에서 1).
 * 기본 곡선 (NonlinearSpec 의 빈 항목) — Klippel 의 Xmax 정의 (IEC 60268-5 / AES2 계열, "Bl 이 82 %, Cms 가 75 % 로
 * 떨어지는 변위 중 작은 쪽", THD 10 % 와 대응) 를 그대로 만족하게 만든다:
 *   Bl(u)/Bl₀ = 1/(1 + a·u²),  a = 1/0.82 − 1  → Bl(±Xmax) = 0.82·Bl₀, 큰 변위에서도 양수 (코일이 자기 틈을 빠져나감)
 *   Kms(u)/Kms₀ = 1 + b·u²,     b = 1/0.75 − 1  → Cms(±Xmax) = 0.75·Cms₀ (서스펜션 경화, 대칭)
 *   Le(u)/Le₀ = 1 − 0.25·u − 0.05·u²  → Le(+Xmax) = 0.70·Le₀, Le(−Xmax) = 1.20·Le₀
 *     (단락 링 없는 모터의 흔한 측정 모양: 코일이 앞으로 나가면 철에서 멀어져 Le 감소, 안으로 들어가면 증가.
 *      Klippel "Loudspeaker Nonlinearities — Causes, Parameters, Symptoms" (JAES 2006) 의 대표 곡선 크기를 따른 근사)
 * 사용자 다항식은 u 를 ±1.2·xmech/Xmax 로 자르고 (그 밖은 벽이 지배) 값이 바닥 (Bl·Le 0.05, Kms 0.1) 아래로 가지 않게 한다.
 *
 * 기계 한계 (단단한 멈춤): |x| > xmech 에서 벽 힘 F_w (C¹ 연속 — 근거: 서스펜션이 끝까지 늘어나면 강성이 급격히 커짐,
 * 강체 충돌 대신 유한 강성 벽으로 모델해 뉴턴이 수렴하게 한다):
 *   δ = |x| − xmech,  F_w = sign(x)·K_w·δ²/(2δ_s) (δ < δ_s),  K_w·(δ − δ_s/2) (δ ≥ δ_s)
 *   K_w = WALL_STIFFNESS × Kms₀, δ_s = WALL_RAMP × xmech. 벽 강성 100 Kms₀ → 벽에서 공진이 10 배 위 (Fs·√100).
 * 기본 xmech = 2·Xmax (보통 드라이버의 서스펜션 한계가 선형 범위의 1.5–2.5 배).
 * 코일 정격·사망 온도: failure.ts.
 */
import { AMBIENT_C, coilRatedC, defaultCoilFailC } from './failure'

/** Klippel Xmax 정의: Xmax 에서 Bl/Bl₀ */
export const KLIPPEL_BL_AT_XMAX = 0.82
/** Klippel Xmax 정의: Xmax 에서 Cms/Cms₀ */
export const KLIPPEL_CMS_AT_XMAX = 0.75
/** 기본 Le(u)/Le₀ 계수 (오름차순) */
export const DEFAULT_LE_CURVE: readonly number[] = [1, -0.25, -0.05]
/** 기본 기계 한계 = 이 배수 × Xmax */
export const DEFAULT_XMECH_FACTOR = 2
/** 벽 강성 / Kms₀ */
export const WALL_STIFFNESS = 100
/** 벽 강성이 0 → K_w 로 오르는 폭 / xmech */
export const WALL_RAMP = 0.05
/** 사용자 다항식 인자 자르는 범위 / (xmech/Xmax) */
export const POLY_ARG_LIMIT = 1.2

/** Curve 직렬화 값 */
export interface CurveParams {
  readonly coeffs: readonly number[]
  readonly rational: number
  readonly uLim: number
  readonly floor: number
}

/**
 * 정규화 곡선 (값과 u 에 대한 1·2차 도함수). at(u) 가 v·d1·d2 를 채운다 (할당 없음 — 샘플마다 부름).
 */
export class Curve {
  v = 1
  d1 = 0
  d2 = 0
  private readonly coeffs: Float64Array
  private readonly rational: number
  private readonly uLim: number
  private readonly floor: number

  /**
   * @param coeffs 다항식 계수 (오름차순, c₀ = 1 권장). rational 이 0 이 아니면 무시
   * @param rational 0 이 아니면 1/(1 + rational·u²) (기본 Bl 곡선)
   * @param uLim |u| 자르는 범위 (그 밖은 끝값, 도함수 0)
   * @param floor 값 바닥 (그 아래면 바닥값, 도함수 0)
   */
  constructor(coeffs: readonly number[], rational: number, uLim: number, floor: number) {
    this.coeffs = Float64Array.from(coeffs.length > 0 ? coeffs : [1])
    this.rational = rational
    this.uLim = uLim
    this.floor = floor
  }

  /** 상수 1 (선형) */
  static unit(): Curve {
    return new Curve([1], 0, Infinity, 0)
  }

  /** 직렬화 값 (워크릿으로 보낼 때 — 구조적 복제 가능한 평범한 객체) */
  get params(): CurveParams {
    return { coeffs: Array.from(this.coeffs), rational: this.rational, uLim: this.uLim, floor: this.floor }
  }

  /** params 로 다시 만든다 (상태 v·d1·d2 는 새로) */
  static from(p: CurveParams): Curve {
    return new Curve(p.coeffs, p.rational, p.uLim, p.floor)
  }

  /** 상수 곡선이 아닌지 (u 에 따라 바뀜) */
  get varies(): boolean {
    return this.rational !== 0 || this.coeffs.length > 1
  }

  /** u = 0 에서의 값 */
  get rest(): number {
    return this.rational !== 0 ? 1 : this.coeffs[0]
  }

  at(u: number): void {
    // 부드러운 자르기 (뉴턴이 꺾인 곳에서 맴돌지 않게 C² 연속): |u| ≤ 무릎 u_k = 0.8·uLim 은 그대로,
    // 그 밖은 u_k + (uLim − u_k)·tanh((|u| − u_k)/(uLim − u_k)) → uLim 로 다가감. 연쇄 법칙으로 도함수 보정.
    let s1 = 1
    let s2 = 0
    const uk = 0.8 * this.uLim
    const au = Math.abs(u)
    if (au > uk && Number.isFinite(this.uLim)) {
      const w = this.uLim - uk
      const t = Math.tanh((au - uk) / w)
      const sg = u > 0 ? 1 : -1
      u = sg * (uk + w * t)
      s1 = 1 - t * t
      s2 = (-2 * sg * t * (1 - t * t)) / w
    }
    this.eval(u)
    // d/du p(s(u)) = p'·s',  d² = p''·s'² + p'·s''
    this.d2 = this.d2 * s1 * s1 + this.d1 * s2
    this.d1 *= s1
    if (this.v < this.floor) {
      this.v = this.floor
      this.d1 = 0
      this.d2 = 0
    }
  }

  private eval(u: number): void {
    if (this.rational !== 0) {
      const a = this.rational
      const q = 1 + a * u * u
      this.v = 1 / q
      this.d1 = (-2 * a * u) / (q * q)
      this.d2 = (6 * a * a * u * u - 2 * a) / (q * q * q)
    } else {
      const c = this.coeffs
      let v = 0
      let d1 = 0
      let d2 = 0
      for (let k = c.length - 1; k >= 0; k--) {
        d2 = d2 * u + 2 * d1
        d1 = d1 * u + v
        v = v * u + c[k]
      }
      this.v = v
      this.d1 = d1
      this.d2 = d2
    }
  }
}

/** 열 회로 (2차: 보이스 코일 ─ 자석 ─ 주위), 온도는 주위 대비 상승 [K] */
export interface ThermalParams {
  /** 코일 → 자석 열저항 [K/W] */
  readonly rthVc: number
  /** 코일 열용량 [J/K] */
  readonly cthVc: number
  /** 자석 → 주위 열저항 [K/W] */
  readonly rthMag: number
  /** 자석 열용량 [J/K] */
  readonly cthMag: number
}

/** 구리 저항 온도 계수 [1/K] (20 °C) — Re(T) = Re₀·(1 + α·ΔT) */
export const ALPHA_CU = 0.00393
/**
 * 정격 연속 입력에서의 코일 온도 상승 [K] (열 기본값 추정 기준).
 * AES2 정격 (분홍 잡음 2 시간) 은 코일이 접착제·피복 한계 (≈ 170–200 °C) 근처까지 오르는 입력이라 ΔT ≈ 150 K.
 * 이때 Re 가 1 + 0.00393·150 = 1.59 배 → 전압 구동 출력 눌림 ≈ −4 dB (데이터시트의 흔한 3–5 dB 와 맞음).
 */
export const RATED_TEMP_RISE = 150
/** 열저항 나눔 (코일 → 자석 : 자석 → 주위). Klippel 측정 예 (Rtv ≈ 2·Rtm) */
export const THERMAL_SPLIT = 2 / 3
/** 코일 열 시정수 [s] 기준 (Sd 5 cm² 돔) 과 크기 지수: τ_vc = 2·(Sd/5 cm²)^0.45, 1–20 s 로 자름 */
export const COIL_TAU = { seconds: 2, sd: 5e-4, exponent: 0.45, min: 1, max: 20 } as const
/** 자석 열 시정수 / 코일 열 시정수 (자석·판 수 kJ/K 대 코일 수 J/K, 우퍼 τ_m ≈ 15–30 분) */
export const MAGNET_TAU_RATIO = 150
/**
 * 정격 입력 기본 추정 [W]: P = 60 W × (Sd / 132 cm²)^0.9 (6.5" 60 W, 10" ≈ 140 W, 15" ≈ 320 W, 1" 돔 ≈ 5 W 연속 광대역).
 * 압축 드라이버는 진동판에 비해 코일이 커서 (코일 지름 = 진동판 지름) × 6.
 */
export const POWER_RATING_ESTIMATE = { watts: 60, sd: 0.0132, exponent: 0.9, compressionFactor: 6 } as const
/** 정격 입력 추정 [W] */
export function estimatePowerRating(Sd: number, compression = false): number {
  const E = POWER_RATING_ESTIMATE
  return E.watts * (Sd / E.sd) ** E.exponent * (compression ? E.compressionFactor : 1)
}

/**
 * 정격 입력에서 열 회로 기본값: 정상 상태 ΔT = P·(Rv + Rm) = RATED_TEMP_RISE, Rv : Rm = 2 : 1,
 * 코일 열용량 = τ_vc / Rv, 자석 열용량 = MAGNET_TAU_RATIO·τ_vc / Rm.
 */
export function defaultThermal(powerRating: number, Sd: number): ThermalParams {
  if (!(powerRating > 0)) throw new Error(`정격 입력은 양수: ${powerRating}`)
  const R = RATED_TEMP_RISE / powerRating
  const rthVc = R * THERMAL_SPLIT
  const rthMag = R - rthVc
  const tau = Math.min(COIL_TAU.max, Math.max(COIL_TAU.min, COIL_TAU.seconds * (Sd / COIL_TAU.sd) ** COIL_TAU.exponent))
  return { rthVc, cthVc: tau / rthVc, rthMag, cthMag: (MAGNET_TAU_RATIO * tau) / rthMag }
}

/** scene NonlinearSpec 와 같은 모양 (sim 은 scene 을 import 하지 않음) */
export interface NonlinearInput {
  readonly bl?: readonly number[]
  readonly kms?: readonly number[]
  readonly le?: readonly number[]
  readonly xmech?: number
  readonly powerRating?: number
  readonly thermal?: ThermalParams
  readonly coilFailC?: number
}

/** 해석이 끝난 드라이버 큰 신호 파라미터 */
export interface DriverNonlinearity {
  /** 선형 편심 한계 [m] (0 이면 비선형 없음) */
  readonly xmax: number
  /** 기계 한계 [m] */
  readonly xmech: number
  readonly bl: Curve
  readonly kms: Curve
  readonly le: Curve
  readonly powerRating: number
  readonly thermal: ThermalParams
  /** 정격 온도 [°C] (과열 경고 문턱 — failure.ts) */
  readonly coilRatedC: number
  /** 코일 사망 온도 [°C] (failure.ts) */
  readonly coilFailC: number
  /** 어느 값이 기본값인지 (화면 표시용) */
  readonly defaults: {
    readonly bl: boolean
    readonly kms: boolean
    readonly le: boolean
    readonly xmech: boolean
    readonly powerRating: boolean
    readonly thermal: boolean
    readonly coilFail: boolean
  }
}

/** DriverNonlinearity 직렬화 값 (곡선 → CurveParams) */
export type DriverNonlinearityData = Omit<DriverNonlinearity, 'bl' | 'kms' | 'le'> & {
  readonly bl: CurveParams
  readonly kms: CurveParams
  readonly le: CurveParams
}

export function nonlinearityData(nl: DriverNonlinearity): DriverNonlinearityData {
  return { ...nl, bl: nl.bl.params, kms: nl.kms.params, le: nl.le.params }
}

export function nonlinearityFrom(d: DriverNonlinearityData): DriverNonlinearity {
  return { ...d, bl: Curve.from(d.bl), kms: Curve.from(d.kms), le: Curve.from(d.le) }
}

/**
 * NonlinearSpec + T/S → 해석된 파라미터.
 * Xmax ≤ 0 이면 곡선을 모두 상수 1 로 (정규화할 수 없음 — 벽도 없음).
 */
export function resolveNonlinearity(
  spec: NonlinearInput | undefined,
  ts: { readonly Xmax: number; readonly Sd: number },
  opts: { readonly compression?: boolean } = {},
): DriverNonlinearity {
  const xmax = ts.Xmax > 0 ? ts.Xmax : 0
  const xmech = spec?.xmech !== undefined && spec.xmech > 0 ? spec.xmech : DEFAULT_XMECH_FACTOR * xmax
  const uLim = xmax > 0 ? (POLY_ARG_LIMIT * xmech) / xmax : Infinity
  const curve = (c: readonly number[] | undefined, fallback: () => Curve, floor: number) =>
    xmax === 0 ? Curve.unit() : c && c.length > 0 ? new Curve(c, 0, uLim, floor) : fallback()
  const powerRating = spec?.powerRating !== undefined && spec.powerRating > 0 ? spec.powerRating : estimatePowerRating(ts.Sd, opts.compression)
  const thermal = spec?.thermal ?? defaultThermal(powerRating, ts.Sd)
  const coilRated = coilRatedC(powerRating, thermal)
  const failGiven = spec?.coilFailC !== undefined && spec.coilFailC > AMBIENT_C
  return {
    xmax,
    xmech: xmax === 0 ? Infinity : xmech,
    bl: curve(spec?.bl, () => new Curve([1], 1 / KLIPPEL_BL_AT_XMAX - 1, uLim, 0), 0.05),
    kms: curve(spec?.kms, () => new Curve([1, 0, 1 / KLIPPEL_CMS_AT_XMAX - 1], 0, uLim, 0.1), 0.1),
    le: curve(spec?.le, () => new Curve(DEFAULT_LE_CURVE, 0, uLim, 0.05), 0.05),
    powerRating,
    thermal,
    coilRatedC: coilRated,
    coilFailC: failGiven ? spec.coilFailC! : defaultCoilFailC(coilRated),
    defaults: {
      bl: !spec?.bl?.length,
      kms: !spec?.kms?.length,
      le: !spec?.le?.length,
      xmech: !(spec?.xmech !== undefined && spec.xmech > 0),
      powerRating: !(spec?.powerRating !== undefined && spec.powerRating > 0),
      thermal: !spec?.thermal,
      coilFail: !failGiven,
    },
  }
}

/** 벽 힘과 강성 (C¹ 연속). 결과를 out[0] = F_w [N], out[1] = dF_w/dx [N/m] 에 */
export function wallForce(x: number, xmech: number, k0: number, out: Float64Array): void {
  const d = Math.abs(x) - xmech
  if (!(d > 0)) {
    out[0] = 0
    out[1] = 0
    return
  }
  const Kw = WALL_STIFFNESS * k0
  const ds = WALL_RAMP * xmech
  const s = x > 0 ? 1 : -1
  if (d < ds) {
    out[0] = (s * Kw * d * d) / (2 * ds)
    out[1] = (Kw * d) / ds
  } else {
    out[0] = s * Kw * (d - ds / 2)
    out[1] = Kw
  }
}
