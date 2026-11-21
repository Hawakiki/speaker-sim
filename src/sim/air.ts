/** 공기 물성. c 는 ρ 와 일관되게 √(γ·R·T) 로 구해 ρc² = γ·P0 가 정확히 성립한다. */
export interface Air {
  readonly tempC: number
  /** 대기압 [Pa] */
  readonly P0: number
  /** 비열비 */
  readonly gamma: number
  /** 밀도 [kg/m³] */
  readonly rho: number
  /** 음속 [m/s] */
  readonly c: number
}

const R_DRY_AIR = 287.058 // J/(kg·K)
const GAMMA_AIR = 1.4

export function airAt(tempC = 20, pressurePa = 101325): Air {
  const T = tempC + 273.15
  const rho = pressurePa / (R_DRY_AIR * T)
  const c = Math.sqrt(GAMMA_AIR * R_DRY_AIR * T)
  return { tempC, P0: pressurePa, gamma: GAMMA_AIR, rho, c }
}

export const STANDARD_AIR: Air = airAt(20)

/** 음압 기준값 20 µPa */
export const P_REF = 20e-6
