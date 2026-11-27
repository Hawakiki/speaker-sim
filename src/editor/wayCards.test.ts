import { describe, expect, it } from 'vitest'
import { BERYLLIUM_THREE_WAY, DRIVER_LIBRARY, HIDDEN_WOOFER_COAX, ISOBARIC_TUNNEL_SUB, TWO_WAY_DESIGN, TWO_WAY_SEALED } from '../scene/examples'
import { geometryIssues } from '../scene/geometry'
import type { DriverConnector, SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { addConnector, updatePart } from './ops'
import { setNetworkMode } from './dspOps'
import { applyCard, cardBlocks, sameCircuit, wayCards } from './wayCards'

const clean = (s: SpeakerScene) => expect([...validateSceneRefs(s), ...geometryIssues(s)]).toEqual([])
const card = (s: SpeakerScene, label: string) => {
  const c = wayCards(s).find((x) => x.label === label)
  if (!c) throw new Error(label)
  return c
}

describe('웨이 카드: 패시브 망 읽기', () => {
  it('2웨이 예제 (sim/crossover 로 만든 망) 를 카드 값으로 정확히 읽음', () => {
    const cards = wayCards(TWO_WAY_SEALED)
    expect(cards.map((c) => [c.label, c.status])).toEqual([
      ['우퍼', 'auto'],
      ['트위터', 'auto'],
    ])
    const W = TWO_WAY_DESIGN.woofer
    const T = TWO_WAY_DESIGN.tweeter
    expect(cards[0].settings).toMatchObject({ filter: 'lowpass', alignment: W.alignment, order: W.order, levelDb: 0, zobel: true })
    expect(cards[0].settings.fc).toBeCloseTo(W.fc, 6)
    expect(cards[1].settings).toMatchObject({ filter: 'highpass', alignment: T.alignment, order: T.order, zobel: false })
    expect(cards[1].settings.fc).toBeCloseTo(T.fc, 6)
    expect(cards[1].settings.levelDb).toBeCloseTo(-T.lpadDb, 9)
    expect(cards[0].parts.map((p) => p.id)).toEqual(['L1', 'C1', 'Rz', 'Cz'])
  })

  it('카드 값 그대로 다시 적용하면 같은 회로 (노드·id 이름만 다름)', () => {
    for (const c of wayCards(TWO_WAY_SEALED)) {
      const s = applyCard(TWO_WAY_SEALED, c, c.settings)
      clean(s)
      const again = wayCards(s).find((x) => x.key === c.key)
      expect(again?.status).toBe('auto')
      expect(again?.settings.filter).toBe(c.settings.filter)
      expect(again?.settings.fc).toBeCloseTo(c.settings.fc, 6)
    }
  })

  it('카드 변경: 기울기 4차 LR, 레벨 −3 dB (L-pad), 극성 반전 → 다시 읽으면 같은 값', () => {
    const c = card(TWO_WAY_SEALED, '트위터')
    const s = applyCard(TWO_WAY_SEALED, c, { ...c.settings, alignment: 'linkwitz-riley', order: 4, fc: 2800, levelDb: -3, inverted: true })
    clean(s)
    const r = card(s, '트위터')
    expect(r.status).toBe('auto')
    expect(r.settings).toMatchObject({ filter: 'highpass', alignment: 'linkwitz-riley', order: 4, inverted: true })
    expect(r.settings.fc).toBeCloseTo(2800, 6)
    expect(r.settings.levelDb).toBeCloseTo(-3, 9)
    expect(() => applyCard(TWO_WAY_SEALED, c, { ...c.settings, levelDb: 2 })).toThrow(/줄이기만/)
  })

  it('직접 고친 망은 manual, 다른 웨이와 같이 쓰는 망은 shared', () => {
    const edited = updatePart(TWO_WAY_SEALED, 'L1', { henries: 0.5e-3 })
    expect(card(edited, '우퍼').status).toBe('manual')
    expect(card(edited, '트위터').status).toBe('auto')
    // 앰프에 바로 달린 드라이버 둘 (아이소배릭): 각각 필터 없음 (auto)
    expect(wayCards(ISOBARIC_TUNNEL_SUB).map((c) => [c.status, c.settings.filter])).toEqual([
      ['auto', 'none'],
      ['auto', 'none'],
    ])
  })

  it('손으로 옮긴 값 (유효숫자 3자리 반올림) 도 같은 카드로 읽고, 1 % 넘게 고친 값은 manual', () => {
    // 사용자 사례: 다른 곳에서 계산한 L-pad·Zobel 을 4.24 Ω·138 µF 처럼 넣으면 세 카드가 모두 manual 이 됐다
    const r3 = (x: number) => Number(x.toPrecision(3))
    const rounded: SpeakerScene = {
      ...BERYLLIUM_THREE_WAY,
      network: {
        ...BERYLLIUM_THREE_WAY.network,
        parts: BERYLLIUM_THREE_WAY.network.parts.map((p) =>
          p.kind === 'R' ? { ...p, ohms: r3(p.ohms) } : p.kind === 'L' ? { ...p, henries: r3(p.henries), dcr: r3(p.dcr) } : { ...p, farads: r3(p.farads), esr: r3(p.esr) },
        ),
      },
    }
    const before = wayCards(BERYLLIUM_THREE_WAY)
    const after = wayCards(rounded)
    expect(after.map((c) => c.status)).toEqual(['auto', 'auto', 'auto'])
    // 템플릿 설계값 (600 Hz·500–6k·6 kHz, −12/−19/−22 dB) 이 깔끔한 값이라 반올림 망에서도 그대로 읽힘 (−18.95 dB 가 아님)
    const norm = (c: (typeof before)[number]) => ({
      ...c.settings,
      fc: Number(c.settings.fc.toPrecision(9)),
      fcHigh: Number(c.settings.fcHigh.toPrecision(9)),
      levelDb: Number(c.settings.levelDb.toFixed(9)),
    })
    expect(after.map(norm)).toEqual(before.map(norm))
    // 정확한 망은 첫 판 (정확 비교) 에서 원래 값 그대로
    expect(before.map((c) => c.status)).toEqual(['auto', 'auto', 'auto'])
    // 3 % 고친 코일은 설계값이 아니다
    const L = BERYLLIUM_THREE_WAY.network.parts.find((p) => p.kind === 'L' && p.a === BERYLLIUM_THREE_WAY.network.ampNode)
    if (!L || L.kind !== 'L') throw new Error('앰프 쪽 코일')
    const tweaked = updatePart(BERYLLIUM_THREE_WAY, L.id, { henries: L.henries * 1.03 })
    expect(wayCards(tweaked).map((c) => c.status)).toEqual(['manual', 'auto', 'auto'])
  })

  it('패시브 동축: LF·HF 카드 따로, HF 하이패스 적용', () => {
    const s0 = addConnector(TWO_WAY_SEALED, { id: 'cx', template: { kind: 'driver', modelId: 'cx110' }, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    const hf = card(s0, '미드레인지 HF')
    expect(hf.settings.filter).toBe('none')
    const s = applyCard(s0, hf, { ...hf.settings, filter: 'highpass', alignment: 'linkwitz-riley', order: 2, fc: 3000 })
    clean(s)
    expect(card(s, '미드레인지 HF').settings).toMatchObject({ filter: 'highpass', fc: 3000 })
    expect((s.connectors.find((c) => c.id === 'cx') as DriverConnector).hfTerminals?.plus).toBe('cx.hf.1')
  })
})

describe('웨이 카드: 액티브', () => {
  it('숨은 우퍼: 채널마다 카드 (병렬 우퍼 2개는 한 카드), EQ 블록 수, 게인·지연', () => {
    const cards = wayCards(HIDDEN_WOOFER_COAX)
    expect(cards.map((c) => [c.label, c.status, c.settings.filter, c.eqCount])).toEqual([
      ['숨은 우퍼 1 + 숨은 우퍼 2', 'auto', 'lowpass', 2],
      ['동축 유닛 LF', 'auto', 'bandpass', 0],
      ['동축 유닛 HF', 'auto', 'highpass', 0],
    ])
    expect(cards[1].settings).toMatchObject({ fc: 145, fcHigh: 3300, levelDb: -1, alignment: 'linkwitz-riley', order: 4 })
    expect(cards[2].settings).toMatchObject({ levelDb: -1.5, delay: 0.03e-3 })
  })

  it('카드 적용: HP/LP 만 바꾸고 EQ 는 유지, 게인·지연·극성은 채널 값', () => {
    const c = wayCards(HIDDEN_WOOFER_COAX)[0]
    const s = applyCard(HIDDEN_WOOFER_COAX, c, { ...c.settings, fc: 180, order: 8, levelDb: -4, delay: 0.5e-3, inverted: true })
    clean(s)
    const ch = s.network.channels?.find((x) => x.id === 'chW')
    expect(ch?.dsp.map((b) => b.kind)).toEqual(['lowpass', 'peak', 'peak'])
    expect(ch?.dsp[0]).toEqual({ kind: 'lowpass', alignment: 'linkwitz-riley', order: 8, freq: 180 })
    expect(ch).toMatchObject({ gainDb: -4, delay: 0.5e-3, invert: true })
    expect(cardBlocks({ ...c.settings, filter: 'bandpass', fc: 100, fcHigh: 900 }).map((b) => b.kind)).toEqual(['highpass', 'lowpass'])
  })

  it('필터 블록이 카드 꼴이 아니면 manual, 채널 없는 웨이는 unassigned → 적용하면 새 채널', () => {
    const odd: SpeakerScene = {
      ...HIDDEN_WOOFER_COAX,
      network: {
        ...HIDDEN_WOOFER_COAX.network,
        channels: HIDDEN_WOOFER_COAX.network.channels?.map((c) =>
          c.id === 'chH' ? { ...c, dsp: [...c.dsp, { kind: 'highpass', alignment: 'butterworth', order: 2, freq: 2000 }] } : c,
        ),
      },
    }
    expect(wayCards(odd)[2].status).toBe('manual')
    const s0 = addConnector(setNetworkMode(TWO_WAY_SEALED, 'active'), { id: 'cx', template: { kind: 'driver', modelId: 'cx110' }, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    // 2웨이 → 액티브: 우퍼·트위터는 패시브 망 뒤 노드라 채널 없음 (unassigned), 동축은 앰프 채널 노드
    const u = wayCards(s0).find((c) => c.label === '우퍼')
    expect(u?.status).toBe('unassigned')
    if (!u) return
    const s = applyCard(s0, u, { ...u.settings, filter: 'lowpass', fc: 2000 })
    clean(s)
    expect(wayCards(s).find((c) => c.label === '우퍼')?.status).toBe('auto')
  })
})

describe('sameCircuit (그래프 동형)', () => {
  it('노드 이름이 달라도 같은 연결·값이면 같음, 연결이 다르면 다름', () => {
    const a = [
      { id: 'a1', kind: 'R', a: 'amp', b: 'x', ohms: 2 },
      { id: 'a2', kind: 'R', a: 'x', b: 'gnd', ohms: 3 },
    ] as const
    const b = [
      { id: 'b2', kind: 'R', a: 'gnd', b: 'y', ohms: 3 },
      { id: 'b1', kind: 'R', a: 'y', b: 'amp', ohms: 2 },
    ] as const
    expect(sameCircuit(a, { plus: 'x', minus: 'gnd' }, b, { plus: 'y', minus: 'gnd' }, ['amp', 'gnd'])).toBe(true)
    expect(sameCircuit(a, { plus: 'x', minus: 'gnd' }, b, { plus: 'amp', minus: 'gnd' }, ['amp', 'gnd'])).toBe(false)
    const c = [
      { id: 'c1', kind: 'R', a: 'amp', b: 'y', ohms: 3 },
      { id: 'c2', kind: 'R', a: 'y', b: 'gnd', ohms: 2 },
    ] as const
    expect(sameCircuit(a, { plus: 'x', minus: 'gnd' }, c, { plus: 'y', minus: 'gnd' }, ['amp', 'gnd'])).toBe(false)
  })
})

describe('드라이버 id 가 접두어로 겹칠 때 (driver / driver-2 / driver-3)', () => {
  // 사용자 사례: 드라이버를 추가하면 첫 드라이버 카드가 '소자를 직접 고친 망' 으로 바뀌고, 미드 밴드패스가 안 읽힘
  const md75 = DRIVER_LIBRARY.find((m) => m.id === 'md75')!
  const [w, t] = TWO_WAY_SEALED.connectors as DriverConnector[]
  const base: SpeakerScene = {
    ...TWO_WAY_SEALED,
    enclosures: [{ ...TWO_WAY_SEALED.enclosures[0], size: [0.5, 0.34, 0.24] }],
    connectors: [
      { ...w, id: 'driver', name: '우퍼', mount: { ...w.mount, uv: [-0.15, -0.06] }, terminals: { plus: 'amp', minus: 'gnd' } },
      { ...t, id: 'driver-2', name: '트위터', mount: { ...t.mount, uv: [0.1, 0.1] }, terminals: { plus: 'amp', minus: 'gnd' } },
      { ...w, id: 'driver-3', name: '미드', modelId: 'md75', mount: { ...w.mount, uv: [0.1, -0.06] }, terminals: { plus: 'amp', minus: 'gnd' } },
    ],
    network: { ampNode: 'amp', parts: [] },
    driverModels: [...TWO_WAY_SEALED.driverModels, md75],
  }
  const set = (s: SpeakerScene, label: string, patch: object) => {
    const c = card(s, label)
    return applyCard(s, c, { ...c.settings, ...patch })
  }

  it('카드로만 설정하면 세 카드가 모두 그 값으로 다시 읽힌다', () => {
    clean(base)
    let s = set(base, '우퍼', { filter: 'lowpass', alignment: 'linkwitz-riley', order: 2, fc: 2500, zobel: true })
    s = set(s, '트위터', { filter: 'highpass', alignment: 'linkwitz-riley', order: 2, fc: 3000 })
    s = set(s, '미드', { filter: 'bandpass', alignment: 'linkwitz-riley', order: 2, fc: 500, fcHigh: 2500 })
    clean(s)
    const cards = wayCards(s)
    for (const c of cards) expect(c.status, `${c.label}: ${c.reason ?? ''}`).toBe('auto')
    const byLabel = (l: string) => cards.find((c) => c.label === l)!.settings
    expect(byLabel('우퍼')).toMatchObject({ filter: 'lowpass', fc: 2500, zobel: true })
    expect(byLabel('트위터')).toMatchObject({ filter: 'highpass', fc: 3000 })
    expect(byLabel('미드')).toMatchObject({ filter: 'bandpass', fc: 500, fcHigh: 2500 })
  })
})
