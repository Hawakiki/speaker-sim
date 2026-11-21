import { describe, expect, it } from 'vitest'
import { EXAMPLE_SCENES, TWO_WAY_SEALED } from '../scene/examples'
import { geometryIssues } from '../scene/geometry'
import type { SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import type { CableSpec } from '../sim/cable'
import {
  addPart,
  checkCable,
  deletePart,
  DEFAULT_PART,
  freshNode,
  invertPolarity,
  networkNodes,
  setListening,
  setTerminals,
  updateDrive,
  updatePart,
} from './ops'

const clean = (s: SpeakerScene) => expect([...validateSceneRefs(s), ...geometryIssues(s)]).toEqual([])
const driver = (s: SpeakerScene, id: string) => {
  const c = s.connectors.find((x) => x.id === id)
  if (!c || c.kind !== 'driver') throw new Error(id)
  return c
}

const CABLE: CableSpec = { material: 'copper', length: 3, area: 2.5e-6, spacing: 4e-3, stranding: { kind: 'solid' } }

describe('크로스오버 소자 연산', () => {
  it('노드 목록: 앰프·gnd 먼저, 나머지 이름순 / 새 노드 이름', () => {
    expect(networkNodes(TWO_WAY_SEALED)).toEqual(['amp', 'gnd', 't+', 't1', 'w+', 'wz'])
    expect(freshNode(TWO_WAY_SEALED)).toBe('n1')
  })

  it('추가: 기본값, 한쪽은 새 노드 (응답에 영향 없게), id 유일', () => {
    const s = addPart(TWO_WAY_SEALED, { kind: 'C' })
    clean(s)
    const p = s.network.parts[s.network.parts.length - 1]
    expect(p).toMatchObject({ id: 'C1-2', kind: 'C', a: 'amp', b: 'n1', ...DEFAULT_PART.C })
    expect(() => addPart(TWO_WAY_SEALED, { kind: 'R', id: 'L1' })).toThrow(/이미/)
    expect(() => addPart(TWO_WAY_SEALED, { kind: 'R', a: 'x', b: 'x' })).toThrow(/같은 노드/)
    expect(() => addPart(TWO_WAY_SEALED, { kind: 'R', a: '  ' })).toThrow(/비어/)
  })

  it('값·노드 변경: 범위 검사, 같은 값이면 같은 객체', () => {
    const s = updatePart(TWO_WAY_SEALED, 'L1', { henries: 1e-3, dcr: 0.5 })
    expect(s.network.parts[0]).toMatchObject({ henries: 1e-3, dcr: 0.5 })
    expect(updatePart(s, 'L1', { henries: 1e-3 })).toBe(s)
    expect(() => updatePart(s, 'L1', { henries: 0 })).toThrow(/0 보다/)
    expect(() => updatePart(s, 'L1', { dcr: -1 })).toThrow(/0 이상/)
    expect(() => updatePart(s, 'C1', { esr: Number.NaN })).toThrow()
    expect(() => updatePart(s, 'Rs', { ohms: -2 })).toThrow()
    expect(updatePart(s, 'Rs', { ohms: 3 }).network.parts.find((p) => p.id === 'Rs')).toMatchObject({ ohms: 3 })
    expect(() => updatePart(s, 'nope', { ohms: 3 })).toThrow(/없습니다/)
  })

  it('단자 노드를 망에서 떼어 내는 변경·삭제는 Error (validateSceneRefs 유지)', () => {
    // t+ 는 Rs, Rp 두 소자에 있음 → 하나 지워도 괜찮고, 둘 다 지우면 트위터 단자가 고아
    const one = deletePart(TWO_WAY_SEALED, 'Rp')
    clean(one)
    expect(() => deletePart(one, 'Rs')).toThrow(/트위터 단자/)
    expect(() => updatePart(one, 'Rs', { b: 'elsewhere' })).toThrow(/사라집니다/)
    // 단자를 먼저 옮기면 지울 수 있음
    const moved = setTerminals(one, 'tweeter', { plus: 't1' })
    clean(deletePart(moved, 'Rs'))
  })

  it('단자 변경·극성 반전', () => {
    const s = setTerminals(TWO_WAY_SEALED, 'tweeter', { plus: 't1' })
    expect(driver(s, 'tweeter').terminals).toEqual({ plus: 't1', minus: 'gnd' })
    expect(() => setTerminals(s, 'tweeter', { plus: 'nowhere' })).toThrow(/망에 없/)
    expect(() => setTerminals(s, 'tweeter', { minus: 't1' })).toThrow(/같은 노드/)
    expect(setTerminals(s, 'tweeter', { plus: 't1' })).toBe(s)
    const inv = invertPolarity(TWO_WAY_SEALED, 'tweeter')
    expect(driver(inv, 'tweeter').terminals).toEqual({ plus: 'gnd', minus: 't+' })
    expect(invertPolarity(inv, 'tweeter')).toEqual(TWO_WAY_SEALED)
    clean(inv)
  })

  it('모든 패시브 예제: 소자 추가 → 값 변경 → 삭제, 극성 두 번 → 문제 없음', () => {
    // 액티브 예제 (network.channels) 는 제외: ops.networkNodes 가 아직 채널 노드를 모른다 (에디터 채널 지원 때 다시 넣기)
    for (const s0 of EXAMPLE_SCENES.filter((s) => !s.network.channels)) {
      let s = addPart(s0, { kind: 'L', id: 'Lx' })
      s = updatePart(s, 'Lx', { henries: 2e-3 })
      clean(s)
      s = deletePart(s, 'Lx')
      const d = s.connectors.find((c) => c.kind === 'driver')
      if (d) s = invertPolarity(invertPolarity(s, d.id), d.id)
      clean(s)
      expect(s.network).toEqual(s0.network)
    }
  })
})

describe('앰프 · 케이블 · 청취 위치', () => {
  it('전압·DF·케이블', () => {
    const s = updateDrive(TWO_WAY_SEALED, { voltage: 5, dampingFactor: 50, cable: CABLE })
    expect(s.drive).toEqual({ voltage: 5, amplifier: { dampingFactor: 50 }, cable: CABLE })
    expect(updateDrive(s, { voltage: 5 })).toBe(s)
    expect(updateDrive(s, { cable: null }).drive.cable).toBeNull()
    expect(() => updateDrive(s, { voltage: 0 })).toThrow(/전압/)
    expect(() => updateDrive(s, { dampingFactor: -1 })).toThrow()
  })

  it('케이블 검사: 선간 거리 > 도체 지름 (2√(A/π)), 가닥 수 정수', () => {
    expect(() => checkCable(CABLE)).not.toThrow()
    // 2.5 mm² → 지름 1.784 mm
    expect(() => checkCable({ ...CABLE, spacing: 1.7e-3 })).toThrow(/1\.78 mm/)
    expect(() => checkCable({ ...CABLE, stranding: { kind: 'litz', strands: 2.5 } })).toThrow(/정수/)
    expect(() => checkCable({ ...CABLE, length: 0 })).toThrow()
  })

  it('청취 위치: 스냅, 한계, 같은 값이면 같은 객체', () => {
    const s = setListening(TWO_WAY_SEALED, [0.1234, 0.27, 2.0011], 0.005)
    expect(s.listening.position).toEqual([0.125, 0.27, 2])
    expect(setListening(s, [0.125, 0.27, 2])).toBe(s)
    expect(() => setListening(s, [0, 0, 25])).toThrow(/20 m/)
    expect(() => setListening(s, [0, Number.NaN, 1])).toThrow()
  })
})
