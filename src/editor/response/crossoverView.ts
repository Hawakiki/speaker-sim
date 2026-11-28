/**
 * 크로스오버 그래프 데이터 (순수): "어디서 나뉘고 어디서 끊기는지".
 *   밴드 = 웨이 카드 하나 (같은 신호를 받는 웨이 묶음). 전기 차트는 밴드 단위 (Zobel 같은 카드별 차이가 보이게).
 *   그룹 = 같은 대역을 맡는 밴드 묶음 (필터 종류·정렬·차수·차단 주파수가 같은 카드, 예: 병렬 우퍼 2개).
 *     음향 차트·지배 대역·교차점·기울기는 그룹 단위. 색은 첫 카드 첫 웨이의 엔티티 색 (응답 차트와 같음).
 *   전기: 첫 웨이 단자 전압 / 입력 전압 [dB] (패시브 = 회로 결과, 액티브 = DSP × 앰프 × 소스 임피던스)
 *   음향: 그룹 웨이들의 방사 + 그 그룹이 공기로 여는 챔버의 포트·PR 방사 (복소 합) [dB SPL].
 *     포트·PR 은 그 챔버를 여는 그룹 중 가장 낮은 그룹 (카드 순서) 에 한 번만 붙는다.
 *   교차점: 이웃 그룹 (음향 무게중심 주파수 순, 묻힌 그룹 제외) 의 음향 곡선이 만나는 곳 (로그 주파수 선형 보간)
 *     레벨 = 각 그룹 − 합계 [dB], 교차점 합계가 한 옥타브 위·아래 평균보다 3 dB 넘게 낮으면 "패임", 높으면 "솟음"
 *     두 그룹 다 합계보다 12 dB 넘게 낮은 곳은 교차로 보지 않는다 (XO_MIN_CROSS_DB)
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
/**
 * 교차로 볼 최소 레벨 (두 그룹 중 작은 쪽 − 합계) [dB].
 * 제대로 된 교차는 각 −6 dB (같은 위상) ~ −3 dB (90° 차) 이고, 깊은 패임에서는 합계가 같이 꺼져 오히려 0 dB 위로 간다.
 * 둘 다 −12 dB 아래면 두 곡선 합이 많아야 −6 dB → 합계 소리의 절반 넘게가 다른 웨이에서 오므로 이 경계가 합계 모양을
 * 정하지 않는다 (예: 다른 웨이 밑바닥에서 만나는 곳).
 */
export const XO_MIN_CROSS_DB = -12
/** 그룹의 (그룹 − 합계) 최댓값이 이보다 낮으면 "다른 웨이에 묻혀 거의 기여하지 않음" [dB] (−10 dB ≈ 합계 파워의 1/10) */
export const XO_BURIED_DB = -10
/** 지배 구간·묻힘 판정은 합계가 최댓값 − 이 값 안인 주파수만 [dB] */
const XO_RANGE_DB = 30

/** 카드 하나 (전기 차트 단위) */
export interface XoBand {
  readonly key: string
  readonly label: string
  readonly color: string
  readonly wayIds: readonly string[]
  /** 전기 전달 [dB] */
  readonly electricDb: Float64Array
  /** 설계 차단 주파수 [Hz] (카드 값: LP·HP·BP) */
  readonly designCutoffs: readonly number[]
}

/** 같은 대역을 맡는 카드 묶음 (음향 차트 단위) */
export interface XoGroup {
  readonly key: string
  /** "우퍼 + 우퍼 2" */
  readonly label: string
  readonly color: string
  /** 멤버 카드 key (카드 순서) */
  readonly bandKeys: readonly string[]
  readonly wayIds: readonly string[]
  /** 음향 SPL [dB] (멤버 방사 + 이 그룹에 붙은 포트·PR, 복소 합) */
  readonly acousticDb: Float64Array
  /** 이 그룹 음향에 들어간 포트·PR 커넥터 id */
  readonly ventIds: readonly string[]
  /** 설계 차단 주파수 [Hz] (멤버 카드가 같은 값이라 첫 카드 것) */
  readonly designCutoffs: readonly number[]
  /** 이 그룹이 가장 큰 구간들 [Hz] */
  readonly dominant: readonly (readonly [number, number])[]
  /** (그룹 − 합계) 최댓값 [dB] (합계가 최댓값 − 30 dB 안인 곳) */
  readonly peakRelDb: number
}

