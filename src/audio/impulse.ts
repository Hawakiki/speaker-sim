/**
 * 주파수 응답 → 임펄스 응답 (실수 역 FFT), N 자동 선택.
 *   선형 격자 f_k = k·fs/N (k = 0..N/2) 에서 응답을 직접 계산해 역 FFT 한다 (로그 격자 보간 없음 → 위상 그대로).
 *   역 FFT 결과는 주기 N 의 원형 IR 이다: 진짜 IR 이 N 보다 길면 꼬리가 앞으로 겹친다 (원형 겹침, time aliasing).
 *   → 끝 1/8 구간의 에너지 비율을 보고, 기준보다 크면 N 을 두 배로 (짝수 칸은 이전 격자와 같아서 홀수 칸만 새로 계산).
 * 띠 제한: 나이퀴스트 근처 0.9·fN–fN 을 반 코사인으로 줄인다 (fs 가 44.1 kHz 면 19.8 kHz 부터, 가청 대역 밖).
 *   잘린 스펙트럼의 sinc 앞 울림을 짧게 해서 앞 지연 preDelay 안에 담는다 (모든 경로에 같은 지연 → A/B 시간 정렬).
 * 끝부분 창: 남은 에너지가 −70 dB 아래가 되는 곳 뒤에서 반 Hann 으로 0 까지.
 */
import { irfft } from './fft'

export interface ComplexSpectrum {
  readonly re: Float64Array
  readonly im: Float64Array
}

/** 새 격자 칸 주파수 → 복소 스펙트럼 목록 (첫째가 IR 용 주 응답, 나머지는 같은 격자로 같이 모을 부가 응답) */
export type SpectrumEval = (freqs: Float64Array) => readonly ComplexSpectrum[]

export interface AutoImpulseOptions {
  readonly fs: number
  /** 시작 N (기본 4096) */
  readonly minN?: number
  /** 최대 N (기본 2^17 = 48 kHz 에서 2.7 s) */
  readonly maxN?: number
  /** 앞 지연 [샘플] (기본 DEFAULT_PRE_DELAY) */
  readonly preDelay?: number
  /** 원형 겹침 허용: 끝 1/8 구간 에너지 / 전체 [dB] (기본 −70 = 끝부분 창 기준과 같음 → 겹친 꼬리는 창 아래) */
  readonly tailDb?: number
}

export interface AutoImpulse {
  /** 실제로 쓴 FFT 크기 */
  readonly n: number
  /** 격자 f_k = k·fs/N 의 부가 포함 원래 스펙트럼 (띠 제한·앞 지연 전) */
  readonly spectra: readonly ComplexSpectrum[]
  /** 다듬은 IR (끝부분 창 포함) */
  readonly ir: Float64Array
  /** 끝 1/8 구간 에너지 비율 [dB] (마지막 N 에서) */
  readonly tailDb: number
  /** 기준을 만족했는지 (false 면 maxN 에서 멈춤) */
  readonly converged: boolean
  readonly preDelay: number
}

/** 기본 앞 지연 [샘플]: 48 kHz 에서 2.7 ms. 띠 제한 앞 울림 (전이 폭 0.1·fN → ≈ 20 샘플) 의 몇 배 */
export const DEFAULT_PRE_DELAY = 128
/** 끝부분 창 기준: 남은 에너지 [배] (−70 dB) */
const TRIM_ENERGY = 1e-7
/** 띠 제한 시작 (나이퀴스트 비율) */
export const BAND_EDGE = 0.9

/** 띠 제한 이득 (0.9·fN 까지 1, 나이퀴스트에서 0) */
export function bandTaper(f: number, fs: number): number {
  const fn = fs / 2
  const a = BAND_EDGE * fn
  if (f <= a) return 1
  if (f >= fn) return 0
  return 0.5 * (1 + Math.cos((Math.PI * (f - a)) / (fn - a)))
}

/** 격자 칸 주파수 */
export function gridFreqs(n: number, fs: number): Float64Array {
  const f = new Float64Array(n / 2 + 1)
  for (let k = 0; k <= n / 2; k++) f[k] = (k * fs) / n
  return f
}

