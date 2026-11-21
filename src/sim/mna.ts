import { Complex, toComplex } from './complex'
import { solveComplexInPlace } from './linalg'

/**
 * 주파수 영역 MNA(수정 절점 해석) 회로 솔버.
 *
 * 도메인과 무관하게 "전압 ↔ 전류" 쌍으로 푼다 (임피던스 유추):
 *   전기: 전압[V]      ↔ 전류[A]
 *   기계: 힘[N]        ↔ 속도[m/s]
 *   음향: 음압[Pa]     ↔ 체적속도[m³/s]
 * 도메인 사이는 자이레이터(Bl), 트랜스포머(Sd) 로 잇는다.
 *
 * 모든 2단자 소자는 분기 전류를 미지수로 갖는 형식으로 스탬프한다
 * (Z = 0 인 소자도 안전하고, 소자 전류를 바로 읽을 수 있음).
 */

export const GND = 'gnd'

export type ImpedanceFn = (omega: number) => Complex

/** 2단자쌍 전송 행렬 [V1; I1] = [A B; C D]·[V2; I2] (Circuit.twoPort 규약) */
export interface Abcd {
  readonly A: Complex
  readonly B: Complex
  readonly C: Complex
  readonly D: Complex
}

export type AbcdFn = (omega: number) => Abcd

/** 분기 전류 핸들. 전류 방향: 소자 안에서 a → b (a 단자로 들어가 b 로 나옴). */
export interface Branch {
  readonly index: number
  readonly label: string
}

interface StampCtx {
  node(i: number): number
  branch(b: Branch): number
  add(row: number, col: number, re: number, im?: number): void
  rhs(row: number, re: number, im?: number): void
}

type Stamp = (ctx: StampCtx, omega: number) => void

export class Circuit {
  private readonly nodes = new Map<string, number>([[GND, 0]])
  private readonly stamps: Stamp[] = []
  private branchCount = 0

  /** 노드 인덱스 (없으면 생성). */
  node(name: string): number {
    let i = this.nodes.get(name)
    if (i === undefined) {
      i = this.nodes.size
      this.nodes.set(name, i)
    }
    return i
  }

  /** 미지수 개수 */
  get size(): number {
    return this.nodes.size - 1 + this.branchCount
  }

  /** 일반 임피던스 소자: V(a) − V(b) = Z(ω)·I */
  impedance(a: string, b: string, z: ImpedanceFn | Complex | number, label = `Z(${a},${b})`): Branch {
    const br = this.newBranch(label)
    const na = this.node(a)
    const nb = this.node(b)
    const zf: ImpedanceFn = typeof z === 'function' ? z : constant(toComplex(z))
    this.stamps.push((ctx, w) => {
      const ia = ctx.node(na)
      const ib = ctx.node(nb)
      const k = ctx.branch(br)
      const zv = zf(w)
      ctx.add(ia, k, 1)
      ctx.add(ib, k, -1)
      ctx.add(k, ia, 1)
      ctx.add(k, ib, -1)
      ctx.add(k, k, -zv.re, -zv.im)
    })
    return br
  }

  resistor(a: string, b: string, r: number, label = `R(${a},${b})`): Branch {
    return this.impedance(a, b, r, label)
  }

  /** 인덕터(전기) / 질량(기계) / 음향 질량 */
  inductor(a: string, b: string, l: number, label = `L(${a},${b})`): Branch {
    return this.impedance(a, b, (w) => new Complex(0, w * l), label)
  }

  /** 커패시터(전기) / 컴플라이언스(기계·음향) */
  capacitor(a: string, b: string, c: number, label = `C(${a},${b})`): Branch {
    return this.impedance(a, b, (w) => new Complex(0, -1 / (w * c)), label)
  }

