/**
 * 크로스오버 그래프 데이터 (순수): "어디서 나뉘고 어디서 끊기는지".
 *   밴드 = 웨이 카드 하나 (같은 신호를 받는 웨이 묶음). 색은 첫 웨이의 엔티티 색 (응답 차트와 같음).
 *   전기: 첫 웨이 단자 전압 / 입력 전압 [dB] (패시브 = 회로 결과, 액티브 = DSP × 앰프 × 소스 임피던스)
 *   음향: 밴드 웨이들의 방사 + 그 웨이가 공기로 여는 챔버의 포트·PR 방사 (복소 합) [dB SPL]
 *   교차점: 이웃 밴드 (음향 무게중심 주파수 순) 의 음향 곡선이 만나는 곳 (로그 주파수 선형 보간)
 *     레벨 = 각 밴드 − 합계 [dB], 교차점 합계가 한 옥타브 위·아래 평균보다 3 dB 넘게 낮으면 "패임", 높으면 "솟음"
 *   기울기: 경계 주파수 fx 의 바깥 한 옥타브 (위쪽 경계면 2fx → 4fx, 아래쪽은 fx/2 → fx/4) 에서 잰 dB/옥타브
 */
import { HF_WAY_SUFFIX, hfWayId, type SceneResponse } from '../../scene/physics'
import type { Connector, SpeakerScene } from '../../scene/types'
import { P_REF } from '../../sim/air'
import { interpLog } from '../../ui/format'
import type { WayCard } from '../wayCards'
import { OTHER_COLOR, slotColor } from './series'

/** 패임/솟음 경고 기준 [dB] */
export const XO_WARN_DB = 3
/** 설계 차단과 실제 교차가 이만큼 (옥타브) 넘게 다르면 둘 다 표시 */
export const XO_DESIGN_GAP_OCT = 1 / 6

export interface XoBand {
  readonly key: string
  readonly label: string
  readonly color: string
  readonly wayIds: readonly string[]
  /** 전기 전달 [dB] */
  readonly electricDb: Float64Array
  /** 음향 SPL [dB] */
  readonly acousticDb: Float64Array
  /** 설계 차단 주파수 [Hz] (카드 값: LP·HP·BP) */
  readonly designCutoffs: readonly number[]
  /** 이 밴드가 가장 큰 구간들 [Hz] */
  readonly dominant: readonly (readonly [number, number])[]
}

export interface XoSlope {
  readonly bandKey: string
  /** 잰 구간 가운데 주파수 [Hz] (라벨 자리) */
  readonly at: number
  /** dB/옥타브 (멀어질수록 줄면 음수) */
  readonly acousticDbPerOct: number
  readonly electricDbPerOct: number
}

export interface XoCross {
  /** 음향 교차 [Hz] */
  readonly f: number
  readonly lower: string
  readonly upper: string
  /** 각 밴드 − 합계 [dB] (낮은 밴드, 높은 밴드) */
  readonly levelsDb: readonly [number, number]
  /** 교차점 합계 − 한 옥타브 위·아래 합계 평균 [dB] */
  readonly deviationDb: number
  readonly warning: 'dip' | 'peak' | null
  /** 이 경계의 설계 차단 중 실제 교차와 1/6 옥타브 넘게 다른 것 */
  readonly designOff: readonly number[]
}

export interface CrossoverView {
  readonly freqs: Float64Array
  readonly totalDb: Float64Array
  readonly bands: readonly XoBand[]
  readonly crosses: readonly XoCross[]
  readonly slopes: readonly XoSlope[]
}

const db = (re: number, im: number) => 20 * Math.log10(Math.hypot(re, im) / P_REF)

