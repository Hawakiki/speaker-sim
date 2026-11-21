import { describe, expect, it } from 'vitest'
import { EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { simulateScene } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { STANDARD_AIR } from '../../sim/air'
import { fromPolar, toPolar } from '../listening'
import { addConnector, deleteConnector, moveConnector } from '../ops'
import { DEFAULT_ROUND_PORT } from '../model'
import { computeResponse, replyTransfer, responseFreqs } from './compute'
import { assignSlots, buildView, colorIds, OTHER_COLOR, slotColor, TOTAL_COLOR } from './series'

describe('응답 계산 (worker 와 같은 함수)', () => {
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s: halfSpace 는 simulateScene 과 같음', (_, s) => {
    const r = computeResponse({ id: 1, scene: s, space: 'halfSpace' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const ref = simulateScene(s, responseFreqs(), STANDARD_AIR)
    expect(Array.from(r.response.splDb)).toEqual(Array.from(ref.splDb))
    expect(r.ms).toBeGreaterThanOrEqual(0)
    // 넘길 버퍼는 서로 다르고 freqs 도 포함 (요청마다 새 배열)
    const t = replyTransfer(r)
    expect(new Set(t).size).toBe(t.length)
    expect(t).toContain(r.response.freqs.buffer)
  })

  it('freeSpaceDiffraction = simulateScene(freeSpace, diffraction)', () => {
    const r = computeResponse({ id: 2, scene: TWO_WAY_SEALED, space: 'freeSpaceDiffraction' })
    const ref = simulateScene(TWO_WAY_SEALED, responseFreqs(), STANDARD_AIR, { space: 'freeSpace', diffraction: true })
    expect(r.ok && Array.from(r.response.splDb)).toEqual(Array.from(ref.splDb))
  })

  it('형상 문제가 있으면 계산하지 않고 문제 목록', () => {
    const bad = moveConnector(TWO_WAY_SEALED, 'tweeter', [0, -0.05]) // 우퍼와 겹침
    const r = computeResponse({ id: 3, scene: bad, space: 'halfSpace' })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.problems.join()).toMatch(/겹침/)
  })

  it('격자: 10 Hz–20 kHz 1/24 옥타브', () => {
    const f = responseFreqs()
    expect(f[0]).toBe(10)
    expect(f[f.length - 1]).toBeCloseTo(20000, 9)
    expect(f.length).toBe(Math.round(Math.log2(2000) * 24) + 1)
  })
})

describe('색 칸 배정 (연결체에 고정)', () => {
  it('순서대로 배정, 지워도 남은 것의 칸은 그대로', () => {
    const a = assignSlots(new Map(), ['w', 't', 'p'])
    expect([...a]).toEqual([['w', 0], ['t', 1], ['p', 2]])
    const b = assignSlots(a, ['w', 'p']) // t 삭제
    expect(b.get('w')).toBe(0)
    expect(b.get('p')).toBe(2)
    // 새 연결체는 지운 t 의 칸(1) 을 피함 → 되돌리기 하면 t 가 다시 1
    const c = assignSlots(b, ['w', 'p', 'x'])
    expect(c.get('x')).toBe(3)
    expect(assignSlots(c, ['w', 't', 'p', 'x']).get('t')).toBe(1)
  })

  it('8개 초과는 칸 없음 (기타), 빈 칸이 생기면 그때 배정', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `c${i}`)
    const a = assignSlots(new Map(), ids)
    expect(ids.map((id) => a.get(id))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, undefined, undefined])
    const b = assignSlots(a, ids.filter((id) => id !== 'c3'))
    expect(b.get('c8')).toBe(3)
    expect(b.get('c9')).toBeUndefined()
  })

  it('같은 칸을 둘이 기억하면 앞선 쪽이 가짐', () => {
    const a = assignSlots(new Map([['x', 0], ['y', 0]]), ['x', 'y'])
    expect(a.get('x')).toBe(0)
    expect(a.get('y')).toBe(1)
  })
})

