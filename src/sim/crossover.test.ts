import { describe, expect, it } from 'vitest'
import { Complex } from './complex'
import {
  addHighPass,
  addLowPass,
  addZobel,
  designHighPass,
  designLowPass,
  ladderPrototype,
  lPad,
  zobel,
  type Alignment,
  type ComponentParasitics,
  type FilterDesign,
} from './crossover'
import { Circuit, GND } from './mna'

const R = 8
const FC = 2000
const w = (f: number) => 2 * Math.PI * f
const db = (x: number) => 20 * Math.log10(x)

/** 1 V 전압원 → 필터 → 저항 부하 R. 부하 전압 (복소) */
function filterOut(d: FilterDesign, f: number, par?: ComponentParasitics): Complex {
  const c = new Circuit()
  c.voltageSource('in', GND, 1)
  if (d.kind === 'lowpass') addLowPass(c, 'in', 'out', d, 'x', par)
  else addHighPass(c, 'in', 'out', d, 'x', par)
  c.resistor('out', GND, d.R)
  return c.solve(w(f)).voltage('out')
}

/** 이상적 크기 응답 (설계 코드와 독립인 교과서 식), x = f/fc */
function idealMag(alignment: Alignment, order: number, kind: 'lowpass' | 'highpass', f: number): number {
  const x = kind === 'lowpass' ? f / FC : FC / f
  if (alignment === 'butterworth') return 1 / Math.sqrt(1 + x ** (2 * order))
  if (alignment === 'linkwitz-riley') return 1 / (1 + x ** order) // LR_n = BW_{n/2}² → |H| = 1/(1 + x^n)
  return 1 / Math.hypot(1 - x * x, Math.sqrt(3) * x) // Bessel 2, Q = 1/√3
}

const CASES: { alignment: Alignment; order: number }[] = [
  { alignment: 'butterworth', order: 1 },
  { alignment: 'butterworth', order: 2 },
  { alignment: 'butterworth', order: 3 },
  { alignment: 'butterworth', order: 4 },
  { alignment: 'linkwitz-riley', order: 2 },
  { alignment: 'linkwitz-riley', order: 4 },
  { alignment: 'bessel', order: 2 },
]

describe('정규화 래더 소자 값 (Cauer 전개)', () => {
  it('Butterworth 단일 종단 표값과 일치', () => {
    expect(ladderPrototype('butterworth', 1)).toEqual([1])
    const b2 = ladderPrototype('butterworth', 2)
    expect(b2[0]).toBeCloseTo(Math.SQRT2, 14)
    expect(b2[1]).toBeCloseTo(Math.SQRT1_2, 14)
    const b3 = ladderPrototype('butterworth', 3)
    ;[1.5, 4 / 3, 0.5].forEach((g, i) => expect(b3[i]).toBeCloseTo(g, 13))
    // 4차 표값 (소스 0 Ω, 4자리): 1.5307, 1.5772, 1.0824, 0.3827
    const b4 = ladderPrototype('butterworth', 4)
    ;[1.5307, 1.5772, 1.0824, 0.3827].forEach((g, i) => expect(b4[i]).toBeCloseTo(g, 4))
  })

  it('LR2: L = 2R/ωc, C = 1/(2Rωc); Bessel2: L = √3R/ωc, C = 1/(√3Rωc)', () => {
    const lr2 = designLowPass('linkwitz-riley', 2, FC, R).elements
    expect(lr2[0].value).toBeCloseTo((2 * R) / w(FC), 15)
    expect(lr2[1].value).toBeCloseTo(1 / (2 * R * w(FC)), 18)
    const be = designLowPass('bessel', 2, FC, R).elements
    expect(be[0].value).toBeCloseTo((Math.sqrt(3) * R) / w(FC), 15)
    expect(be[1].value).toBeCloseTo(1 / (Math.sqrt(3) * R * w(FC)), 18)
  })

  it('지원하지 않는 차수는 에러', () => {
    expect(() => designLowPass('butterworth', 5, FC, R)).toThrow()
    expect(() => designLowPass('linkwitz-riley', 3, FC, R)).toThrow()
    expect(() => designHighPass('bessel', 3, FC, R)).toThrow()
  })
})

describe('7. 저항 부하 전달함수 = 이상 공식', () => {
  for (const { alignment, order } of CASES) {
    for (const kind of ['lowpass', 'highpass'] as const) {
      it(`${alignment} ${order}차 ${kind}`, () => {
        const d = kind === 'lowpass' ? designLowPass(alignment, order, FC, R) : designHighPass(alignment, order, FC, R)
        expect(d.elements.length).toBe(order)
        expect(d.elements[0].position).toBe('series')
        // 전 대역 (fc/100 ~ 100·fc): MNA 와 해석식 차이는 반올림 수준 (1e-9 dB)
        for (let k = -40; k <= 40; k++) {
          const f = FC * 10 ** (k / 20)
          expect(db(filterOut(d, f).abs())).toBeCloseTo(db(idealMag(alignment, order, kind, f)), 9)
        }
        const atFc = db(filterOut(d, FC).abs())
        if (alignment === 'butterworth') expect(atFc).toBeCloseTo(-10 * Math.log10(2), 9) // −3.0103 dB
        if (alignment === 'linkwitz-riley') expect(atFc).toBeCloseTo(-20 * Math.log10(2), 9) // −6.0206 dB
        // 저지대역 기울기: 100·fc ↔ 200·fc (HP 는 fc/100 ↔ fc/200).
        // 점근선과의 차이 ~ n·4.3·(fc/f)² dB ≈ 2e-3 dB 이하 → 0.01 dB 허용
        const [f1, f2] = kind === 'lowpass' ? [100 * FC, 200 * FC] : [FC / 100, FC / 200]
        const slope = db(filterOut(d, f2).abs()) - db(filterOut(d, f1).abs())
        expect(Math.abs(slope - -order * db(2))).toBeLessThan(0.01)
      })
    }
  }
})

