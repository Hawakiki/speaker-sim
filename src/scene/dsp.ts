/**
 * 액티브 DSP 블록 전달함수 (아날로그 원형을 s = jω 에서 계산).
 * 실제 DSP 는 디지털 (쌍선형 변환 등) 이라 나이퀴스트 근처에서 워핑이 생기지만, 48 kHz 이상 샘플링이면
 * 가청 대역에서는 아날로그 원형과 거의 같다 → 샘플링 효과는 무시하는 근사.
 *
 *   highpass/lowpass: H_LP(s) = 1/D(s/ωc), H_HP(s) = H_LP(ωc/s). D 는 sim/crossover 의 정규화 분모
 *   peak/shelf: RBJ Audio EQ Cookbook 의 아날로그 원형 (A = 10^(dB/40))
 *   allpass: 2차 (s² − s/Q + 1)/(s² + s/Q + 1)
 */
import { Complex } from '../sim/complex'
import { normalizedDenominator } from '../sim/crossover'
import type { AmpChannel, DspBlock } from './types'

/** 계수 오름차순 다항식 Σ c_k·x^k 를 복소 x 에서 (호너) */
function polyAt(c: readonly number[], xr: number, xi: number): Complex {
  let re = 0
  let im = 0
  for (let k = c.length - 1; k >= 0; k--) {
    const r = re * xr - im * xi + c[k]
    im = re * xi + im * xr
    re = r
  }
  return new Complex(re, im)
}

/**
 * 로우패스 정규화 분모 D(s) (오름차순, ωc = 1).
 *   butterworth 1–4, linkwitz-riley 2·4, bessel 2: sim/crossover.normalizedDenominator 그대로
 *   linkwitz-riley 6·8: Butterworth(n/2)² (LR 정의 — crossover 는 패시브 래더라 4차까지만 지원)
 *   butterworth 5–8: 켤레 극점 쌍 Π (s² + 2 sin((2k−1)π/2n)·s + 1) × (홀수면 s + 1) — crossover 와 같은 식
 *   bessel 1: s + 1 (1차는 정렬과 무관)
 */
export function dspDenominator(alignment: 'butterworth' | 'linkwitz-riley' | 'bessel', order: number): number[] {
  if (order === 1 && alignment !== 'linkwitz-riley') return [1, 1]
  if (alignment === 'linkwitz-riley' && (order === 6 || order === 8)) {
    const b = dspDenominator('butterworth', order / 2)
    return polyMul(b, b)
  }
  if (alignment === 'butterworth' && Number.isInteger(order) && order > 4 && order <= 8) {
    let d = order % 2 === 1 ? [1, 1] : [1]
    for (let k = 1; k <= Math.floor(order / 2); k++) d = polyMul(d, [1, 2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * order)), 1])
    return d
  }
  return normalizedDenominator(alignment, order)
}

function polyMul(a: readonly number[], b: readonly number[]): number[] {
  const r = new Array<number>(a.length + b.length - 1).fill(0)
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) r[i + j] += a[i] * b[j]
  return r
}

/** 2차 유리함수 (n2 s² + n1 s + n0)/(d2 s² + d1 s + d0), s = jx (x = ω/ω0) */
function biquad(x: number, n2: number, n1: number, n0: number, d2: number, d1: number, d0: number): Complex {
  const num = new Complex(n0 - n2 * x * x, n1 * x)
  const den = new Complex(d0 - d2 * x * x, d1 * x)
  return num.div(den)
}

/** DSP 블록 하나의 전달함수 H(jω) (무차원). omega [rad/s] */
export function dspBlockResponse(b: DspBlock, omega: number): Complex {
  const x = omega / (2 * Math.PI * b.freq)
  switch (b.kind) {
    case 'lowpass': {
      // 1/D(jx)
      return new Complex(1).div(polyAt(dspDenominator(b.alignment, b.order), 0, x))
    }
    case 'highpass': {
      // D(1/s)·sⁿ = Σ d_k s^{n−k} → H = sⁿ / Σ d_k s^{n−k}  (ω → 0 에서도 나눗셈 안전)
      const d = dspDenominator(b.alignment, b.order)
      const n = d.length - 1
      const sn = polyAt([...new Array<number>(n).fill(0), 1], 0, x)
      return sn.div(polyAt([...d].reverse(), 0, x))
    }
    case 'peak': {
      // (s² + (A/Q)s + 1)/(s² + s/(A·Q) + 1): ω0 에서 A² = gainDb
      const A = 10 ** (b.gainDb / 40)
      return biquad(x, 1, A / b.q, 1, 1, 1 / (A * b.q), 1)
    }
    case 'lowshelf': {
      // A·(s² + (√A/Q)s + A)/(A s² + (√A/Q)s + 1): DC → A² (gainDb), ∞ → 1, ω0 → A (gainDb/2)
      const A = 10 ** (b.gainDb / 40)
      const k = Math.sqrt(A) / b.q
      return biquad(x, 1, k, A, A, k, 1).scale(A)
    }
    case 'highshelf': {
      // A·(A s² + (√A/Q)s + 1)/(s² + (√A/Q)s + A): DC → 1, ∞ → A², ω0 → A
      const A = 10 ** (b.gainDb / 40)
      const k = Math.sqrt(A) / b.q
      return biquad(x, A, k, 1, 1, k, A).scale(A)
    }
    case 'allpass':
      return biquad(x, 1, -1 / b.q, 1, 1, 1 / b.q, 1)
    case 'linkwitz': {
      // x = ω/ω₀: (s² + s/Q₀ + 1)/(s² + (r/Q_p)s + r²), r = f_p/f₀ → DC 1/r², ∞ 1
      const r = b.targetFreq / b.freq
      return biquad(x, 1, 1 / b.q, 1, 1, r / b.targetQ, r * r)
    }
  }
}

/** 링크위츠 변환의 저음 끝 게인 [dB] = 40·log₁₀(f₀/f_p) (목표가 낮을수록 +) */
export function linkwitzBoostDb(b: { readonly freq: number; readonly targetFreq: number }): number {
  return 40 * Math.log10(b.freq / b.targetFreq)
}

/** 블록 체인 ΠH_i(jω) */
export function dspChainResponse(blocks: readonly DspBlock[], omega: number): Complex {
  let h = new Complex(1)
  for (const b of blocks) h = h.mul(dspBlockResponse(b, omega))
  return h
}

/**
 * 채널 전달함수 (입력 전압 → 앰프 개방 출력 전압 비):
 *   T(jω) = ΠH_i · 10^(gainDb/20) · e^{−jωτ} · (invert ? −1 : 1)
 */
export function channelTransfer(ch: AmpChannel, omega: number): Complex {
  const g = 10 ** (ch.gainDb / 20) * (ch.invert ? -1 : 1)
  return dspChainResponse(ch.dsp, omega).mul(Complex.polar(g, -omega * ch.delay))
}
