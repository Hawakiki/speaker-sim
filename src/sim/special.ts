/** 특수 함수: Gauss–Legendre 구적, 정수 차수 Bessel J_n, Struve H₁. */

export interface Quadrature {
  readonly x: Float64Array
  readonly w: Float64Array
}

const glCache = new Map<number, Quadrature>()

/** [-1, 1] 구간 n 점 Gauss–Legendre 노드/가중치 (Newton 반복). */
export function gaussLegendre(n: number): Quadrature {
  const cached = glCache.get(n)
  if (cached) return cached
  const x = new Float64Array(n)
  const w = new Float64Array(n)
  const m = Math.floor((n + 1) / 2)
  for (let i = 0; i < m; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5))
    let pp = 0
    for (let iter = 0; iter < 100; iter++) {
      let p1 = 1
      let p2 = 0
      for (let j = 1; j <= n; j++) {
        const p3 = p2
        p2 = p1
        p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j
      }
      pp = (n * (z * p1 - p2)) / (z * z - 1)
      const z1 = z
      z = z1 - p1 / pp
      if (Math.abs(z - z1) < 1e-15) break
    }
    x[i] = -z
    x[n - 1 - i] = z
    w[i] = 2 / ((1 - z * z) * pp * pp)
    w[n - 1 - i] = w[i]
  }
  const q = { x, w }
  glCache.set(n, q)
  return q
}

/** ∫_a^b f 를 panels 개 구간 × 16점 Gauss–Legendre 로 적분. */
export function integrate(f: (t: number) => number, a: number, b: number, panels = 1): number {
  const { x, w } = gaussLegendre(16)
  const h = (b - a) / panels
  const half = h / 2
  let sum = 0
  for (let p = 0; p < panels; p++) {
    const mid = a + (p + 0.5) * h
    for (let i = 0; i < x.length; i++) sum += w[i] * f(mid + half * x[i])
  }
  return sum * half
}

/**
 * 정수 차수 Bessel J_n(x) = (1/2π) ∮ cos(nτ − x·sinτ) dτ.
 * 주기 함수의 사다리꼴 적분은 지수적으로 수렴하므로 N > n + |x| 여유만 두면 배정밀도.
 */
export function besselJ(n: number, x: number): number {
  const N = n + Math.ceil(1.2 * Math.abs(x)) + 40
  let sum = 0
  for (let k = 0; k < N; k++) {
    const t = (2 * Math.PI * k) / N
    sum += Math.cos(n * t - x * Math.sin(t))
  }
  return sum / N
}

/** Struve H₁(x) = (2x/π) ∫₀^{π/2} cos²φ · sin(x·sinφ) dφ */
export function struveH1(x: number): number {
  const panels = Math.max(1, Math.ceil(Math.abs(x) / 4))
  const I = integrate((p) => Math.cos(p) ** 2 * Math.sin(x * Math.sin(p)), 0, Math.PI / 2, panels)
  return ((2 * x) / Math.PI) * I
}