describe('8. 크로스오버 합', () => {
  /** 같은 1 V 소스에 LP·HP 를 각각 저항 부하와 병렬 연결. 반환 (V_lp, V_hp) */
  function both(alignment: Alignment, order: number, f: number): [Complex, Complex] {
    const c = new Circuit()
    c.voltageSource('in', GND, 1)
    addLowPass(c, 'in', 'lo', designLowPass(alignment, order, FC, R), 'lp')
    addHighPass(c, 'in', 'hi', designHighPass(alignment, order, FC, R), 'hp')
    c.resistor('lo', GND, R)
    c.resistor('hi', GND, R)
    const s = c.solve(w(f))
    return [s.voltage('lo'), s.voltage('hi')]
  }

  it('LR4 LP + HP (같은 극성) 전 대역 평탄 ±0.01 dB — 해석적으로 올패스 (s²−√2s+1)/(s²+√2s+1)', () => {
    for (let k = -60; k <= 60; k++) {
      const [lo, hi] = both('linkwitz-riley', 4, FC * 10 ** (k / 30))
      expect(Math.abs(db(lo.add(hi).abs()))).toBeLessThan(0.01)
      expect(Math.abs(db(lo.add(hi).abs()))).toBeLessThan(1e-9) // 실제로는 반올림 수준
    }
  })

  it('LR2 는 HP 극성 반전 시 평탄, 같은 극성이면 fc 에서 깊은 노치', () => {
    for (let k = -30; k <= 30; k++) {
      const [lo, hi] = both('linkwitz-riley', 2, FC * 10 ** (k / 15))
      expect(Math.abs(db(lo.sub(hi).abs()))).toBeLessThan(1e-9)
    }
    const [lo, hi] = both('linkwitz-riley', 2, FC)
    expect(lo.add(hi).abs()).toBeLessThan(1e-9)
  })
})

describe('기생 저항', () => {
  it('인덕터 DCR: LP 통과대역 이득 = R/(R + ΣDCR)', () => {
    const d = designLowPass('butterworth', 3, FC, R) // 직렬 L 2개
    const g = filterOut(d, 1, { inductorDcr: 0.3 }).abs()
    expect(g).toBeCloseTo(R / (R + 0.6), 6) // 1 Hz: 리액턴스 기여 ~ (f/fc)² 상대
  })

  it('커패시터 ESR 은 함수로도 지정 가능, HP 고역 이득 = R/(R + ΣESR)', () => {
    const d = designHighPass('butterworth', 2, FC, R) // 직렬 C 1개
    const esr = (c: number) => 1e-6 / c
    const g = filterOut(d, 1e7, { capacitorEsr: esr }).abs()
    expect(g).toBeCloseTo(R / (R + esr(d.elements[0].value)), 6)
  })
})

describe('9. Zobel / L-pad', () => {
  it('Re + jωLe 에 Zobel 병렬 → 입력 임피던스 = Re (상수 저항 회로)', () => {
    const Re = 6
    const Le = 0.5e-3
    const zb = zobel(Re, Le)
    expect(zb.R).toBe(Re)
    expect(zb.C).toBeCloseTo(Le / (Re * Re), 18)
    for (const f of [10, 100, 1e3, 5e3, 20e3, 100e3]) {
      const c = new Circuit()
      const src = c.voltageSource('t', GND, 1)
      c.resistor('t', 'm', Re)
      c.inductor('m', GND, Le)
      addZobel(c, 't', GND, zb, 'zb')
      const zin = new Complex(1).div(c.solve(w(f)).current(src).neg())
      expect(zin.re).toBeCloseTo(Re, 9)
      expect(zin.im).toBeCloseTo(0, 9)
    }
    // Zobel 없으면 20 kHz 에서 |Z| ≈ √(Re² + (ωLe)²) ≈ 63 Ω
    expect(Math.hypot(Re, w(20e3) * Le)).toBeGreaterThan(60)
  })

  it('L-pad: 입력 임피던스 R 유지, 감쇠 = 지정 dB', () => {
    for (const a of [1, 3, 6, 10]) {
      const p = lPad(a, R)
      const shunt = (p.parallel * R) / (p.parallel + R)
      expect(p.series + shunt).toBeCloseTo(R, 12)
      expect(db(shunt / (p.series + shunt))).toBeCloseTo(-a, 12)
    }
    expect(() => lPad(0, R)).toThrow()
  })
})
