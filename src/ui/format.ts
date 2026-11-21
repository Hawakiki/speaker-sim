/** 차트·표시용 숫자 유틸 (UI 전용, 물리와 무관). */

export const FREQ_TICKS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]

/** ISO 1/3 옥타브 중심 주파수 20 Hz ~ 20 kHz */
export const THIRD_OCTAVE = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500,
  3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
]

export function formatHz(f: number): string {
  if (f >= 1000) {
    const k = f / 1000
    return `${Number.isInteger(k) ? k : k.toFixed(k < 10 ? 2 : 1).replace(/\.?0+$/, '')}k`
  }
  return f < 100 ? String(Number(f.toFixed(1))) : String(Math.round(f))
}

/** 1, 2, 2.5, 5 × 10ⁿ 중 v 이상인 가장 작은 값 */
export function niceCeil(v: number): number {
  if (!(v > 0)) return 1
  const step = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= v * (1 - 1e-12)) return m * step
  return 10 * step
}

/** 축 상한용: niceCeil 보다 촘촘한 단계 (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10ⁿ) */
export function niceAxisMax(v: number): number {
  if (!(v > 0)) return 1
  const step = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * step >= v * (1 - 1e-12)) return m * step
  return 10 * step
}

/** [min, max] 를 대략 count 칸으로 나누는 깔끔한 눈금 */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min]
  const step = niceCeil((max - min) / count)
  const start = Math.ceil(min / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = start; v <= max + step * 1e-9; v += step) ticks.push(Number(v.toPrecision(12)))
  return ticks
}

/** 로그 간격 배열에서 f 에 가장 가까운 인덱스 (로그 거리 기준) */
export function nearestIndexLog(freqs: Float64Array, f: number): number {
  let lo = 0
  let hi = freqs.length - 1
  if (f <= freqs[lo]) return lo
  if (f >= freqs[hi]) return hi
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (freqs[mid] <= f) lo = mid
    else hi = mid
  }
  return Math.log(f / freqs[lo]) < Math.log(freqs[hi] / f) ? lo : hi
}

/** log(f) 선형 보간 */
export function interpLog(freqs: Float64Array, values: Float64Array, f: number): number {
  const n = freqs.length
  if (f <= freqs[0]) return values[0]
  if (f >= freqs[n - 1]) return values[n - 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (freqs[mid] <= f) lo = mid
    else hi = mid
  }
  const t = Math.log(f / freqs[lo]) / Math.log(freqs[hi] / freqs[lo])
  return values[lo] + t * (values[hi] - values[lo])
}

/** 눈금 라벨: 간격에 맞춘 소수 자릿수 */
export function formatTick(v: number, step: number): string {
  const decimals = Math.max(0, Math.min(3, -Math.floor(Math.log10(step) + 1e-9)))
  return v.toFixed(decimals)
}

/** 부호 붙인 dB (소수 6자리). 반올림해 0 이면 부호 없이 */
export function formatDbDelta(v: number): string {
  const s = Math.abs(v).toFixed(6)
  if (Number(s) === 0) return `${s} dB`
  return `${v > 0 ? '+' : '−'}${s} dB`
}
