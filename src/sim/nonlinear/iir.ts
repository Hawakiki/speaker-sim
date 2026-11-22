/**
 * 아날로그 원형 → 디지털 2차 구간 (쌍선형 변환 + 기준 주파수 사전 워핑).
 * 정규화 변수 s' = s/ω₀ 의 구간 (n₂s'² + n₁s' + n₀)/(d₂s'² + d₁s' + d₀) 에 s' = c·(1 − z⁻¹)/(1 + z⁻¹),
 * c = 1/tan(ω₀T/2) 를 넣는다 → ω₀ 에서 아날로그 값과 정확히 같다 (사전 워핑). 1차 구간 (n₂ = d₂ = 0) 은
 * (1 + z⁻¹) 하나만 곱해 z = −1 극·영점 상쇄 (나이퀴스트에 남는 한계 안정 모드) 를 피한다.
 * ω₀ 가 나이퀴스트 가까이면 0.45·fs 로 자른다 (그 차이는 선형이라 보정 필터가 맡음).
 * 실행은 전치 직접형 II (구간마다 상태 2개, 할당 없음).
 */
import { Complex } from '../complex'

/** 디지털 2차 구간 계수 (a₀ = 1): y = b₀x + b₁x₋₁ + b₂x₋₂ − a₁y₋₁ − a₂y₋₂ */
export interface Biquad {
  readonly b0: number
  readonly b1: number
  readonly b2: number
  readonly a1: number
  readonly a2: number
}

/** 정규화 아날로그 구간 [x₀, x₁, x₂] 오름차순 (s'^k 계수) */
export type AnalogSection = readonly [number, number, number]

/** 사전 워핑 상한 (fs 비) */
export const PREWARP_LIMIT = 0.45

/** 아날로그 구간 → 디지털 (ω₀ = 정규화 기준 각주파수 [rad/s]) */
export function bilinearSection(num: AnalogSection, den: AnalogSection, w0: number, fs: number): Biquad {
  const f0 = Math.min(w0 / (2 * Math.PI), PREWARP_LIMIT * fs)
  const c = 1 / Math.tan((Math.PI * f0) / fs)
  const [n0, n1, n2] = num
  const [d0, d1, d2] = den
  if (n2 === 0 && d2 === 0) {
    // 1차: (1 + z⁻¹) 만 곱함
    const a0 = d1 * c + d0
    return { b0: (n1 * c + n0) / a0, b1: (-n1 * c + n0) / a0, b2: 0, a1: (-d1 * c + d0) / a0, a2: 0 }
  }
  const c2 = c * c
  const a0 = d2 * c2 + d1 * c + d0
  return {
    b0: (n2 * c2 + n1 * c + n0) / a0,
    b1: (2 * n0 - 2 * n2 * c2) / a0,
    b2: (n2 * c2 - n1 * c + n0) / a0,
    a1: (2 * d0 - 2 * d2 * c2) / a0,
    a2: (d2 * c2 - d1 * c + d0) / a0,
  }
}

/** 디지털 구간의 주파수 응답 H(e^{jωT}) */
export function biquadResponse(q: Biquad, omega: number, fs: number): Complex {
  const t = omega / fs
  const c1 = Math.cos(t)
  const s1 = -Math.sin(t)
  const c2 = Math.cos(2 * t)
  const s2 = -Math.sin(2 * t)
  const num = new Complex(q.b0 + q.b1 * c1 + q.b2 * c2, q.b1 * s1 + q.b2 * s2)
  const den = new Complex(1 + q.a1 * c1 + q.a2 * c2, q.a1 * s1 + q.a2 * s2)
  return num.div(den)
}

/** 정렬별 로우패스 정규화 분모를 1·2차 인수로 (ωc = 1). 곱하면 scene/dsp.dspDenominator 와 같다 (테스트) */
export function lowpassFactors(alignment: 'butterworth' | 'linkwitz-riley' | 'bessel', order: number): AnalogSection[] {
  if (!(Number.isInteger(order) && order >= 1 && order <= 8)) throw new Error(`필터 차수 1–8: ${order}`)
  if (order === 1 && alignment !== 'linkwitz-riley') return [[1, 1, 0]]
  if (alignment === 'linkwitz-riley') {
    if (order % 2 !== 0) throw new Error('linkwitz-riley 는 짝수 차수')
    const b = lowpassFactors('butterworth', order / 2)
    return [...b, ...b]
  }
  if (alignment === 'bessel') {
    if (order !== 2) throw new Error('bessel 은 1·2차만')
    return [[1, Math.sqrt(3), 1]]
  }
  const out: AnalogSection[] = []
  if (order % 2 === 1) out.push([1, 1, 0])
  for (let k = 1; k <= Math.floor(order / 2); k++) out.push([1, 2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * order)), 1])
  return out
}

/** 구간 사슬 (상태 포함) — 실행용 */
export class SosChain {
  readonly sections: readonly Biquad[]
  readonly gain: number
  private readonly s1: Float64Array
  private readonly s2: Float64Array

  constructor(sections: readonly Biquad[], gain = 1) {
    this.sections = sections
    this.gain = gain
    this.s1 = new Float64Array(sections.length)
    this.s2 = new Float64Array(sections.length)
  }

  reset(): void {
    this.s1.fill(0)
    this.s2.fill(0)
  }

  /** 상태 복사 [s1…, s2…] (미리 계산 재생의 되감기) */
  saveState(): Float64Array {
    const s = new Float64Array(2 * this.s1.length)
    s.set(this.s1)
    s.set(this.s2, this.s1.length)
    return s
  }

  loadState(s: Float64Array): void {
    this.s1.set(s.subarray(0, this.s1.length))
    this.s2.set(s.subarray(this.s1.length))
  }

  /** 한 샘플 (전치 직접형 II) */
  tick(x: number): number {
    let v = x * this.gain
    const ss = this.sections
    for (let i = 0; i < ss.length; i++) {
      const q = ss[i]
      const y = q.b0 * v + this.s1[i]
      this.s1[i] = q.b1 * v - q.a1 * y + this.s2[i]
      this.s2[i] = q.b2 * v - q.a2 * y
      v = y
    }
    return v
  }

  /** 주파수 응답 (게인 포함) */
  response(omega: number, fs: number): Complex {
    let h = new Complex(this.gain)
    for (const q of this.sections) h = h.mul(biquadResponse(q, omega, fs))
    return h
  }
}
