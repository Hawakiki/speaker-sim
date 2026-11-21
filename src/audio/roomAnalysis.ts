/**
 * 실내 IR 분석 (검증·보고용): 대역 필터, Schroeder 역적분 감쇠 곡선, T20/T30, 1/3 옥타브 에너지.
 *   대역 필터: 위상 0 (FFT 영역) 버터워스 크기 |H|² = 1/(1 + ((f/f_c − f_c/f)/B)^{2n}), n = 3 (IEC 61260 류 6차 대역 통과),
 *     B = 2^{b/2} − 2^{−b/2} (b = 대역폭 [옥타브]) → 반전력점이 f_c·2^{±b/2}. 위상 0 이라 지연 없이 감쇠 곡선을 잰다.
 *   Schroeder (1965): 감쇠 곡선 EDC(t) = ∫_t^∞ h²(τ) dτ / ∫_0^∞ h² — 잡음 평균 없이 한 IR 로 앙상블 평균 감쇠와 같다.
 *   T20/T30 (ISO 3382-1): EDC 의 −5 ~ −25 / −5 ~ −35 dB 구간 최소 제곱 직선 기울기 s [dB/s] → T = −60/s.
 */
import { irfft, nextPow2, rfft } from './fft'

/** 위상 0 버터워스 대역 통과 (FFT 영역). bandwidth = 옥타브 단위 (1 = 옥타브, 1/3 = 1/3 옥타브) */
export function bandFilter(x: ArrayLike<number>, fs: number, fc: number, bandwidth = 1, order = 3): Float64Array {
  // 위상 0 필터는 앞뒤로 퍼짐 → 두 배 길이로 0 을 채워 원형 겹침을 피한다
  const n = nextPow2(2 * x.length)
  const s = rfft(x, n)
  const B = 2 ** (bandwidth / 2) - 2 ** (-bandwidth / 2)
  for (let k = 0; k <= n / 2; k++) {
    const f = (k * fs) / n
    const g = f > 0 ? 1 / Math.sqrt(1 + ((f / fc - fc / f) / B) ** (2 * order)) : 0
    s.re[k] *= g
    s.im[k] *= g
  }
  return irfft(s.re, s.im, n).slice(0, x.length)
}

/** Schroeder 역적분 감쇠 곡선 [dB] (0 dB 에서 시작) */
export function schroederCurve(h: ArrayLike<number>): Float64Array {
  const n = h.length
  const out = new Float64Array(n)
  let acc = 0
  for (let i = n - 1; i >= 0; i--) {
    acc += h[i] * h[i]
    out[i] = acc
  }
  const total = out[0]
  for (let i = 0; i < n; i++) out[i] = total > 0 ? 10 * Math.log10(Math.max(out[i] / total, 1e-30)) : -300
  return out
}

/**
 * 감쇠 곡선 [dB] 의 from ~ to dB 구간 (처음 내려간 곳부터) 최소 제곱 직선 → T60 = −60/기울기 [s].
 * 구간에 닿지 못하면 NaN.
 */
export function decayTime(edc: Float64Array, fs: number, from = -5, to = -35): number {
  let i0 = -1
  let i1 = -1
  for (let i = 0; i < edc.length; i++) {
    if (i0 < 0 && edc[i] <= from) i0 = i
    if (edc[i] <= to) {
      i1 = i
      break
    }
  }
  if (i0 < 0 || i1 <= i0 + 1) return NaN
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  const m = i1 - i0 + 1
  for (let i = i0; i <= i1; i++) {
    const t = i / fs
    sx += t
    sy += edc[i]
    sxx += t * t
    sxy += t * edc[i]
  }
  const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx)
  return slope < 0 ? -60 / slope : NaN
}

/** 대역 필터 → Schroeder → T20·T30 [s] */
export function bandDecayTimes(ir: ArrayLike<number>, fs: number, fc: number): { t20: number; t30: number } {
  const edc = schroederCurve(bandFilter(ir, fs, fc))
  return { t20: decayTime(edc, fs, -5, -25), t30: decayTime(edc, fs, -5, -35) }
}

/** 1/3 옥타브 중심 (기준 1 kHz, 2^{k/3}) — from ~ to [Hz] 사이 */
export function thirdOctaveCenters(from: number, to: number): number[] {
  const out: number[] = []
  for (let k = -30; k <= 15; k++) {
    const f = 1000 * 2 ** (k / 3)
    if (f >= from && f <= to) out.push(f)
  }
  return out
}

/**
 * IR 의 1/3 옥타브 평균 에너지 스펙트럼 |H(f)|² (대역 [f_c·2^{−1/6}, f_c·2^{1/6}) 안 DFT 칸의 산술 평균 = 선형 주파수 평균).
 * scale = 진폭 배율 (예: 구동 전압 → Pa), pad = 0 채움 배수 (저역 대역 안 칸 수를 늘림 — 같은 IR 의 DTFT 를 더 촘촘히)
 */
export function thirdOctaveEnergy(
  ir: ArrayLike<number>,
  fs: number,
  centers: readonly number[],
  scale = 1,
  pad = 1,
): number[] {
  const n = nextPow2(ir.length * pad)
  const s = rfft(ir, n)
  return centers.map((fc) => {
    const lo = fc * 2 ** (-1 / 6)
    const hi = fc * 2 ** (1 / 6)
    let e = 0
    let m = 0
    for (let k = Math.ceil((lo * n) / fs); k <= n / 2 && (k * fs) / n < hi; k++) {
      e += s.re[k] ** 2 + s.im[k] ** 2
      m++
    }
    return m > 0 ? (e / m) * scale * scale : 0
  })
}

/** 로그 격자 표본 (freqs, 에너지) 의 1/3 옥타브 선형 주파수 평균 (로그 격자는 칸 폭 ∝ f → f 가중) */
export function thirdOctaveFromSamples(freqs: ArrayLike<number>, energy: ArrayLike<number>, centers: readonly number[]): number[] {
  return centers.map((fc) => {
    const lo = fc * 2 ** (-1 / 6)
    const hi = fc * 2 ** (1 / 6)
    let e = 0
    let w = 0
    for (let i = 0; i < freqs.length; i++) {
      if (freqs[i] < lo || freqs[i] >= hi) continue
      e += energy[i] * freqs[i]
      w += freqs[i]
    }
    return w > 0 ? e / w : 0
  })
}
