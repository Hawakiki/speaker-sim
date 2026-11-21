import { Complex } from './complex'
import { GND, type Branch, type Circuit, type ImpedanceFn } from './mna'

/**
 * 패시브 크로스오버 (래더, 전압원 구동 + 저항 부하 R 의 단일 종단 설계).
 * 첫 소자는 직렬 (로우패스: L, 하이패스: C), 이후 병렬·직렬 교대.
 * 소자 값은 정규화 전달함수 1/D(s) 를 Cauer 연분수 전개해서 구한다 (표 하드코딩 없음).
 */

export type Alignment = 'butterworth' | 'linkwitz-riley' | 'bessel'
export type FilterKind = 'lowpass' | 'highpass'

export interface LadderElement {
  readonly type: 'L' | 'C'
  readonly position: 'series' | 'shunt'
  /** [H] 또는 [F] */
  readonly value: number
}

export interface FilterDesign {
  readonly kind: FilterKind
  readonly alignment: Alignment
  readonly order: number
  /** 크로스오버 주파수 [Hz] */
  readonly fc: number
  /** 공칭 부하 저항 [Ω] */
  readonly R: number
  /** 입력(소스) 쪽부터 순서대로 */
  readonly elements: readonly LadderElement[]
}

/**
 * 정규화 로우패스 분모 D(s) 계수 (오름차순, ωc = 1).
 * - Butterworth n: Π (s − p_k), |H(jω)|² = 1/(1 + ω^{2n}) → fc 에서 −3.01 dB.
 * - Linkwitz-Riley 2/4: Butterworth(n/2)² → fc 에서 −6.02 dB.
 * - Bessel 2: s² + √3 s + 1 (Q = 1/√3, ω0 = ωc 정규화 — 스피커 설계표 관례. −3 dB 는 0.786·fc).
 */
export function normalizedDenominator(alignment: Alignment, order: number): number[] {
  if (alignment === 'butterworth') {
    if (!(Number.isInteger(order) && order >= 1 && order <= 4)) throw new Error('butterworth order must be 1..4')
    return butterworth(order)
  }
  if (alignment === 'linkwitz-riley') {
    if (order !== 2 && order !== 4) throw new Error('linkwitz-riley order must be 2 or 4')
    const b = butterworth(order / 2)
    return polyMul(b, b)
  }
  if (order !== 2) throw new Error('bessel order must be 2')
  return [1, Math.sqrt(3), 1]
}

/** Butterworth 분모: 켤레 극점 쌍 s² + 2 sin((2k−1)π/2n)·s + 1, 홀수 차수면 (s + 1). */
function butterworth(n: number): number[] {
  let d = n % 2 === 1 ? [1, 1] : [1]
  for (let k = 1; k <= Math.floor(n / 2); k++) {
    d = polyMul(d, [1, 2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * n)), 1])
  }
  return d
}

function polyMul(a: readonly number[], b: readonly number[]): number[] {
  const r = new Array<number>(a.length + b.length - 1).fill(0)
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) r[i + j] += a[i] * b[j]
  return r
}

/**
 * 정규화 래더 소자 값 g_k (R = 1, ωc = 1, 소스 쪽부터; g_1 은 직렬 L).
 * 저항 부하 1 Ω, 소스 임피던스 0 에서 V2/V1 = −y21/(1 + y22) 이고 D = m + o (짝/홀 부분) 로 쓰면
 * y22 = m/o, −y21 = 1/o. 부하 쪽에서 y22 를 ∞ 에 대해 연분수 전개하면 병렬 C·직렬 L 이 차례로 나온다.
 */
export function ladderPrototype(alignment: Alignment, order: number): number[] {
  const d = normalizedDenominator(alignment, order)
  let num = d.map((c, i) => (i % 2 === 0 ? c : 0)) // m
  let den = d.map((c, i) => (i % 2 === 1 ? c : 0)) // o
  trim(num)
  trim(den)
  // 차수가 높은 쪽을 분자로: num/den 이 y22 면 병렬, z22 면 직렬 소자
  if (num.length < den.length) [num, den] = [den, num]
  const fromLoad: number[] = []
  while (den.length > 0 && fromLoad.length < order) {
    const k = num[num.length - 1] / den[den.length - 1]
    fromLoad.push(k)
    // num ← num − k·s·den (최고차항은 정확히 상쇄되므로 버림)
    const rem = num.slice()
    for (let i = 0; i < den.length; i++) rem[i + 1] -= k * den[i]
    rem.pop()
    trim(rem)
    num = den
    den = rem
  }
  if (fromLoad.length !== order) throw new Error('ladder synthesis failed')
  return fromLoad.reverse()
}

function trim(p: number[]): void {
  while (p.length > 0 && Math.abs(p[p.length - 1]) < 1e-12) p.pop()
}

/**
 * 로우패스 설계: 직렬 L = g·R/ωc, 병렬 C = g/(R·ωc).
 * (예: Butterworth 2차 L = √2·R/ωc, C = 1/(√2·R·ωc))
 */
export function designLowPass(alignment: Alignment, order: number, fc: number, R: number): FilterDesign {
  const wc = 2 * Math.PI * fc
  const elements = ladderPrototype(alignment, order).map(
    (g, i): LadderElement =>
      i % 2 === 0 ? { type: 'L', position: 'series', value: (g * R) / wc } : { type: 'C', position: 'shunt', value: g / (R * wc) },
  )
  return { kind: 'lowpass', alignment, order, fc, R, elements }
}

