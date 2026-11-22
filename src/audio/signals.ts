/**
 * 코드로 만드는 시험 신호 (사용자 파일 없이 듣기·계기 시험).
 */
import { fft, nextPow2 } from './fft'

/** 결정적 의사 난수 [0, 1) (LCG) */
function lcg(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/**
 * 핑크 잡음 (옥타브마다 같은 에너지): 주파수 영역에서 |X| ∝ 1/√f (20 Hz–20 kHz), 무작위 위상 → 역 FFT.
 * length 가 2 의 거듭제곱이면 원형 신호라 반복 재생할 때 끝과 처음이 끊김 없이 이어진다 (아니면 2^k 로 만들어 자름).
 * @param rms 목표 RMS (기본 0.1 = −20 dBFS)
 */
export function pinkNoise(length: number, fs: number, seed = 1, rms = 0.1): Float32Array {
  const n = nextPow2(length)
  const r = lcg(seed)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let k = 1; k < n / 2; k++) {
    const f = (k * fs) / n
    if (f < 20 || f > 20000) continue
    const a = 1 / Math.sqrt(f)
    const ph = 2 * Math.PI * r()
    re[k] = a * Math.cos(ph)
    im[k] = a * Math.sin(ph)
    re[n - k] = re[k]
    im[n - k] = -im[k]
  }
  fft(re, im, true)
  let ms = 0
  for (let i = 0; i < n; i++) ms += re[i] * re[i]
  const g = rms / Math.sqrt(ms / n)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) out[i] = re[i] * g
  return out
}
