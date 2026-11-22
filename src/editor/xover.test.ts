import { describe, expect, it } from 'vitest'
import { TWO_WAY_DESIGN, TWO_WAY_SEALED, XO_CAP_ESR, XO_DCR_PER_HENRY } from '../scene/examples'
import { geometryIssues } from '../scene/geometry'
import { simulateScene } from '../scene/physics'
import type { CrossoverPart, SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { STANDARD_AIR as air } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { addConnector, moveConnector } from './ops'
import { defaultWayDesign, designWay, ownedParts, type WayDesign } from './xover'

const clean = (s: SpeakerScene) => expect([...validateSceneRefs(s), ...geometryIssues(s)]).toEqual([])

/** 크로스오버 없이 두 드라이버를 앰프에 바로 */
const BARE: SpeakerScene = {
  ...TWO_WAY_SEALED,
  network: { ampNode: 'amp', parts: [] },
  connectors: TWO_WAY_SEALED.connectors.map((c) => (c.kind === 'driver' ? { ...c, terminals: { plus: 'amp', minus: 'gnd' } } : c)),
}

const part = (s: SpeakerScene, id: string): CrossoverPart => {
  const p = s.network.parts.find((x) => x.id === id)
  if (!p) throw new Error(id)
  return p
}

const WOOFER: WayDesign = {
  connectorId: 'woofer',
  filter: 'lowpass',
  ...TWO_WAY_DESIGN.woofer,
  // 아래 BW2 교과서 식 검사용 (예제 우퍼는 이제 LR2 — examples.ts TWO_WAY_DESIGN)
  alignment: 'butterworth',
  R: 5.6,
  lpadDb: 0,
  inverted: false,
  fcHigh: 0,
}
const TWEETER: WayDesign = { connectorId: 'tweeter', filter: 'highpass', ...TWO_WAY_DESIGN.tweeter, R: 4.8, zobel: false, inverted: false, fcHigh: 0 }

describe('자동 설계 (designWay)', () => {
  it('BW2 로우패스 + Zobel: 교과서 식 L = √2·R/ωc, C = 1/(√2·R·ωc), Rz = Re, Cz = Le/Re²', () => {
    const s = designWay(BARE, WOOFER)
    clean(s)
    const wc = 2 * Math.PI * TWO_WAY_DESIGN.woofer.fc
    const L = part(s, 'woofer-L1')
    const C = part(s, 'woofer-C2')
    expect(L.kind === 'L' && L.henries).toBeCloseTo((Math.SQRT2 * 5.6) / wc, 12)
    expect(L.kind === 'L' && L.dcr).toBeCloseTo(XO_DCR_PER_HENRY * ((Math.SQRT2 * 5.6) / wc), 12)
    expect(C.kind === 'C' && C.farads).toBeCloseTo(1 / (Math.SQRT2 * 5.6 * wc), 15)
    expect(C.kind === 'C' && C.esr).toBe(XO_CAP_ESR)
    const Rz = part(s, 'woofer-Rz')
    const Cz = part(s, 'woofer-Cz')
    expect(Rz.kind === 'R' && Rz.ohms).toBe(5.6)
    expect(Cz.kind === 'C' && Cz.farads).toBeCloseTo(0.45e-3 / 5.6 ** 2, 15)
    // 토폴로지: 앰프 → L → + 단자, 단자 ─ C ─ gnd, 단자 ─ Rz ─ 중간 ─ Cz ─ gnd
    const w = s.connectors.find((c) => c.id === 'woofer')
    expect(w?.kind === 'driver' && w.terminals).toEqual({ plus: 'woofer.1', minus: 'gnd' })
    expect([L.a, L.b, C.a, C.b, Rz.a, Cz.b]).toEqual(['amp', 'woofer.1', 'woofer.1', 'gnd', 'woofer.1', 'gnd'])
  })

  it('BW2 하이패스 (s → ωc/s: C = 1/(√2·R·ωc), L = √2·R/ωc) + L-pad: 식 Rs = R(1 − k), Rp = Rk/(1 − k), k = 10^(−dB/20)', () => {
    const s = designWay(BARE, TWEETER)
    clean(s)
    const k = 10 ** (-TWO_WAY_DESIGN.tweeter.lpadDb / 20)
    expect(part(s, 'tweeter-Rs')).toMatchObject({ a: 'tweeter.1', b: 'tweeter.2', ohms: 4.8 * (1 - k) })
    const rp = part(s, 'tweeter-Rp')
    expect(rp.kind === 'R' && rp.ohms).toBeCloseTo((4.8 * k) / (1 - k), 12)
    const wc = 2 * Math.PI * TWO_WAY_DESIGN.tweeter.fc
    const c1 = part(s, 'tweeter-C1')
    expect(c1.kind === 'C' && c1.farads).toBeCloseTo(1 / (Math.SQRT2 * 4.8 * wc), 15)
    const l2 = part(s, 'tweeter-L2')
    expect(l2.kind === 'L' && l2.henries).toBeCloseTo((Math.SQRT2 * 4.8) / wc, 12)
  })

  it('예제 TWO_WAY_SEALED 와 같은 설계값 → 같은 응답 (토폴로지·값 동일, SPL·임피던스 1e-9 dB/Ω)', () => {
    // 예제 설계값 그대로 (WOOFER 는 BW2 식 검사용이라 정렬만 예제 값으로 되돌림)
    const s = designWay(designWay(BARE, { ...WOOFER, alignment: TWO_WAY_DESIGN.woofer.alignment }), TWEETER)
    clean(s)
    const f = logFrequencies(20, 20000, 12)
    const a = simulateScene(s, f, air)
    const b = simulateScene(TWO_WAY_SEALED, f, air)
    for (let i = 0; i < f.length; i++) {
      expect(Math.abs(a.splDb[i] - b.splDb[i])).toBeLessThan(1e-9)
      expect(Math.abs(a.impedanceMag[i] - b.impedanceMag[i])).toBeLessThan(1e-9)
    }
  })

  it('다시 설계하면 이전 전용 소자를 지운다 (예제의 손으로 만든 망도), 다른 웨이는 그대로', () => {
    const s = designWay(TWO_WAY_SEALED, { ...WOOFER, alignment: 'linkwitz-riley', order: 4, fc: 2000, zobel: false })
    clean(s)
    const ids = s.network.parts.map((p) => p.id)
    for (const old of ['L1', 'C1', 'Rz', 'Cz']) expect(ids).not.toContain(old)
    for (const keep of ['C2', 'L2', 'Rs', 'Rp']) expect(ids).toContain(keep)
    expect(ids.filter((x) => x.startsWith('woofer-'))).toEqual(['woofer-L1', 'woofer-C2', 'woofer-L3', 'woofer-C4'])
    // 같은 설계를 두 번 → 소자 수 그대로 (쌓이지 않음)
    const again = designWay(s, { ...WOOFER, alignment: 'linkwitz-riley', order: 4, fc: 2000, zobel: false })
    expect(again.network.parts.length).toBe(s.network.parts.length)
  })

  it('반전: + 단자가 gnd. 반전 전후 음압 부호만 바뀜 (드라이버 하나라 정확히)', () => {
    const one: SpeakerScene = { ...BARE, connectors: BARE.connectors.filter((c) => c.id === 'woofer'), driverModels: [BARE.driverModels[0]] }
    const a = designWay(one, WOOFER)
    const b = designWay(one, { ...WOOFER, inverted: true })
    const w = b.connectors[0]
    expect(w.kind === 'driver' && w.terminals.plus).toBe('gnd')
    const f = logFrequencies(100, 1000, 3)
    const ra = simulateScene(a, f, air)
    const rb = simulateScene(b, f, air)
    for (let i = 0; i < f.length; i++) expect(rb.radiators[0].re[i]).toBeCloseTo(-ra.radiators[0].re[i], 12)
  })

  it('망을 다른 드라이버와 공유하면 Error, 기본값은 역할 기준', () => {
    const shared: SpeakerScene = {
      ...TWO_WAY_SEALED,
      connectors: TWO_WAY_SEALED.connectors.map((c) => (c.kind === 'driver' ? { ...c, terminals: { plus: 'w+', minus: 'gnd' } } : c)),
    }
    expect(() => ownedParts(shared, 'woofer')).toThrow(/같이 쓰고/)
    expect(ownedParts(TWO_WAY_SEALED, 'tweeter')).toEqual(new Set(['C2', 'L2', 'Rs', 'Rp']))
    expect(defaultWayDesign(TWO_WAY_SEALED, 'tweeter')).toMatchObject({ filter: 'highpass', R: 4.8, zobel: false, inverted: false })
    expect(defaultWayDesign(TWO_WAY_SEALED, 'woofer')).toMatchObject({ filter: 'lowpass', R: 5.6, zobel: true })
    expect(() => designWay(TWO_WAY_SEALED, { ...WOOFER, alignment: 'linkwitz-riley', order: 3 })).toThrow(/2, 4차/)
    expect(() => designWay(TWO_WAY_SEALED, { ...WOOFER, fc: 5 })).toThrow(/차단 주파수/)
  })

  it('앰프에 바로 붙은 새 드라이버도 설계 가능 (전용 소자 없음)', () => {
    const s = addConnector(TWO_WAY_SEALED, {
      id: 'w2',
      template: { kind: 'driver', modelId: 'pb165' },
      target: { kind: 'face', enclosureId: 'box', face: '-z' },
    })
    expect(ownedParts(s, 'w2').size).toBe(0)
    const d = designWay(s, defaultWayDesign(s, 'w2'))
    clean(d)
    expect(d.network.parts.length).toBe(s.network.parts.length + 4) // LR2: L, C + Zobel R, C
  })

  it('밴드패스 (3웨이 미드): 하이패스(fc) 다음 로우패스(fcHigh), 값은 각 교과서 식 그대로', () => {
    // 3웨이: 서브 우퍼(로우패스) + pb165 를 미드로 + 트위터
    const base: SpeakerScene = {
      ...BARE,
      enclosures: [{ ...BARE.enclosures[0], size: [0.3, 0.6, 0.3], position: [0, 0.3, 0] }],
    }
    let s = moveConnector(moveConnector(base, 'woofer', [0, 0.06]), 'tweeter', [0, 0.22])
    s = addConnector(s, { id: 'sub', template: { kind: 'driver', modelId: 'sb1000' }, target: { kind: 'face', enclosureId: 'box', face: '+z' }, uv: [0, -0.165], avoidOverlap: false })
    const mid: WayDesign = { ...WOOFER, filter: 'bandpass', alignment: 'linkwitz-riley', order: 2, fc: 400, fcHigh: 3000 }
    s = designWay(s, mid)
    s = designWay(s, { ...defaultWayDesign(s, 'sub'), fc: 400 })
    s = designWay(s, { ...TWEETER, alignment: 'linkwitz-riley', fc: 3000 })
    clean(s)
    // LR2 래더 원형 g = [2, 1/2] → HP: 직렬 C = 1/(g1·R·ωc), 병렬 L = R/(g2·ωc) / LP: 직렬 L = g1·R/ωc, 병렬 C = g2/(R·ωc)
    const R = 5.6
    const wl = 2 * Math.PI * 400
    const wh = 2 * Math.PI * 3000
    const c1 = part(s, 'woofer-C1')
    const l2 = part(s, 'woofer-L2')
    const l3 = part(s, 'woofer-L3')
    const c4 = part(s, 'woofer-C4')
    expect(c1.kind === 'C' && c1.farads).toBeCloseTo(1 / (2 * R * wl), 15)
    expect(l2.kind === 'L' && l2.henries).toBeCloseTo(R / (0.5 * wl), 12)
    expect(l3.kind === 'L' && l3.henries).toBeCloseTo((2 * R) / wh, 12)
    expect(c4.kind === 'C' && c4.farads).toBeCloseTo(0.5 / (R * wh), 15)
    // 사슬: amp → C1 → .1 ─(L2 병렬) → L3 → .2 (단자) ─(C4 병렬, Zobel)
    expect([c1.a, c1.b, l2.a, l3.a, l3.b, c4.a]).toEqual(['amp', 'woofer.1', 'woofer.1', 'woofer.1', 'woofer.2', 'woofer.2'])
    // 미드 단자 전압: 통과대역 가운데 (√(400·3000) ≈ 1.1 kHz) 에서 크고, 양쪽 한 decade 밖에서는 작다
    const f = new Float64Array([40, Math.sqrt(400 * 3000), 30000])
    const r = simulateScene(s, f, air)
    const v = r.drivers.woofer.terminalVoltage
    expect(v[1]).toBeGreaterThan(0.6 * 2.83)
    // 40 Hz: 이상적 R 부하면 LR2 하이패스 |H| ≈ (f/fc)² = 0.01 이지만, 미드가 서브와 같은 챔버에 있어 그 근처에
    // 임피던스 봉우리 (Re 의 수 배) 가 있다 → 래더 부하가 R 이 아니라 덜 깎인다 (실측 ≈ 0.12·Vg). 그래서 0.15·Vg.
    expect(v[0]).toBeLessThan(0.15 * 2.83)
    expect(v[2]).toBeLessThan(0.05 * 2.83)
    expect(() => designWay(s, { ...mid, fcHigh: 300 })).toThrow(/위쪽 차단/)
  })
})
