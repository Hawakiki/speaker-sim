import { describe, expect, it } from 'vitest'
import { fftConvolve } from './fft'
import { autoImpulse, type ComplexSpectrum } from './impulse'
import {
  filteredKMeanSquare,
  filteredMeanSquare,
  kWeightedMeanSquare,
  kWeightPower,
  lkfs,
  loudnessMatchGains,
  pinkNoisePsd,
  powerOnGrid,
  welchPsd,
} from './loudness'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32 - 0.5
  }
}

/** 백색 잡음을 1차 IIR 로 저역 쪽으로 기울인 신호 (음악 비슷한 스펙트럼 기울기) */
function tiltedNoise(len: number, seed: number) {
  const r = rng(seed)
  const x = new Float64Array(len)
  let y = 0
  for (let i = 0; i < len; i++) {
    y = 0.95 * y + r()
    x[i] = 0.1 * y
  }
  return x
}

/** 1 kHz 공진 피크 (2차 대역 통과 + 직접음) 를 가진 IR — 음량 맞춤 시험용 */
function peakyIr(fs: number) {
  const w0 = 2 * Math.PI * 1000
  const q = 3
  const ev = (freqs: Float64Array): ComplexSpectrum[] => {
    const re = new Float64Array(freqs.length)
    const im = new Float64Array(freqs.length)
    freqs.forEach((f, i) => {
      // 1 + 2·(ω0/Q)s/D
      const w = 2 * Math.PI * f
      const dr = w0 * w0 - w * w
      const di = (w0 / q) * w
      const d2 = dr * dr + di * di
      // (jω·ω0/Q)/D = (j·b)(dr − j·di)/d2 = (b·di + j·b·dr)/d2
      const b = (w0 / q) * w
      re[i] = 1 + (2 * b * di) / d2
      im[i] = (2 * b * dr) / d2
    })
    return [{ re, im }]
  }
  return autoImpulse(ev, { fs }).ir
}

describe('K 가중 음량 (BS.1770)', () => {
  it.each([48000, 44100])('997 Hz 사인 0 dBFS (한 채널) = −3.01 LKFS (fs %i)', (fs) => {
    // BS.1770-4 2.1 절: "997 Hz 0 dBFS 사인을 한 채널에 넣으면 −3.01 LKFS". K 필터 1 kHz 이득 +0.691 dB 를 상수가 상쇄
    const n = fs * 4
    const x = Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 997 * i) / fs))
    // 앞 0.5 s 는 필터 과도 응답 (38 Hz 차단 τ ≈ 6 ms 이라 충분)
    const ms = kWeightedMeanSquare([x.subarray(fs / 2)], fs)
    // 허용오차 0.01 dB: 표준이 소수 둘째 자리까지 적은 값, 사인 정수 주기 아님에 따른 평균 오차 ≪ 0.001 dB
    expect(lkfs(ms)).toBeCloseTo(-3.01, 2)
  })

  it('K 가중 |K|²: 1 kHz ≈ +0.69 dB, 고역 선반 +4 dB, 20 Hz 아래로 깎임', () => {
    expect(10 * Math.log10(kWeightPower(997, 48000))).toBeCloseTo(0.691, 1)
    expect(10 * Math.log10(kWeightPower(15000, 48000))).toBeGreaterThan(3.5)
    expect(10 * Math.log10(kWeightPower(20, 48000))).toBeLessThan(-5)
  })
})

