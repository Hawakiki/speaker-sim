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

/** 1 인치 [mm] */
export const INCH_MM = 25.4

/** 길이 칸 (mm) 에서 받는 다른 단위 뒤붙이 → mm 배수. 인치: 6.5" · 6.5″ · 6.5in · 6.5inch · 6.5인치 */
const LENGTH_SUFFIX: readonly (readonly [RegExp, number])[] = [
  [/^(.*?)\s*(?:"|″|''|in|inch|inches|인치)$/i, INCH_MM],
  [/^(.*?)\s*(?:cm|센티)$/i, 10],
  [/^(.*?)\s*(?:mm|밀리)$/i, 1],
]

/**
 * 입력칸 글자 → 화면 단위 값. 화면 단위가 mm 이면 인치·cm 를 뒤에 붙여 적어도 mm 로 바꾼다
 * ("6.5\"" → 165.1). 그 밖의 단위는 parseNumber 와 같다. 실패하면 null.
 */
export function parseUnitInput(text: string, unit: Unit): number | null {
  if (unit.label === 'mm') {
    for (const [re, k] of LENGTH_SUFFIX) {
      const m = re.exec(text.trim())
      if (m) {
        const v = parseNumber(m[1])
        return v === null ? null : v * k
      }
    }
  }
  return parseNumber(text)
}

/** 길이 [m] → 인치 글자 ("5.12″") */
export function inchText(m: number, digits = 2): string {
  return `${formatNumber(m / (INCH_MM / 1000), digits)}″`
}

/** 시판 크기 표기 (인치). 콘·우퍼는 프레임 바깥 지름, 돔은 돔 몸통 지름으로 부른다 (트위터·미드 돔은 ≈ 코일 지름) */
export const NOMINAL_INCHES: Readonly<Record<'cone' | 'dome', readonly number[]>> = {
  cone: [2, 2.5, 3, 3.5, 4, 5, 5.25, 6.5, 8, 10, 12, 15, 18, 21],
  dome: [0.75, 1, 1.1, 1.5, 2, 3, 4, 5, 6.5, 8],
}

/** 돔 표기 기준 지름 [m]: 돔 몸통 (유효 지름 − 서라운드 폭) 과 코일 지름 중 큰 것 */
export function domeBasisDiameter(effectiveDiameter: number, surroundWidth: number, coilDiameter: number): number {
  return Math.max(coilDiameter, effectiveDiameter - surroundWidth)
}

/**
 * 시판 표기 등급: 기준 지름 (콘 = 프레임, 돔 = domeBasisDiameter) 을 인치로 바꿔 로그 거리가 가장 가까운 표기.
 * 예: 프레임 160 mm 콘 → 6.5, 코일 25.4 mm 돔 → 1, 몸통 148 mm 돔 우퍼 → 6.5.
 */
export function nominalInches(shape: 'cone' | 'dome', basisDiameter: number): number {
  const inch = basisDiameter / (INCH_MM / 1000)
  return NOMINAL_INCHES[shape].reduce((b, x) => (Math.abs(Math.log(x / inch)) < Math.abs(Math.log(b / inch)) ? x : b))
}
