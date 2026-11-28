import { describe, expect, it } from 'vitest'
import { AD_CATALOG, autoSheet, measureProduct, type SpecClaim, type SpecSheet } from '../../game'
import { TWO_WAY_SEALED } from '../../scene/examples'
import {
  addableClaims,
  addClaim,
  claimDiffs,
  claimKey,
  claimText,
  CONDITION_FIELDS,
  draftProblems,
  driverUnits,
  formatWon,
  honestFor,
  numberChoices,
  omitCondition,
  parseChoice,
  parseWon,
  removeClaim,
  resetClaim,
  resetHonest,
  setAd,
  setAdValue,
  setClaim,
  setGraph,
} from './sheetOps'

// 정직값은 src/game 이 정한다 (숫자가 바뀔 수 있음) → 특정 숫자 대신 정직값과의 관계만 본다
const scene = TWO_WAY_SEALED
const measured = measureProduct(scene)
const honest = autoSheet(scene, measured)

/** 시험용: 빠진 종류가 있어도 돌도록 정직값 + 추가 목록에서 종류 하나를 찾아 넣는다 */
function withKind<K extends SpecClaim['kind']>(sheet: SpecSheet, kind: K): { sheet: SpecSheet; index: number } {
  let s = sheet
  if (!s.claims.some((c) => c.kind === kind)) {
    const a = addableClaims(s, honest, measured, scene).find((x) => x.claim.kind === kind)
    if (!a) throw new Error(`추가할 수 없음: ${kind}`)
    s = addClaim(s, a.claim)
  }
  return { sheet: s, index: s.claims.findIndex((c) => c.kind === kind) }
}

