import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { wayCards } from '../wayCards'
import { partValueText, readLadder } from './ladder'
import { clampRect, MIN_WINDOW, presetRect } from './windowRect'

describe('떠 있는 창 자리', () => {
  it('clampRect: 화면 밖으로 못 나가고, 최소~화면 크기', () => {
    expect(clampRect({ x: -50, y: 900, w: 500, h: 400 }, 1600, 1000)).toEqual({ x: 0, y: 600, w: 500, h: 400 })
    expect(clampRect({ x: 10, y: 10, w: 100, h: 50 }, 1600, 1000)).toEqual({ x: 10, y: 10, w: MIN_WINDOW.w, h: MIN_WINDOW.h })
    expect(clampRect({ x: 10, y: 10, w: 5000, h: 5000 }, 1600, 1000)).toEqual({ x: 0, y: 0, w: 1600, h: 1000 })
  })

  it('presetRect: 오른쪽 절반 · 가운데 · 최대화 모두 화면 안', () => {
    for (const k of ['right', 'center', 'max'] as const) {
      const r = presetRect(k, 1600, 1000)
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.w).toBeLessThanOrEqual(1600)
      expect(r.y + r.h).toBeLessThanOrEqual(1000)
    }
    expect(presetRect('right', 1600, 1000).x).toBe(800)
  })
})

describe('회로도 사다리 읽기', () => {
  it('2웨이 우퍼: 직렬 L1 → 노드에서 gnd 로 C1, Zobel (Rz–Cz 직렬 가지)', () => {
    const c = wayCards(TWO_WAY_SEALED)[0]
    const lad = readLadder(c.parts, 'amp', 'w+')
    expect(lad?.series.map((p) => p.id)).toEqual(['L1'])
    expect(lad?.shunts.map((s) => s.map((x) => x.parts.map((p) => p.id).join('-')))).toEqual([[], ['C1', 'Rz-Cz']])
  })

  it('2웨이 트위터: C2 → (L2) → Rs → (Rp), 값 글자', () => {
    const c = wayCards(TWO_WAY_SEALED)[1]
    const lad = readLadder(c.parts, 'amp', 't+')
    expect(lad?.series.map((p) => p.id)).toEqual(['C2', 'Rs'])
    expect(lad?.shunts.map((s) => s.map((x) => x.parts[0].id))).toEqual([[], ['L2'], ['Rp']])
    expect(partValueText({ id: 'x', kind: 'L', a: 'a', b: 'b', henries: 0.47e-3, dcr: 0 })).toBe('0.47 mH')
    expect(partValueText({ id: 'x', kind: 'C', a: 'a', b: 'b', farads: 6.8e-6, esr: 0 })).toBe('6.8 µF')
  })

  it('필터 없음 (앰프에 바로) 은 빈 사다리, 사다리가 아니면 null', () => {
    expect(readLadder([], 'wf+', 'wf+')).toEqual({ series: [], shunts: [[]] })
    expect(wayCards(HIDDEN_WOOFER_COAX)[0].parts).toEqual([])
    // 두 직렬 경로 (다리) 는 사다리가 아님
    const bridge = [
      { id: 'a', kind: 'R', a: 'amp', b: 'x', ohms: 1 },
      { id: 'b', kind: 'R', a: 'amp', b: 'x', ohms: 1 },
    ] as const
    expect(readLadder(bridge, 'amp', 'x')).toBeNull()
  })
})
