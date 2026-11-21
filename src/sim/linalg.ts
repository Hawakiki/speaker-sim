/**
 * 복소 밀집 선형계 A·x = b 풀이 (행 스케일링 + 부분 피벗 가우스 소거).
 * A 는 n×n 행 우선(row-major), 실수부/허수부 분리 배열. A, b 는 덮어쓰며 해는 b 에 남는다.
 *
 * 전기(Ω)·기계(N·s/m)·음향(Pa·s/m³) 도메인이 한 행렬에 섞여 값의 자릿수가 크게 다르므로
 * 각 행을 최대 절댓값으로 나눠 스케일을 맞춘 뒤 피벗한다.
 */
export function solveComplexInPlace(
  n: number,
  aRe: Float64Array,
  aIm: Float64Array,
  bRe: Float64Array,
  bIm: Float64Array,
): void {
  // 행 스케일링
  for (let i = 0; i < n; i++) {
    let m = 0
    for (let k = 0; k < n; k++) {
      const v = Math.abs(aRe[i * n + k]) + Math.abs(aIm[i * n + k])
      if (v > m) m = v
    }
    if (m === 0) throw new Error(`singular matrix: row ${i} is zero`)
    const s = 1 / m
    for (let k = 0; k < n; k++) {
      aRe[i * n + k] *= s
      aIm[i * n + k] *= s
    }
    bRe[i] *= s
    bIm[i] *= s
  }

  for (let col = 0; col < n; col++) {
    // 피벗 선택
    let p = col
    let best = -1
    for (let i = col; i < n; i++) {
      const re = aRe[i * n + col]
      const im = aIm[i * n + col]
      const mag = re * re + im * im
      if (mag > best) {
        best = mag
        p = i
      }
    }
    if (!(best > 1e-300)) throw new Error(`singular matrix at column ${col}`)

    if (p !== col) {
      for (let k = 0; k < n; k++) {
        swap(aRe, p * n + k, col * n + k)
        swap(aIm, p * n + k, col * n + k)
      }
      swap(bRe, p, col)
      swap(bIm, p, col)
    }

    const pr = aRe[col * n + col]
    const pi = aIm[col * n + col]
    const pd = pr * pr + pi * pi

    for (let i = col + 1; i < n; i++) {
      const xr = aRe[i * n + col]
      const xi = aIm[i * n + col]
      if (xr === 0 && xi === 0) continue
      // f = x / pivot
      const fr = (xr * pr + xi * pi) / pd
      const fi = (xi * pr - xr * pi) / pd
      for (let k = col; k < n; k++) {
        const ar = aRe[col * n + k]
        const ai = aIm[col * n + k]
        aRe[i * n + k] -= fr * ar - fi * ai
        aIm[i * n + k] -= fr * ai + fi * ar
      }
      const br = bRe[col]
      const bi = bIm[col]
      bRe[i] -= fr * br - fi * bi
      bIm[i] -= fr * bi + fi * br
    }
  }

  // 후진 대입
  for (let i = n - 1; i >= 0; i--) {
    let sr = bRe[i]
    let si = bIm[i]
    for (let k = i + 1; k < n; k++) {
      const ar = aRe[i * n + k]
      const ai = aIm[i * n + k]
      sr -= ar * bRe[k] - ai * bIm[k]
      si -= ar * bIm[k] + ai * bRe[k]
    }
    const dr = aRe[i * n + i]
    const di = aIm[i * n + i]
    const d = dr * dr + di * di
    bRe[i] = (sr * dr + si * di) / d
    bIm[i] = (si * dr - sr * di) / d
  }
}

function swap(a: Float64Array, i: number, j: number): void {
  const t = a[i]
  a[i] = a[j]
  a[j] = t
}
