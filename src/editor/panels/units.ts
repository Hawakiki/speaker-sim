/** 인스펙터 단위 환산과 숫자 글자 처리 */

/** 표시 단위: 화면값 = SI 값 × factor */
export interface Unit {
  readonly label: string
  readonly factor: number
}

export const MM: Unit = { label: 'mm', factor: 1000 }
export const DEG: Unit = { label: '°', factor: 1 }
export const LITER: Unit = { label: 'L', factor: 1000 }
export const GRAM: Unit = { label: 'g', factor: 1000 }
export const CM2: Unit = { label: 'cm²', factor: 1e4 }
export const MM_PER_N: Unit = { label: 'mm/N', factor: 1000 }
export const KG_M3: Unit = { label: 'kg/m³', factor: 1 }
export const PERCENT: Unit = { label: '%', factor: 100 }
export const NONE: Unit = { label: '', factor: 1 }
export const METER: Unit = { label: 'm', factor: 1 }
export const VOLT: Unit = { label: 'V', factor: 1 }
export const WATT: Unit = { label: 'W', factor: 1 }
export const OHM: Unit = { label: 'Ω', factor: 1 }
export const HZ: Unit = { label: 'Hz', factor: 1 }
export const DB: Unit = { label: 'dB', factor: 1 }
export const MILLIHENRY: Unit = { label: 'mH', factor: 1000 }
export const MICROFARAD: Unit = { label: 'µF', factor: 1e6 }
export const MM2: Unit = { label: 'mm²', factor: 1e6 }
export const MS: Unit = { label: 'ms', factor: 1000 }
export const MICRON: Unit = { label: 'µm', factor: 1e6 }

/** 화면 표시용 숫자 (불필요한 0 제거) */
export function formatNumber(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return String(x)
  return String(Number(x.toFixed(digits)))
}

/** 입력 글자 → 숫자 (쉼표 소수점 허용). 실패하면 null */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.').replace('−', '-')
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null
  const v = Number(t)
  return Number.isFinite(v) ? v : null
}
