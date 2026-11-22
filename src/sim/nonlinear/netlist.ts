/**
 * 시간 영역 집중 정수 회로 → 이산 상태 공간 (사다리꼴 = 쌍선형 이산화).
 *
 * 규약은 주파수 영역 mna.ts 와 같다 (임피던스 유추, 모든 2단자 소자가 분기 전류 미지수, 전류는 소자 안 a → b).
 * 사다리꼴 동반 모델 (T = 1/fs):
 *   L: v[n] = R_L·i[n] + e[n],  R_L = 2L/T,  e[n+1] = −2R_L·i[n] − e[n]
 *   C: v[n] = R_C·i[n] + e[n],  R_C = T/(2C), e[n+1] = 2R_C·i[n] + e[n]
 * e 는 소자마다 상태 하나 (이력 전압원). 저항망 M·z = E_h·h + E_u·u + E_q·q 를 한 번 LU 로 풀어 두면
 *   상태 갱신 h' = A·h + B·u + Cq·q,  프로브 y = Ph·h + Pu·u + Pq·q
 * 로 샘플마다 행렬·벡터 곱만 남는다 (M⁻¹ 은 만들 때 한 번). u = 입력 전압원, q = 비선형 직렬 전압원 (엔진이 매 샘플 뉴턴으로 정함).
 * 모든 반응 소자에 같은 치환 s → (2/T)(z − 1)/(z + 1) 을 쓰므로 선형 부분의 전달 함수는 아날로그 회로를
 * 워핑 주파수 Ω = (2/T)·tan(ωT/2) 에서 푼 것과 정확히 같다 (테스트가 mna.ts 와 비교).
 */
import { GND } from '../mna'

/** 분기 핸들 (소자 전류 a → b) */
export interface TdBranch {
  readonly index: number
}

/** 프로브: 미지수의 선형 결합 (분기 전류 또는 두 노드 전압 차 × 계수) */
export type TdProbe =
  | { readonly kind: 'current'; readonly branch: TdBranch; readonly scale?: number }
  | { readonly kind: 'voltage'; readonly a: string; readonly b: string; readonly scale?: number }

type Elem =
  | { readonly kind: 'R'; readonly a: number; readonly b: number; readonly br: number; readonly value: number }
  | { readonly kind: 'L' | 'C'; readonly a: number; readonly b: number; readonly br: number; readonly value: number; readonly state: number }
  | { readonly kind: 'V' | 'Q'; readonly a: number; readonly b: number; readonly br: number; readonly slot: number }
  | { readonly kind: 'gyrator'; readonly n: readonly number[]; readonly br1: number; readonly br2: number; readonly r: number }
  | { readonly kind: 'transformer'; readonly n: readonly number[]; readonly br: number; readonly ratio: number }

/** 시간 영역 회로 기술 (값만 모음 — 이산화는 discretize) */
export class TdNetwork {
  private readonly nodes = new Map<string, number>([[GND, 0]])
  private readonly elems: Elem[] = []
  private branches = 0
  private states = 0
  private inputs = 0
  private nls = 0

  node(name: string): number {
    let i = this.nodes.get(name)
    if (i === undefined) {
      i = this.nodes.size
      this.nodes.set(name, i)
    }
    return i
  }

  /** 노드가 이미 있는지 (검사·디버그용) */
  hasNode(name: string): boolean {
    return this.nodes.has(name)
  }

  get stateCount(): number {
    return this.states
  }
  get inputCount(): number {
    return this.inputs
  }
  get nonlinearCount(): number {
    return this.nls
  }

  /** 저항 [Ω 유추]. 0 이면 전류계 (분기 전류만 읽음) */
  resistor(a: string, b: string, r: number): TdBranch {
    if (!(r >= 0 && Number.isFinite(r))) throw new Error(`저항은 0 이상 유한: ${r}`)
    return this.push({ kind: 'R', a: this.node(a), b: this.node(b), br: this.branches, value: r })
  }

  /** 인덕터 (전기) / 질량 (기계) / 음향 질량 */
  inductor(a: string, b: string, l: number): TdBranch {
    if (!(l > 0 && Number.isFinite(l))) throw new Error(`인덕턴스는 양수: ${l}`)
    return this.push({ kind: 'L', a: this.node(a), b: this.node(b), br: this.branches, value: l, state: this.states++ })
  }

  /** 커패시터 (전기) / 컴플라이언스 (기계·음향) */
  capacitor(a: string, b: string, c: number): TdBranch {
    if (!(c > 0 && Number.isFinite(c))) throw new Error(`커패시턴스는 양수: ${c}`)
    return this.push({ kind: 'C', a: this.node(a), b: this.node(b), br: this.branches, value: c, state: this.states++ })
  }