describe('차트 시리즈', () => {
  const f = responseFreqs()
  const view = (s: SpeakerScene, slots = assignSlots(new Map(), colorIds(s))) =>
    buildView(s, simulateScene(s, f, STANDARD_AIR), slots)

  it('2웨이: 합계(중립색) + 웨이별, 편심 % Xmax, 포트 없음', () => {
    const v = view(TWO_WAY_SEALED)
    expect(v.spl.map((x) => [x.label, x.color])).toEqual([
      ['합계', TOTAL_COLOR],
      ['우퍼', slotColor(0)],
      ['트위터', slotColor(1)],
    ])
    expect(v.impedance.color).toBe(TOTAL_COLOR)
    expect(v.ports).toEqual([])
    // 편심 % = 100·x/Xmax (pb165 Xmax 5 mm)
    const r = simulateScene(TWO_WAY_SEALED, f, STANDARD_AIR)
    expect(v.excursion[0].values[10]).toBeCloseTo((100 * r.drivers.woofer.excursionPeak[10]) / 0.005, 9)
    expect(v.impedancePhaseDeg[10]).toBeCloseTo((r.impedancePhase[10] * 180) / Math.PI, 12)
  })

  it('포트를 더하고 지워도 우퍼·트위터 색은 그대로', () => {
    const s1 = addConnector(TWO_WAY_SEALED, { id: 'p', template: DEFAULT_ROUND_PORT, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    const slots1 = assignSlots(new Map(), colorIds(s1))
    const v1 = view(s1, slots1)
    expect(v1.ports.map((x) => x.color)).toEqual([slotColor(2)])
    const s2 = deleteConnector(s1, 'woofer')
    const v2 = view(s2, assignSlots(slots1, colorIds(s2)))
    expect(v2.spl.find((x) => x.label === '트위터')?.color).toBe(slotColor(1))
    expect(v2.ports[0].color).toBe(slotColor(2))
  })

  it('칸이 없는 방사체는 "기타" 로 복소 합 (합계 = 칸 있는 것 + 기타)', () => {
    const s = TWO_WAY_SEALED
    const v = view(s, new Map([['woofer', 0]]))
    const other = v.spl.find((x) => x.key === 'other')
    expect(other?.color).toBe(OTHER_COLOR)
    const r = simulateScene(s, f, STANDARD_AIR)
    for (const i of [0, 100, 200]) expect(other?.values[i]).toBeCloseTo(r.radiators[1].splDb[i], 9)
    expect(v.excursion.find((x) => x.key === 'other')?.label).toBe('기타 1개 (최대)')
  })
})

describe('동축 · 액티브 시리즈 (숨은 우퍼 예제)', () => {
  const f = responseFreqs()
  const s = HIDDEN_WOOFER_COAX
  const r = simulateScene(s, f, STANDARD_AIR)
  const slots = assignSlots(new Map(), colorIds(s))
  const v = buildView(s, r, slots)

  it('색 엔티티: 연결체 + 동축 HF (LF 바로 뒤) + 채널, 8칸 안', () => {
    expect(colorIds(s)).toEqual(['coax', 'coax#hf', 'woofer1', 'woofer2', 'slotPort', 'chW', 'chL', 'chH'])
    expect(new Set(colorIds(s).map((id) => slots.get(id))).size).toBe(8)
  })

  it('SPL: 합계 + 동축 LF·HF (같은 연결체·같은 면이라도 key 가 다름) + 슬롯 (숨은 우퍼는 슬롯으로만 방사)', () => {
    expect(v.spl.map((x) => x.label)).toEqual(['합계', '동축 유닛 LF', '동축 유닛 HF', '슬롯'])
    // 편심은 웨이 4개 (동축 LF, 동축 HF, 우퍼 2)
    expect(v.excursion.map((x) => x.label)).toEqual(['동축 유닛 LF', '동축 유닛 HF', '숨은 우퍼 1', '숨은 우퍼 2'])
    expect(new Set(v.spl.map((x) => x.key)).size).toBe(v.spl.length)
    expect(v.spl[2].color).toBe(slotColor(1))
    expect(v.spl[2].values).toBe(r.radiators.find((x) => x.wayId === 'coax#hf')?.splDb)
  })

  it('편심: HF 는 자기 Xmax (0.2 mm) 기준, 채널: 임피던스·전달 (dB = 20·log10(V/Vg))', () => {
    const hf = v.excursion.find((x) => x.key === 'coax#hf')
    expect(hf?.label).toBe('동축 유닛 HF')
    expect(hf?.values[100]).toBeCloseTo((100 * r.drivers['coax#hf'].excursionPeak[100]) / 0.0002, 9)
    expect(v.channelImpedance.map((x) => [x.label, x.color])).toEqual([
      ['우퍼', slotColor(5)],
      ['동축 LF', slotColor(6)],
      ['동축 HF', slotColor(7)],
    ])
    expect(v.channelImpedance[2].values).toBe(r.channels.chH.impedanceMag)
    expect(v.channelGain[1].values[50]).toBeCloseTo(20 * Math.log10(r.channels.chL.outputVoltage[50] / 2.83), 12)
    // 패시브 장면은 채널 시리즈 없음
    expect(view2way().channelImpedance).toEqual([])
  })

  it('작업 스레드로 넘길 버퍼에 채널 배열 포함', () => {
    const rep = computeResponse({ id: 9, scene: s, space: 'halfSpace' })
    expect(rep.ok).toBe(true)
    if (!rep.ok) return
    const t = replyTransfer(rep)
    for (const c of Object.values(rep.response.channels)) expect(t).toContain(c.outputVoltage.buffer)
    expect(new Set(t).size).toBe(t.length)
  })
})

function view2way() {
  return buildView(TWO_WAY_SEALED, simulateScene(TWO_WAY_SEALED, responseFreqs(), STANDARD_AIR), new Map())
}

describe('청취 위치 극좌표', () => {
  it('왕복 + 0° = 정면 (+z), 90° = 오른쪽 (+x)', () => {
    expect(toPolar([0, 0.27, 1])).toEqual({ distance: 1, angleDeg: 0, height: 0.27 })
    const p = fromPolar({ distance: 2, angleDeg: 90, height: 1 })
    expect(p).toEqual([2, 1, 0])
    const q = toPolar([0.3, 0.5, -1.2])
    const back = fromPolar(q)
    ;[0.3, 0.5, -1.2].forEach((x, i) => expect(back[i]).toBeCloseTo(x, 9))
  })
})
