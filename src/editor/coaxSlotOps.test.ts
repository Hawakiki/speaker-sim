import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../scene/examples'
import { faceFrame, footprintRadius, geometryIssues } from '../scene/geometry'
import type { DriverConnector, SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { addChannel } from './dspOps'
import { addConnector, clampUv, defaultDriveNodes, duplicateConnector, findFreeSpot, moveConnector, nameWithNumber, resizeFace, updateConnector } from './ops'

const clean = (s: SpeakerScene) => expect([...validateSceneRefs(s), ...geometryIssues(s)]).toEqual([])
const driver = (s: SpeakerScene, id: string) => s.connectors.find((x) => x.id === id) as DriverConnector
const MDF = 0.018

describe('동축 유닛 추가 · 모델 변경', () => {
  it('패시브: HF 단자가 앰프 노드에 병렬로 생김', () => {
    const s = addConnector(TWO_WAY_SEALED, {
      id: 'cx',
      template: { kind: 'driver', modelId: 'cx110' },
      target: { kind: 'face', enclosureId: 'box', face: '-z' },
    })
    expect(driver(s, 'cx').terminals).toEqual({ plus: 'amp', minus: 'gnd' })
    expect(driver(s, 'cx').hfTerminals).toEqual({ plus: 'amp', minus: 'gnd' })
    clean(s)
  })

  it('액티브: 빈 채널 노드부터 (LF → 첫 빈 채널, HF → 둘째), 모자라면 첫 채널', () => {
    let s = addChannel(HIDDEN_WOOFER_COAX, { id: 'chX', node: 'x+' })
    s = addChannel(s, { id: 'chY', node: 'y+' })
    expect(defaultDriveNodes(s, 3)).toEqual(['x+', 'y+', 'wf+'])
    const t = addConnector(s, { id: 'cx2', template: { kind: 'driver', modelId: 'cx110' }, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    expect(driver(t, 'cx2').terminals.plus).toBe('x+')
    expect(driver(t, 'cx2').hfTerminals?.plus).toBe('y+')
    clean(t)
    // 일반 우퍼도 액티브에선 ampNode (망에 없음) 가 아니라 채널 노드
    const u = addConnector(HIDDEN_WOOFER_COAX, { id: 'w3', template: { kind: 'driver', modelId: 'lw130' }, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    expect(driver(u, 'w3').terminals.plus).toBe('wf+')
    clean(u)
  })

  it('모델 변경: 동축 → 일반이면 HF 단자 제거, 다시 동축이면 생성', () => {
    const s = updateConnector(HIDDEN_WOOFER_COAX, 'coax', { modelId: 'md75' })
    expect('hfTerminals' in driver(s, 'coax')).toBe(false)
    clean(s)
    const t = updateConnector(TWO_WAY_SEALED, 'tweeter', { modelId: 'cx110' })
    expect(driver(t, 'tweeter').hfTerminals).toEqual({ plus: 'amp', minus: 'gnd' })
    // 복제해도 HF 단자 유지
    const d = duplicateConnector(HIDDEN_WOOFER_COAX, 'coax', 'coax2')
    expect(driver(d, 'coax2').hfTerminals).toEqual(driver(d, 'coax').hfTerminals)
  })
})

describe('복제 이름', () => {
  it('끝 번호를 떼고 장면 안 다음 번호 ("우퍼 2 2 2" 처럼 쌓이지 않음)', () => {
    let s = TWO_WAY_SEALED
    for (let k = 0; k < 4; k++) s = duplicateConnector(s, s.connectors[s.connectors.length - 1].id)
    expect(s.connectors.map((c) => c.name)).toEqual(['우퍼', '트위터', '트위터 2', '트위터 3', '트위터 4', '트위터 5'])
    // 중간 번호가 비어도 겹치지 않는 가장 큰 번호 다음
    const t = duplicateConnector(TWO_WAY_SEALED, 'woofer')
    const u = duplicateConnector(t, 'woofer')
    expect(u.connectors.map((c) => c.name)).toEqual(['우퍼', '트위터', '우퍼 2', '우퍼 3'])
    expect(nameWithNumber(u, '우퍼 2')).toBe('우퍼 4')
    expect(nameWithNumber(u, '서브 (L) 1')).toBe('서브 (L) 1')
    expect(nameWithNumber(u, '우퍼 3')).toBe('우퍼 4')
  })
})

describe('사각 포트 (슬롯) 배치: 사각 footprint 로 clamp·빈 자리', () => {
  const slot = HIDDEN_WOOFER_COAX.connectors.find((c) => c.id === 'slotPort')
  if (!slot || slot.kind !== 'port' || slot.crossSection.shape !== 'rect') throw new Error('slot')
  const f = faceFrame(HIDDEN_WOOFER_COAX.enclosures[0], '+z')

  it('clampUv: u 는 폭/2, v 는 높이/2 만큼만 안쪽 (외접원이면 v 가 막힘)', () => {
    // 면 반폭 120 × 190 mm, 슬롯 160 × 16 mm → u 범위 ±40 mm, v 범위 ±182 mm
    const fp = { kind: 'rect', hu: 0.08, hv: 0.008 } as const
    expect(clampUv(f, fp, [1, -1])).toEqual([0.12 - 0.08, -(0.19 - 0.008)])
    // 외접원 반경 ≈ 80.8 mm 로 clamp 하면 v 가 −109 mm 까지만 → 바닥 슬롯 칸 (v ≈ −152 mm) 에 못 둠
    expect(footprintRadius(HIDDEN_WOOFER_COAX, slot)).toBeCloseTo(Math.hypot(0.16, 0.016) / 2, 12)
    expect(clampUv(f, Math.hypot(0.16, 0.016) / 2, [0, -0.152])[1]).toBeGreaterThan(-0.11)
  })

  it('moveConnector: 얇은 칸 앞 슬롯을 옆으로 옮겨도 v 유지, 슬롯 칸에 닿음', () => {
    const v0 = slot.mount.uv[1]
    const s = moveConnector(HIDDEN_WOOFER_COAX, 'slotPort', [0.03, v0])
    const c = s.connectors.find((x) => x.id === 'slotPort')
    expect(c?.mount.uv).toEqual([0.03, v0])
    expect(c?.sideB).toEqual({ kind: 'chamber', chamberId: 'slot' })
    clean(s)
  })

  it('addConnector: 60 × 24 mm 슬롯을 뒷면 슬롯 칸 (안쪽 높이 40 mm) 가운데에 — 밀려나지 않음', () => {
    const v0 = -(0.38 - 2 * MDF) / 2 + 0.02
    const tpl = { kind: 'port', crossSection: { shape: 'rect', width: 0.06, height: 0.024 }, length: MDF } as const
    const s = addConnector(HIDDEN_WOOFER_COAX, { id: 'slot2', template: tpl, target: { kind: 'face', enclosureId: 'box', face: '-z' }, uv: [0, v0] })
    const c = s.connectors.find((x) => x.id === 'slot2')
    expect(c?.mount.uv).toEqual([0, v0])
    expect(c?.sideB).toEqual({ kind: 'chamber', chamberId: 'slot' })
    clean(s)
    // 빈 자리 판정은 사각-사각 (|du| ≥ 폭 합/2 = 60 mm 면 비어 있음). 외접원 (반경 32.3 mm 둘 → 64.6 mm) 이면 겹침
    const back = { kind: 'face', enclosureId: 'box', face: '-z' } as const
    const fp = { kind: 'rect', hu: 0.03, hv: 0.012 } as const
    expect(findFreeSpot(s, back, fp, [0.062, v0])).toEqual([0.062, v0])
    const p = findFreeSpot(s, back, fp, [0.05, v0], undefined, 0.01)
    expect(p).not.toEqual([0.05, v0])
  })

  it('칸막이 축으로 상자를 늘려도 슬롯은 자기 칸 안 비율 위치 유지', () => {
    const s = resizeFace(HIDDEN_WOOFER_COAX, 'box', '-y', 0.43)
    const c = s.connectors.find((x) => x.id === 'slotPort')
    expect(c?.sideB).toEqual({ kind: 'chamber', chamberId: 'slot' })
    clean(s)
  })
})