  /** 입력 전압원 V(a) − V(b) = u_k. 반환 slot = 입력 번호 */
  source(a: string, b: string): { branch: TdBranch; slot: number } {
    const slot = this.inputs++
    return { branch: this.push({ kind: 'V', a: this.node(a), b: this.node(b), br: this.branches, slot }), slot }
  }

  /** 비선형 직렬 전압원 V(a) − V(b) = q_k (분기 전류 방향으로 걸리는 전압 강하). 반환 slot = q 번호 */
  nonlinear(a: string, b: string): { branch: TdBranch; slot: number } {
    const slot = this.nls++
    return { branch: this.push({ kind: 'Q', a: this.node(a), b: this.node(b), br: this.branches, slot }), slot }
  }

  /** 자이레이터 (mna.ts Circuit.gyrator 와 같은 식): V1 = −r·I2, V2 = r·I1 */
  gyrator(a: string, b: string, c: string, d: string, r: number): { port1: TdBranch; port2: TdBranch } {
    const br1 = this.branches++
    const br2 = this.branches++
    this.elems.push({ kind: 'gyrator', n: [this.node(a), this.node(b), this.node(c), this.node(d)], br1, br2, r })
    return { port1: { index: br1 }, port2: { index: br2 } }
  }

  /** 트랜스포머 (mna.ts Circuit.transformer 와 같은 식): V1 = n·V2, I2 = −n·I1 */
  transformer(a: string, b: string, c: string, d: string, ratio: number): TdBranch {
    const br = this.branches++
    this.elems.push({ kind: 'transformer', n: [this.node(a), this.node(b), this.node(c), this.node(d)], br, ratio })
    return { index: br }
  }

  private push(e: Elem & { br: number }): TdBranch {
    this.elems.push(e)
    return { index: this.branches++ }
  }

  /** 내부 접근 (discretize 전용) */
  internals(): { nodes: ReadonlyMap<string, number>; elems: readonly Elem[]; branches: number } {
    return { nodes: this.nodes, elems: this.elems, branches: this.branches }
  }
}

/** 이산 상태 공간 (모든 행렬 행 우선) */
export interface DiscreteSystem {
  readonly fs: number
  readonly ns: number
  readonly nu: number
  readonly nq: number
  readonly np: number
  /** ns×ns, ns×nu, ns×nq */
  readonly A: Float64Array
  readonly B: Float64Array
  readonly Cq: Float64Array
  /** np×ns, np×nu, np×nq */
  readonly Ph: Float64Array
  readonly Pu: Float64Array
  readonly Pq: Float64Array
}

/**
 * 사다리꼴 이산화. probes 순서대로 Ph/Pu/Pq 행을 만든다.
 * 저항망 행렬은 도메인마다 자릿수가 달라 행 스케일 + 부분 피벗 LU (linalg.ts 와 같은 방식).
 */
