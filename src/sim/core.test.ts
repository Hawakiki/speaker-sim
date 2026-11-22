import { describe, expect, it } from 'vitest'
import { Complex, parallel } from './complex'
import { solveComplexInPlace } from './linalg'
import { Circuit, GND } from './mna'

describe('Complex', () => {
  it('사칙연산 / 크기 / 병렬', () => {
    const a = new Complex(3, 4)
    expect(a.abs()).toBeCloseTo(5, 15)
    const q = a.div(new Complex(1, -2)) // (3+4j)/(1−2j) = −1+2j
    expect(q.re).toBeCloseTo(-1, 14)
    expect(q.im).toBeCloseTo(2, 14)
    expect(a.mul(a.inv()).re).toBeCloseTo(1, 14)
    expect(parallel(new Complex(2), new Complex(2)).re).toBeCloseTo(1, 14)
  })
})

describe('solveComplexInPlace', () => {
  it('알려진 해를 복원', () => {
    const n = 3
    const A = [
      [new Complex(4, 1), new Complex(-1, 0), new Complex(0, 2)],
      [new Complex(1, -1), new Complex(5, 0), new Complex(1, 1)],
      [new Complex(0, 3), new Complex(2, -2), new Complex(1e6, 0)], // 스케일 차이 큰 행
    ]
    const x = [new Complex(1, 2), new Complex(-3, 0.5), new Complex(0.25, -1)]
    const aRe = new Float64Array(n * n)
    const aIm = new Float64Array(n * n)
    const bRe = new Float64Array(n)
    const bIm = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      let s = new Complex(0)
      for (let k = 0; k < n; k++) {
        aRe[i * n + k] = A[i][k].re
        aIm[i * n + k] = A[i][k].im
        s = s.add(A[i][k].mul(x[k]))
      }
      bRe[i] = s.re
      bIm[i] = s.im
    }
    solveComplexInPlace(n, aRe, aIm, bRe, bIm)
    for (let i = 0; i < n; i++) {
      expect(bRe[i]).toBeCloseTo(x[i].re, 10)
      expect(bIm[i]).toBeCloseTo(x[i].im, 10)
    }
  })

  it('특이 행렬은 에러', () => {
    const aRe = new Float64Array([1, 2, 2, 4])
    const aIm = new Float64Array(4)
    expect(() => solveComplexInPlace(2, aRe, aIm, new Float64Array(2), new Float64Array(2))).toThrow(/singular/)
  })
})

describe('Circuit (MNA)', () => {
  it('전압 분배', () => {
    const c = new Circuit()
    c.voltageSource('in', GND, 10)
    c.resistor('in', 'mid', 1000)
    c.resistor('mid', GND, 3000)
    expect(c.solve(1).voltage('mid').re).toBeCloseTo(7.5, 10)
  })

  it('직렬 RLC 공진에서 전류 = V/R, 위상 0', () => {
    const L = 1e-3
    const C = 10e-6
    const c = new Circuit()
    const src = c.voltageSource('in', GND, 1)
    c.resistor('in', 'a', 10)
    c.inductor('a', 'b', L)
    c.capacitor('b', GND, C)
    const i = c.solve(1 / Math.sqrt(L * C)).current(src).neg()
    expect(i.re).toBeCloseTo(0.1, 10)
    expect(i.im).toBeCloseTo(0, 10)
  })

  it('자이레이터: Zin = r²/Z', () => {
    const c = new Circuit()
    const src = c.voltageSource('in', GND, 1)
    c.gyrator('in', GND, 'out', GND, 5)
    c.resistor('out', GND, 2)
    const zin = new Complex(1).div(c.solve(100).current(src).neg())
    expect(zin.re).toBeCloseTo(12.5, 10)
    expect(zin.im).toBeCloseTo(0, 10)
  })

  it('트랜스포머: Zin = n²Z, V1 = n·V2', () => {
    const c = new Circuit()
    const src = c.voltageSource('in', GND, 1)
    c.transformer('in', GND, 'out', GND, 0.01)
    c.resistor('out', GND, 1000)
    const sol = c.solve(100)
    const zin = new Complex(1).div(sol.current(src).neg())
    expect(zin.re).toBeCloseTo(0.1, 10)
    expect(sol.voltage('out').re).toBeCloseTo(100, 8)
  })

  it('떠 있는 노드는 에러', () => {
    const c = new Circuit()
    c.voltageSource('in', GND, 1)
    c.resistor('x', 'y', 10)
    expect(() => c.solve(1)).toThrow(/singular/)
  })
})

describe('주파수 의존 전압원', () => {
  it('V(ω) 함수를 주면 주파수마다 그 값으로 구동', () => {
    const c = new Circuit()
    c.voltageSource('in', GND, (w) => new Complex(w / 100, 0))
    c.resistor('in', GND, 10)
    expect(c.solve(100).voltage('in').re).toBeCloseTo(1, 12)
    expect(c.solve(500).voltage('in').re).toBeCloseTo(5, 12)
  })
})