export interface XoSlope {
  /** 음향 기울기를 잰 그룹 */
  readonly groupKey: string
  /** 전기 기울기를 잰 카드 (그룹 첫 멤버) */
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
  /** 그룹 key */
  readonly lower: string
  readonly upper: string
  /** 각 그룹 − 합계 [dB] (낮은 그룹, 높은 그룹) */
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
  /** 카드별 (전기) */
  readonly bands: readonly XoBand[]
  /** 대역 묶음별 (음향) */
  readonly groups: readonly XoGroup[]
  readonly crosses: readonly XoCross[]
  readonly slopes: readonly XoSlope[]
  /** 다른 웨이에 묻힌 그룹 key (peakRelDb < XO_BURIED_DB, 그룹이 둘 이상일 때만) */
  readonly buried: readonly string[]
}

const db = (re: number, im: number) => 20 * Math.log10(Math.hypot(re, im) / P_REF)

/** 드라이버 웨이가 공기로 여는 챔버들 (sealedRear 면 진동판 앞쪽만, 동축 HF 는 없음) */
function openedChambers(scene: SpeakerScene, c: Connector, wayId: string): string[] {
  if (c.kind !== 'driver' || wayId.endsWith(HF_WAY_SUFFIX)) return []
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  const sides = m?.sealedRear ? [c.reversed ? c.sideB : c.sideA] : [c.sideA, c.sideB]
  return sides.flatMap((s) => (s.kind === 'chamber' ? [s.chamberId] : []))
}

const sig = (f: number) => f.toPrecision(6)

/**
 * 카드 대역 서명: 필터 종류·정렬·차수·차단 주파수 (레벨·극성·지연·Zobel 은 빼고).
 * 카드로 읽을 수 없는 망 (auto 아님) 은 값이 기본값이라 묶지 않는다.
 * 필터가 없는 카드끼리는 같은 드라이버 모델·웨이일 때만 (필터 없는 우퍼와 트위터는 같은 대역이 아님).
 */
function bandSignature(scene: SpeakerScene, card: WayCard): string {
  const s = card.settings
  if (card.status !== 'auto') return `card:${card.key}`
  if (s.filter === 'none') {
    const models = card.ways.map((w) => {
      const c = scene.connectors.find((x) => x.id === w.connectorId)
      return `${c?.kind === 'driver' ? c.modelId : '?'}/${w.way}`
    })
    return `none|${models.join(',')}`
  }
  const base = `${s.filter}|${s.alignment}|${s.order}|${sig(s.fc)}`
  return s.filter === 'bandpass' ? `${base}|${sig(s.fcHigh)}` : base
}

/**
 * 이웃 교차에 맞댄 설계 차단: 아래 그룹은 위쪽 끝 (LP·BP 윗값), 위 그룹은 아래쪽 끝 (HP·BP 아랫값).
 * 좁은 대역통과 (예: 미드 870 Hz–3 kHz) 의 먼 끝은 이 교차의 설계가 아니다 — 섞으면 870 Hz 교차에 "설계 3k 와 다름".
 */
export function facingCutoffs(lower: readonly number[], upper: readonly number[]): number[] {
  return [...(lower.length ? [Math.max(...lower)] : []), ...(upper.length ? [Math.min(...upper)] : [])]
}

