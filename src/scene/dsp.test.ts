import { describe, expect, it } from 'vitest'
import { Complex } from '../sim/complex'
import { logFrequencies } from '../sim/sweep'
import { channelTransfer, dspBlockResponse, dspChainResponse, dspDenominator } from './dsp'
import type { AmpChannel, DspBlock } from './types'

const W = (f: number) => 2 * Math.PI * f
const dB = (z: Complex) => 20 * Math.log10(z.abs())
const F = logFrequencies(10, 20000, 24)
const CH: AmpChannel = { id: 'c', name: 'c', node: 'n', dsp: [], gainDb: 0, delay: 0, invert: false }

describe('DSP 필터 블록 (아날로그 원형)', () => {
  it('Butterworth n: |H|² = 1/(1 + x^{2n}) (LP), x^{2n}/(1 + x^{2n}) (HP) — 1–8차, 1e-9', () => {
    for (let n = 1; n <= 8; n++) {
      for (const f of [100, 700, 1000, 1500, 9000]) {
        const x = f / 1000
        const lp = dspBlockResponse({ kind: 'lowpass', alignment: 'butterworth', order: n, freq: 1000 }, W(f)).abs()
        const hp = dspBlockResponse({ kind: 'highpass', alignment: 'butterworth', order: n, freq: 1000 }, W(f)).abs()
        expect(lp ** 2 * (1 + x ** (2 * n))).toBeCloseTo(1, 9)
        expect((hp ** 2 * (1 + x ** (2 * n))) / x ** (2 * n)).toBeCloseTo(1, 9)
      }
    }
  })

  it('Linkwitz-Riley 2/4/6/8: fc 에서 −6.02 dB, LP + HP 합의 크기 = 1 (LR4·LR8 은 같은 극성, ±1e-9)', () => {
    // LR2n = BW n²: LP + (−1)^n·HP = 전역 통과 (Linkwitz 1976). LR4·LR8 은 같은 극성, LR2·LR6 은 반전 합.
    for (const n of [2, 4, 6, 8]) {
      const lp: DspBlock = { kind: 'lowpass', alignment: 'linkwitz-riley', order: n, freq: 500 }
      const hp: DspBlock = { kind: 'highpass', alignment: 'linkwitz-riley', order: n, freq: 500 }
      expect(dB(dspBlockResponse(lp, W(500)))).toBeCloseTo(-6.0206, 3)
      const sign = (n / 2) % 2 === 0 ? 1 : -1
      for (const f of F) {
        const s = dspBlockResponse(lp, W(f)).add(dspBlockResponse(hp, W(f)).scale(sign))
        expect(Math.abs(s.abs() - 1)).toBeLessThan(1e-9)
      }
    }
  })

  it('분모는 sim/crossover 와 같음 (BW2 = s² + √2 s + 1), Bessel 2 위상 (ω0 에서 −90°)', () => {
    const d = dspDenominator('butterworth', 2)
    expect(d[1]).toBeCloseTo(Math.SQRT2, 12)
    const h = dspBlockResponse({ kind: 'lowpass', alignment: 'bessel', order: 2, freq: 1000 }, W(1000))
    expect((h.arg() * 180) / Math.PI).toBeCloseTo(-90, 9)
  })

  it('peak EQ: 중심 이득 = gainDb, 멀리서 0 dB, 대칭 (부스트·컷 역수)', () => {
    for (const g of [-9, -3, 3, 6, 12]) {
      const b: DspBlock = { kind: 'peak', freq: 200, gainDb: g, q: 2 }
      expect(dB(dspBlockResponse(b, W(200)))).toBeCloseTo(g, 9)
      expect(Math.abs(dB(dspBlockResponse(b, W(2)))) + Math.abs(dB(dspBlockResponse(b, W(20000))))).toBeLessThan(0.01)
      // RBJ 원형: H(g)·H(−g) = 1 (모든 주파수)
      const inv: DspBlock = { ...b, gainDb: -g }
      for (const f of [50, 150, 200, 260, 900]) {
        const p = dspBlockResponse(b, W(f)).mul(dspBlockResponse(inv, W(f)))
        expect(p.re).toBeCloseTo(1, 12)
        expect(p.im).toBeCloseTo(0, 12)
      }
    }
  })

  it('shelf: 극한값 (DC·∞) = gainDb / 0 dB, 기준 주파수에서 정확히 gainDb/2', () => {
    // 저주파 극한 오차 ~ (f/f0)²: f0 = 1 kHz, 1 Hz·1 MHz 에서 1e-5 dB 수준 → 1e-3 dB 로 비교
    for (const g of [-6, 4.5, 10]) {
      const lo: DspBlock = { kind: 'lowshelf', freq: 1000, gainDb: g, q: Math.SQRT1_2 }
      const hi: DspBlock = { kind: 'highshelf', freq: 1000, gainDb: g, q: Math.SQRT1_2 }
      expect(dB(dspBlockResponse(lo, W(1)))).toBeCloseTo(g, 3)
      expect(dB(dspBlockResponse(lo, W(1e6)))).toBeCloseTo(0, 3)
      expect(dB(dspBlockResponse(hi, W(1)))).toBeCloseTo(0, 3)
      expect(dB(dspBlockResponse(hi, W(1e6)))).toBeCloseTo(g, 3)
      expect(dB(dspBlockResponse(lo, W(1000)))).toBeCloseTo(g / 2, 9)
      expect(dB(dspBlockResponse(hi, W(1000)))).toBeCloseTo(g / 2, 9)
    }
  })

  it('allpass 2차: |H| = 1, ω0 에서 위상 −180°, 위상 단조 감소', () => {
    const b: DspBlock = { kind: 'allpass', freq: 300, q: 0.7 }
    let prev = 0
    let unwrapped = 0
    for (const f of F) {
      const h = dspBlockResponse(b, W(f))
      expect(h.abs()).toBeCloseTo(1, 12)
      let d = h.arg() - prev
      if (d > Math.PI) d -= 2 * Math.PI
      if (d < -Math.PI) d += 2 * Math.PI
      unwrapped += d
      prev = h.arg()
      expect(d).toBeLessThanOrEqual(1e-12)
    }
    expect(Math.abs(dspBlockResponse(b, W(300)).arg())).toBeCloseTo(Math.PI, 9)
    expect(unwrapped).toBeCloseTo(-2 * Math.PI, 0)
  })
})

describe('채널 전달함수', () => {
  it('지연 τ → 위상 −ωτ, 크기 1', () => {
    const tau = 0.37e-3
    for (const f of [20, 500, 3000]) {
      const t = channelTransfer({ ...CH, delay: tau }, W(f))
      expect(t.abs()).toBeCloseTo(1, 12)
      const ref = Complex.polar(1, -W(f) * tau)
      expect(t.sub(ref).abs()).toBeLessThan(1e-12)
    }
  })

  it('게인 dB·극성 반전: T = −10^(g/20)·ΠH', () => {
    const dsp: DspBlock[] = [
      { kind: 'highpass', alignment: 'linkwitz-riley', order: 4, freq: 80 },
      { kind: 'peak', freq: 1000, gainDb: -3, q: 1 },
    ]
    for (const f of [40, 1000, 8000]) {
      const t = channelTransfer({ ...CH, dsp, gainDb: -4, invert: true }, W(f))
      const ref = dspChainResponse(dsp, W(f)).scale(-(10 ** (-4 / 20)))
      expect(t.sub(ref).abs()).toBeLessThan(1e-12)
    }
  })
})
