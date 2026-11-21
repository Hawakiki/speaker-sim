/**
 * 기수 2 FFT (제자리, 반복형 Cooley–Tukey). 새 의존성 없이 직접 구현.
 *   정변환 X[k] = Σ x[n]·e^{−j2πkn/N},  역변환 x[n] = (1/N)·Σ X[k]·e^{+j2πkn/N}
 * 시간 규약은 물리 엔진과 같은 e^{+jωt} (지연 τ → e^{−jωτ}) 이라 역변환이 그대로 임펄스 응답이 된다.
 */

/** 2 의 거듭제곱인지 */
export const isPow2 = (n: number): boolean => n > 0 && (n & (n - 1)) === 0

/** n 이상인 가장 작은 2 의 거듭제곱 */
export function nextPow2(n: number): number {
  let p = 1
  while (p < n) p *= 2
  return p
}

const twiddleCache = new Map<number, { cos: Float64Array; sin: Float64Array }>()

/** 크기 N 의 회전 인자 cos/sin(2πk/N), k < N/2 (재사용) */
function twiddles(n: number) {
  let t = twiddleCache.get(n)
  if (!t) {
    const h = n >> 1
    const cos = new Float64Array(h)
    const sin = new Float64Array(h)
    for (let k = 0; k < h; k++) {
      cos[k] = Math.cos((2 * Math.PI * k) / n)
      sin[k] = Math.sin((2 * Math.PI * k) / n)
    }
    t = { cos, sin }
    if (twiddleCache.size > 16) twiddleCache.clear()
    twiddleCache.set(n, t)
  }
  return t
}

/**
 * 제자리 복소 FFT. inverse = true 면 e^{+j…} 와 1/N 스케일 (역변환).
 * re/im 길이는 같은 2 의 거듭제곱이어야 한다.
 */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length
  if (im.length !== n) throw new Error('fft: re/im 길이가 다름')
  if (!isPow2(n)) throw new Error(`fft: 길이 ${n} 은 2 의 거듭제곱이 아님`)
  // 비트 뒤집기 순서
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  const { cos, sin } = twiddles(n)
  const sgn = inverse ? 1 : -1
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1
    const step = n / size
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]
        const wi = sgn * sin[k * step]
        const a = start + k
        const b = a + half
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
      }
    }
  }
  if (inverse) {
    const s = 1 / n
    for (let i = 0; i < n; i++) {
      re[i] *= s
      im[i] *= s
    }
  }
}

/** 실수 신호 → 한쪽 스펙트럼 (k = 0..N/2). x 가 N 보다 짧으면 0 을 채운다 */
export function rfft(x: ArrayLike<number>, n: number): { re: Float64Array; im: Float64Array } {
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const m = Math.min(n, x.length)
  for (let i = 0; i < m; i++) re[i] = x[i]
  fft(re, im)
  return { re: re.slice(0, n / 2 + 1), im: im.slice(0, n / 2 + 1) }
}

/**
 * 한쪽 스펙트럼 (k = 0..N/2, 길이 N/2+1) → 실수 신호 (길이 N). 에르미트 대칭으로 나머지 반을 채운다.
 * 직류·나이퀴스트 칸의 허수부는 실수 신호에 없으므로 버린다.
 */
export function irfft(specRe: ArrayLike<number>, specIm: ArrayLike<number>, n: number): Float64Array {
  const h = n / 2
  if (specRe.length !== h + 1 || specIm.length !== h + 1) throw new Error(`irfft: 칸 수 ${specRe.length} ≠ N/2+1 = ${h + 1}`)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  re[0] = specRe[0]
  re[h] = specRe[h]
  for (let k = 1; k < h; k++) {
    re[k] = specRe[k]
    im[k] = specIm[k]
    re[n - k] = specRe[k]
    im[n - k] = -specIm[k]
  }
  fft(re, im, true)
  return re
}

/** 선형 합성곱 (FFT, 겹침 없음): 길이 x.length + h.length − 1 */
export function fftConvolve(x: ArrayLike<number>, h: ArrayLike<number>): Float64Array {
  const len = x.length + h.length - 1
  const n = nextPow2(len)
  const a = rfft(x, n)
  const b = rfft(h, n)
  const re = new Float64Array(n / 2 + 1)
  const im = new Float64Array(n / 2 + 1)
  for (let k = 0; k <= n / 2; k++) {
    re[k] = a.re[k] * b.re[k] - a.im[k] * b.im[k]
    im[k] = a.re[k] * b.im[k] + a.im[k] * b.re[k]
  }
  return irfft(re, im, n).slice(0, len)
}