describe('스펙트럼 음량 (Welch)', () => {
  it('Σ P[k] = 평균 제곱 (정규화)', () => {
    const x = tiltedNoise(48000 * 4, 5)
    let ms = 0
    for (const v of x) ms += v * v
    ms /= x.length
    const p = welchPsd([x])
    const s = p.reduce((a, b) => a + b, 0)
    // Welch 추정의 분산 (구간 ≈ 46 개) 과 창 가장자리 → 2 % 이내
    expect(s / ms).toBeCloseTo(1, 1)
    expect(Math.abs(s / ms - 1)).toBeLessThan(0.02)
  })

  it('필터를 거친 K 가중 평균 제곱: 스펙트럼 합 = 시간 영역 (합성곱 + K 필터) ±0.1 dB', () => {
    const fs = 48000
    const x = tiltedNoise(fs * 6, 9)
    const ir = peakyIr(fs)
    const y = fftConvolve(x, ir).subarray(ir.length, x.length)
    const timeDb = 10 * Math.log10(kWeightedMeanSquare([y], fs))
    const p = welchPsd([x])
    const specDb = 10 * Math.log10(filteredKMeanSquare(p, powerOnGrid(ir), fs))
    // 허용오차: Welch 분산 (≈ 70 구간 → 표준편차 ≈ 0.5 dB/칸, 합은 ≪ 0.1 dB) + 앞뒤 과도 구간
    expect(Math.abs(timeDb - specDb)).toBeLessThan(0.1)
  })

  it('긴 IR (방 모드처럼 좁은 봉우리, 2 s): 칸 평균 스펙트럼 합 = 시간 영역 ±0.3 dB', () => {
    // 모드 40 개 (30–300 Hz, δ = 3 /s → 반전력 폭 ≈ 1 Hz ≪ Welch 칸 5.9 Hz) + 직접음. 음원은 저역이 큰 잡음.
    // 허용오차: Welch 분산 (≈ 120 구간) 이 저역 몇 칸에 몰린 에너지에서 ≈ 0.1–0.2 dB + 과도 구간
    const fs = 48000
    const len = 2 * fs
    const ir = new Float64Array(len)
    ir[0] = 0.3
    const r = rng(5)
    for (let m = 0; m < 40; m++) {
      const f = 30 + 270 * (r() + 0.5)
      const a = 0.02 * (r() + 0.5)
      const ph = 2 * Math.PI * r()
      for (let i = 0; i < len; i++) ir[i] += a * Math.exp((-3 * i) / fs) * Math.cos((2 * Math.PI * f * i) / fs + ph)
    }
    const x = tiltedNoise(fs * 16, 13)
    const y = fftConvolve(x, ir).subarray(ir.length, x.length)
    const timeDb = 10 * Math.log10(kWeightedMeanSquare([y], fs))
    const p = welchPsd([x.subarray(ir.length)])
    const specDb = 10 * Math.log10(filteredKMeanSquare(p, powerOnGrid(ir), fs))
    expect(Math.abs(timeDb - specDb)).toBeLessThan(0.3)
  })

  it('음량 맞춤 이득: 단순 감쇠는 정확한 역수, 피크 필터는 맞춘 뒤 K 음량이 같아짐', () => {
    const fs = 48000
    const x = tiltedNoise(fs * 6, 11)
    const p = welchPsd([x])
    const delta = new Float64Array(256)
    delta[128] = 1
    const half = delta.map((v) => v * 0.5)
    const ir = peakyIr(fs)
    const g = loudnessMatchGains(p, [powerOnGrid(delta), powerOnGrid(half), powerOnGrid(ir)], fs, 0)
    expect(g[0]).toBe(1)
    expect(g[1]).toBeCloseTo(2, 10)
    expect(g[2]).toBeLessThan(1)
    // 시간 영역에서 확인: g·(x * ir) 와 x 의 K 음량이 같음
    const y = fftConvolve(x, ir).subarray(ir.length, x.length).map((v) => v * g[2])
    const xr = x.subarray(ir.length)
    const d = lkfs(kWeightedMeanSquare([y], fs)) - lkfs(kWeightedMeanSquare([xr], fs))
    expect(Math.abs(d)).toBeLessThan(0.1)
  })

  it('핑크 잡음 스펙트럼: Σ = rms², 옥타브마다 같은 에너지', () => {
    const p = pinkNoisePsd(48000, 8192, 0.2)
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(0.04, 10)
    const band = (lo: number, hi: number) => {
      let s = 0
      for (let k = 0; k < p.length; k++) {
        const f = (k * 48000) / 8192
        if (f >= lo && f < hi) s += p[k]
      }
      return s
    }
    // 1/f 이산 합: 옥타브 [f, 2f) 에너지 ≈ ln 2 × 상수 → 두 옥타브 비 1 ± 3 % (칸 간격 5.9 Hz 이산화)
    expect(band(1000, 2000) / band(4000, 8000)).toBeCloseTo(1, 1)
    expect(filteredMeanSquare(p, new Float64Array(p.length).fill(4))).toBeCloseTo(0.16, 10)
  })
})
