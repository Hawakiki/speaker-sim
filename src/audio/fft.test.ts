import { describe, expect, it } from 'vitest'
import { fft, fftConvolve, irfft, nextPow2, rfft } from './fft'

/** 결정적 의사 난수 (LCG) — 테스트 재현용 */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32 - 0.5
  }
}

describe('FFT', () => {
  it('정변환 → 역변환 왕복 (N = 4096, 무작위 복소): 오차 < 1e-12', () => {
    // 허용오차 근거: 배정밀도 ε ≈ 2.2e-16 × log2 N (12 단) × 상수 → 1e-14 수준, 여유 100 배
    const r = rng(1)
    const n = 4096
    const re = Float64Array.from({ length: n }, r)
    const im = Float64Array.from({ length: n }, r)
    const re0 = re.slice()
    const im0 = im.slice()
    fft(re, im)
    fft(re, im, true)
    for (let i = 0; i < n; i++) {
      expect(Math.abs(re[i] - re0[i])).toBeLessThan(1e-12)
      expect(Math.abs(im[i] - im0[i])).toBeLessThan(1e-12)
    }
  })

  it('해석 신호: 코사인 cos(2π·5n/N) → X[5] = X[N−5] = N/2, 나머지 0', () => {
    const n = 64
    const re = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / n))
    const im = new Float64Array(n)
    fft(re, im)
    for (let k = 0; k < n; k++) {
      const want = k === 5 || k === n - 5 ? n / 2 : 0
      expect(re[k]).toBeCloseTo(want, 10)
      expect(im[k]).toBeCloseTo(0, 10)
    }
  })

  it('해석 신호: 지수 감쇠 aⁿ 의 DFT = (1 − a^N)/(1 − a·e^{−j2πk/N})', () => {
    const n = 256
    const a = 0.97
    const x = Float64Array.from({ length: n }, (_, i) => a ** i)
    const s = rfft(x, n)
    for (const k of [0, 1, 7, 64, 128]) {
      const w = (-2 * Math.PI * k) / n
      // 분모 1 − a·e^{jw}
      const dr = 1 - a * Math.cos(w)
      const di = -a * Math.sin(w)
      const num = 1 - a ** n
      const d2 = dr * dr + di * di
      expect(s.re[k]).toBeCloseTo((num * dr) / d2, 9)
      expect(s.im[k]).toBeCloseTo((-num * di) / d2, 9)
    }
  })

  it('rfft → irfft 왕복 (실수 신호)', () => {
    const r = rng(7)
    const n = 1024
    const x = Float64Array.from({ length: n }, r)
    const s = rfft(x, n)
    const y = irfft(s.re, s.im, n)
    for (let i = 0; i < n; i++) expect(Math.abs(y[i] - x[i])).toBeLessThan(1e-13)
  })

  it('FFT 합성곱 = 직접 합성곱', () => {
    const r = rng(3)
    const x = Float64Array.from({ length: 300 }, r)
    const h = Float64Array.from({ length: 37 }, r)
    const y = fftConvolve(x, h)
    expect(y.length).toBe(336)
    for (const i of [0, 10, 36, 200, 335]) {
      let s = 0
      for (let j = 0; j < h.length; j++) if (i - j >= 0 && i - j < x.length) s += h[j] * x[i - j]
      expect(y[i]).toBeCloseTo(s, 12)
    }
    expect(nextPow2(336)).toBe(512)
  })

  it('2 의 거듭제곱이 아니면 거부', () => {
    expect(() => fft(new Float64Array(6), new Float64Array(6))).toThrow()
  })
})
