import { describe, expect, it } from 'vitest'
import { BERYLLIUM_THREE_WAY, HIDDEN_WOOFER_COAX, TWO_WAY_DESIGN, TWO_WAY_SEALED } from '../../scene/examples'
import { dspChainResponse } from '../../scene/dsp'
import { geometryIssues } from '../../scene/geometry'
import { simulateScene } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { P_REF, STANDARD_AIR } from '../../sim/air'
import { formatHz } from '../../ui/format'
import { DEFAULT_ROUND_PORT } from '../model'
import { addConnector, invertPolarity, moveConnector, resizeEnclosure } from '../ops'
import { applyCard, wayCards, type CardSettings } from '../wayCards'
import { responseFreqs } from './compute'
import { buriedText, crossoverView, crossText, facingCutoffs, XO_BURIED_DB, XO_MIN_CROSS_DB } from './crossoverView'
import { assignSlots, colorIds, slotColor } from './series'

const view = (s: SpeakerScene) => {
  const r = simulateScene(s, responseFreqs(), STANDARD_AIR)
  return { r, v: crossoverView(s, r, wayCards(s), assignSlots(new Map(), colorIds(s))) }
}

const card = (s: SpeakerScene, key: string) => {
  const c = wayCards(s).find((x) => x.key === key)
  if (!c) throw new Error(key)
  return c
}

/**
 * 사용자 사례 꼴: 2웨이 예제 상자를 키워 같은 우퍼 하나를 나란히 더 달고 (같은 방), 뒤판에 포트.
 * 우퍼 2 카드 = 우퍼 1 카드와 같은 LR2 LP 2 kHz, Zobel 만 없음. mid 를 주면 3" 미드를 그 카드 값으로 단다.
 */
function parallelWoofers(mid?: Partial<CardSettings>): SpeakerScene {
  const face = { kind: 'face', enclosureId: 'box', face: '+z' } as const
  let s = resizeEnclosure(resizeEnclosure(TWO_WAY_SEALED, 'box', 0, 0.42), 'box', 1, 0.4)
  s = moveConnector(s, 'woofer', [-0.09, -0.08])
  s = addConnector(s, { id: 'woofer2', template: { kind: 'driver', modelId: 'pb165' }, target: face, uv: [0.09, -0.08] })
  s = addConnector(s, { id: 'port', template: DEFAULT_ROUND_PORT, target: { ...face, face: '-z' } })
  s = applyCard(s, card(s, 'woofer2:lf'), { ...card(s, 'woofer:lf').settings, zobel: false })
  if (mid) {
    s = addConnector(s, { id: 'mid', template: { kind: 'driver', modelId: 'md75' }, target: face, uv: [-0.13, 0.11] })
    const m = card(s, 'mid:lf')
    s = applyCard(s, m, { ...m.settings, zobel: false, ...mid })
  }
  // 겹침 없이 놓였는지 (에디터가 계산을 막지 않는 장면)
  expect(geometryIssues(s)).toEqual([])
  return s
}

/** 두 곡선이 (a ≥ b → a < b) 로 만나는 곳 중 합계 대비 레벨이 가장 높은 것 [dB] (격자점 기준) */
function bestMeet(a: Float64Array, b: Float64Array, total: Float64Array): number {
  let best = -Infinity
  for (let i = 0; i + 1 < a.length; i++)
    if (a[i] >= b[i] && a[i + 1] < b[i + 1]) best = Math.max(best, Math.min(a[i], b[i]) - total[i])
  return best
}

