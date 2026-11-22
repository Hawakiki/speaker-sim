import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_DESIGN, TWO_WAY_SEALED } from '../scene/examples'
import { geometryIssues } from '../scene/geometry'
import { simulateScene } from '../scene/physics'
import type { CrossoverPart, SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { STANDARD_AIR } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { addConnector, deleteConnector } from './ops'
import {
  dedicatedChannels,
  dedicatedParts,
  deleteConnectorWithCleanup,
  deleteParts,
  deletePlan,
  orphanGroups,
  orphanMessage,
  seriesLc,
  seriesLcText,
} from './orphanXover'
import { loadFindings } from './realism'

const clean = (s: SpeakerScene) => expect([...validateSceneRefs(s), ...geometryIssues(s)]).toEqual([])
const ids = (ps: readonly CrossoverPart[]) => ps.map((p) => p.id)

/** 2웨이 예제에 미드 (대역 통과: 직렬 C3 → m1 → 직렬 L3 → m+, 병렬 L4·C4) 를 더한 3웨이 */
function threeWay(): SpeakerScene {
  const s = addConnector(TWO_WAY_SEALED, {
    id: 'mid',
    name: '미드',
    template: { kind: 'driver', modelId: 'tw25' },
    target: { kind: 'face', enclosureId: 'box', face: '-z' },
  })
  const parts: CrossoverPart[] = [
    ...s.network.parts,
    { id: 'C3', kind: 'C', a: 'amp', b: 'm1', farads: 20e-6, esr: 0.02 },
    { id: 'L4', kind: 'L', a: 'm1', b: 'gnd', henries: 0.5e-3, dcr: 0.2 },
    { id: 'L3', kind: 'L', a: 'm1', b: 'm+', henries: 0.8e-3, dcr: 0.3 },
    { id: 'C4', kind: 'C', a: 'm+', b: 'gnd', farads: 8e-6, esr: 0.02 },
  ]
  return {
    ...s,
    connectors: s.connectors.map((c) => (c.id === 'mid' && c.kind === 'driver' ? { ...c, terminals: { plus: 'm+', minus: 'gnd' } } : c)),
    network: { ...s.network, parts },
  }
}

describe('드라이버 삭제: 전용 크로스오버 소자', () => {
  it('2웨이 트위터: 하이패스 C2·L2 + L-pad Rs·Rp 만, 우퍼 가지 (L1·C1·Rz·Cz) 보존', () => {
    expect(ids(dedicatedParts(TWO_WAY_SEALED, 'tweeter'))).toEqual(['C2', 'L2', 'Rs', 'Rp'])
    expect(ids(dedicatedParts(TWO_WAY_SEALED, 'woofer'))).toEqual(['L1', 'C1', 'Rz', 'Cz'])
    const s = deleteConnectorWithCleanup(TWO_WAY_SEALED, 'tweeter', { partIds: ['C2', 'L2', 'Rs', 'Rp'] })
    clean(s)
    expect(ids(s.network.parts)).toEqual(['L1', 'C1', 'Rz', 'Cz'])
    expect(s.connectors.map((c) => c.id)).toEqual(['woofer'])
    expect(orphanGroups(s)).toEqual([])
    // 포트·없는 id 는 정리 대상 없음
    expect(dedicatedParts(TWO_WAY_SEALED, 'nope')).toEqual([])
    expect(deletePlan(TWO_WAY_SEALED, 'tweeter')).toMatchObject({ name: '트위터', channels: [] })
  })

  it('3웨이 미드: 대역 통과 C3·L4·L3·C4 만, 트위터·우퍼 가지 보존', () => {
    const s = threeWay()
    clean(s)
    expect(ids(dedicatedParts(s, 'mid'))).toEqual(['C3', 'L4', 'L3', 'C4'])
    expect(ids(dedicatedParts(s, 'tweeter'))).toEqual(['C2', 'L2', 'Rs', 'Rp'])
    const after = deleteConnectorWithCleanup(s, 'mid', { partIds: ids(dedicatedParts(s, 'mid')) })
    clean(after)
    expect(ids(after.network.parts)).toEqual(ids(TWO_WAY_SEALED.network.parts))
  })

  it('공유 가지: 같은 노드의 트위터 2개 중 하나를 지우면 아무것도 안 지움, 매달린 끝만 잘라 냄', () => {
    const two = addConnector(TWO_WAY_SEALED, {
      id: 'tw2',
      template: { kind: 'driver', modelId: 'tw25' },
      target: { kind: 'face', enclosureId: 'box', face: '-z' },
    })
    const s = { ...two, connectors: two.connectors.map((c) => (c.id === 'tw2' && c.kind === 'driver' ? { ...c, terminals: { plus: 't+', minus: 'gnd' } } : c)) }
    expect(dedicatedParts(s, 'tweeter')).toEqual([])
    expect(dedicatedParts(s, 'tw2')).toEqual([])
    // tw2 를 저항 Rx 뒤 (t+ → tx) 에 달면 Rx 만 전용 (t+ 는 트위터가 쓰므로 그 너머는 보존)
    const s2: SpeakerScene = {
      ...s,
      connectors: s.connectors.map((c) => (c.id === 'tw2' && c.kind === 'driver' ? { ...c, terminals: { plus: 'tx', minus: 'gnd' } } : c)),
      network: { ...s.network, parts: [...s.network.parts, { id: 'Rx', kind: 'R', a: 't+', b: 'tx', ohms: 1 }] },
    }
    clean(s2)
    expect(ids(dedicatedParts(s2, 'tw2'))).toEqual(['Rx'])
    expect(dedicatedParts(s2, 'tweeter')).toEqual([])
    clean(deleteConnectorWithCleanup(s2, 'tw2', { partIds: ['Rx'] }))
  })

  it('동축 (패시브): LF·HF 단자 둘 다에서 탐색, 우퍼 가지 보존', () => {
    // 2웨이 장면에 동축 유닛을 더하고 LF → c+ (직렬 L5), HF → h+ (직렬 C5) 로 잇는다
    const a = addConnector(TWO_WAY_SEALED, {
      id: 'cx',
      template: { kind: 'driver', modelId: 'cx110' },
      target: { kind: 'face', enclosureId: 'box', face: '-z' },
    })
    const s: SpeakerScene = {
      ...a,
      connectors: a.connectors.map((c) =>
        c.id === 'cx' && c.kind === 'driver' ? { ...c, terminals: { plus: 'c+', minus: 'gnd' }, hfTerminals: { plus: 'h+', minus: 'gnd' } } : c,
      ),
      network: {
        ...a.network,
        parts: [
          ...a.network.parts,
          { id: 'L5', kind: 'L', a: 'amp', b: 'c+', henries: 1e-3, dcr: 0.4 },
          { id: 'C5', kind: 'C', a: 'amp', b: 'h+', farads: 5e-6, esr: 0.02 },
        ],
      },
    }
    clean(s)
    expect(ids(dedicatedParts(s, 'cx'))).toEqual(['L5', 'C5'])
    clean(deleteConnectorWithCleanup(s, 'cx', { partIds: ['L5', 'C5'] }))
  })

  it('액티브: 드라이버만 쓰던 채널 (동축이면 LF·HF 채널 둘) 을 후보로, 마지막 채널은 남김', () => {
    const s = HIDDEN_WOOFER_COAX
    // 소자 없음 (채널이 단자를 바로 구동)
    expect(dedicatedParts(s, 'coax')).toEqual([])
    expect(dedicatedChannels(s, 'coax', []).map((c) => c.id)).toEqual(['chL', 'chH'])
    // 숨은 우퍼 1·2 는 같은 채널 → 하나만 지우면 채널은 남음
    expect(dedicatedChannels(s, 'woofer1', [])).toEqual([])
    const plan = deletePlan(s, 'coax')
    expect(plan?.channels.map((c) => c.id)).toEqual(['chL', 'chH'])
    const after = deleteConnectorWithCleanup(s, 'coax', { channelIds: ['chL', 'chH'] })
    clean(after)
    expect(after.network.channels?.map((c) => c.id)).toEqual(['chW'])
    // 채널 뒤에 패시브 소자 (chH → R → hf+) 가 있으면 소자와 채널 모두 후보
    const withR: SpeakerScene = {
      ...s,
      connectors: s.connectors.map((c) => (c.id === 'coax' && c.kind === 'driver' ? { ...c, hfTerminals: { plus: 'hx', minus: 'gnd' } } : c)),
      network: { ...s.network, parts: [{ id: 'Rh', kind: 'R', a: 'hf+', b: 'hx', ohms: 2 }] },
    }
    clean(withR)
    expect(ids(dedicatedParts(withR, 'coax'))).toEqual(['Rh'])
    expect(dedicatedChannels(withR, 'coax', dedicatedParts(withR, 'coax')).map((c) => c.id)).toEqual(['chL', 'chH'])
    // 마지막 남은 드라이버를 지우면 채널 하나는 남김 (deleteChannel 이 마지막 채널을 거부)
    let only = deleteConnectorWithCleanup(s, 'coax', { channelIds: ['chL', 'chH'] })
    only = deleteConnector(only, 'woofer2')
    expect(dedicatedChannels(only, 'woofer1', [])).toEqual([])
  })

  it('deleteParts: 없는 id 는 Error, 남은 드라이버 단자 노드를 없애면 Error', () => {
    expect(() => deleteParts(TWO_WAY_SEALED, ['nope'])).toThrow(/없습니다/)
    expect(() => deleteParts(TWO_WAY_SEALED, ['Rs', 'Rp'])).toThrow(/단자/)
    expect(deleteParts(TWO_WAY_SEALED, [])).toBe(TWO_WAY_SEALED)
  })
})

describe('유령 가지', () => {
  // 사용자 사례: 트위터만 지우고 소자는 그대로
  const ghost = deleteConnector(TWO_WAY_SEALED, 'tweeter')

  it('트위터만 지운 2웨이: C2·L2·Rs·Rp 묶음 하나, 직렬 공진 C2·L2 포함', () => {
    expect(orphanGroups(TWO_WAY_SEALED)).toEqual([])
    const gs = orphanGroups(ghost)
    expect(gs).toHaveLength(1)
    expect(ids(gs[0].parts)).toEqual(['C2', 'L2', 'Rs', 'Rp'])
    expect(gs[0].sources).toEqual(['amp'])
    expect(gs[0].resonances.map((x) => [x.c.id, x.l.id])).toEqual([['C2', 'L2']])
    // 공진 = 트위터 하이패스 차단 (BW2 → f0 = fc, 아래 테스트). 문구 숫자는 seriesLcText 와 같은 소수 둘째 자리 kHz
    const head = `연결된 드라이버 없는 크로스오버 소자: C2, L2, Rs, Rp — 앰프에 직렬 공진 부하를 만들 수 있음 (C2·L2 직렬 공진 ${(TWO_WAY_DESIGN.tweeter.fc / 1000).toFixed(2)} kHz`
    expect(orphanMessage(ghost, gs[0]).slice(0, head.length)).toBe(head)
    // 지우기 → 경고 사라짐
    const fixed = deleteParts(ghost, ids(gs[0].parts))
    clean(fixed)
    expect(orphanGroups(fixed)).toEqual([])
  })

  it('한쪽만 닿는 매달린 소자 (방금 추가) 는 유령 가지 아님, 앰프 ↔ gnd 바로 단 소자는 유령 가지', () => {
    const dangling: SpeakerScene = { ...TWO_WAY_SEALED, network: { ...TWO_WAY_SEALED.network, parts: [...TWO_WAY_SEALED.network.parts, { id: 'Rd', kind: 'R', a: 'amp', b: 'n1', ohms: 4 }] } }
    expect(orphanGroups(dangling)).toEqual([])
    const across: SpeakerScene = { ...TWO_WAY_SEALED, network: { ...TWO_WAY_SEALED.network, parts: [...TWO_WAY_SEALED.network.parts, { id: 'Ra', kind: 'R', a: 'amp', b: 'gnd', ohms: 4 }] } }
    const gs = orphanGroups(across)
    expect(gs.map((g) => ids(g.parts))).toEqual([['Ra']])
    expect(orphanMessage(across, gs[0])).toBe('연결된 드라이버 없는 크로스오버 소자: Ra — 소리 없이 앰프 전류만 씀')
  })

  it('액티브: 채널 노드에서 gnd 로만 닫히는 가지', () => {
    const s: SpeakerScene = {
      ...HIDDEN_WOOFER_COAX,
      network: {
        ...HIDDEN_WOOFER_COAX.network,
        parts: [
          { id: 'Cg', kind: 'C', a: 'hf+', b: 'g1', farads: 10e-6, esr: 0.02 },
          { id: 'Lg', kind: 'L', a: 'g1', b: 'gnd', henries: 0.2e-3, dcr: 0.08 },
        ],
      },
    }
    const gs = orphanGroups(s)
    expect(gs.map((g) => [ids(g.parts), g.sources])).toEqual([[['Cg', 'Lg'], ['hf+']]])
  })
})

describe('직렬 LC 공진 · 앰프 부하 원인 설명', () => {
  it('f0 = 1/(2π√(LC)), 저항 = DCR + ESR (2웨이 하이패스 C2·L2 = 설계 fc Butterworth 2차)', () => {
    const fc = TWO_WAY_DESIGN.tweeter.fc
    expect(TWO_WAY_DESIGN.tweeter.alignment).toBe('butterworth')
    const [x] = seriesLc(TWO_WAY_SEALED).filter((k) => k.c.id === 'C2')
    const L = x.l.henries
    const C = x.c.farads
    expect(x.f0).toBeCloseTo(1 / (2 * Math.PI * Math.sqrt(L * C)), 9)
    // Butterworth 2차 하이패스: C = 1/(√2·ω·R), L = √2·R/ω → LC = 1/ω² → f0 = fc 정확히 (반올림 없음)
    expect(x.f0).toBeCloseTo(fc, 6)
    expect(x.resistance).toBeCloseTo(x.l.dcr + x.c.esr, 12)
    expect(seriesLcText(TWO_WAY_SEALED, x)).toBe(`C2·L2 직렬 공진 ${(fc / 1000).toFixed(2)} kHz (DCR+ESR ≈ ${(x.l.dcr + x.c.esr).toFixed(2)} Ω)`)
    // 우퍼 쪽 L1·C1 도 직렬 LC (앰프 → L1 → w+ → C1 → gnd)
    expect(seriesLc(TWO_WAY_SEALED).map((k) => `${k.l.id}${k.c.id}`).sort()).toEqual(['L1C1', 'L2C2'])
  })

  it('사용자 사례 재현: 트위터 (+ L-pad) 를 지움 → |Z|min 이 하이패스 fc 근처, 1 Ω 미만, "원인 후보: C2·L2 직렬 공진"', () => {
    // L-pad 가 남아 있으면 Rs + Rp 가 L2 와 병렬로 공진을 눌러 |Z|min ≈ 4.4 Ω (경고 없음) — 유령 가지 경고만 뜸
    const padded = deleteConnector(TWO_WAY_SEALED, 'tweeter')
    expect(loadFindings(padded, simulateScene(padded, logFrequencies(20, 20000, 48), STANDARD_AIR))).toEqual([])
    expect(orphanGroups(padded)).toHaveLength(1)
    // 하이패스 C2·L2 만 남은 경우 (사용자 사례: 0.20 Ω @ 3333 Hz)
    const s = deleteParts(padded, ['Rs', 'Rp'])
    const r = simulateScene(s, logFrequencies(20, 20000, 48), STANDARD_AIR)
    const [f] = loadFindings(s, r)
    expect(f.severity).toBe('major')
    // 공진에서 앰프가 보는 Z = (DCR+ESR) ∥ 우퍼 가지 (≈ 수 Ω) → DCR+ESR 보다 조금 작음, 20 % 안
    const [x] = seriesLc(s).filter((k) => k.c.id === 'C2')
    // 격자 위 최저점은 공진에서 최대 반 칸 δ = (2^(1/48) − 1)/2 비켜남 → 직렬 RLC |Z| = R·√(1 + (2Qδ)²), Q = √(L/C)/R
    const Q = Math.sqrt(x.l.henries / x.c.farads) / x.resistance
    expect(f.zMin).toBeLessThan(x.resistance * Math.sqrt(1 + (Q * (2 ** (1 / 48) - 1)) ** 2))
    expect(f.zMin).toBeGreaterThan(x.resistance * 0.8)
    // 1/48 옥타브 격자 + 다른 가지의 리액턴스로 최저점이 공진에서 조금 비켜남 → 5 % 안
    expect(Math.abs(f.fAt / x.f0 - 1)).toBeLessThan(0.05)
    // 첫 후보 = C2·L2. 예제 우퍼가 LR2 2.7 kHz 라 L1·C1 공진 (f0 = fc) 도 가까워 뒤에 함께 나열될 수 있음 → 마침표까지는 안 봄
    expect(f.message).toContain(`원인 후보: C2·L2 직렬 공진 ${(x.f0 / 1000).toFixed(2)} kHz (DCR+ESR ≈ ${x.resistance.toFixed(2)} Ω)`)
    // 드라이버 병렬 제안 (직렬-병렬) 대신 유령 가지를 지우라는 안내
    expect(f.message).toContain('지우기')
    // 정상 2웨이는 경고 없음
    expect(loadFindings(TWO_WAY_SEALED, simulateScene(TWO_WAY_SEALED, logFrequencies(20, 20000, 12), STANDARD_AIR))).toEqual([])
  })
})
