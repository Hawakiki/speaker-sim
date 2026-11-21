/**
 * 음량 측정 (ITU-R BS.1770-4) 과 음량 맞춤.
 *   K 가중 = 고역 선반 (+4 dB, 머리 영향) → 저역 차단 (RLB, 38 Hz). 음량 L = −0.691 + 10·log10(Σ_ch 평균 제곱)  [LKFS]
 *   (L/R 채널 가중 G = 1. 게이팅은 이번 범위 밖 — 대표 구간 전체 평균 제곱)
 * 음량 맞춤은 스펙트럼으로 한다: 정상 신호 x 를 필터 H 에 통과시킨 평균 제곱 = Σ_k P_x[k]·|H(f_k)|² (파서벌, Welch 평균).
 *   → 음원의 K 가중 파워 스펙트럼을 한 번만 구해 두면, 설계가 바뀌어 IR 이 새로 와도 합 한 번으로 이득이 나온다.
 *   시간 영역 (합성곱 + K 필터 + 평균 제곱) 과 같은지는 테스트가 확인한다.
 */
import { fft, nextPow2 } from './fft'

/** BS.1770 음량 상수: 997 Hz 사인 0 dBFS (평균 제곱 0.5) 가 −3.01 LKFS 가 되도록 K 필터 1 kHz 이득을 상쇄 */
export const LOUDNESS_OFFSET_DB = -0.691

/** 2차 IIR 계수 (a0 = 1 정규화): y = b0 x + b1 x1 + b2 x2 − a1 y1 − a2 y2 */
export interface Biquad {
  readonly b0: number
  readonly b1: number
  readonly b2: number
  readonly a1: number
  readonly a2: number
}

// 출처: music-player/src/lib/player/loudness.ts (getShelf, getHighpass) — BS.1770 48 kHz 계수를 임의 fs 로 다시 만든
// 쌍선형 설계 (상수는 48 kHz 표준 계수를 재현하는 아날로그 원형 값)
/** K 가중 1단: 고역 선반 (≈ +4 dB, 1.68 kHz) */
export function kShelf(fs: number): Biquad {
  const gainDb = 3.999843853973347
  const q = 0.7071752369554196
  const k = Math.tan((Math.PI * 1681.974450955533) / fs)
  const high = 10 ** (gainDb / 20)
  const band = high ** 0.4996667741545416
  const a0 = 1 + k / q + k * k
  return {
    b0: (high + (band * k) / q + k * k) / a0,
    b1: (2 * (k * k - high)) / a0,
    b2: (high - (band * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  }
}

/** K 가중 2단: 저역 차단 RLB (38 Hz) */
export function kHighpass(fs: number): Biquad {
  const q = 0.5003270373238773
  const k = Math.tan((Math.PI * 38.13547087602444) / fs)
  const a0 = 1 + k / q + k * k
  return { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 }
}

/** 2차 IIR 를 신호에 적용 (새 배열) */
export function applyBiquad(x: ArrayLike<number>, c: Biquad): Float64Array {
  const y = new Float64Array(x.length)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2
    x2 = x1
    x1 = x[i]
    y2 = y1
    y1 = v
    y[i] = v
  }
  return y
}

/** 2차 IIR 의 |H(e^{jω})|², ω = 2πf/fs */
export function biquadPower(c: Biquad, f: number, fs: number): number {
  const w = (2 * Math.PI * f) / fs
  const c1 = Math.cos(w)
  const s1 = Math.sin(w)
  const c2 = Math.cos(2 * w)
  const s2 = Math.sin(2 * w)
  const nr = c.b0 + c.b1 * c1 + c.b2 * c2
  const ni = -(c.b1 * s1 + c.b2 * s2)
  const dr = 1 + c.a1 * c1 + c.a2 * c2
  const di = -(c.a1 * s1 + c.a2 * s2)
  return (nr * nr + ni * ni) / (dr * dr + di * di)
}

/** K 가중 |K(f)|² */
export function kWeightPower(f: number, fs: number): number {
  return biquadPower(kShelf(fs), f, fs) * biquadPower(kHighpass(fs), f, fs)
}

/** 채널별 K 가중 평균 제곱의 합 Σ_ch mean(K{x_ch}²) (BS.1770 의 z_i·G_i 합, G = 1) */
export function kWeightedMeanSquare(channels: readonly ArrayLike<number>[], fs: number): number {
  const shelf = kShelf(fs)
  const hp = kHighpass(fs)
  let sum = 0
  for (const x of channels) {
    if (x.length === 0) continue
    const y = applyBiquad(applyBiquad(x, shelf), hp)
    let s = 0
    for (const v of y) s += v * v
    sum += s / y.length
  }
  return sum
}

/** 평균 제곱 → 음량 [LKFS] */
export const lkfs = (meanSquare: number): number => LOUDNESS_OFFSET_DB + 10 * Math.log10(meanSquare)

/** Welch 파워 스펙트럼 칸 수 기본 (48 kHz 에서 5.9 Hz 간격) */
export const PSD_SIZE = 8192

/**
 * Welch 파워 스펙트럼 (Hann 창, 50 % 겹침, 채널 합). 한쪽 (k = 0..M/2) 이고 Σ_k P[k] = 평균 제곱 (채널 합).
 *   P[k] = c_k·E|X_k|² / (M·Σw²),  c_k = 1 (직류·나이퀴스트), 2 (그 밖)
 *   백색 잡음 분산 σ² 이면 E|X_k|² = σ²·Σw² → Σ_k P[k] = σ²  (정규화 근거)
 */
export function welchPsd(channels: readonly ArrayLike<number>[], m = PSD_SIZE): Float64Array {
  const h = m / 2
  const win = new Float64Array(m)
  let w2 = 0
  for (let i = 0; i < m; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / m)
    w2 += win[i] * win[i]
  }
  const out = new Float64Array(h + 1)
  const re = new Float64Array(m)
  const im = new Float64Array(m)
  for (const x of channels) {
    if (x.length === 0) continue
    let segs = 0
    const acc = new Float64Array(h + 1)
    // 신호가 M 보다 짧으면 0 을 채운 한 구간 (평균 제곱은 실제 길이로 다시 맞춤)
    const hop = m / 2
    const last = Math.max(0, x.length - m)
    for (let s = 0; s <= last; s += hop) {
      re.fill(0)
      im.fill(0)
      const end = Math.min(m, x.length - s)
      for (let i = 0; i < end; i++) re[i] = x[s + i] * win[i]
      fft(re, im)
      for (let k = 0; k <= h; k++) acc[k] += re[k] * re[k] + im[k] * im[k]
      segs++
    }
    const scale = x.length < m ? m / x.length : 1
    for (let k = 0; k <= h; k++) out[k] += ((k === 0 || k === h ? 1 : 2) * acc[k] * scale) / (segs * m * w2)
  }
  return out
}

