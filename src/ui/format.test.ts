import { describe, expect, it } from 'vitest'
import { formatHz, interpLog, nearestIndexLog, niceAxisMax, niceCeil, niceTicks } from './format'

describe('format', () => {
  it('niceCeil', () => {
    expect(niceCeil(0.83)).toBe(1)
    expect(niceCeil(1.7)).toBe(2)
    expect(niceCeil(23)).toBe(25)
    expect(niceCeil(48)).toBe(50)
    expect(niceCeil(60)).toBe(100)
  })

  it('niceTicks', () => {
    expect(niceTicks(40, 90, 5)).toEqual([40, 50, 60, 70, 80, 90])
    expect(niceTicks(0, 1.2, 5)).toEqual([0, 0.25, 0.5, 0.75, 1])
  })

  it('formatHz', () => {
    expect(formatHz(20)).toBe('20')
    expect(formatHz(31.5)).toBe('31.5')
    expect(formatHz(1000)).toBe('1k')
    expect(formatHz(12500)).toBe('12.5k')
    expect(formatHz(3150)).toBe('3.15k')
  })

  it('nearestIndexLog / interpLog', () => {
    const f = new Float64Array([10, 100, 1000])
    const v = new Float64Array([0, 10, 20])
    expect(nearestIndexLog(f, 30)).toBe(0)
    expect(nearestIndexLog(f, 40)).toBe(1)
    expect(interpLog(f, v, Math.sqrt(1000))).toBeCloseTo(5, 12)
    expect(interpLog(f, v, 5)).toBe(0)
  })
})

describe('niceAxisMax', () => {
  it('촘촘한 상한', () => {
    expect(niceAxisMax(60.4)).toBe(80)
    expect(niceAxisMax(57)).toBe(60)
    expect(niceAxisMax(5.75)).toBe(6)
    expect(niceAxisMax(11)).toBe(12)
  })
})