  /**
   * 이상 전압원: V(a) − V(b) = V(ω). 분기 전류는 소스 내부 a → b (전력 공급 시 음수).
   * 함수를 주면 주파수마다 다른 전압 (액티브 DSP 채널: 입력 × 필터 전달함수).
   */
  voltageSource(
    a: string,
    b: string,
    v: Complex | number | ((omega: number) => Complex),
    label = `V(${a},${b})`,
  ): Branch {
    const br = this.newBranch(label)
    const na = this.node(a)
    const nb = this.node(b)
    const vf: (omega: number) => Complex = typeof v === 'function' ? v : constant(toComplex(v))
    this.stamps.push((ctx, w) => {
      const ia = ctx.node(na)
      const ib = ctx.node(nb)
      const k = ctx.branch(br)
      const vv = vf(w)
      ctx.add(ia, k, 1)
      ctx.add(ib, k, -1)
      ctx.add(k, ia, 1)
      ctx.add(k, ib, -1)
      ctx.rhs(k, vv.re, vv.im)
    })
    return br
  }

  /**
   * 이상 자이레이터 (보이스코일 모터, r = Bl).
   * 포트1 (a,b) 전압 = r × 포트2 루프 전류, 포트2 (c,d) 전압 = r × 포트1 전류.
   * 즉 역기전력 e = Bl·u, 구동력 F = Bl·i.
   * port1 전류: a → b. port2 전류: c → d 방향 (외부 루프로 흘러나가는 속도 u = −port2).
   */
  gyrator(
    a: string,
    b: string,
    c: string,
    d: string,
    r: number,
    label = 'gyrator',
  ): { port1: Branch; port2: Branch } {
    const b1 = this.newBranch(`${label}.1`)
    const b2 = this.newBranch(`${label}.2`)
    const na = this.node(a)
    const nb = this.node(b)
    const nc = this.node(c)
    const nd = this.node(d)
    this.stamps.push((ctx) => {
      const ia = ctx.node(na)
      const ib = ctx.node(nb)
      const ic = ctx.node(nc)
      const id = ctx.node(nd)
      const k1 = ctx.branch(b1)
      const k2 = ctx.branch(b2)
      ctx.add(ia, k1, 1)
      ctx.add(ib, k1, -1)
      ctx.add(ic, k2, 1)
      ctx.add(id, k2, -1)
      // V1 = −r·I2
      ctx.add(k1, ia, 1)
      ctx.add(k1, ib, -1)
      ctx.add(k1, k2, r)
      // V2 = r·I1
      ctx.add(k2, ic, 1)
      ctx.add(k2, id, -1)
      ctx.add(k2, k1, -r)
    })
    return { port1: b1, port2: b2 }
  }

  /**
   * 이상 트랜스포머 (진동판 면적, n = Sd): V1 = n·V2, I2 = −n·I1.
   * 기계 포트(a,b) 힘 F = Sd·p, 음향 포트(c,d) 로 체적속도 U = Sd·u 가 흘러나감.
   * 반환 분기 전류 = 포트1 전류 (a → b).
   */
  transformer(a: string, b: string, c: string, d: string, n: number, label = 'transformer'): Branch {
    const br = this.newBranch(label)
    const na = this.node(a)
    const nb = this.node(b)
    const nc = this.node(c)
    const nd = this.node(d)
    this.stamps.push((ctx) => {
      const ia = ctx.node(na)
      const ib = ctx.node(nb)
      const ic = ctx.node(nc)
      const id = ctx.node(nd)
      const k = ctx.branch(br)
      ctx.add(ia, k, 1)
      ctx.add(ib, k, -1)
      ctx.add(ic, k, -n)
      ctx.add(id, k, n)
      ctx.add(k, ia, 1)
      ctx.add(k, ib, -1)
      ctx.add(k, ic, -n)
      ctx.add(k, id, n)
    })
    return br
  }

