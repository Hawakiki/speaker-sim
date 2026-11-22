/**
 * 정규화 곡선 F(u) 를 c₀ = 1 고정 다항식 1 + c₁u + … + c_n·uⁿ 으로 맞춘다 (가중 최소제곱).
 * 범위 [−U, U] 를 t = u/U 로 줄여 [−1, 1] 에서 풀고 (조건수), c_k = a_k / U^k 로 되돌린다.
 * 정확히 지나야 하는 점 (Klippel Xmax 정의의 u = ±1 등) 은 큰 가중치로 넣는다.
 */
export interface FitPoint {
  readonly u: number
  readonly v: number
  readonly w: number
}

/** 정규방정식 (차수 ≤ 9 라 가우스 소거 + 부분 피벗으로 충분) */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r
    ;[A[i], A[p]] = [A[p], A[i]]
    ;[b[i], b[p]] = [b[p], b[i]]
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i]
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]
      b[r] -= f * b[i]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]
    x[i] = s / A[i][i]
  }
  return x
}

/** 계수 [1, c₁, …, c_deg] */
export function fitNormalized(points: readonly FitPoint[], degree: number, U: number): number[] {
  const n = degree
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  const b = new Array<number>(n).fill(0)
  for (const p of points) {
    const t = p.u / U
    const basis: number[] = []
    let tk = 1
    for (let k = 1; k <= n; k++) {
      tk *= t
      basis.push(tk)
    }
    for (let i = 0; i < n; i++) {
      b[i] += p.w * basis[i] * (p.v - 1)
      for (let j = 0; j < n; j++) A[i][j] += p.w * basis[i] * basis[j]
    }
  }
  const a = solve(A, b)
  return [1, ...a.map((ak, k) => ak / U ** (k + 1))]
}

export function evalPoly(c: readonly number[], u: number): number {
  let v = 0
  for (let k = c.length - 1; k >= 0; k--) v = v * u + c[k]
  return v
}
