import { describe, expect, it } from 'vitest'
import { autoSheet } from '../../game'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { runReleaseJob, type ReleaseProgress } from './releaseJob'

describe('출시 계산 요청', () => {
  it('출시 판정은 단계 진행률을 같은 id 로 차례대로 보낸 뒤 답 하나', () => {
    const got: ReleaseProgress[] = []
    const draft = { name: '시험 북쉘프', price: 300_000, units: 2 as const, sheet: autoSheet(TWO_WAY_SEALED) }
    const r = runReleaseJob({ id: 7, kind: 'judge', scene: TWO_WAY_SEALED, draft }, (p) => got.push(p))
    expect(r.kind).toBe('judge')
    expect(got.length).toBeGreaterThan(3)
    for (const p of got) expect(p).toMatchObject({ id: 7, kind: 'progress' })
    for (let i = 1; i < got.length; i++) expect(got[i].done).toBeGreaterThan(got[i - 1].done)
    expect(got.every((p) => p.done <= p.total && p.total === got[0].total)).toBe(true)
    // 마지막은 "끝" (done = total)
    expect(got[got.length - 1].done).toBe(got[0].total)
  })
})