  /**
   * 범용 선형 2단자쌍 (ABCD / 전송 행렬):
   *   [V1]   [A B] [V2]
   *   [I1] = [C D] [I2]
   * 규약: V1 = V(a1) − V(b1), V2 = V(a2) − V(b2).
   *   I1 = 포트1 로 들어가는 전류 (a1 → 소자 → b1 로 돌아 나옴, impedance 소자의 a → b 와 같은 방향).
   *   I2 = 포트2 에서 나가는 전류 (소자 → a2 → 바깥 부하 → b2 로 돌아옴). 즉 신호가 1 → 2 로 흐르는 방향이 양수.
   * 두 분기 전류를 미지수로 두고 두 식 V1 − A·V2 − B·I2 = 0, I1 − C·V2 − D·I2 = 0 을 그대로 스탬프한다.
   * Y/Z 파라미터로 바꾸지 않으므로 B = 0 (길이 0 관) 이나 sin kL = 0 (반파장 공명) 에서도 특이점이 없다.
   * 반환: port1 = I1 분기, port2 = I2 분기.
   */
  twoPort(
    a1: string,
    b1: string,
    a2: string,
    b2: string,
    abcd: AbcdFn | Abcd,
    label = 'twoPort',
  ): { port1: Branch; port2: Branch } {
    const k1b = this.newBranch(`${label}.1`)
    const k2b = this.newBranch(`${label}.2`)
    const n1a = this.node(a1)
    const n1b = this.node(b1)
    const n2a = this.node(a2)
    const n2b = this.node(b2)
    const f: AbcdFn = typeof abcd === 'function' ? abcd : () => abcd
    this.stamps.push((ctx, w) => {
      const i1a = ctx.node(n1a)
      const i1b = ctx.node(n1b)
      const i2a = ctx.node(n2a)
      const i2b = ctx.node(n2b)
      const k1 = ctx.branch(k1b)
      const k2 = ctx.branch(k2b)
      const { A, B, C, D } = f(w)
      // KCL: I1 는 a1 에서 소자로 들어감, I2 는 소자에서 a2 로 나옴
      ctx.add(i1a, k1, 1)
      ctx.add(i1b, k1, -1)
      ctx.add(i2a, k2, -1)
      ctx.add(i2b, k2, 1)
      // V1 − A·V2 − B·I2 = 0
      ctx.add(k1, i1a, 1)
      ctx.add(k1, i1b, -1)
      ctx.add(k1, i2a, -A.re, -A.im)
      ctx.add(k1, i2b, A.re, A.im)
      ctx.add(k1, k2, -B.re, -B.im)
      // I1 − C·V2 − D·I2 = 0
      ctx.add(k2, k1, 1)
      ctx.add(k2, i2a, -C.re, -C.im)
      ctx.add(k2, i2b, C.re, C.im)
      ctx.add(k2, k2, -D.re, -D.im)
    })
    return { port1: k1b, port2: k2b }
  }

  /** 각주파수 ω [rad/s] 에서 풀기. */
  solve(omega: number): Solution {
    const nodeUnknowns = this.nodes.size - 1
    const n = nodeUnknowns + this.branchCount
    const aRe = new Float64Array(n * n)
    const aIm = new Float64Array(n * n)
    const bRe = new Float64Array(n)
    const bIm = new Float64Array(n)
    const ctx: StampCtx = {
      node: (i) => i - 1,
      branch: (b) => nodeUnknowns + b.index,
      add(row, col, re, im = 0) {
        if (row < 0 || col < 0) return
        aRe[row * n + col] += re
        aIm[row * n + col] += im
      },
      rhs(row, re, im = 0) {
        if (row < 0) return
        bRe[row] += re
        bIm[row] += im
      },
    }
    for (const s of this.stamps) s(ctx, omega)
    solveComplexInPlace(n, aRe, aIm, bRe, bIm)
    return new Solution(this.nodes, nodeUnknowns, bRe, bIm)
  }

  private newBranch(label: string): Branch {
    return { index: this.branchCount++, label }
  }
}

export class Solution {
  private readonly nodes: ReadonlyMap<string, number>
  private readonly nodeUnknowns: number
  private readonly re: Float64Array
  private readonly im: Float64Array

  constructor(nodes: ReadonlyMap<string, number>, nodeUnknowns: number, re: Float64Array, im: Float64Array) {
    this.nodes = nodes
    this.nodeUnknowns = nodeUnknowns
    this.re = re
    this.im = im
  }

  voltage(name: string): Complex {
    const i = this.nodes.get(name)
    if (i === undefined) throw new Error(`unknown node: ${name}`)
    if (i === 0) return new Complex(0, 0)
    return new Complex(this.re[i - 1], this.im[i - 1])
  }

  current(b: Branch): Complex {
    const k = this.nodeUnknowns + b.index
    return new Complex(this.re[k], this.im[k])
  }
}

