import { describe, expect, it } from 'vitest'
import { BANDPASS_4TH, TWO_WAY_SEALED } from '../scene/examples'
import { geometryIssues } from '../scene/geometry'
import { validateSceneRefs } from '../scene/validate'
import { addFromLibrary, addTargetFor, dropFromLibrary, LIBRARY } from './library'
import { pickEnclosure } from './pick'
import { validSelection } from './selection'

const item = (id: string) => {
  const i = LIBRARY.find((x) => x.id === id)
  if (!i) throw new Error(id)
  return i
}

describe('라이브러리 추가 (클릭)', () => {
  it('선택 없음 → 첫 상자 앞면, 부품은 빈 자리에, 새 부품 선택', () => {
    const r = addFromLibrary(TWO_WAY_SEALED, item('port-round'), null)
    const c = r.scene.connectors.at(-1)
    expect(r.selection).toEqual({ kind: 'connector', id: c?.id })
    expect(c?.mount).toMatchObject({ kind: 'face', face: '+z' })
    expect([...validateSceneRefs(r.scene), ...geometryIssues(r.scene)]).toEqual([])
  })

  it('상자 + 아랫면 선택 → 아랫면(다운파이어링), 칸막이 선택 → 칸막이 위', () => {
    const big = { ...TWO_WAY_SEALED, enclosures: [{ ...TWO_WAY_SEALED.enclosures[0], size: [0.4, 0.34, 0.4] as const }] }
    const r = addFromLibrary(big, item('driver:pb165'), { kind: 'enclosure', id: 'box', face: '-y' })
    expect(r.scene.connectors.at(-1)?.mount).toMatchObject({ face: '-y' })
    expect(addTargetFor(BANDPASS_4TH, { kind: 'divider', enclosureId: 'box', id: 'div' })).toEqual({
      kind: 'divider',
      enclosureId: 'box',
      dividerId: 'div',
    })
    expect(addTargetFor(BANDPASS_4TH, { kind: 'connector', id: 'port' })).toEqual({ kind: 'face', enclosureId: 'box', face: '+z' })
  })

  it('칸막이: 선택 면의 축 (윗면 → y 축), 기존 칸막이가 있으면 그 축', () => {
    const r = addFromLibrary(TWO_WAY_SEALED, item('divider'), { kind: 'enclosure', id: 'box', face: '+y' })
    expect(r.scene.enclosures[0].dividers[0]).toMatchObject({ axis: 'y', at: 0.5 })
    expect(r.scene.chambers).toHaveLength(2)
    const b = addFromLibrary(BANDPASS_4TH, item('divider'), { kind: 'enclosure', id: 'box', face: '+x' })
    expect(b.scene.enclosures[0].dividers.map((d) => d.axis)).toEqual(['z', 'z'])
  })

  it('상자: 기존 상자 오른쪽 바닥에', () => {
    const r = addFromLibrary(TWO_WAY_SEALED, item('box'), null)
    const e = r.scene.enclosures[1]
    expect(e.position[1]).toBeCloseTo(e.size[1] / 2, 12)
    expect(e.position[0]).toBeGreaterThan(0.2)
    expect(r.selection).toEqual({ kind: 'enclosure', id: e.id })
  })

  it('상자가 없으면 이유와 함께 거부', () => {
    const empty = { ...TWO_WAY_SEALED, enclosures: [], chambers: [], connectors: [] }
    expect(() => addFromLibrary(empty, item('port-round'), null)).toThrow(/상자가 없습니다/)
  })
})

describe('라이브러리 끌어 놓기', () => {
  it('면 위 맞은 점에 놓기 (스냅 5 mm)', () => {
    const e = TWO_WAY_SEALED.enclosures[0]
    const hit = pickEnclosure(e, [0.0712, 0.2012, 2], [0, 0, -1])
    const r = dropFromLibrary(TWO_WAY_SEALED, item('port-round'), hit, null)
    // 앞면 uv = (0.0712, 0.2012 − 0.17) → 스냅 (0.07, 0.03): 우퍼·트위터와 겹치지 않는 자리라 그대로
    const c = r.scene.connectors.at(-1)
    expect(c?.mount.uv[0]).toBeCloseTo(0.07, 9)
    expect(c?.mount.uv[1]).toBeCloseTo(0.03, 9)
  })

  it('옆면에 칸막이를 놓으면 그 점을 지나는 위치', () => {
    const e = BANDPASS_4TH.enclosures[0]
    // +x 면, z = 0.1 지점 → z 축 칸막이 at = (0.1 + 0.282) / 0.564
    const hit = pickEnclosure(e, [2, 0.18, 0.1], [-1, 0, 0])
    const r = dropFromLibrary(BANDPASS_4TH, item('divider'), hit, null)
    const d = r.scene.enclosures[0].dividers.find((x) => x.id !== 'div')
    expect(d?.axis).toBe('z')
    expect(d?.at).toBeCloseTo((0.1 + 0.282) / 0.564, 6)
  })

  it('상자는 바닥 교점, 빗나가면 이유', () => {
    const r = dropFromLibrary(TWO_WAY_SEALED, item('box'), null, [1.0012, 0, -0.4988])
    expect(r.scene.enclosures[1].position).toEqual([1, 0.2, -0.5])
    expect(() => dropFromLibrary(TWO_WAY_SEALED, item('box'), null, null)).toThrow(/바닥/)
    expect(() => dropFromLibrary(TWO_WAY_SEALED, item('pr'), null, null)).toThrow(/면 위/)
  })
})

describe('선택 유효성', () => {
  it('지워진 객체를 가리키면 null', () => {
    expect(validSelection(TWO_WAY_SEALED, { kind: 'connector', id: 'woofer' })).toEqual({ kind: 'connector', id: 'woofer' })
    expect(validSelection(TWO_WAY_SEALED, { kind: 'connector', id: 'gone' })).toBeNull()
    expect(validSelection(BANDPASS_4TH, { kind: 'divider', enclosureId: 'box', id: 'div' })).not.toBeNull()
    expect(validSelection(TWO_WAY_SEALED, { kind: 'divider', enclosureId: 'box', id: 'div' })).toBeNull()
    expect(validSelection(TWO_WAY_SEALED, { kind: 'chamber', id: 'main' })).not.toBeNull()
    expect(validSelection(TWO_WAY_SEALED, null)).toBeNull()
  })
})
