import { describe, expect, it } from 'vitest'
import { autoSheet, COMPANY_STORAGE_KEY, judgeRelease, type KeyValueStore } from '../../game'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { findRelease, foundCompany, readCompany, recordRelease, releaseDate, releaseId, writeCompany } from './companyOps'

function memoryStore(): KeyValueStore & { mem: Map<string, string> } {
  const mem = new Map<string, string>()
  return { mem, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }
}

const draft = { name: '시험 북쉘프', price: 300_000, units: 2 as const, sheet: autoSheet(TWO_WAY_SEALED) }
const report = judgeRelease(TWO_WAY_SEALED, draft)

describe('회사 저장 (메모리 저장소)', () => {
  it('회사 세우기 → 출시 두 번 → 저장 → 불러오기 왕복', () => {
    const store = memoryStore()
    expect(readCompany(store)).toBeNull()
    let c = foundCompany('  황금귀 음향 ')
    expect(c.name).toBe('황금귀 음향')
    const now = new Date('2026-11-22T03:00:00Z')
    const a = recordRelease(c, { draft, scene: TWO_WAY_SEALED, report, now })
    c = a.company
    // 같은 시각에 또 내도 id 가 겹치지 않음
    const b = recordRelease(c, { draft: { ...draft, name: '후속작' }, scene: TWO_WAY_SEALED, report, now })
    c = b.company
    expect(a.release.id).not.toBe(b.release.id)
    expect(writeCompany(store, c)).toBe(true)
    const back = readCompany(store)
    expect(back?.name).toBe('황금귀 음향')
    expect(back?.releases.map((r) => r.draft.name)).toEqual(['시험 북쉘프', '후속작'])
    expect(findRelease(back, b.release.id)?.releasedAt).toBe(now.toISOString())
    expect(findRelease(back, b.release.id)?.scene.name).toBe(TWO_WAY_SEALED.name)
  })

  it('저장소가 없거나 깨졌거나 꽉 차도 죽지 않음', () => {
    expect(readCompany(null)).toBeNull()
    expect(writeCompany(null, foundCompany('가'))).toBe(false)
    const broken = memoryStore()
    broken.mem.set(COMPANY_STORAGE_KEY, '{깨진')
    expect(readCompany(broken)).toBeNull()
    const full: KeyValueStore = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(writeCompany(full, foundCompany('가'))).toBe(false)
  })

  it('회사 이름 검사 · id · 날짜 글자', () => {
    expect(() => foundCompany('   ')).toThrow()
    expect(() => foundCompany('가'.repeat(41))).toThrow()
    const c = foundCompany('가')
    expect(releaseId(c, new Date(0))).toBe('r0')
    expect(releaseDate('2026-01-02T03:04:00')).toBe('2026-01-02 03:04')
    expect(releaseDate('엉터리')).toBe('엉터리')
  })
})
