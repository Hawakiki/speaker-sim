/**
 * 공기 흡음 (ISO 9613-1:1993 식 (3)–(5), 순음 감쇠 계수).
 *   h = h_r·(p_sat/p_r)/(p_a/p_r),  p_sat/p_r = 10^C,  C = −6.8346·(T01/T)^1.261 + 4.6151   (h, h_r 은 %)
 *   f_rO = (p_a/p_r)·(24 + 4.04e4·h·(0.02 + h)/(0.391 + h))
 *   f_rN = (p_a/p_r)·(T/T0)^(−1/2)·(9 + 280·h·exp(−4.170·((T/T0)^(−1/3) − 1)))
 *   α = 8.686·f²·[1.84e−11·(p_a/p_r)^(−1)·(T/T0)^(1/2)
 *        + (T/T0)^(−5/2)·(0.01275·e^(−2239.1/T)/(f_rO + f²/f_rO) + 0.1068·e^(−3352.0/T)/(f_rN + f²/f_rN))]  [dB/m]
 *   p_r = 101.325 kPa, T0 = 293.15 K, T01 = 273.16 K.
 * 세기 감쇠 계수 m [1/m]: I(R) = I₀·e^{−mR} → α_dB = 10·log10(e)·m → m = α / (10·log10 e).
 * 방 계산은 20 °C · 50 %RH · 101.325 kPa 고정 (sim/air.ts STANDARD_AIR 와 같은 온도).
 */

const P_R = 101325
const T_0 = 293.15
const T_01 = 273.16
/** 10·log10(e) ≈ 4.343 (세기 1/m → dB/m) */
const DB_PER_NEPER_INTENSITY = 10 * Math.LOG10E

/** ISO 9613-1 순음 감쇠 계수 α [dB/m]. tempC [°C], humidity [% RH], pressure [Pa] */
export function isoAirAttenuationDb(f: number, tempC = 20, humidity = 50, pressure = P_R): number {
  const T = tempC + 273.15
  const pa = pressure / P_R
  const C = -6.8346 * (T_01 / T) ** 1.261 + 4.6151
  const h = (humidity * 10 ** C) / pa
  const tr = T / T_0
  const frO = pa * (24 + (4.04e4 * h * (0.02 + h)) / (0.391 + h))
  const frN = pa * tr ** -0.5 * (9 + 280 * h * Math.exp(-4.17 * (tr ** (-1 / 3) - 1)))
  const f2 = f * f
  return (
    8.686 *
    f2 *
    (1.84e-11 / pa * Math.sqrt(tr) +
      tr ** -2.5 * ((0.01275 * Math.exp(-2239.1 / T)) / (frO + f2 / frO) + (0.1068 * Math.exp(-3352.0 / T)) / (frN + f2 / frN)))
  )
}

/** 방 계산 고정 조건: 20 °C · 50 %RH · 101.325 kPa */
export const ROOM_AIR = { tempC: 20, humidity: 50, pressure: P_R } as const

/** 세기 감쇠 계수 m(f) [1/m] (ROOM_AIR 조건). 잔향 4mV, 반사 경로 진폭 e^{−mR/2} 에 쓴다 */
export function airIntensityAttenuation(f: number): number {
  return isoAirAttenuationDb(f, ROOM_AIR.tempC, ROOM_AIR.humidity, ROOM_AIR.pressure) / DB_PER_NEPER_INTENSITY
}
