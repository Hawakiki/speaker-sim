import { describe, expect, it } from 'vitest'
import { DEG, domeBasisDiameter, inchText, LITER, MM, nominalInches, parseUnitInput } from './units'

describe('인치 계산기', () => {
  it('mm 칸: 인치·cm·mm 뒤붙이를 mm 로', () => {
    for (const t of ['6.5"', '6.5″', '6.5 in', '6.5inch', '6.5 인치', "6.5''"]) expect(parseUnitInput(t, MM), t).toBeCloseTo(165.1, 9)
    expect(parseUnitInput('1"', MM)).toBeCloseTo(25.4, 12)
    expect(parseUnitInput('16.5cm', MM)).toBeCloseTo(165, 12)
    expect(parseUnitInput('130 mm', MM)).toBe(130)
    expect(parseUnitInput('130', MM)).toBe(130)
    expect(parseUnitInput('6,5"', MM)).toBeCloseTo(165.1, 9)
  })

  it('mm 가 아닌 칸은 뒤붙이를 받지 않고, 이상한 글자는 null', () => {
    expect(parseUnitInput('6.5"', LITER)).toBeNull()
    expect(parseUnitInput('30', DEG)).toBe(30)
    expect(parseUnitInput('abc"', MM)).toBeNull()
    expect(parseUnitInput('"', MM)).toBeNull()
  })

  it('인치 글자', () => {
    expect(inchText(0.1651)).toBe('6.5″')
    expect(inchText(0.13)).toBe('5.12″')
    expect(inchText(0.16, 1)).toBe('6.3″')
  })

  it('시판 표기: 콘은 프레임, 돔은 돔·코일 지름 기준으로 가까운 등급', () => {
    expect(nominalInches('cone', 0.16)).toBe(6.5)
    expect(nominalInches('cone', 0.165)).toBe(6.5)
    expect(nominalInches('cone', 0.26)).toBe(10)
    expect(nominalInches('cone', 0.39)).toBe(15)
    expect(nominalInches('dome', 0.0254)).toBe(1)
    expect(nominalInches('dome', 0.028)).toBe(1.1)
    expect(nominalInches('dome', 0.019)).toBe(0.75)
    expect(nominalInches('dome', 0.075)).toBe(3)
    // 돔 우퍼: 유효 160 mm − 서라운드 12 mm = 몸통 148 mm (코일 50 mm 보다 큼) → 6.5″
    expect(domeBasisDiameter(0.16, 0.012, 0.05)).toBeCloseTo(0.148, 12)
    expect(nominalInches('dome', domeBasisDiameter(0.16, 0.012, 0.05))).toBe(6.5)
    // 1" 트위터: 몸통 26.5 mm ≈ 코일 25.4 mm → 1″
    expect(nominalInches('dome', domeBasisDiameter(0.03, 0.0035, 0.0254))).toBe(1)
  })
})
