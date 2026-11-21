import type { Air } from './air'
import { Complex } from './complex'
import type { ImpedanceFn } from './mna'
import { besselJ, struveH1 } from './special'

/**
 * 무한 배플 속 강체 원형 피스톤의 정규화 방사 임피던스 (한쪽 면).
 *   Z = (ρc/S)·[R₁(2ka) + j·X₁(2ka)]
 *   R₁(x) = 1 − 2J₁(x)/x,  X₁(x) = 2H₁(x)/x
 * 저주파: R₁ ≈ (ka)²/2, X₁ ≈ 8ka/(3π)  (공기 질량 8ρa³/3)
 * 고주파: R₁ → 1, X₁ → 0
 */
export function pistonR1X1(ka: number): { R1: number; X1: number } {
  const x = 2 * ka
  if (x < 1e-4) return { R1: (x * x) / 8, X1: (4 * x) / (3 * Math.PI) }
  return { R1: 1 - (2 * besselJ(1, x)) / x, X1: (2 * struveH1(x)) / x }
}

/** 음향 방사 임피던스 [Pa·s/m³] (한쪽 면, 무한 배플 피스톤). */
export function pistonRadiationImpedance(radius: number, air: Air): ImpedanceFn {
  const S = Math.PI * radius * radius
  const z0 = (air.rho * air.c) / S
  return (omega) => {
    const { R1, X1 } = pistonR1X1((omega / air.c) * radius)
    return new Complex(z0 * R1, z0 * X1)
  }
}

/** 저주파 극한 공기 부하 질량, 음향 [kg/m⁴] (한쪽 면): 8ρ/(3π²a) */
export function pistonAirMassAcoustic(radius: number, air: Air): number {
  return (8 * air.rho) / (3 * Math.PI * Math.PI * radius)
}

/** 저주파 극한 공기 부하 질량, 기계 [kg] (한쪽 면): 8ρa³/3 */
export function pistonAirMassMechanical(radius: number, air: Air): number {
  return (8 * air.rho * radius ** 3) / 3
}

/**
 * 직사각형 w×h 의 자기 퍼텐셜 I = ∬∬ dS dS' / |r − r'| [m³] (닫힌식, 균일 전하 사각판 에너지와 같은 적분).
 *   I = (2/3)(w³ + h³ − d³) + 2w²h·asinh(h/w) + 2wh²·asinh(w/h),  d = √(w² + h²)
 * 원판 반경 a 는 16πa³/3. 정사각 단위변은 4ln(1+√2) − (4/3)(√2 − 1) ≈ 2.9732.
 */
function rectSelfPotential(w: number, h: number): number {
  const d = Math.hypot(w, h)
  return (2 / 3) * (w ** 3 + h ** 3 - d ** 3) + 2 * w * w * h * Math.asinh(h / w) + 2 * w * h * h * Math.asinh(w / h)
}

/**
 * 무한 배플 속 강체 사각 피스톤 w×h 의 저주파 끝단 보정 [m] (한쪽 면, 플랜지).
 *   Δ = I/(2π·S),  S = wh  — 균일 속도 피스톤의 레일리 적분 e^{−jkR}/R ≈ 1/R 항 (정확한 저주파 극한).
 * 원형이면 8a/(3π). 정사각 0.4732w (면적 등가 원 0.4789w 대비 −1.2%).
 * 슬롯 극한 (h ≪ w): Δ → (h/π)·(ln(2w/h) + 1/2)  (20:1 에서 0.4% 차).
 */
export function rectPistonEndCorrection(w: number, h: number): number {
  if (!(w > 0 && h > 0)) throw new Error(`사각 피스톤 치수는 양수: ${w}×${h}`)
  return rectSelfPotential(w, h) / (2 * Math.PI * w * h)
}

/** 사각 피스톤 저주파 공기 질량, 음향 [kg/m⁴] (한쪽 면): ρ·Δ/S */
export function rectPistonAirMassAcoustic(w: number, h: number, air: Air): number {
  return (air.rho * rectPistonEndCorrection(w, h)) / (w * h)
}

/**
 * 무한 배플 사각 피스톤 방사 임피던스 근사 [Pa·s/m³] (한쪽 면).
 *   Z = (ρc/S)·[R₁(2k·a_e) + j·β·X₁(2k·a_e)],  a_e = √(S/π),  β = Δ_rect / (8a_e/(3π))
 * 저주파: 저항 ρω²/(2πc) (모양 무관, 정확), 질량 ρΔ_rect/S (정확). 고주파: R → ρc/S, X → 0 (정확한 극한).
 * 중간 대역 (k·a_e ≈ 0.5~3) 은 면적 등가 원의 전이 모양을 빌린 근사 — 슬롯은 긴 변 방향 지향성이 먼저 생겨
 * 실제 저항 상승이 조금 다르다. 포트 방사는 주로 k·a_e < 0.5 라 영향이 작다.
 */
export function rectPistonRadiationImpedance(w: number, h: number, air: Air): ImpedanceFn {
  const S = w * h
  const ae = Math.sqrt(S / Math.PI)
  const beta = rectPistonEndCorrection(w, h) / ((8 * ae) / (3 * Math.PI))
  const z0 = (air.rho * air.c) / S
  return (omega) => {
    const { R1, X1 } = pistonR1X1((omega / air.c) * ae)
    return new Complex(z0 * R1, z0 * beta * X1)
  }
}