/**
 * 하이패스 설계 (s → ωc/s 변환): 직렬 C = 1/(g·R·ωc), 병렬 L = R/(g·ωc).
 * 전달함수 H_HP(s) = H_LP(ωc/s).
 */
export function designHighPass(alignment: Alignment, order: number, fc: number, R: number): FilterDesign {
  const wc = 2 * Math.PI * fc
  const elements = ladderPrototype(alignment, order).map(
    (g, i): LadderElement =>
      i % 2 === 0
        ? { type: 'C', position: 'series', value: 1 / (g * R * wc) }
        : { type: 'L', position: 'shunt', value: R / (g * wc) },
  )
  return { kind: 'highpass', alignment, order, fc, R, elements }
}

export interface ComponentParasitics {
  /** 인덕터 DC 저항 [Ω] (고정값 또는 L[H] → Ω 함수) */
  readonly inductorDcr?: number | ((henry: number) => number)
  /** 커패시터 ESR [Ω] (고정값 또는 C[F] → Ω 함수) */
  readonly capacitorEsr?: number | ((farad: number) => number)
}

function parasitic(p: number | ((v: number) => number) | undefined, value: number): number {
  if (p === undefined) return 0
  return typeof p === 'function' ? p(value) : p
}

/** 소자 임피던스 (기생 저항 직렬 포함): L → R + jωL, C → R + 1/(jωC) */
export function elementImpedance(el: LadderElement, parasitics: ComponentParasitics = {}): ImpedanceFn {
  const v = el.value
  if (el.type === 'L') {
    const r = parasitic(parasitics.inductorDcr, v)
    return (w) => new Complex(r, w * v)
  }
  const r = parasitic(parasitics.capacitorEsr, v)
  return (w) => new Complex(r, -1 / (w * v))
}

/**
 * 래더를 회로에 추가: inNode 에서 시작해 마지막 직렬 소자가 outNode 로 끝난다.
 * 병렬 소자는 바로 앞 직렬 소자의 출력 노드 ↔ GND. 중간 노드 이름은 `${prefix}.n1`, `${prefix}.n2` …
 * 반환: 소스 쪽부터 소자별 분기 (전류 방향: 직렬은 입력→출력, 병렬은 노드→GND).
 */
function addLadder(
  c: Circuit,
  inNode: string,
  outNode: string,
  design: FilterDesign,
  prefix: string,
  parasitics: ComponentParasitics,
): Branch[] {
  const seriesCount = design.elements.filter((e) => e.position === 'series').length
  const branches: Branch[] = []
  let node = inNode
  let s = 0
  design.elements.forEach((el, i) => {
    const label = `${prefix}.${el.type}${i + 1}`
    const z = elementImpedance(el, parasitics)
    if (el.position === 'series') {
      s++
      const next = s === seriesCount ? outNode : `${prefix}.n${s}`
      branches.push(c.impedance(node, next, z, label))
      node = next
    } else {
      branches.push(c.impedance(node, GND, z, label))
    }
  })
  return branches
}

/** 로우패스 래더 추가 (부하는 outNode ↔ GND 에 따로 연결). */
export function addLowPass(
  c: Circuit,
  inNode: string,
  outNode: string,
  design: FilterDesign,
  prefix: string,
  parasitics: ComponentParasitics = {},
): Branch[] {
  if (design.kind !== 'lowpass') throw new Error('addLowPass needs a lowpass design')
  return addLadder(c, inNode, outNode, design, prefix, parasitics)
}

/** 하이패스 래더 추가 (부하는 outNode ↔ GND 에 따로 연결). */
export function addHighPass(
  c: Circuit,
  inNode: string,
  outNode: string,
  design: FilterDesign,
  prefix: string,
  parasitics: ComponentParasitics = {},
): Branch[] {
  if (design.kind !== 'highpass') throw new Error('addHighPass needs a highpass design')
  return addLadder(c, inNode, outNode, design, prefix, parasitics)
}

/**
 * Zobel (임피던스 보정) 망: 드라이버 단자에 병렬로 R–C 직렬.
 *   Rz = factor·Re, Cz = Le / Rz²
 * factor = 1 이면 Re + jωLe 부하와 합성 임피던스가 모든 주파수에서 정확히 Re (상수 저항 회로).
 * 실제 보이스코일은 Le 가 반-인덕터라 흔히 factor ≈ 1.25 를 쓴다.
 */
export function zobel(Re: number, Le: number, factor = 1): { readonly R: number; readonly C: number } {
  const R = factor * Re
  return { R, C: Le / (R * R) }
}

/** Zobel 을 nodeA ↔ nodeB 에 추가 (R → 중간 노드 → C). */
export function addZobel(
  c: Circuit,
  nodeA: string,
  nodeB: string,
  z: { readonly R: number; readonly C: number },
  prefix: string,
): Branch {
  c.resistor(nodeA, `${prefix}.zm`, z.R, `${prefix}.Rz`)
  return c.capacitor(`${prefix}.zm`, nodeB, z.C, `${prefix}.Cz`)
}

/**
 * L-pad (입력 임피던스를 R 로 유지하는 감쇠기). k = 10^(−dB/20):
 *   직렬 Rs = R·(1 − k), 병렬 Rp = R·k/(1 − k)  (부하 R 과 병렬)
 * → 입력 Rs + (Rp‖R) = R, 출력/입력 전압비 = k.
 */
export function lPad(attenuationDb: number, R: number): { readonly series: number; readonly parallel: number } {
  if (!(attenuationDb > 0)) throw new Error('attenuation must be > 0 dB')
  const k = 10 ** (-attenuationDb / 20)
  return { series: R * (1 - k), parallel: (R * k) / (1 - k) }
}