/** 핑크 잡음 (1/f, 20 Hz–20 kHz) 의 파워 스펙트럼, Σ = rms² — 음원이 없을 때 계기 기준 */
export function pinkNoisePsd(fs: number, m = PSD_SIZE, rms = 0.1): Float64Array {
  const out = new Float64Array(m / 2 + 1)
  let sum = 0
  for (let k = 1; k <= m / 2; k++) {
    const f = (k * fs) / m
    if (f < 20 || f > 20000) continue
    out[k] = 1 / f
    sum += out[k]
  }
  for (let k = 0; k <= m / 2; k++) out[k] *= (rms * rms) / sum
  return out
}

/**
 * IR → Welch 격자 (k·fs/M) 의 |H|². IR 이 M 보다 길면 P = 2^⌈log2 len⌉ 칸으로 변환하고 Welch 칸 하나 폭
 * [k − ½, k + ½)·fs/M 안의 P/M 개 고운 칸을 산술 평균한다.
 *   근거: 정상 신호의 출력 평균 제곱 = ∫ S_x(f)·|H(f)|² df 이고 Welch 추정 P[k] 는 칸 폭만큼 고르게 편 S_x 다 →
 *   칸마다 필요한 값은 |H|² 의 칸 평균. 한 점 표본은 실내 IR (모드 봉우리 폭 ≈ 1 Hz ≪ 칸 폭 5.9 Hz) 에서 크게 흔들린다.
 *   IR 이 M 이하면 (P = M) 그대로 한 점 = 정확한 값.
 */
export function powerOnGrid(ir: ArrayLike<number>, m = PSD_SIZE): Float64Array {
  const p = Math.max(m, nextPow2(ir.length))
  const re = new Float64Array(p)
  const im = new Float64Array(p)
  for (let i = 0; i < ir.length; i++) re[i] = ir[i]
  fft(re, im)
  const step = p / m
  const half = step >> 1
  const out = new Float64Array(m / 2 + 1)
  for (let k = 0; k <= m / 2; k++) {
    const c = k * step
    let s = 0
    let n = 0
    // 칸 [c − half, c + half): 음수 주파수 쪽은 에르미트 대칭 (|X(−f)| = |X(f)|) 이라 |j| 로 접는다
    for (let j = c - half; j < c - half + step; j++) {
      const q = Math.min(Math.abs(j), p - Math.abs(j))
      s += re[q] * re[q] + im[q] * im[q]
      n++
    }
    out[k] = s / n
  }
  return out
}

/** Σ_k P[k]·|H_k|² (가중 없음) = 필터를 거친 평균 제곱 */
export function filteredMeanSquare(psd: Float64Array, power: Float64Array): number {
  let s = 0
  for (let k = 0; k < psd.length; k++) s += psd[k] * power[k]
  return s
}

/** K 가중 버전: Σ_k P[k]·|K_k|²·|H_k|² */
export function filteredKMeanSquare(psd: Float64Array, power: Float64Array, fs: number): number {
  const m = (psd.length - 1) * 2
  const shelf = kShelf(fs)
  const hp = kHighpass(fs)
  let s = 0
  for (let k = 0; k < psd.length; k++) {
    const f = (k * fs) / m
    s += psd[k] * power[k] * biquadPower(shelf, f, fs) * biquadPower(hp, f, fs)
  }
  return s
}

/**
 * 음량 맞춤 이득 (진폭 배수): 경로 i 의 K 가중 평균 제곱이 기준 경로와 같아지게 g_i = √(ms_ref / ms_i).
 * 소리가 없는 경로 (ms = 0) 는 1.
 */
export function loudnessMatchGains(psd: Float64Array, powers: readonly Float64Array[], fs: number, refIndex = 0): number[] {
  const ms = powers.map((p) => filteredKMeanSquare(psd, p, fs))
  const ref = ms[refIndex]
  return ms.map((v) => (v > 0 && ref > 0 ? Math.sqrt(ref / v) : 1))
}
