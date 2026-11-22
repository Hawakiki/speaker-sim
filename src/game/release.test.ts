import { describe, expect, it } from 'vitest'
import { TWO_WAY_SEALED } from '../scene/examples'
import { addRelease, autoSheet, judgeRelease, loadCompany, newCompany, saveCompany, type KeyValueStore } from '.'

describe('게임 G1 계약', () => {
  it('자동 스펙표 → 판정 → 회사 기록 → 저장·불러오기 왕복', () => {
    const sheet = autoSheet(TWO_WAY_SEALED)
    expect(sheet.claims.length).toBeGreaterThan(0)
    const draft = { name: '테스트 북쉘프', price: 300_000, units: 2 as const, sheet }
    const report = judgeRelease(TWO_WAY_SEALED, draft)
    for (const v of Object.values(report.scores)) expect(v >= 0 && v <= 100).toBe(true)
    const company = addRelease(newCompany('테스트 음향'), { id: 'r1', releasedAt: '2026-11-22T00:00:00Z', draft, scene: TWO_WAY_SEALED, report })
    const mem = new Map<string, string>()
    const store: KeyValueStore = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }
    saveCompany(store, company)
    expect(loadCompany(store)?.releases.length).toBe(1)
  })
})
