import { describe, expect, it } from 'vitest'
import { BANDPASS_4TH, TWO_WAY_SEALED } from '../scene/examples'
import { commit, createHistory, HISTORY_LIMIT, redo, undo } from './history'
import { moveEnclosure } from './ops'

describe('히스토리', () => {
  it('commit → undo → redo 왕복, 새 commit 은 future 를 비움', () => {
    const a = TWO_WAY_SEALED
    const b = moveEnclosure(a, 'box', [0.1, 0.17, 0])
    const c = moveEnclosure(b, 'box', [0.2, 0.17, 0])
    let h = commit(commit(createHistory(a), b), c)
    expect(h.past).toEqual([a, b])
    h = undo(h)
    expect(h.present).toBe(b)
    h = undo(h)
    expect(h.present).toBe(a)
    expect(undo(h)).toBe(h)
    h = redo(h)
    expect(h.present).toBe(b)
    h = commit(h, BANDPASS_4TH)
    expect(h.future).toEqual([])
    expect(redo(h)).toBe(h)
  })

  it('같은 객체는 기록 안 함, 같은 mergeKey 연속은 1건', () => {
    const a = TWO_WAY_SEALED
    let h = commit(createHistory(a), a)
    expect(h.past).toHaveLength(0)
    let s = a
    for (let i = 1; i <= 5; i++) {
      s = moveEnclosure(s, 'box', [i * 0.01, 0.17, 0])
      h = commit(h, s, 'nudge:box')
    }
    expect(h.past).toEqual([a])
    expect(undo(h).present).toBe(a)
    // 키가 바뀌면 새 기록
    h = commit(h, moveEnclosure(s, 'box', [0, 0.17, 0]), 'nudge:other')
    expect(h.past).toHaveLength(2)
    // 되돌린 뒤에는 같은 키라도 합치지 않음
    const u = undo(h)
    expect(commit(u, moveEnclosure(u.present, 'box', [0.5, 0.17, 0]), 'nudge:other').past).toHaveLength(2)
  })

  it(`최대 ${HISTORY_LIMIT} 단계만 보관`, () => {
    let h = createHistory(TWO_WAY_SEALED)
    let s = TWO_WAY_SEALED
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) {
      s = moveEnclosure(s, 'box', [i * 0.001, 0.17, 0])
      h = commit(h, s)
    }
    expect(h.past).toHaveLength(HISTORY_LIMIT)
  })
})
