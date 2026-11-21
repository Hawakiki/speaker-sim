import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_DESIGN, TWO_WAY_SEALED } from '../../scene/examples'
import { dspChainResponse } from '../../scene/dsp'
import { simulateScene } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { STANDARD_AIR } from '../../sim/air'
import { formatHz } from '../../ui/format'
import { invertPolarity } from '../ops'
import { wayCards } from '../wayCards'
import { responseFreqs } from './compute'
import { crossoverView, crossText } from './crossoverView'
import { assignSlots, colorIds, slotColor } from './series'

const view = (s: SpeakerScene) => {
  const r = simulateScene(s, responseFreqs(), STANDARD_AIR)
  return { r, v: crossoverView(s, r, wayCards(s), assignSlots(new Map(), colorIds(s))) }
}

describe('크로스오버 그래프 데이터', () => {
  it('2웨이: 음향 교차 ≈ 1.99 kHz (예제 설계 주석), 교차점에서 각 ≈ −6 dB (같은 위상 합), 경고 없음', () => {
    const { v } = view(TWO_WAY_SEALED)
    expect(v.bands.map((b) => [b.label, b.color])).toEqual([
      ['우퍼', slotColor(0)],
      ['트위터', slotColor(1)],
    ])
    expect(v.crosses).toHaveLength(1)
    const c = v.crosses[0]
    // 예제 주석 (examples.ts TWO_WAY_DESIGN): 음향 교차 ≈ 1.99 kHz, 위상차 ≈ −6° → 같은 크기 두 벡터 합 = 2·cos(3°)
    // → 각 −6.02 dB. 종이 콘 브레이크업 (≈ 2.1 kHz) 때문에 재설계 전 2.47 kHz 보다 낮다
    expect(c.f).toBeGreaterThan(1850)
    expect(c.f).toBeLessThan(2150)
    expect(c.levelsDb[0]).toBeCloseTo(-6.02, 0)
    expect(c.levelsDb[1]).toBeCloseTo(-6.02, 0)
    expect(c.warning).toBeNull()
    // 설계 차단 (우퍼 LP 2.7 kHz, 트위터 HP 2.5 kHz) 이 둘 다 실제 교차 (≈ 1.99 kHz) 와 1/6 옥타브 (×1.12) 넘게 다름
    // — 우퍼 Le·브레이크업 롤오프와 경로차를 감안해 전기 차단을 교차보다 높게 둔 비대칭 설계
    expect(c.designOff).toEqual([TWO_WAY_DESIGN.woofer.fc, TWO_WAY_DESIGN.tweeter.fc])
    expect(crossText(c, formatHz)).toMatch(/^1\.\d+k Hz 에서 교차, 각 −6\.\d dB$/)
    // 지배 구간: 우퍼가 아래, 트위터가 위
    expect(v.bands[0].dominant[0][0]).toBeLessThan(100)
    expect(v.bands[1].dominant.at(-1)?.[1]).toBeCloseTo(20000, 0)
  })

  it('트위터 극성 반전: 교차점이 깊게 패임 → dip 경고 (예제 주석: 약 28 dB 노치)', () => {
    const { v } = view(invertPolarity(TWO_WAY_SEALED, 'tweeter'))
    const c = v.crosses[0]
    expect(c.warning).toBe('dip')
    expect(c.deviationDb).toBeLessThan(-10)
  })

  it('숨은 우퍼: 밴드 3개 (우퍼 묶음 = 슬롯 방사 포함), 교차 ≈ 170 Hz·3.3 kHz', () => {
    const { r, v } = view(HIDDEN_WOOFER_COAX)
    expect(v.bands.map((b) => b.wayIds)).toEqual([['woofer1', 'woofer2'], ['coax'], ['coax#hf']])
    // 우퍼 밴드 음향 = 슬롯 방사 (우퍼는 슬롯 칸 안에만 방사)
    const slot = r.radiators.find((x) => x.connectorId === 'slotPort')
    expect(v.bands[0].acousticDb[40]).toBeCloseTo(slot?.splDb[40] ?? NaN, 9)
    expect(v.crosses).toHaveLength(2)
    expect(v.crosses[0].f).toBeGreaterThan(140)
    expect(v.crosses[0].f).toBeLessThan(200)
    expect(v.crosses[1].f).toBeGreaterThan(2900)
    expect(v.crosses[1].f).toBeLessThan(3700)
  })

  it('전기 기울기 = DSP 전달함수 해석값 (HF 채널 LR4 HP: fx/2 → fx/4 의 dB 차)', () => {
    const { v } = view(HIDDEN_WOOFER_COAX)
    const fx = v.crosses[1].f
    const s = v.slopes.find((x) => x.bandKey === v.bands[2].key)
    const dsp = HIDDEN_WOOFER_COAX.network.channels?.[2].dsp ?? []
    const h = (f: number) => 20 * Math.log10(dspChainResponse(dsp, 2 * Math.PI * f).abs())
    // 이상적 앰프 (DF 10⁶) → 단자 전압 비 = DSP 크기 × 게인 (기울기에서 게인은 빠짐).
    // 허용 0.05 dB: dB 값을 1/24 옥타브 격자에서 로그 보간한 오차
    expect(s?.electricDbPerOct).toBeCloseTo(h(fx / 4) - h(fx / 2), 1)
    expect(s?.electricDbPerOct).toBeLessThan(-18)
  })
})
