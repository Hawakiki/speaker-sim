import { describe, expect, it } from 'vitest'
import { autoImpulse, bandTaper, DEFAULT_PRE_DELAY, type ComplexSpectrum } from './impulse'

const FS = 48000

/** 아날로그 2차 필터 응답 (s = jω): kind 'hp' = s²/D, 'lp' = ω0²/D, D = s² + (ω0/Q)s + ω0² */
function secondOrder(kind: 'hp' | 'lp', f0: number, q: number) {
  const w0 = 2 * Math.PI * f0
  return (freqs: Float64Array): ComplexSpectrum[] => {
    const re = new Float64Array(freqs.length)
    const im = new Float64Array(freqs.length)
    freqs.forEach((f, i) => {
      const w = 2 * Math.PI * f
      const dr = w0 * w0 - w * w
      const di = (w0 / q) * w
      const nr = kind === 'hp' ? -w * w : w0 * w0
      const d2 = dr * dr + di * di
      re[i] = (nr * dr) / d2
      im[i] = (-nr * di) / d2
    })
    return [{ re, im }]
  }
}

describe('응답 → IR (해석 필터)', () => {
  it('2차 하이패스 100 Hz Q 0.707: IR = δ − g(t)/fs, g = 해석 임펄스 응답 (δ 를 뺀 부분)', () => {
    // HP = 1 − (ω0/Q·s + ω0²)/D. 뒤 항의 임펄스 응답 (부족 감쇠):
    //   g(t) = e^{−αt}·[ (ω0/Q)·cos ωd t + ((ω0² − α·ω0/Q)/ωd)·sin ωd t ],  α = ω0/(2Q), ωd = ω0·√(1 − 1/(4Q²))
    const f0 = 100
    const q = Math.SQRT1_2
    const w0 = 2 * Math.PI * f0
    const a = w0 / (2 * q)
    const wd = w0 * Math.sqrt(1 - 1 / (4 * q * q))
    const g = (t: number) => Math.exp(-a * t) * ((w0 / q) * Math.cos(wd * t) + ((w0 * w0 - a * (w0 / q)) / wd) * Math.sin(wd * t))
    const r = autoImpulse(secondOrder('hp', f0, q), { fs: FS })
    const D = r.preDelay
    expect(D).toBe(DEFAULT_PRE_DELAY)
    expect(r.converged).toBe(true)
    // δ 자리: 띠 제한된 단위 임펄스 ≈ 1 − 띠 제한 손실 (0.9·fN 위 반 코사인 → 평균 이득 ≈ 0.95) − g(0)/fs
    const scale = g(0) / FS
    expect(r.ir[D]).toBeGreaterThan(0.9)
    // t ≥ 1 ms (48 샘플) 부터 해석해와 비교: 띠 제한 (전이 폭 2.4 kHz) 울림은 ≈ 1/Δf = 0.4 ms 시간 상수로 줄어든다.
    // 허용오차: δ 에 대한 띠 제한 울림 잔여 + g 의 고역 (fN 위) 잘림 → g(0)/fs 의 1 % (실측 ≈ 0.1 %)
    // 잘린 길이까지 (그 뒤는 −70 dB 아래라 0 으로 잘림)
    expect(r.ir.length).toBeGreaterThan(D + 600)
    let maxErr = 0
    for (let i = D + 48; i < Math.min(D + 4000, r.ir.length - 64); i++) {
      const want = -g((i - D) / FS) / FS
      maxErr = Math.max(maxErr, Math.abs(r.ir[i] - want))
    }
    expect(maxErr / scale).toBeLessThan(0.01)
  })

  it('2차 로우패스 200 Hz Q 2: IR = ω0²/ωd·e^{−αt}·sin ωd t / fs (임펄스 불변)', () => {
    const f0 = 200
    const q = 2
    const w0 = 2 * Math.PI * f0
    const a = w0 / (2 * q)
    const wd = w0 * Math.sqrt(1 - 1 / (4 * q * q))
    const h = (t: number) => ((w0 * w0) / wd) * Math.exp(-a * t) * Math.sin(wd * t)
    const r = autoImpulse(secondOrder('lp', f0, q), { fs: FS })
    let peak = 0
    let maxErr = 0
    for (let i = r.preDelay; i < Math.min(r.preDelay + 5000, r.ir.length - 64); i++) {
      const want = h((i - r.preDelay) / FS) / FS
      peak = Math.max(peak, Math.abs(want))
      maxErr = Math.max(maxErr, Math.abs(r.ir[i] - want))
    }
    // 차이의 근원: h(nT)/fs 의 스펙트럼은 H 의 겹침 합 ΣH(f − m·fs) 인데 우리 IR 은 |f| < fN 만 (띠 제한) 쓴다.
    // 빠진 부분 ≈ 2∫_{0.9fN}^∞ |H| df / fs ≈ 2·f0²/(0.9·fN)/fs = 7.7e-5, 피크 h/fs ≈ 0.02 → 0.4 %. 허용 0.6 %
    expect(maxErr / peak).toBeLessThan(6e-3)
  })

  it('원형 겹침 검사: 긴 울림 (30 Hz Q 10 로우패스) 이면 N 이 커지고, 짧으면 시작 N 그대로', () => {
    const short = autoImpulse(secondOrder('lp', 1000, 0.5), { fs: FS })
    const long = autoImpulse(secondOrder('lp', 30, 10), { fs: FS })
    expect(short.n).toBe(4096)
    // 감쇠 α = ω0/(2Q) = 9.42 /s. 끝 1/8 구간 [7N/8, N) 의 에너지 비 ≈ e^{−2α·7N/(8fs)}·(1 − e^{−2α·N/(8fs)}):
    //   N = 16384 → −27 dB, 32768 → −50 dB (기준 −70 dB 넘음), 65536 → −98 dB → N = 2^16
    const ratio = (n: number) => 10 * Math.log10(Math.exp((-2 * 9.42 * 7 * n) / (8 * FS)) * (1 - Math.exp((-2 * 9.42 * n) / (8 * FS))))
    expect(ratio(32768)).toBeGreaterThan(-70)
    expect(ratio(65536)).toBeLessThan(-70)
    expect(long.n).toBe(65536)
    expect(long.converged).toBe(true)
    expect(long.tailDb).toBeLessThanOrEqual(-70)
    // 같은 응답: 짝수 칸 재사용이 새로 계산한 값과 같음
    const direct = secondOrder('lp', 30, 10)(new Float64Array([(3 * FS) / long.n]))[0]
    expect(long.spectra[0].re[3]).toBeCloseTo(direct.re[0], 12)
    // 잘린 IR 은 N 보다 짧고 끝은 0 으로
    expect(long.ir.length).toBeLessThanOrEqual(long.n)
    expect(Math.abs(long.ir[long.ir.length - 1])).toBeLessThan(1e-9)
  })

  it('띠 제한: 0.9·fN 까지 1, 나이퀴스트 0', () => {
    expect(bandTaper(20000, 48000)).toBe(1)
    expect(bandTaper(21600, 48000)).toBe(1)
    expect(bandTaper(24000, 48000)).toBe(0)
    expect(bandTaper(22800, 48000)).toBeCloseTo(0.5, 10)
  })
})
