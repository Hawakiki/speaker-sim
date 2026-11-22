import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../scene/examples'
import { geometryIssues } from '../scene/geometry'
import { channelTransfer, dspChainResponse } from '../scene/dsp'
import { simulateScene } from '../scene/physics'
import type { AmpChannel, DriverConnector, SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { STANDARD_AIR } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import {
  activeBlocks,
  addChannel,
  addDspBlock,
  defaultActiveWays,
  defaultCrossovers,
  defaultDspBlock,
  deleteChannel,
  deleteDspBlock,
  designActive,
  isActive,
  listWays,
  moveDspBlock,
  setDspBlockKind,
  setNetworkMode,
  updateChannel,
  updateDspBlock,
} from './dspOps'

const clean = (s: SpeakerScene) => expect([...validateSceneRefs(s), ...geometryIssues(s)]).toEqual([])
const ch = (s: SpeakerScene, id: string) => s.network.channels?.find((c) => c.id === id) as AmpChannel
const driver = (s: SpeakerScene, id: string) => s.connectors.find((x) => x.id === id) as DriverConnector
const F = logFrequencies(20, 20000, 6)

describe('패시브 ↔ 액티브 전환', () => {
  it('→ 액티브: 앰프 노드를 구동하는 채널 1개 (DSP 없음) → 응답이 패시브와 같음 (T(jω) = 1)', () => {
    const a = setNetworkMode(TWO_WAY_SEALED, 'active')
    expect(a.network.channels).toEqual([{ id: 'ch1', name: '앰프 1', node: 'amp', dsp: [], gainDb: 0, delay: 0, invert: false }])
    clean(a)
    const r0 = simulateScene(TWO_WAY_SEALED, F, STANDARD_AIR)
    const r1 = simulateScene(a, F, STANDARD_AIR)
    // 같은 회로 (전압원 Vg·1 → 같은 소스 임피던스 → 같은 노드) → 부동소수 수준까지 같음
    for (let i = 0; i < F.length; i++) expect(r1.splDb[i]).toBeCloseTo(r0.splDb[i], 9)
    expect(setNetworkMode(a, 'active')).toBe(a)
    // 되돌리면 원래 망 그대로
    expect(setNetworkMode(a, 'passive').network).toEqual(TWO_WAY_SEALED.network)
  })

  it('→ 패시브: 채널 노드를 첫 채널 노드로 합침 (드라이버 병렬), DSP 사라짐', () => {
    const p = setNetworkMode(HIDDEN_WOOFER_COAX, 'passive')
    expect(isActive(p)).toBe(false)
    expect(p.network).toEqual({ ampNode: 'wf+', parts: [] })
    expect(driver(p, 'coax').terminals.plus).toBe('wf+')
    expect(driver(p, 'coax').hfTerminals?.plus).toBe('wf+')
    clean(p)
    // 두 채널 노드 사이 소자, + − 모두 채널 노드인 드라이버는 합칠 수 없음
    const bridged: SpeakerScene = {
      ...HIDDEN_WOOFER_COAX,
      network: { ...HIDDEN_WOOFER_COAX.network, parts: [{ id: 'Rb', kind: 'R', a: 'lf+', b: 'hf+', ohms: 1 }] },
    }
    expect(() => setNetworkMode(bridged, 'passive')).toThrow(/Rb/)
  })
})

describe('채널 연산', () => {
  it('추가·이름·노드·게인·지연·극성 + 범위 검사', () => {
    let s = addChannel(HIDDEN_WOOFER_COAX)
    const added = s.network.channels?.[3]
    expect(added).toMatchObject({ id: 'ch4', node: 'ch1', dsp: [], gainDb: 0, delay: 0, invert: false })
    clean(s)
    s = updateChannel(s, 'ch4', { name: '서브', gainDb: -3, delay: 1.5e-3, invert: true })
    expect(ch(s, 'ch4')).toMatchObject({ name: '서브', gainDb: -3, delay: 1.5e-3, invert: true })
    expect(updateChannel(s, 'ch4', { gainDb: -3 })).toBe(s)
    expect(() => updateChannel(s, 'ch4', { gainDb: 30 })).toThrow(/게인/)
    expect(() => updateChannel(s, 'ch4', { delay: -1e-3 })).toThrow(/지연/)
    expect(() => updateChannel(s, 'ch4', { delay: 0.05 })).toThrow(/20 ms/)
    expect(() => updateChannel(s, 'ch4', { node: 'gnd' })).toThrow(/gnd/)
    expect(() => updateChannel(s, 'ch4', { node: 'hf+' })).toThrow(/동축 HF/)
    expect(() => addChannel(TWO_WAY_SEALED)).toThrow(/패시브/)
    clean(s)
  })

  it('삭제: 단자가 그 노드에만 있으면 Error, 마지막 채널은 못 지움', () => {
    expect(() => deleteChannel(HIDDEN_WOOFER_COAX, 'chH')).toThrow(/사라집니다/)
    const s = addChannel(HIDDEN_WOOFER_COAX, { id: 'chZ' })
    expect(deleteChannel(s, 'chZ').network).toEqual(HIDDEN_WOOFER_COAX.network)
    const one = setNetworkMode(TWO_WAY_SEALED, 'active')
    expect(() => deleteChannel(one, 'ch1')).toThrow(/마지막/)
  })

  it('노드를 바꾸면 예전 노드의 단자가 고아가 되는지 검사', () => {
    expect(() => updateChannel(HIDDEN_WOOFER_COAX, 'chH', { node: 'new' })).toThrow(/사라집니다/)
  })
})

describe('DSP 블록 연산', () => {
  it('추가 → 값 변경 → 순서 → 종류 → 삭제, 매 단계 검사 통과', () => {
    let s = addDspBlock(HIDDEN_WOOFER_COAX, 'chH', defaultDspBlock('peak', 8000))
    expect(ch(s, 'chH').dsp).toHaveLength(2)
    s = updateDspBlock(s, 'chH', 1, { gainDb: -2, q: 3 })
    expect(ch(s, 'chH').dsp[1]).toEqual({ kind: 'peak', freq: 8000, gainDb: -2, q: 3 })
    clean(s)
    s = moveDspBlock(s, 'chH', 1, -1)
    expect(ch(s, 'chH').dsp.map((b) => b.kind)).toEqual(['peak', 'highpass'])
    expect(moveDspBlock(s, 'chH', 0, -1)).toBe(s)
    s = setDspBlockKind(s, 'chH', 0, 'allpass')
    expect(ch(s, 'chH').dsp[0]).toEqual({ kind: 'allpass', freq: 8000, q: 0.707 })
    s = deleteDspBlock(s, 'chH', 0)
    expect(ch(s, 'chH').dsp).toEqual(HIDDEN_WOOFER_COAX.network.channels?.[2].dsp)
    clean(s)
  })

  it('검사: 링크위츠-라일리는 짝수, 베셀은 2차까지, 주파수·Q·게인 범위', () => {
    expect(() => updateDspBlock(HIDDEN_WOOFER_COAX, 'chH', 0, { order: 3 })).toThrow(/2, 4, 6, 8/)
    expect(() => updateDspBlock(HIDDEN_WOOFER_COAX, 'chH', 0, { freq: 0 })).toThrow(/주파수/)
    expect(() => addDspBlock(HIDDEN_WOOFER_COAX, 'chH', { kind: 'peak', freq: 100, gainDb: 0, q: 0 })).toThrow(/Q/)
    expect(() => addDspBlock(HIDDEN_WOOFER_COAX, 'chH', { kind: 'peak', freq: 100, gainDb: 40, q: 1 })).toThrow(/게인/)
    // 정렬만 바꾸면 그 정렬의 가까운 차수로: LR4 → 베셀 → 2차 (베셀은 1·2)
    const b = updateDspBlock(HIDDEN_WOOFER_COAX, 'chH', 0, { alignment: 'bessel' })
    expect(ch(b, 'chH').dsp[0]).toMatchObject({ alignment: 'bessel', order: 2 })
    clean(b)
    expect(() => deleteDspBlock(HIDDEN_WOOFER_COAX, 'chH', 5)).toThrow(/없습니다/)
  })
})

describe('액티브 자동 설계', () => {
  it('블록: 맨 아래 LP, 맨 위 HP, 가운데 HP → LP', () => {
    const d = { crossovers: [300, 3000], alignment: 'linkwitz-riley', order: 4 } as const
    expect(activeBlocks(d, 0)).toEqual([{ kind: 'lowpass', alignment: 'linkwitz-riley', order: 4, freq: 300 }])
    expect(activeBlocks(d, 1).map((b) => [b.kind, b.freq])).toEqual([['highpass', 300], ['lowpass', 3000]])
    expect(activeBlocks(d, 2).map((b) => [b.kind, b.freq])).toEqual([['highpass', 3000]])
    expect(defaultCrossovers(2)).toEqual([2500])
    expect(defaultCrossovers(4)).toEqual([200, 894, 4000])
  })

  it('LR4 교차: LP + HP 합의 크기 = 1 (전역 통과, 해석해), 교차점에서 각각 −6.02 dB', () => {
    const lp = activeBlocks({ crossovers: [2500], alignment: 'linkwitz-riley', order: 4 }, 0)
    const hp = activeBlocks({ crossovers: [2500], alignment: 'linkwitz-riley', order: 4 }, 1)
    for (const f of F) {
      const w = 2 * Math.PI * f
      // LR4 = BW2²: H_LP + H_HP = 2차 올패스 → |합| = 1. 부동소수 오차만 (1e-12)
      expect(dspChainResponse(lp, w).add(dspChainResponse(hp, w)).abs()).toBeCloseTo(1, 12)
    }
    const wc = 2 * Math.PI * 2500
    expect(20 * Math.log10(dspChainResponse(lp, wc).abs())).toBeCloseTo(-6.0206, 3)
  })

  it('패시브 2웨이 → 액티브: 웨이마다 새 채널·노드, 단자 이동, 검사 통과', () => {
    const s = designActive(TWO_WAY_SEALED, {
      ways: [
        { connectorId: 'woofer', way: 'lf' },
        { connectorId: 'tweeter', way: 'lf' },
      ],
      crossovers: [2500],
      alignment: 'linkwitz-riley',
      order: 4,
    })
    clean(s)
    // 앰프 노드를 구동하던 ch1 + 새 채널 2개 (우퍼·트위터 단자는 패시브 망 뒤 노드라 채널 노드가 아님)
    expect(s.network.channels?.map((c) => [c.name, c.node, c.dsp.map((b) => b.kind).join()])).toEqual([
      ['앰프 1', 'amp', ''],
      ['우퍼', 'ch1', 'lowpass'],
      ['트위터', 'ch2', 'highpass'],
    ])
    expect(driver(s, 'woofer').terminals).toEqual({ plus: 'ch1', minus: 'gnd' })
    expect(driver(s, 'tweeter').terminals).toEqual({ plus: 'ch2', minus: 'gnd' })
  })

  it('숨은 우퍼 예제: 기존 채널 재사용 (게인·지연 유지), 병렬 우퍼 2개는 한 웨이', () => {
    const ways = defaultActiveWays(HIDDEN_WOOFER_COAX)
    expect(ways).toEqual([
      { connectorId: 'woofer1', way: 'lf' },
      { connectorId: 'coax', way: 'lf' },
      { connectorId: 'coax', way: 'hf' },
    ])
    expect(listWays(HIDDEN_WOOFER_COAX).map((w) => w.label)).toEqual(['동축 유닛 LF', '동축 유닛 HF', '숨은 우퍼 1', '숨은 우퍼 2'])
    const s = designActive(HIDDEN_WOOFER_COAX, { ways, crossovers: [165, 3300], alignment: 'linkwitz-riley', order: 4 })
    clean(s)
    expect(s.network.channels?.map((c) => c.dsp.map((b) => `${b.kind}${b.freq}`).join())).toEqual([
      'lowpass165',
      'highpass165,lowpass3300',
      'highpass3300',
    ])
    expect(ch(s, 'chH')).toMatchObject({ gainDb: -1.5, delay: 0.03e-3 })
    expect(s.connectors).toEqual(HIDDEN_WOOFER_COAX.connectors)
    // 채널 전달 = DSP × 게인 × 지연 (dsp.ts) — 동축 HF 채널 3.3 kHz 에서 |T| = 0.5 × 10^(−1.5/20)
    const t = channelTransfer(ch(s, 'chH'), 2 * Math.PI * 3300).abs()
    expect(t).toBeCloseTo(0.5 * 10 ** (-1.5 / 20), 9)
    // 같은 채널 웨이 둘은 따로 거를 수 없음
    expect(() =>
      designActive(HIDDEN_WOOFER_COAX, {
        ways: [
          { connectorId: 'woofer1', way: 'lf' },
          { connectorId: 'woofer2', way: 'lf' },
        ],
        crossovers: [100],
        alignment: 'linkwitz-riley',
        order: 4,
      }),
    ).toThrow(/같은 채널/)
  })

  it('설계값 검사', () => {
    const ways = defaultActiveWays(HIDDEN_WOOFER_COAX)
    const base = { ways, crossovers: [165, 3300], alignment: 'linkwitz-riley', order: 4 } as const
    expect(() => designActive(HIDDEN_WOOFER_COAX, { ...base, crossovers: [3300, 165] })).toThrow(/커져야/)
    expect(() => designActive(HIDDEN_WOOFER_COAX, { ...base, crossovers: [165] })).toThrow(/개수/)
    expect(() => designActive(HIDDEN_WOOFER_COAX, { ...base, order: 3 })).toThrow(/2, 4, 6, 8/)
    expect(() => designActive(HIDDEN_WOOFER_COAX, { ...base, ways: ways.slice(0, 1), crossovers: [] })).toThrow(/2개 이상/)
    expect(() => designActive(TWO_WAY_SEALED, { ...base, ways: [{ connectorId: 'woofer', way: 'hf' }, { connectorId: 'tweeter', way: 'lf' }], crossovers: [2000] })).toThrow(/동축/)
  })
})
