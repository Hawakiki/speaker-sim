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
