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