/** 웨이 카드 + 응답 → 크로스오버 그래프 데이터 */
export function crossoverView(scene: SpeakerScene, r: SceneResponse, cards: readonly WayCard[], slots: ReadonlyMap<string, number>): CrossoverView {
  const n = r.freqs.length
  const Vg = scene.drive.voltage
  const cardWays = cards.map((c) => c.ways.map((w) => (w.way === 'hf' ? hfWayId(w.connectorId) : w.connectorId)))
  const colorOf = (wayId: string) => {
    const slot = slots.get(wayId)
    return slot === undefined ? OTHER_COLOR : slotColor(slot)
  }

  const bands: XoBand[] = cards.map((card, k) => {
    const ids = cardWays[k]
    const tv = r.drivers[ids[0]]?.terminalVoltage
    const s = card.settings
    const designCutoffs =
      s.filter === 'lowpass' || s.filter === 'highpass' ? [s.fc] : s.filter === 'bandpass' ? [s.fc, s.fcHigh] : []
    return {
      key: card.key,
      label: card.label,
      color: colorOf(ids[0]),
      wayIds: ids,
      electricDb: tv ? tv.map((v) => 20 * Math.log10(v / Vg)) : new Float64Array(n).fill(-Infinity),
      designCutoffs,
    }
  })

  // 같은 대역 카드 묶기 (처음 나온 카드 순서 유지)
  const members = new Map<string, number[]>()
  cards.forEach((c, k) => {
    const g = bandSignature(scene, c)
    members.set(g, [...(members.get(g) ?? []), k])
  })
  const groupCards = [...members.values()]
  const groupWays = groupCards.map((ks) => ks.flatMap((k) => cardWays[k]))

  // 포트·PR 방사 → 그 챔버를 여는 가장 낮은 그룹 (한 번만)
  const ventGroup = new Map<string, number>()
  for (const rad of r.radiators) {
    if (rad.kind === 'driver') continue
    const v = scene.connectors.find((x) => x.id === rad.connectorId)
    if (!v) continue
    const inner = [v.sideA, v.sideB].flatMap((s) => (s.kind === 'chamber' ? [s.chamberId] : []))
    const g = groupWays.findIndex((ids) =>
      ids.some((id) => {
        const c = scene.connectors.find((x) => x.id === id.replace(HF_WAY_SUFFIX, ''))
        return c ? openedChambers(scene, c, id).some((ch) => inner.includes(ch)) : false
      }),
    )
    if (g >= 0) ventGroup.set(`${rad.wayId}:${rad.side}`, g)
  }

  const tMax = Math.max(...r.splDb.filter(Number.isFinite))
  const inRange = (i: number) => r.splDb[i] > tMax - XO_RANGE_DB

  const groups = groupCards.map((ks, g) => {
    const ids = groupWays[g]
    const re = new Float64Array(n)
    const im = new Float64Array(n)
    const vents = new Set<string>()
    for (const rad of r.radiators) {
      const mine = rad.kind === 'driver' ? ids.includes(rad.wayId) : ventGroup.get(`${rad.wayId}:${rad.side}`) === g
      if (!mine) continue
      if (rad.kind !== 'driver') vents.add(rad.connectorId)
      for (let i = 0; i < n; i++) {
        re[i] += rad.re[i]
        im[i] += rad.im[i]
      }
    }
    const acousticDb = re.map((x, i) => db(x, im[i]))
    let peakRelDb = -Infinity
    for (let i = 0; i < n; i++) if (inRange(i)) peakRelDb = Math.max(peakRelDb, acousticDb[i] - r.splDb[i])
    const first = bands[ks[0]]
    return {
      key: first.key,
      label: ks.map((k) => bands[k].label).join(' + '),
      color: first.color,
      bandKeys: ks.map((k) => bands[k].key),
      wayIds: ids,
      acousticDb,
      ventIds: [...vents],
      designCutoffs: first.designCutoffs,
      dominant: [] as [number, number][],
      peakRelDb,
    }
  })
  const firstBand = (g: number) => bands[groupCards[g][0]]
  const buried = groups.length > 1 ? groups.filter((g) => g.peakRelDb < XO_BURIED_DB).map((g) => g.key) : []

  // 음향 무게중심 (선형 파워 가중 로그 주파수) 순서. 묻힌 그룹은 이웃 짝짓기에서 뺀다 (그 양옆 그룹이 서로 이웃)
  const centroid = (v: Float64Array) => {
    let w = 0
    let s = 0
    for (let i = 0; i < n; i++) {
      const p = 10 ** (v[i] / 10)
      if (!Number.isFinite(p)) continue
      w += p
      s += p * Math.log(r.freqs[i])
    }
    return w > 0 ? Math.exp(s / w) : Infinity
  }
  const order = groups
    .map((g, i) => ({ i, c: centroid(g.acousticDb) }))
    .filter((x) => !buried.includes(groups[x.i].key))
    .sort((a, b) => a.c - b.c)
  const at = (v: Float64Array, f: number) => interpLog(r.freqs, v, f)

  // 지배 구간: 가장 큰 그룹, 합계가 최댓값 − 30 dB 안인 곳만
  let cur = -1
  let start = 0
  for (let i = 0; i <= n; i++) {
    let best = -1
    if (i < n && inRange(i)) {
      let bv = -Infinity
      groups.forEach((g, k) => {
        if (g.acousticDb[i] > bv) {
          bv = g.acousticDb[i]
          best = k
        }
      })
    }
    if (best !== cur) {
      if (cur >= 0) groups[cur].dominant.push([r.freqs[start], r.freqs[Math.max(start, i - 1)]])
      cur = best
      start = i
    }
  }

  const crosses: XoCross[] = []
  const slopes: XoSlope[] = []
  for (let k = 0; k + 1 < order.length; k++) {
    const A = groups[order[k].i]
    const B = groups[order[k + 1].i]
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
    const levelsDb: [number, number] = [at(A.acousticDb, fx) - T, at(B.acousticDb, fx) - T]
    // 합계보다 한참 아래에서 만나는 곳은 경계가 아니다 (XO_MIN_CROSS_DB 근거)
    if (Math.min(...levelsDb) < XO_MIN_CROSS_DB) continue
    const dev = T - (at(r.splDb, fx / 2) + at(r.splDb, fx * 2)) / 2
    const designs = facingCutoffs(A.designCutoffs, B.designCutoffs).filter((f) => f > fx / 4 && f < fx * 4)
    crosses.push({
      f: fx,
      lower: A.key,
      upper: B.key,
      levelsDb,
      deviationDb: dev,
      warning: dev < -XO_WARN_DB ? 'dip' : dev > XO_WARN_DB ? 'peak' : null,
      designOff: designs.filter((f) => Math.abs(Math.log2(f / fx)) > XO_DESIGN_GAP_OCT),
    })
    // 아래 그룹의 위쪽 기울기 (2fx → 4fx), 위 그룹의 아래쪽 기울기 (fx/2 → fx/4). 전기는 그룹 첫 카드
    const fMax = r.freqs[n - 1]
    const fMin = r.freqs[0]
    const eA = firstBand(order[k].i)
    const eB = firstBand(order[k + 1].i)
    if (4 * fx <= fMax)
      slopes.push({
        groupKey: A.key,
        bandKey: eA.key,
        at: 2 * Math.SQRT2 * fx,
        acousticDbPerOct: at(A.acousticDb, 4 * fx) - at(A.acousticDb, 2 * fx),
        electricDbPerOct: at(eA.electricDb, 4 * fx) - at(eA.electricDb, 2 * fx),
      })
    if (fx / 4 >= fMin)
      slopes.push({
        groupKey: B.key,
        bandKey: eB.key,
        at: fx / (2 * Math.SQRT2),
        acousticDbPerOct: at(B.acousticDb, fx / 4) - at(B.acousticDb, fx / 2),
        electricDbPerOct: at(eB.electricDb, fx / 4) - at(eB.electricDb, fx / 2),
      })
  }

  return { freqs: r.freqs, totalDb: r.splDb, bands, groups, crosses, slopes, buried }
}

/** 묻힌 그룹 한 줄 설명: "합계보다 최대 −14.2 dB — 다른 웨이에 묻혀 거의 기여하지 않음" */
export function buriedText(g: XoGroup): string {
  return `합계보다 최대 ${g.peakRelDb.toFixed(1)} dB — 다른 웨이에 묻혀 거의 기여하지 않음`.replace(/-/g, '−')
}

/** 교차 한 줄 설명: "2.4 kHz 에서 교차, 각 −6.0 / −6.1 dB" */
export function crossText(c: XoCross, hz: (f: number) => string): string {
  const [a, b] = c.levelsDb
  const lv = Math.abs(a - b) < 0.15 ? `각 ${a.toFixed(1)} dB` : `${a.toFixed(1)} / ${b.toFixed(1)} dB`
  return `${hz(c.f)} Hz 에서 교차, ${lv}`.replace(/-/g, '−')
}