/** 드라이버 웨이가 공기로 여는 챔버들 (sealedRear 면 진동판 앞쪽만, 동축 HF 는 없음) */
function openedChambers(scene: SpeakerScene, c: Connector, wayId: string): string[] {
  if (c.kind !== 'driver' || wayId.endsWith(HF_WAY_SUFFIX)) return []
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  const sides = m?.sealedRear ? [c.reversed ? c.sideB : c.sideA] : [c.sideA, c.sideB]
  return sides.flatMap((s) => (s.kind === 'chamber' ? [s.chamberId] : []))
}

/** 웨이 카드 + 응답 → 크로스오버 그래프 데이터 */
export function crossoverView(scene: SpeakerScene, r: SceneResponse, cards: readonly WayCard[], slots: ReadonlyMap<string, number>): CrossoverView {
  const n = r.freqs.length
  const Vg = scene.drive.voltage
  const bandWays = cards.map((c) => c.ways.map((w) => (w.way === 'hf' ? hfWayId(w.connectorId) : w.connectorId)))

  // 포트·PR 방사 → 그 챔버를 여는 가장 낮은 밴드
  const ventBand = new Map<string, number>()
  for (const rad of r.radiators) {
    if (rad.kind === 'driver') continue
    const v = scene.connectors.find((x) => x.id === rad.connectorId)
    if (!v) continue
    const inner = [v.sideA, v.sideB].flatMap((s) => (s.kind === 'chamber' ? [s.chamberId] : []))
    const k = bandWays.findIndex((ids) =>
      ids.some((id) => {
        const c = scene.connectors.find((x) => x.id === id.replace(HF_WAY_SUFFIX, ''))
        return c ? openedChambers(scene, c, id).some((ch) => inner.includes(ch)) : false
      }),
    )
    if (k >= 0) ventBand.set(`${rad.wayId}:${rad.side}`, k)
  }

  const bands: XoBand[] = cards.map((card, k) => {
    const ids = bandWays[k]
    const re = new Float64Array(n)
    const im = new Float64Array(n)
    for (const rad of r.radiators) {
      const mine = rad.kind === 'driver' ? ids.includes(rad.wayId) : ventBand.get(`${rad.wayId}:${rad.side}`) === k
      if (!mine) continue
      for (let i = 0; i < n; i++) {
        re[i] += rad.re[i]
        im[i] += rad.im[i]
      }
    }
    const tv = r.drivers[ids[0]]?.terminalVoltage
    const s = card.settings
    const designCutoffs =
      s.filter === 'lowpass' || s.filter === 'highpass' ? [s.fc] : s.filter === 'bandpass' ? [s.fc, s.fcHigh] : []
    const slot = slots.get(ids[0])
    return {
      key: card.key,
      label: card.label,
      color: slot === undefined ? OTHER_COLOR : slotColor(slot),
      wayIds: ids,
      electricDb: tv ? tv.map((v) => 20 * Math.log10(v / Vg)) : new Float64Array(n).fill(-Infinity),
      acousticDb: re.map((x, i) => db(x, im[i])),
      designCutoffs,
      dominant: [],
    }
  })

  // 음향 무게중심 (선형 파워 가중 로그 주파수) 순서
  const centroid = (b: XoBand) => {
    let w = 0
    let s = 0
    for (let i = 0; i < n; i++) {
      const p = 10 ** (b.acousticDb[i] / 10)
      if (!Number.isFinite(p)) continue
      w += p
      s += p * Math.log(r.freqs[i])
    }
    return w > 0 ? Math.exp(s / w) : Infinity
  }
  const order = bands.map((b, i) => ({ i, c: centroid(b) })).sort((a, b) => a.c - b.c)
  const at = (v: Float64Array, f: number) => interpLog(r.freqs, v, f)

  // 지배 구간: 가장 큰 밴드, 합계가 최댓값 − 30 dB 안인 곳만
  const tMax = Math.max(...r.splDb.filter(Number.isFinite))
  const dom: [number, number][][] = bands.map(() => [])
  let cur = -1
  let start = 0
  for (let i = 0; i <= n; i++) {
    let best = -1
    if (i < n && r.splDb[i] > tMax - 30) {
      let bv = -Infinity
      bands.forEach((b, k) => {
        if (b.acousticDb[i] > bv) {
          bv = b.acousticDb[i]
          best = k
        }
      })
    }
    if (best !== cur) {
      if (cur >= 0) dom[cur].push([r.freqs[start], r.freqs[Math.max(start, i - 1)]])
      cur = best
      start = i
    }
  }

  const crosses: XoCross[] = []
  const slopes: XoSlope[] = []
  for (let k = 0; k + 1 < order.length; k++) {
    const A = bands[order[k].i]
    const B = bands[order[k + 1].i]
    const lo = Math.min(order[k].c, order[k + 1].c)
    const hi = Math.max(order[k].c, order[k + 1].c)
    let fx = NaN
    let bestLevel = -Infinity
    for (let i = 0; i + 1 < n; i++) {
      const f0 = r.freqs[i]
      if (f0 < lo / 2 || f0 > hi * 2) continue
      const d0 = A.acousticDb[i] - B.acousticDb[i]
      const d1 = A.acousticDb[i + 1] - B.acousticDb[i + 1]
      if (!(d0 >= 0 && d1 < 0)) continue
      const t = d0 / (d0 - d1)
      const f = f0 * (r.freqs[i + 1] / f0) ** t
      const level = Math.min(at(A.acousticDb, f), at(B.acousticDb, f))
      if (level > bestLevel) {
        bestLevel = level
        fx = f
      }
    }
    if (!Number.isFinite(fx)) continue
    const T = at(r.splDb, fx)
    const dev = T - (at(r.splDb, fx / 2) + at(r.splDb, fx * 2)) / 2
    const designs = [...A.designCutoffs, ...B.designCutoffs].filter((f) => f > fx / 4 && f < fx * 4)
    crosses.push({
      f: fx,
      lower: A.key,
      upper: B.key,
      levelsDb: [at(A.acousticDb, fx) - T, at(B.acousticDb, fx) - T],
      deviationDb: dev,
      warning: dev < -XO_WARN_DB ? 'dip' : dev > XO_WARN_DB ? 'peak' : null,
      designOff: designs.filter((f) => Math.abs(Math.log2(f / fx)) > XO_DESIGN_GAP_OCT),
    })
    // 아래 밴드의 위쪽 기울기 (2fx → 4fx), 위 밴드의 아래쪽 기울기 (fx/2 → fx/4)
    const fMax = r.freqs[n - 1]
    const fMin = r.freqs[0]
    if (4 * fx <= fMax)
      slopes.push({
        bandKey: A.key,
        at: 2 * Math.SQRT2 * fx,
        acousticDbPerOct: at(A.acousticDb, 4 * fx) - at(A.acousticDb, 2 * fx),
        electricDbPerOct: at(A.electricDb, 4 * fx) - at(A.electricDb, 2 * fx),
      })
    if (fx / 4 >= fMin)
      slopes.push({
        bandKey: B.key,
        at: fx / (2 * Math.SQRT2),
        acousticDbPerOct: at(B.acousticDb, fx / 4) - at(B.acousticDb, fx / 2),
        electricDbPerOct: at(B.electricDb, fx / 4) - at(B.electricDb, fx / 2),
      })
  }

  return {
    freqs: r.freqs,
    totalDb: r.splDb,
    bands: bands.map((b, k) => ({ ...b, dominant: dom[k] })),
    crosses,
    slopes,
  }
}

/** 교차 한 줄 설명: "2.4 kHz 에서 교차, 각 −6.0 / −6.1 dB" */
export function crossText(c: XoCross, hz: (f: number) => string): string {
  const [a, b] = c.levelsDb
  const lv = Math.abs(a - b) < 0.15 ? `각 ${a.toFixed(1)} dB` : `${a.toFixed(1)} / ${b.toFixed(1)} dB`
  return `${hz(c.f)} Hz 에서 교차, ${lv}`.replace(/-/g, '−')
}