describe('크로스오버 그래프 데이터', () => {
  it('2웨이: 음향 교차 ≈ 1.99 kHz (예제 설계 주석), 교차점에서 각 ≈ −6 dB (같은 위상 합), 경고 없음', () => {
    const { v } = view(TWO_WAY_SEALED)
    expect(v.groups.map((b) => [b.label, b.color])).toEqual([
      ['우퍼', slotColor(0)],
      ['트위터', slotColor(1)],
    ])
    expect(v.crosses).toHaveLength(1)
    const c = v.crosses[0]
    // 예제 주석 (examples.ts TWO_WAY_DESIGN): 음향 교차 ≈ 1.93 kHz, 위상차 ≈ +2° → 같은 크기 두 벡터 합 ≈ 2
    // → 각 −6.02 dB. 종이 콘 브레이크업 (≈ 2.3 kHz 혹) 때문에 재설계 전 2.47 kHz 보다 낮다
    expect(c.f).toBeGreaterThan(1850)
    expect(c.f).toBeLessThan(2150)
    expect(c.levelsDb[0]).toBeCloseTo(-6.02, 0)
    expect(c.levelsDb[1]).toBeCloseTo(-6.02, 0)
    expect(c.warning).toBeNull()
    // 설계 차단: 우퍼 LP 2.0 kHz 는 실제 교차 (≈ 1.93 kHz) 와 1/6 옥타브 (×1.12) 안, 트위터 HP 2.3 kHz 만 넘게 다름
    // — 트위터 2차 고역·경로차를 감안해 트위터 전기 차단을 교차보다 높게 둔 비대칭 설계
    expect(c.designOff).toEqual([TWO_WAY_DESIGN.tweeter.fc])
    expect(crossText(c, formatHz)).toMatch(/^1\.\d+k Hz 에서 교차, 각 −6\.\d dB$/)
    // 지배 구간: 우퍼가 아래, 트위터가 위
    expect(v.groups[0].dominant[0][0]).toBeLessThan(100)
    expect(v.groups[1].dominant.at(-1)?.[1]).toBeCloseTo(20000, 0)
    expect(v.buried).toEqual([])
  })

  it('트위터 극성 반전: 교차점이 깊게 패임 → dip 경고 (예제 주석: 약 28 dB 노치)', () => {
    const { v } = view(invertPolarity(TWO_WAY_SEALED, 'tweeter'))
    const c = v.crosses[0]
    expect(c.warning).toBe('dip')
    expect(c.deviationDb).toBeLessThan(-10)
  })

  it('숨은 우퍼: 그룹 3개 (우퍼 묶음 = 슬롯 방사 포함), 교차 ≈ 170 Hz·3.3 kHz', () => {
    const { r, v } = view(HIDDEN_WOOFER_COAX)
    expect(v.groups.map((b) => b.wayIds)).toEqual([['woofer1', 'woofer2'], ['coax'], ['coax#hf']])
    expect(v.bands.map((b) => b.wayIds)).toEqual([['woofer1', 'woofer2'], ['coax'], ['coax#hf']])
    // 우퍼 그룹 음향 = 슬롯 방사 (우퍼는 슬롯 칸 안에만 방사) — 포트를 그룹에서 떼면 안 된다
    const slot = r.radiators.find((x) => x.connectorId === 'slotPort')
    expect(v.groups[0].ventIds).toEqual(['slotPort'])
    expect(v.groups[0].acousticDb[40]).toBeCloseTo(slot?.splDb[40] ?? NaN, 9)
    expect(v.crosses).toHaveLength(2)
    expect(v.crosses[0].f).toBeGreaterThan(140)
    expect(v.crosses[0].f).toBeLessThan(200)
    expect(v.crosses[1].f).toBeGreaterThan(2900)
    expect(v.crosses[1].f).toBeLessThan(3700)
  })

  it('전기 기울기 = DSP 전달함수 해석값 (HF 채널 LR4 HP: fx/2 → fx/4 의 dB 차)', () => {
    const { v } = view(HIDDEN_WOOFER_COAX)
    const fx = v.crosses[1].f
    const s = v.slopes.find((x) => x.groupKey === v.groups[2].key)
    expect(s?.bandKey).toBe(v.bands[2].key)
    const dsp = HIDDEN_WOOFER_COAX.network.channels?.[2].dsp ?? []
    const h = (f: number) => 20 * Math.log10(dspChainResponse(dsp, 2 * Math.PI * f).abs())
    // 이상적 앰프 (DF 10⁶) → 단자 전압 비 = DSP 크기 × 게인 (기울기에서 게인은 빠짐).
    // 허용 0.05 dB: dB 값을 1/24 옥타브 격자에서 로그 보간한 오차
    expect(s?.electricDbPerOct).toBeCloseTo(h(fx / 4) - h(fx / 2), 1)
    expect(s?.electricDbPerOct).toBeLessThan(-18)
  })

  it('병렬 우퍼 2개 (같은 카드 설정) + 트위터: 그룹 2개·교차 1개, 포트는 우퍼 그룹에 한 번, 전기는 카드 3개', () => {
    const s = parallelWoofers()
    const { r, v } = view(s)
    expect(v.groups.map((g) => g.label)).toEqual(['우퍼 + 우퍼 2', '트위터'])
    expect(v.groups[0].bandKeys).toEqual(['woofer:lf', 'woofer2:lf'])
    expect(v.groups[0].color).toBe(v.bands[0].color)
    expect(v.groups.map((g) => g.ventIds)).toEqual([['port'], []])
    // 그룹 음향 = 우퍼 1 + 우퍼 2 + 포트 방사의 복소 합 (포트 한 번). 같은 합을 여기서 다시 더해 비교 (부동소수 합 순서만 다름)
    const parts = r.radiators.filter((x) => ['woofer', 'woofer2', 'port'].includes(x.connectorId))
    expect(parts).toHaveLength(3)
    for (const i of [10, 60, 150]) {
      const re = parts.reduce((a, x) => a + x.re[i], 0)
      const im = parts.reduce((a, x) => a + x.im[i], 0)
      expect(v.groups[0].acousticDb[i]).toBeCloseTo(20 * Math.log10(Math.hypot(re, im) / P_REF), 9)
    }
    expect(v.crosses).toHaveLength(1)
    expect(v.crosses[0].lower).toBe('woofer:lf')
    expect(v.crosses[0].upper).toBe('tweeter:lf')
    // 각 그룹 다 합계 가까이 (−3 ~ −8 dB): 그룹 합이 트위터와 경계를 이룬다
    for (const l of v.crosses[0].levelsDb) expect(l).toBeGreaterThan(-8)
    expect(v.buried).toEqual([])
    // 전기는 카드별: 우퍼 2 만 Zobel 이 없어 차단 위로 단자 전압이 다르다 (Le 로 오르는 임피던스 → LC 공진 부하가 달라짐)
    expect(v.bands.map((b) => b.label)).toEqual(['우퍼', '우퍼 2', '트위터'])
    let gap = 0
    v.bands[0].electricDb.forEach((x, i) => (gap = Math.max(gap, Math.abs(x - v.bands[1].electricDb[i]))))
    expect(gap).toBeGreaterThan(1)
    // 기울기: 음향은 그룹, 전기는 그룹 첫 카드
    expect(v.slopes.find((x) => x.groupKey === 'woofer:lf')?.bandKey).toBe('woofer:lf')
  })

  it('합계보다 한참 아래에서 만나는 이웃 (−12 dB 아래) 은 교차로 보고하지 않음', () => {
    // 미드 BP 2.5–3 kHz 를 −18 dB 로 깎음: 미드는 우퍼와는 합계 가까이서 만나지만 트위터와는 바닥에서 만난다
    const { v } = view(parallelWoofers({ filter: 'bandpass', alignment: 'linkwitz-riley', order: 2, fc: 2500, fcHigh: 3000, levelDb: -18 }))
    const [w, m, t] = v.groups
    expect(v.groups.map((g) => g.label)).toEqual(['우퍼 + 우퍼 2', '미드레인지', '트위터'])
    expect(v.buried).toEqual([])
    const meet = bestMeet(m.acousticDb, t.acousticDb, v.totalDb)
    expect(meet).toBeLessThan(XO_MIN_CROSS_DB)
    expect(v.crosses.map((c) => [c.lower, c.upper])).toEqual([[w.key, m.key]])
    for (const c of v.crosses) expect(Math.min(...c.levelsDb)).toBeGreaterThanOrEqual(XO_MIN_CROSS_DB)
  })

  it('설계 차단 비교는 교차에 맞댄 끝만: 좁은 대역통과 미드의 먼 끝은 섞지 않음', () => {
    expect(facingCutoffs([870], [870, 3000])).toEqual([870, 870])
    expect(facingCutoffs([870, 3000], [3000])).toEqual([3000, 3000])
    expect(facingCutoffs([], [500])).toEqual([500])
    // 3웨이 템플릿 미드를 600 Hz–2 kHz (1.7 옥타브) 로 좁히고 트위터를 2 kHz 로: 두 교차 모두 맞댄 설계와 가깝다
    let s = BERYLLIUM_THREE_WAY
    const byLabel = (l: string) => {
      const c = wayCards(s).find((x) => x.label === l)
      if (!c) throw new Error(l)
      return c
    }
    s = applyCard(s, byLabel('미드레인지'), { ...byLabel('미드레인지').settings, fc: 600, fcHigh: 2000 })
    s = applyCard(s, byLabel('트위터'), { ...byLabel('트위터').settings, fc: 2000 })
    const { v } = view(s)
    expect(v.crosses).toHaveLength(2)
    // 예전 (양쪽 카드 차단 전부): 600 Hz 교차에 미드 윗끝 2 kHz, 2 kHz 교차에 미드 아랫끝 600 Hz 가 "다름" 으로 섞였다
    for (const c of v.crosses) expect(c.designOff.every((f) => Math.abs(Math.log2(f / c.f)) < 1), `${c.f}: ${c.designOff}`).toBe(true)
  })

  it('다른 웨이에 묻힌 웨이: 안내 대상, 이웃 짝짓기에서 빠져 우퍼 ↔ 트위터 교차', () => {
    // 필터 없는 미드를 −24 dB 로 깎음 → 어디서도 합계보다 10 dB 넘게 아래
    const { v } = view(parallelWoofers({ filter: 'none', levelDb: -24 }))
    const m = v.groups.find((g) => g.key === 'mid:lf')
    expect(m?.peakRelDb).toBeLessThan(XO_BURIED_DB)
    expect(v.buried).toEqual(['mid:lf'])
    expect(m && buriedText(m)).toMatch(/^합계보다 최대 −1\d\.\d dB — 다른 웨이에 묻혀 거의 기여하지 않음$/)
    expect(v.crosses.map((c) => [c.lower, c.upper])).toEqual([['woofer:lf', 'tweeter:lf']])
  })
})