function constant(z: Complex): ImpedanceFn {
  return () => z
}

const ONE = new Complex(1, 0)
const ZERO_C = new Complex(0, 0)

/** 직렬 임피던스 Z 하나의 ABCD: [1 Z; 0 1] */
export function seriesAbcd(z: Complex): Abcd {
  return { A: ONE, B: z, C: ZERO_C, D: ONE }
}

/** 병렬(분로) 어드미턴스 Y 하나의 ABCD: [1 0; Y 1] */
export function shuntAbcd(y: Complex): Abcd {
  return { A: ONE, B: ZERO_C, C: y, D: ONE }
}

/** 종속 연결 (포트1 쪽부터 순서대로): M = M₁·M₂·…  (비어 있으면 단위 행렬 = 투명) */
export function cascadeAbcd(...ms: readonly Abcd[]): Abcd {
  let r: Abcd = { A: ONE, B: ZERO_C, C: ZERO_C, D: ONE }
  for (const m of ms) {
    r = {
      A: r.A.mul(m.A).add(r.B.mul(m.C)),
      B: r.A.mul(m.B).add(r.B.mul(m.D)),
      C: r.C.mul(m.A).add(r.D.mul(m.C)),
      D: r.C.mul(m.B).add(r.D.mul(m.D)),
    }
  }
  return r
}

/** 같은 2단자쌍 n개 병렬 (같은 단자에 나란히, 상호 결합 없음): B/n, C·n */
export function parallelCopiesAbcd(m: Abcd, n: number): Abcd {
  return { A: m.A, B: m.B.scale(1 / n), C: m.C.scale(n), D: m.D }
}

/**
 * 균일 전송선 길이 ℓ 의 ABCD (전신 방정식, 도메인 무관).
 *   z = 단위 길이 직렬 임피던스, y = 단위 길이 분로 어드미턴스, γ = √(z·y), Z0 = √(z/y)
 *   A = D = cosh γℓ,  B = Z0·sinh γℓ = z·ℓ·shc(γℓ),  C = sinh γℓ / Z0 = y·ℓ·shc(γℓ)   (shc(x) = sinh x / x)
 * shc 꼴이라 √ 의 부호 선택과 무관하고, ℓ = 0 이면 정확히 단위 행렬 (투명). 상호성 AD − BC = 1.
 * 무손실 (z = jωL', y = jωC') 이면 A = cos kℓ, B = jZ0 sin kℓ, C = j sin kℓ / Z0.
 */
export function uniformLineAbcd(z: Complex, y: Complex, length: number): Abcd {
  const g2 = z.mul(y).scale(length * length) // (γℓ)²
  const { ch, shc } = coshShc(g2)
  return { A: ch, B: z.scale(length).mul(shc), C: y.scale(length).mul(shc), D: ch }
}


/** (γℓ)² = u 에서 cosh √u, sinh √u / √u (작은 |u| 는 급수, 아니면 주값 √ — 두 함수 모두 √ 부호와 무관) */
function coshShc(u: Complex): { ch: Complex; shc: Complex } {
  if (u.abs() < 1e-6) {
    // cosh = 1 + u/2 + u²/24,  shc = 1 + u/6 + u²/120
    const u2 = u.mul(u)
    return { ch: ONE.add(u.scale(0.5)).add(u2.scale(1 / 24)), shc: ONE.add(u.scale(1 / 6)).add(u2.scale(1 / 120)) }
  }
  const g = csqrt(u)
  const ex = Math.exp(g.re)
  const emx = 1 / ex
  const cy = Math.cos(g.im)
  const sy = Math.sin(g.im)
  const ch = new Complex(((ex + emx) / 2) * cy, ((ex - emx) / 2) * sy)
  const sh = new Complex(((ex - emx) / 2) * cy, ((ex + emx) / 2) * sy)
  return { ch, shc: sh.div(g) }
}

/** 복소 주값 제곱근 */
function csqrt(u: Complex): Complex {
  const r = u.abs()
  if (r === 0) return ZERO_C
  const re = Math.sqrt((r + u.re) / 2)
  const im = Math.sqrt(Math.max(0, (r - u.re) / 2))
  return new Complex(re, u.im < 0 ? -im : im)
}