/** 이전 격자 (N) + 홀수 칸 (2N 격자의 k = 1, 3, …, N−1) → 2N 격자 */
function interleave(prev: Float64Array, odd: Float64Array): Float64Array {
  const out = new Float64Array(prev.length + odd.length)
  for (let k = 0; k < prev.length; k++) out[2 * k] = prev[k]
  for (let k = 0; k < odd.length; k++) out[2 * k + 1] = odd[k]
  return out
}

/** 스펙트럼 × 띠 제한 × e^{−jω·D/fs} → 원형 IR (길이 N) */
export function spectrumToIr(s: ComplexSpectrum, n: number, fs: number, preDelay: number): Float64Array {
  const h = n / 2
  const re = new Float64Array(h + 1)
  const im = new Float64Array(h + 1)
  for (let k = 0; k <= h; k++) {
    const t = bandTaper((k * fs) / n, fs)
    const ph = (-2 * Math.PI * k * preDelay) / n
    const c = Math.cos(ph) * t
    const sn = Math.sin(ph) * t
    re[k] = s.re[k] * c - s.im[k] * sn
    im[k] = s.re[k] * sn + s.im[k] * c
  }
  return irfft(re, im, n)
}

/** 끝 1/8 구간 에너지 / 전체 [dB] — 원형 겹침 지표 */
export function tailEnergyDb(h: Float64Array): number {
  const n = h.length
  let total = 0
  let tail = 0
  const from = n - (n >> 3)
  for (let i = 0; i < n; i++) {
    const e = h[i] * h[i]
    total += e
    if (i >= from) tail += e
  }
  return total > 0 ? 10 * Math.log10(Math.max(tail / total, 1e-30)) : -300
}

/**
 * 남은 에너지가 −70 dB 아래로 떨어지는 곳 + 여유 15 % 에서 자르고, 여유 구간을 반 Hann 으로 줄인다.
 * @param minLength 이보다 짧게 자르지 않음 (앞 지연 + 직접음)
 */
export function trimImpulse(h: Float64Array, minLength = 0): Float64Array {
  let total = 0
  for (const v of h) total += v * v
  if (total === 0) return h.slice(0, Math.max(1, minLength))
  let rest = 0
  let cut = h.length
  for (let i = h.length - 1; i >= 0; i--) {
    rest += h[i] * h[i]
    if (rest > TRIM_ENERGY * total) {
      cut = i + 1
      break
    }
  }
  cut = Math.max(cut, minLength)
  const len = Math.min(h.length, Math.ceil(cut * 1.15) + 32)
  const out = h.slice(0, len)
  const fade = len - cut
  for (let i = 0; i < fade; i++) out[cut + i] *= 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / (fade + 1)))
  return out
}

/** 응답 함수 → IR. 끝 1/8 에너지가 tailDb 아래가 될 때까지 N 을 두 배로 */
export function autoImpulse(evaluate: SpectrumEval, options: AutoImpulseOptions): AutoImpulse {
  const { fs } = options
  const maxN = options.maxN ?? 1 << 17
  const preDelay = options.preDelay ?? DEFAULT_PRE_DELAY
  const tailLimit = options.tailDb ?? -70
  let n = options.minN ?? 4096
  let spectra = evaluate(gridFreqs(n, fs)).map((s) => ({ re: s.re, im: s.im }))
  for (;;) {
    const h = spectrumToIr(spectra[0], n, fs, preDelay)
    const tail = tailEnergyDb(h)
    if (tail <= tailLimit || n >= maxN) {
      return { n, spectra, ir: trimImpulse(h, preDelay + 64), tailDb: tail, converged: tail <= tailLimit, preDelay }
    }
    // 2N 격자의 홀수 칸만 새로 계산
    const odd = new Float64Array(n / 2)
    for (let i = 0; i < n / 2; i++) odd[i] = ((2 * i + 1) * fs) / (2 * n)
    const add = evaluate(odd)
    spectra = spectra.map((s, j) => ({ re: interleave(s.re, add[j].re), im: interleave(s.im, add[j].im) }))
    n *= 2
  }
}
