/**
 * 보이스 코일 2차 열 회로 (Klippel·Button 의 집중 열 모델):
 *   C_v·dT_v/dt = P − (T_v − T_m)/R_v,   C_m·dT_m/dt = (T_v − T_m)/R_v − T_m/R_m
 * T_v·T_m = 코일·자석 온도 상승 (주위 대비) [K], P = 코일 소비 전력 i²·Re(T) [W].
 * 선형 2×2 계라 샘플 간격 T 동안 P 가 일정하다고 보고 (영차 유지) 정확히 이산화한다:
 *   x[n+1] = Φ·x[n] + Γ·P[n],  Φ = e^{MT},  Γ = M⁻¹(Φ − I)·b
 * M 의 고유값은 실수·음수 (RC 사다리) 라 고유 분해로 닫힌식이 나온다.
 */
import type { ThermalParams } from './curves'

/** 열 회로 계수 행렬 M 과 입력 b = [1/C_v, 0] */
function thermalMatrix(p: ThermalParams): { m11: number; m12: number; m21: number; m22: number; b1: number } {
  const { rthVc: Rv, cthVc: Cv, rthMag: Rm, cthMag: Cm } = p
  if (!(Rv > 0 && Cv > 0 && Rm > 0 && Cm > 0)) throw new Error('열 회로 값은 모두 양수')
  return { m11: -1 / (Rv * Cv), m12: 1 / (Rv * Cv), m21: 1 / (Rv * Cm), m22: -1 / (Rv * Cm) - 1 / (Rm * Cm), b1: 1 / Cv }
}

/** 2×2 실수 행렬 지수 e^{M·t} (고유값 λ1 ≠ λ2 실수, 실베스터 공식) */
function expm2(m11: number, m12: number, m21: number, m22: number, t: number): [number, number, number, number] {
  const tr = m11 + m22
  const det = m11 * m22 - m12 * m21
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det))
  const l1 = tr / 2 + disc
  const l2 = tr / 2 - disc
  if (disc < 1e-12 * Math.abs(tr)) {
    // 겹근 (실제 열 회로에서는 생기지 않음): e^{λt}(I + (M − λI)t)
    const l = tr / 2
    const e = Math.exp(l * t)
    return [e * (1 + (m11 - l) * t), e * m12 * t, e * m21 * t, e * (1 + (m22 - l) * t)]
  }
  const e1 = Math.exp(l1 * t)
  const e2 = Math.exp(l2 * t)
  // e^{Mt} = [e1(M − λ2 I) − e2(M − λ1 I)] / (λ1 − λ2)
  const d = l1 - l2
  return [
    (e1 * (m11 - l2) - e2 * (m11 - l1)) / d,
    ((e1 - e2) * m12) / d,
    ((e1 - e2) * m21) / d,
    (e1 * (m22 - l2) - e2 * (m22 - l1)) / d,
  ]
}

/** 샘플 간격 T [s] 의 정확한 이산 열 갱신 계수 */
export interface ThermalStep {
  readonly f11: number
  readonly f12: number
  readonly f21: number
  readonly f22: number
  /** P 1 W 가 T 동안 들어갔을 때 코일·자석 온도 증가 [K] */
  readonly g1: number
  readonly g2: number
}

export function thermalStep(p: ThermalParams, T: number): ThermalStep {
  const { m11, m12, m21, m22, b1 } = thermalMatrix(p)
  const [f11, f12, f21, f22] = expm2(m11, m12, m21, m22, T)
  // Γ = M⁻¹ (Φ − I) b,  b = [b1, 0]
  const r1 = (f11 - 1) * b1
  const r2 = f21 * b1
  const det = m11 * m22 - m12 * m21
  const g1 = (m22 * r1 - m12 * r2) / det
  const g2 = (-m21 * r1 + m11 * r2) / det
  return { f11, f12, f21, f22, g1, g2 }
}

/** 정상 상태 온도 상승 [K]: T_v = P·(R_v + R_m), T_m = P·R_m */
export function thermalSteadyState(p: ThermalParams, power: number): { readonly coil: number; readonly magnet: number } {
  return { coil: power * (p.rthVc + p.rthMag), magnet: power * p.rthMag }
}

/** 두 열 시정수 [s] (빠른 = 코일, 느린 = 자석) */
export function thermalTimeConstants(p: ThermalParams): { readonly fast: number; readonly slow: number } {
  const { m11, m12, m21, m22 } = thermalMatrix(p)
  const tr = m11 + m22
  const det = m11 * m22 - m12 * m21
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det))
  return { fast: -1 / (tr / 2 - disc), slow: -1 / (tr / 2 + disc) }
}
