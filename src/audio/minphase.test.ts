import { describe, expect, it } from 'vitest'
import { minimumPhase } from './minphase'

/** 쌍선형 2차 로우패스 (영점 z = −1 두 개, 극 단위원 안 → 최소 위상) 의 복소 응답 */
function biquadLp(f0: number, q: number, fs: number, f: number) {
  const k = Math.tan((Math.PI * f0) / fs)
  const a0 = 1 + k / q + k * k
  const b0 = (k * k) / a0
  const b1 = 2 * b0
  const b2 = b0
  const a1 = (2 * (k * k - 1)) / a0
  const a2 = (1 - k / q + k * k) / a0
  const w = (2 * Math.PI * f) / fs
  const nr = b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w)
  const ni = -(b1 * Math.sin(w) + b2 * Math.sin(2 * w))
  const dr = 1 + a1 * Math.cos(w) + a2 * Math.cos(2 * w)
  const di = -(a1 * Math.sin(w) + a2 * Math.sin(2 * w))
  const d2 = dr * dr + di * di
  return { re: (nr * dr + ni * di) / d2, im: (ni * dr - nr * di) / d2 }
}

/** 1차 최소 위상 FIR h = [1, −a] (|a| < 1, 영점 z = a 단위원 안) */
function firstOrder(a: number, k: number, n: number) {
  const w = (2 * Math.PI * k) / n
  return { re: 1 - a * Math.cos(w), im: a * Math.sin(w) }
}

/** H(z) = (1 − 0.5z⁻¹)(1 − 0.3z⁻¹) / (1 − 2r·cos θ·z⁻¹ + r²z⁻²) 의 e^{jw} 값 */
function resonator(w: number, r: number, theta: number) {
  // z⁻¹ = e^{−jw}
  const c1 = Math.cos(w)
  const s1 = -Math.sin(w)
  const c2 = Math.cos(2 * w)
  const s2 = -Math.sin(2 * w)
  // 분자 1 − 0.8 z⁻¹ + 0.15 z⁻²
  const nr = 1 - 0.8 * c1 + 0.15 * c2
  const ni = -0.8 * s1 + 0.15 * s2
  const a1 = -2 * r * Math.cos(theta)
  const a2 = r * r
  const dr = 1 + a1 * c1 + a2 * c2
  const di = a1 * s1 + a2 * s2
  const d2 = dr * dr + di * di
  return { re: (nr * dr + ni * di) / d2, im: (ni * dr - nr * di) / d2 }
}

const wrap =(x: number) => Math.atan2(Math.sin(x), Math.cos(x))

describe('최소 위상 복원 (켑스트럼)', () => {
  it('1차 FIR [1, −0.8]: 크기만으로 위상 복원 (N = 1024)', () => {
    const n = 1024
    const mag = Float64Array.from({ length: n / 2 + 1 }, (_, k) => Math.hypot(firstOrder(0.8, k, n).re, firstOrder(0.8, k, n).im))
    const mp = minimumPhase(mag, n)
    let maxErr = 0
    for (let k = 0; k <= n / 2; k++) {
      const t = firstOrder(0.8, k, n)
      maxErr = Math.max(maxErr, Math.abs(wrap(Math.atan2(mp.im[k], mp.re[k]) - Math.atan2(t.im, t.re))))
      expect(Math.hypot(mp.re[k], mp.im[k])).toBeCloseTo(mag[k], 9)
    }
    // 켑스트럼 계수 c_n = −a^n/n → n = N/2 에서 0.8^512 ≈ 0 : 겹침 무시 가능, 오차는 반올림 수준
    expect(maxErr).toBeLessThan(1e-9)
  })

  it('공진 2차 IIR (극 r = 0.995 @ 100 Hz, 영점 0.5·0.3 안쪽, fs 48 kHz): 위상 오차 < 0.01° (N = 16384)', () => {
    // 극·영점이 모두 단위원 안 → 최소 위상. ln H 의 켑스트럼 계수 ∝ r^n/n → n = N/2 에서 0.995^8192 ≈ 1e-18 (겹침 없음)
    const fs = 48000
    const n = 16384
    const resp = Array.from({ length: n / 2 + 1 }, (_, k) => resonator((2 * Math.PI * k) / n, 0.995, (2 * Math.PI * 100) / fs))
    const mag = Float64Array.from(resp, (r) => Math.hypot(r.re, r.im))
    const mp = minimumPhase(mag, n)
    let maxErr = 0
    for (let k = 0; k <= n / 2; k++) {
      const want = Math.atan2(resp[k].im, resp[k].re)
      maxErr = Math.max(maxErr, Math.abs(wrap(Math.atan2(mp.im[k], mp.re[k]) - want)))
    }
    expect((maxErr * 180) / Math.PI).toBeLessThan(0.01)
  })

  it('쌍선형 2차 로우패스 (영점 z = −1 단위원 위, 경계 경우): 20 kHz 까지 위상 오차 < 5°', () => {
    // 허용오차 근거: z = −1 이중 영점은 단위원 위 → ln|H| 가 나이퀴스트에서 발산, −160 dB 바닥으로 자르면 켑스트럼이
    // 1/n 로만 줄어 겹침이 남는다 (실측 ≈ 4°). 실제 계기 필터는 띠 끝을 자르지 않으므로 이 경우가 상한
    const fs = 48000
    const n = 16384
    const resp = Array.from({ length: n / 2 + 1 }, (_, k) => biquadLp(100, Math.SQRT1_2, fs, (k * fs) / n))
    const mag = Float64Array.from(resp, (r) => Math.hypot(r.re, r.im))
    const mp = minimumPhase(mag, n)
    let maxErr = 0
    for (let k = 1; (k * fs) / n <= 20000; k++) {
      const want = Math.atan2(resp[k].im, resp[k].re)
      maxErr = Math.max(maxErr, Math.abs(wrap(Math.atan2(mp.im[k], mp.re[k]) - want)))
    }
    expect((maxErr * 180) / Math.PI).toBeLessThan(5)
  })
})