export function discretize(net: TdNetwork, fs: number, probes: readonly TdProbe[]): DiscreteSystem {
  if (!(fs > 0)) throw new Error(`fs 는 양수: ${fs}`)
  const T = 1 / fs
  const { nodes, elems, branches } = net.internals()
  const nn = nodes.size - 1
  const N = nn + branches
  const ns = net.stateCount
  const nu = net.inputCount
  const nq = net.nonlinearCount
  const m = ns + nu + nq
  const M = new Float64Array(N * N)
  // 우변 열: [상태 | 입력 | 비선형]
  const E = new Float64Array(N * m)
  const nodeRow = (i: number) => i - 1
  const add = (r: number, c: number, v: number) => {
    if (r >= 0 && c >= 0) M[r * N + c] += v
  }
  // 상태 갱신 계수: h'_k = phi_k·h_k + psi_k·I_k
  const phi = new Float64Array(ns)
  const psi = new Float64Array(ns)
  const stateBranch = new Int32Array(ns)

  const kcl2 = (a: number, b: number, k: number) => {
    add(nodeRow(a), k, 1)
    add(nodeRow(b), k, -1)
    add(k, nodeRow(a), 1)
    add(k, nodeRow(b), -1)
  }
  for (const e of elems) {
    switch (e.kind) {
      case 'R': {
        const k = nn + e.br
        kcl2(e.a, e.b, k)
        add(k, k, -e.value)
        break
      }
      case 'L':
      case 'C': {
        const k = nn + e.br
        kcl2(e.a, e.b, k)
        const R = e.kind === 'L' ? (2 * e.value) / T : T / (2 * e.value)
        add(k, k, -R)
        E[k * m + e.state] = 1
        phi[e.state] = e.kind === 'L' ? -1 : 1
        psi[e.state] = e.kind === 'L' ? -2 * R : 2 * R
        stateBranch[e.state] = e.br
        break
      }
      case 'V':
      case 'Q': {
        const k = nn + e.br
        kcl2(e.a, e.b, k)
        E[k * m + (e.kind === 'V' ? ns + e.slot : ns + nu + e.slot)] = 1
        break
      }
      case 'gyrator': {
        const [a, b, c, d] = e.n
        const k1 = nn + e.br1
        const k2 = nn + e.br2
        add(nodeRow(a), k1, 1)
        add(nodeRow(b), k1, -1)
        add(nodeRow(c), k2, 1)
        add(nodeRow(d), k2, -1)
        add(k1, nodeRow(a), 1)
        add(k1, nodeRow(b), -1)
        add(k1, k2, e.r)
        add(k2, nodeRow(c), 1)
        add(k2, nodeRow(d), -1)
        add(k2, k1, -e.r)
        break
      }
      case 'transformer': {
        const [a, b, c, d] = e.n
        const k = nn + e.br
        const n = e.ratio
        add(nodeRow(a), k, 1)
        add(nodeRow(b), k, -1)
        add(nodeRow(c), k, -n)
        add(nodeRow(d), k, n)
        add(k, nodeRow(a), 1)
        add(k, nodeRow(b), -1)
        add(k, nodeRow(c), -n)
        add(k, nodeRow(d), n)
        break
      }
    }
  }

  solveRealMulti(N, M, E, m)
  // 이제 E = M⁻¹·E (N × m)

  const A = new Float64Array(ns * ns)
  const B = new Float64Array(ns * nu)
  const Cq = new Float64Array(ns * nq)
  for (let s = 0; s < ns; s++) {
    const row = (nn + stateBranch[s]) * m
    for (let j = 0; j < m; j++) {
      const v = psi[s] * E[row + j]
      if (j < ns) A[s * ns + j] = v + (j === s ? phi[s] : 0)
      else if (j < ns + nu) B[s * nu + (j - ns)] = v
      else Cq[s * nq + (j - ns - nu)] = v
    }
  }

  const np = probes.length
  const Ph = new Float64Array(np * ns)
  const Pu = new Float64Array(np * nu)
  const Pq = new Float64Array(np * nq)
  const nodeIndex = (name: string) => {
    const i = nodes.get(name)
    if (i === undefined) throw new Error(`없는 노드: ${name}`)
    return i
  }
  probes.forEach((p, r) => {
    const terms: [number, number][] = []
    const s = p.scale ?? 1
    if (p.kind === 'current') terms.push([nn + p.branch.index, s])
    else {
      const a = nodeIndex(p.a)
      const b = nodeIndex(p.b)
      if (a > 0) terms.push([nodeRow(a), s])
      if (b > 0) terms.push([nodeRow(b), -s])
    }
    for (const [row, c] of terms)
      for (let j = 0; j < m; j++) {
        const v = c * E[row * m + j]
        if (j < ns) Ph[r * ns + j] += v
        else if (j < ns + nu) Pu[r * nu + (j - ns)] += v
        else Pq[r * nq + (j - ns - nu)] += v
      }
  })

  return { fs, ns, nu, nq, np, A, B, Cq, Ph, Pu, Pq }
}

/** 실수 밀집 M·X = E (E 는 N×m, 덮어씀). 행 스케일 + 부분 피벗 가우스 소거 */
export function solveRealMulti(N: number, M: Float64Array, E: Float64Array, m: number): void {
  for (let i = 0; i < N; i++) {
    let mx = 0
    for (let k = 0; k < N; k++) mx = Math.max(mx, Math.abs(M[i * N + k]))
    if (mx === 0) throw new Error(`특이 행렬: ${i} 행이 0`)
    const s = 1 / mx
    for (let k = 0; k < N; k++) M[i * N + k] *= s
    for (let j = 0; j < m; j++) E[i * m + j] *= s
  }
  for (let col = 0; col < N; col++) {
    let p = col
    let best = -1
    for (let i = col; i < N; i++) {
      const v = Math.abs(M[i * N + col])
      if (v > best) {
        best = v
        p = i
      }
    }
    if (!(best > 1e-300)) throw new Error(`특이 행렬: ${col} 열`)
    if (p !== col) {
      for (let k = 0; k < N; k++) {
        const t = M[p * N + k]
        M[p * N + k] = M[col * N + k]
        M[col * N + k] = t
      }
      for (let j = 0; j < m; j++) {
        const t = E[p * m + j]
        E[p * m + j] = E[col * m + j]
        E[col * m + j] = t
      }
    }
    const piv = M[col * N + col]
    for (let i = col + 1; i < N; i++) {
      const f = M[i * N + col] / piv
      if (f === 0) continue
      for (let k = col; k < N; k++) M[i * N + k] -= f * M[col * N + k]
      for (let j = 0; j < m; j++) E[i * m + j] -= f * E[col * m + j]
    }
  }
  for (let col = N - 1; col >= 0; col--) {
    const piv = M[col * N + col]
    for (let j = 0; j < m; j++) {
      let v = E[col * m + j]
      for (let k = col + 1; k < N; k++) v -= M[col * N + k] * E[k * m + j]
      E[col * m + j] = v / piv
    }
  }
}
