/**
 * 최소 위상 복원 (실수 켑스트럼, Oppenheim & Schafer "Discrete-Time Signal Processing" 13장 호모모픽 방법).
 *   c = IFFT(ln|H|)  (짝수 실수 켑스트럼)
 *   ĉ[0] = c[0], ĉ[N/2] = c[N/2], ĉ[n] = 2c[n] (0 < n < N/2), 나머지 0   (인과 부분만 = 최소 위상)
 *   H_min = exp(FFT(ĉ))
 * 크기는 그대로, 위상 = −Hilbert{ln|H|}. 켑스트럼 겹침 때문에 N 이 짧으면 위상이 조금 틀린다 (N 은 IR 쪽에서 정함).
 */
import { fft } from './fft'

/** ln 에 넣을 최소 크기 (최댓값 대비 −160 dB): 0 을 피하고 동적 범위는 충분 */
const FLOOR_REL = 1e-8

/**
 * 한쪽 크기 스펙트럼 (k = 0..N/2) → 같은 크기의 최소 위상 복소 스펙트럼 (k = 0..N/2).
 * @param mag |H(f_k)|, f_k = k·fs/N
 */
export function minimumPhase(mag: ArrayLike<number>, n: number): { re: Float64Array; im: Float64Array } {
  const h = n / 2
  if (mag.length !== h + 1) throw new Error(`minimumPhase: 칸 수 ${mag.length} ≠ N/2+1`)
  let max = 0
  for (let k = 0; k <= h; k++) if (mag[k] > max) max = mag[k]
  const floor = max > 0 ? max * FLOOR_REL : 1e-300
  // ln|H| 를 양쪽 스펙트럼으로 (실수·짝수)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let k = 0; k <= h; k++) {
    const v = Math.log(Math.max(mag[k], floor))
    re[k] = v
    if (k > 0 && k < h) re[n - k] = v
  }
  fft(re, im, true)
  // 접기: 인과 켑스트럼
  for (let i = 1; i < h; i++) {
    re[i] *= 2
    re[n - i] = 0
  }
  im.fill(0)
  fft(re, im)
  const outRe = new Float64Array(h + 1)
  const outIm = new Float64Array(h + 1)
  for (let k = 0; k <= h; k++) {
    const a = Math.exp(re[k])
    outRe[k] = a * Math.cos(im[k])
    outIm[k] = a * Math.sin(im[k])
  }
  return { re: outRe, im: outIm }
}