describe('스펙표 편집 (순수)', () => {
  it('정직한 시작값은 정직값과 다른 칸이 없음', () => {
    for (const c of honest.claims) expect(claimDiffs(c, honestFor(c, honest))).toEqual([])
  })

  it('주장 숫자 고치기 → 다른 칸 표시, 원본은 그대로 (불변)', () => {
    const { sheet, index } = withKind(resetHonest(honest), 'power')
    const c = sheet.claims[index]
    if (c.kind !== 'power') throw new Error()
    const next = setClaim(sheet, index, { ...c, watts: c.watts * 400 })
    const nc = next.claims[index]
    expect(nc.kind === 'power' && nc.watts).toBe(c.watts * 400)
    expect(claimDiffs(nc, honestFor(nc, honest)).map((d) => d.field)).toEqual(['watts'])
    expect(sheet.claims[index]).toBe(c)
  })

  it('종류가 다른 주장으로는 못 바꿈', () => {
    const { sheet, index } = withKind(resetHonest(honest), 'weight')
    expect(() => setClaim(sheet, index, { kind: 'crossover', hz: [] })).toThrow()
  })

  it('조건 생략 → null, 생략 못 하는 칸은 거부', () => {
    const { sheet, index } = withKind(resetHonest(honest), 'sensitivity')
    const s1 = omitCondition(sheet, index, 'drive')
    const c1 = s1.claims[index]
    expect(c1.kind === 'sensitivity' && c1.drive).toBeNull()
    expect(claimDiffs(c1, honestFor(c1, honest)).some((d) => d.field === 'drive' && d.honest !== '생략')).toBe(true)
    expect(() => omitCondition(sheet, index, 'db')).toThrow()
    // 모든 조건 칸은 생략 가능
    for (const f of CONDITION_FIELDS.sensitivity) {
      const c = omitCondition(sheet, index, f).claims[index] as unknown as Record<string, unknown>
      expect(c[f]).toBeNull()
    }
  })

  it('정직하게 되돌리기: 주장·그래프·광고 모두', () => {
    const { sheet, index } = withKind(resetHonest(honest), 'frequencyRange')
    const c = sheet.claims[index]
    if (c.kind !== 'frequencyRange') throw new Error()
    let s = setClaim(sheet, index, { ...c, low: c.low / 2, toleranceDb: null })
    s = setGraph(s, 'distortion', false)
    s = setAd(s, Object.keys(AD_CATALOG)[0], true)
    const r = resetHonest(honest)
    expect(r).toEqual(honest)
    expect(r).not.toBe(honest)
    // 한 줄만 되돌리기
    const one = resetClaim(s, index, honest)
    expect(one.claims[index]).toEqual(honestFor(c, honest))
    expect(one.graphs.distortion).toBe(false)
  })

  it('주장 추가·삭제: 같은 주장 두 번은 거부', () => {
    const s = removeClaim(resetHonest(honest), honest.claims.findIndex((c) => c.kind === 'weight'))
    const add = addableClaims(s, honest, measured, scene)
    expect(add.length).toBeGreaterThan(0)
    const s2 = addClaim(s, add[0].claim)
    expect(s2.claims.length).toBe(s.claims.length + 1)
    expect(() => addClaim(s2, add[0].claim)).toThrow()
    expect(addableClaims(s2, honest, measured, scene).some((a) => a.key === add[0].key)).toBe(false)
    const s3 = removeClaim(s2, s2.claims.length - 1)
    expect(s3.claims.map(claimKey)).toEqual(s.claims.map(claimKey))
  })

  it('유닛마다 크기 주장 (재질이 있는 유닛은 재질 주장도)', () => {
    const units = driverUnits(scene)
    expect(units.length).toBeGreaterThanOrEqual(2)
    const keys = new Set([...honest.claims.map(claimKey), ...addableClaims(honest, honest, measured, scene).map((a) => a.key)])
    for (const u of units) {
      expect(keys.has(`driverSize:${u.connectorId}`)).toBe(true)
      if (u.material) expect(keys.has(`material:${u.connectorId}`)).toBe(true)
    }
  })

  it('광고 문구: 값 받는 문구는 숫자, 없는 문구는 거부', () => {
    const withValue = Object.keys(AD_CATALOG).find((k) => AD_CATALOG[k].valueLabel)
    if (withValue) {
      const s = setAdValue(setAd(honest, withValue, true), withValue, 20000)
      expect(s.ads.find((a) => a.id === withValue)?.value).toBe(20000)
      expect(setAd(s, withValue, false).ads.some((a) => a.id === withValue)).toBe(false)
    }
    expect(() => setAd(honest, '없는문구', true)).toThrow()
  })

  it('조건 고르기 목록: 맨 앞 생략, 지금 값 포함', () => {
    const o = numberChoices([1, 2], 1.5, (v) => `${v}`)
    expect(o[0].value).toBe('omit')
    expect(o.map((x) => x.value)).toEqual(['omit', '1', '1.5', '2'])
    expect(parseChoice('omit')).toBeNull()
    expect(parseChoice('3')).toBe(3)
  })

  it('글자: 스펙표 한 줄 · 원 · 가격 입력', () => {
    expect(claimText({ kind: 'frequencyRange', low: 45, high: 20000, toleranceDb: 3 })).toBe('주파수 응답 45Hz – 20kHz ±3 dB')
    expect(claimText({ kind: 'frequencyRange', low: 45, high: 20000, toleranceDb: null })).toBe('주파수 응답 45Hz – 20kHz')
    expect(claimText({ kind: 'power', watts: 20000, rating: 'pmpo' })).toBe('허용 입력 20000 W PMPO')
    expect(formatWon(1234567)).toBe('1,234,567 원')
    expect(parseWon('1,200,000')).toBe(1_200_000)
    expect(parseWon('45만')).toBe(450_000)
    expect(parseWon('45만 원')).toBe(450_000)
    expect(parseWon('abc')).toBeNull()
    expect(draftProblems({ name: ' ', price: 0 }).length).toBe(2)
    expect(draftProblems({ name: '북쉘프', price: 300_000 })).toEqual([])
  })
})
