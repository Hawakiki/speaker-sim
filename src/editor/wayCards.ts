/**
 * 크로스오버 "웨이 카드" — 초보자용 기본 화면의 모델 (순수 함수).
 * 카드 하나 = 같은 신호를 받는 웨이 묶음 (패시브: 웨이 하나, 액티브: 같은 채널 노드에 달린 웨이들).
 * 카드 값 (필터 종류·교차 주파수·기울기·레벨·극성·지연) 을 바꾸면
 *   패시브: xover.designWay 로 그 웨이 전용 소자망을 다시 만든다 (레벨 = L-pad, 설계 R = Re)
 *   액티브: 채널의 HP/LP 블록을 바꾸고 (EQ 블록은 유지), 게인 = 레벨, 지연·극성은 채널 값
 * 지금 망이 카드로 만든 꼴인지 읽기:
 *   패시브: 카드 값 후보로 designWay 를 다시 돌려 지금 소자망과 같은 회로 (소자 종류·값·연결이 같은 그래프) 면 'auto'
 *   액티브: HP/LP 블록이 [] / [LP] / [HP] / [HP, LP] (같은 정렬·차수, HP < LP) 꼴이면 'auto'
 *   아니면 'manual' (고급에서 직접 고침) → 화면이 덮어쓰기 전에 확인한다.
 */
import type { AmpChannel, CrossoverPart, DriverConnector, DspBlock, SpeakerScene } from '../scene/types'
import type { Alignment } from '../sim/crossover'
import { DSP_ORDERS, isActive, listWays, type DspAlignment, type WayInfo } from './dspOps'
import { allIds, checkTerminalsKept, freshNode, uniqueId } from './ops'
import { designWay, ORDERS, ownedParts, type WayDesign, type WayFilter } from './xover'

export interface CardSettings {
  readonly filter: WayFilter
  readonly alignment: DspAlignment
  readonly order: number
  /** 차단 주파수 [Hz] (밴드패스는 아래쪽 = 하이패스) */
  readonly fc: number
  /** 밴드패스 위쪽 차단 [Hz] */
  readonly fcHigh: number
  /** 레벨 [dB]. 패시브는 0 이하 (L-pad 감쇠 = −레벨), 액티브는 채널 게인 */
  readonly levelDb: number
  readonly inverted: boolean
  /** 지연 [s] (액티브만) */
  readonly delay: number
  /** 패시브 Zobel (화면에는 안 보이고 읽은 값을 유지) */
  readonly zobel: boolean
}

/**
 * auto: 카드로 만든 꼴 / manual: 고급에서 직접 고침 / shared: 다른 웨이와 망을 같이 써서 카드로 못 고침 (패시브)
 * unassigned: 액티브인데 채널이 없음 (카드를 바꾸면 새 채널)
 */
export type CardStatus = 'auto' | 'manual' | 'shared' | 'unassigned'

export interface WayCard {
  readonly key: string
  readonly ways: readonly WayInfo[]
  /** "숨은 우퍼 1 + 숨은 우퍼 2" */
  readonly label: string
  readonly settings: CardSettings
  readonly status: CardStatus
  /** 상태 이유 한 줄 (manual·shared 일 때) */
  readonly reason?: string
  /** 액티브 채널 id */
  readonly channelId?: string
  /** 액티브: 카드가 건드리지 않는 EQ 블록 수 */
  readonly eqCount: number
  /** 패시브: 이 웨이 전용 소자 (회로도용, 망 순서) */
  readonly parts: readonly CrossoverPart[]
  /** 패시브 설계 R (= 웨이 Re) [Ω] */
  readonly R: number
}

/** 카드 레벨 범위 [dB]: 패시브 −30~0 (L-pad), 액티브 −60~24 */
export const PASSIVE_LEVEL_RANGE = [-30, 0] as const

const isFilterBlock = (b: DspBlock): b is Extract<DspBlock, { kind: 'highpass' | 'lowpass' }> =>
  b.kind === 'highpass' || b.kind === 'lowpass'

function wayTs(scene: SpeakerScene, w: WayInfo) {
  const c = scene.connectors.find((x) => x.id === w.connectorId) as DriverConnector
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  const ts = w.way === 'hf' ? m?.coaxial?.ts : m?.ts
  if (!ts) throw new Error(`${w.label}: 모델 T/S 가 없습니다`)
  return { c, ts }
}

function wayTerm(c: DriverConnector, way: 'lf' | 'hf') {
  return (way === 'hf' ? c.hfTerminals : c.terminals) as NonNullable<DriverConnector['hfTerminals']>
}

/** 역할 순위로 기본 필터 (트위터 하이패스, 나머지 로우패스) */
function defaultSettings(w: WayInfo, active: boolean): CardSettings {
  return {
    filter: active ? 'none' : w.rank >= 4 ? 'highpass' : 'lowpass',
    alignment: 'linkwitz-riley',
    order: active ? 4 : 2,
    fc: w.rank >= 4 ? 3000 : 2500,
    fcHigh: 3000,
    levelDb: 0,
    inverted: false,
    delay: 0,
    zobel: w.rank < 4,
  }
}

// ---------------------------------------------------------------------------
// 패시브: 망이 같은 회로인지 (그래프 동형, 소자 값 상대 CARD_MATCH_TOL)
// ---------------------------------------------------------------------------

/**
 * 카드로 읽을 때 소자 값 허용 오차 (상대). 손으로 옮긴 값은 흔히 유효숫자 3자리 (4.24 Ω, 138 µF — 오차 ≤ 0.5 %)
 * 이고 실제 부품 공차도 1 % 급. L·C 1 % → 차단 ≤ 1 %, L-pad R 1 % → 레벨 ≤ 0.1 dB 라 같은 설계로 본다.
 * (예전 1e-6: 반올림만 해도 "직접 고친 망" 이 되어 카드를 못 씀)
 */
export const CARD_MATCH_TOL = 0.01
/** 카드·예제가 만든 값 그대로인지 (부동소수 오차만) — 먼저 이걸로 읽어 원래 설계값을 그대로 보여 준다 */
export const CARD_EXACT_TOL = 1e-6
const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-30)

function samePartValue(a: CrossoverPart, b: CrossoverPart, tol: number): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'R' && b.kind === 'R') return close(a.ohms, b.ohms, tol)
  if (a.kind === 'L' && b.kind === 'L') return close(a.henries, b.henries, tol) && close(a.dcr, b.dcr, tol)
  if (a.kind === 'C' && b.kind === 'C') return close(a.farads, b.farads, tol) && close(a.esr, b.esr, tol)
  return false
}

/**
 * 두 소자망이 같은 회로인지: 고정 노드 (앰프·gnd) 는 그대로, 나머지 노드는 이름이 달라도 되고
 * 드라이버 단자 노드끼리 대응해야 한다. 소자 수가 작아 (≤ 12) 되추적으로 충분.
 */
export function sameCircuit(
  a: readonly CrossoverPart[],
  ta: { plus: string; minus: string },
  b: readonly CrossoverPart[],
  tb: { plus: string; minus: string },
  fixed: readonly string[],
  tol: number = CARD_EXACT_TOL,
): boolean {
  if (a.length !== b.length) return false
  const map = new Map<string, string>(fixed.map((n) => [n, n]))
  const rev = new Map<string, string>(fixed.map((n) => [n, n]))
  const bind = (x: string, y: string, undo: string[]): boolean => {
    const m = map.get(x)
    if (m !== undefined) return m === y
    if (rev.has(y)) return false
    map.set(x, y)
    rev.set(y, x)
    undo.push(x)
    return true
  }
  const unbind = (undo: string[]) => {
    for (const x of undo) {
      rev.delete(map.get(x) as string)
      map.delete(x)
    }
  }
  const used = new Array<boolean>(b.length).fill(false)
  const go = (i: number): boolean => {
    if (i === a.length) {
      const undo: string[] = []
      const ok = bind(ta.plus, tb.plus, undo) && bind(ta.minus, tb.minus, undo)
      unbind(undo)
      return ok
    }
    const p = a[i]
    for (let j = 0; j < b.length; j++) {
      if (used[j] || !samePartValue(p, b[j], tol)) continue
      for (const [x, y] of [
        [b[j].a, b[j].b],
        [b[j].b, b[j].a],
      ]) {
        const undo: string[] = []
        if (bind(p.a, x, undo) && bind(p.b, y, undo)) {
          used[j] = true
          if (go(i + 1)) {
            unbind(undo)
            used[j] = false
            return true
          }
          used[j] = false
        }
        unbind(undo)
      }
    }
    return false
  }
  return go(0)
}

/** 패시브 웨이 읽기: 카드 값 후보를 designWay 로 다시 만들어 지금 망과 같은지 */
function readPassive(scene: SpeakerScene, w: WayInfo): WayCard {
  const { c, ts } = wayTs(scene, w)
  const t = wayTerm(c, w.way)
  const base = { key: `${w.connectorId}:${w.way}`, ways: [w], label: w.label, eqCount: 0, R: ts.Re }
  const def = defaultSettings(w, false)
  let owned: Set<string>
  try {
    owned = ownedParts(scene, w.connectorId, w.way)
  } catch (e) {
    return { ...base, settings: def, status: 'shared', reason: (e as Error).message, parts: [] }
  }
  const parts = scene.network.parts.filter((p) => owned.has(p.id))
  const inverted = t.plus === 'gnd'
  const amp = scene.network.ampNode

  // 후보 값: 앰프에 붙은 직렬 소자 → fc, gnd 에 안 붙은 L → fcHigh, gnd 에 안 붙은 R → L-pad
  const atAmp = parts.filter((p) => (p.a === amp || p.b === amp) && p.a !== 'gnd' && p.b !== 'gnd')
  const seriesL = parts.filter((p) => p.kind === 'L' && p.a !== 'gnd' && p.b !== 'gnd')
  const seriesR = parts.filter((p) => p.kind === 'R' && p.a !== 'gnd' && p.b !== 'gnd')
  const shuntR = parts.filter((p) => p.kind === 'R' && (p.a === 'gnd' || p.b === 'gnd'))
  const lpads = [
    0,
    ...seriesR.map((p) => (p.kind === 'R' && p.ohms < ts.Re ? -20 * Math.log10(1 - p.ohms / ts.Re) : NaN)),
    // 병렬 R 로도 (Rp = Re·a/(1−a) → a = Rp/(Re + Rp)): 감쇠가 크면 직렬 R 로 읽은 값 (a = 1 − Rs/Re) 은 반올림에 민감
    ...shuntR.map((p) => (p.kind === 'R' ? -20 * Math.log10(p.ohms / (ts.Re + p.ohms)) : NaN)),
  ].filter((x) => Number.isFinite(x) && x <= 30)
  const round = (f: number) => Number(f.toPrecision(10))
  // 이 웨이 것이 아닌 소자 (다른 드라이버의 망). 설계 결과에서 "새로 만든 소자" 만 골라낼 때 쓴다.
  // 소자 id 접두어로 고르면 안 된다: 드라이버 id 가 'driver' 와 'driver-2' 처럼 겹치면
  // 'driver-' 로 시작하는 다른 드라이버 소자까지 딸려 와 카드가 '직접 고친 망' 으로 잘못 읽힌다.
  const keptIds = new Set(scene.network.parts.filter((p) => !owned.has(p.id)).map((p) => p.id))
  const madeBy = (sc: SpeakerScene) => sc.network.parts.filter((p) => !keptIds.has(p.id))
  const tryDesign = (d: WayDesign, tol: number): boolean => {
    try {
      const next = designWay(scene, d)
      const nc = next.connectors.find((x) => x.id === c.id) as DriverConnector
      const made = madeBy(next)
      return sameCircuit(parts, t, made, wayTerm(nc, w.way), [amp, 'gnd'], tol)
    } catch {
      return false
    }
  }
  const settingsOf = (d: WayDesign): CardSettings => ({
    filter: d.filter,
    alignment: d.alignment,
    order: d.order,
    fc: d.fc,
    fcHigh: d.fcHigh,
    levelDb: d.lpadDb > 0 ? -d.lpadDb : 0,
    inverted,
    delay: 0,
    zobel: d.zobel,
  })
  const common = { connectorId: w.connectorId, way: w.way, R: ts.Re, inverted }
  // 두 번 읽는다: 먼저 정확히 (카드가 만든 값 그대로 → 원래 설계값), 없으면 CARD_MATCH_TOL 로 (손으로 옮긴 값).
  // 둘째 판에서는 깔끔한 값 (레벨 0.1 dB, 차단 유효숫자 3자리) 을 먼저 — 4.24 Ω 에서 −18.95 dB 대신 −19 dB 로 읽게.
  for (const [tol, nice] of [
    [CARD_EXACT_TOL, false],
    [CARD_MATCH_TOL, true],
  ] as const) {
    const cands = (x: number, snap: (v: number) => number) => (nice ? [...new Set([snap(x), x])] : [x])
    const snapDb = (x: number) => Math.round(x * 10) / 10
    // 유효숫자 2자리가 0.5 % 안이면 그것 (501.3 → 500), 아니면 3자리 (1234 → 1230)
    const snapHz = (x: number) => {
      const two = Number(x.toPrecision(2))
      return Math.abs(two / x - 1) < 0.005 ? two : Number(x.toPrecision(3))
    }
    for (const zobel of [false, true])
      for (const lpadDb of nice ? [...new Set([...lpads.map(snapDb), ...lpads])] : lpads) {
        const none: WayDesign = { ...common, filter: 'none', alignment: 'linkwitz-riley', order: 2, fc: 1000, fcHigh: 3000, lpadDb, zobel }
        if (tryDesign(none, tol)) return { ...base, settings: { ...settingsOf(none), fc: def.fc, fcHigh: def.fcHigh }, status: 'auto', parts }
        for (const alignment of Object.keys(ORDERS) as Alignment[])
          for (const order of ORDERS[alignment])
            for (const filter of ['lowpass', 'highpass', 'bandpass'] as const) {
              // 소자 값 ∝ 1/fc → 1 kHz 설계값과의 비로 fc
              const ref = designWay(scene, { ...common, filter: filter === 'bandpass' ? 'highpass' : filter, alignment, order, fc: 1000, fcHigh: 3000, lpadDb: 0, zobel: false })
              const r0 = madeBy(ref).find((p) => p.a === amp || p.b === amp)
              if (!r0) continue
              for (const p of atAmp) {
                if (p.kind !== r0.kind) continue
                const v = (x: CrossoverPart) => (x.kind === 'L' ? x.henries : x.kind === 'C' ? x.farads : x.ohms)
                const highs =
                  filter === 'bandpass'
                    ? seriesL.map((l) => {
                        const lp = designWay(scene, { ...common, filter: 'lowpass', alignment, order, fc: 1000, fcHigh: 3000, lpadDb: 0, zobel: false })
                        const l0 = madeBy(lp).find((q) => q.kind === 'L' && (q.a === amp || q.b === amp))
                        return l0 && l0.kind === 'L' && l.kind === 'L' ? round((1000 * l0.henries) / l.henries) : NaN
                      })
                    : [def.fcHigh]
                for (const fc of cands(round((1000 * v(r0)) / v(p)), snapHz))
                  for (const fcHigh of highs.filter(Number.isFinite).flatMap((x) => (filter === 'bandpass' ? cands(x, snapHz) : [x]))) {
                    const d: WayDesign = { ...common, filter, alignment, order, fc, fcHigh, lpadDb, zobel }
                    if (tryDesign(d, tol)) return { ...base, settings: settingsOf(d), status: 'auto', parts }
                  }
              }
            }
      }
  }
  return {
    ...base,
    settings: { ...def, inverted },
    status: 'manual',
    reason: '소자를 직접 고친 망이라 카드 값으로 읽을 수 없습니다',
    parts,
  }
}

// ---------------------------------------------------------------------------
// 액티브
// ---------------------------------------------------------------------------

function readActive(scene: SpeakerScene, group: readonly WayInfo[]): WayCard {
  const w = group[0]
  const label = group.map((x) => x.label).join(' + ')
  const key = `drive:${w.drive}`
  const base = { key, ways: group, label, parts: [] as CrossoverPart[], R: 0 }
  const ch = (scene.network.channels ?? []).find((c) => c.node === w.drive)
  const def = defaultSettings(w, true)
  if (!ch) return { ...base, settings: def, status: 'unassigned', reason: '이 웨이를 구동하는 채널이 없습니다', eqCount: 0 }
  const filters = ch.dsp.filter(isFilterBlock)
  const eqCount = ch.dsp.length - filters.length
  const chan = { levelDb: ch.gainDb, inverted: ch.invert, delay: ch.delay }
  const out = { ...base, channelId: ch.id, eqCount }
  const lp = filters.filter((b) => b.kind === 'lowpass')
  const hp = filters.filter((b) => b.kind === 'highpass')
  const ok = (s: Partial<CardSettings>): WayCard => ({ ...out, settings: { ...def, ...chan, ...s }, status: 'auto' })
  if (filters.length === 0) return ok({ filter: 'none' })
  if (filters.length === 1 && lp.length === 1) return ok({ filter: 'lowpass', alignment: lp[0].alignment, order: lp[0].order, fc: lp[0].freq })
  if (filters.length === 1 && hp.length === 1) return ok({ filter: 'highpass', alignment: hp[0].alignment, order: hp[0].order, fc: hp[0].freq })
  if (lp.length === 1 && hp.length === 1 && lp[0].alignment === hp[0].alignment && lp[0].order === hp[0].order && hp[0].freq < lp[0].freq)
    return ok({ filter: 'bandpass', alignment: hp[0].alignment, order: hp[0].order, fc: hp[0].freq, fcHigh: lp[0].freq })
  return {
    ...out,
    settings: { ...def, ...chan },
    status: 'manual',
    reason: `필터 블록 ${filters.length}개가 카드 꼴 (HP/LP 각 하나, 같은 기울기) 이 아닙니다`,
  }
}

// ---------------------------------------------------------------------------
// 목록 · 적용
// ---------------------------------------------------------------------------

/** 장면의 웨이 카드 (낮은 역할부터) */
export function wayCards(scene: SpeakerScene): WayCard[] {
  const ways = listWays(scene)
    .map((w, i) => ({ w, i }))
    .sort((a, b) => a.w.rank - b.w.rank || a.i - b.i)
    .map((x) => x.w)
  if (!isActive(scene)) return ways.map((w) => readPassive(scene, w))
  const groups = new Map<string, WayInfo[]>()
  for (const w of ways) groups.set(w.drive, [...(groups.get(w.drive) ?? []), w])
  return [...groups.values()].map((g) => readActive(scene, g))
}

/** 카드 값 검사 (패시브는 정렬·차수가 래더로 되는 것만, 레벨 ≤ 0) */
export function checkCard(active: boolean, s: CardSettings): void {
  if (!active) {
    if (s.levelDb > 0) throw new Error('패시브 레벨은 줄이기만 됩니다 (0 dB 이하). 키우려면 다른 웨이를 줄이세요')
    if (s.levelDb < PASSIVE_LEVEL_RANGE[0]) throw new Error(`레벨은 ${PASSIVE_LEVEL_RANGE[0]}~0 dB 입니다`)
    if (s.filter !== 'none' && !ORDERS[s.alignment].includes(s.order))
      throw new Error(`패시브 ${s.alignment === 'bessel' ? '베셀' : '이 정렬'}은 ${ORDERS[s.alignment].join(', ')}차만 됩니다`)
  } else if (s.filter !== 'none' && !DSP_ORDERS[s.alignment].includes(s.order))
    throw new Error(`이 정렬은 ${DSP_ORDERS[s.alignment].join(', ')}차만 됩니다`)
}

/** 카드 필터 → DSP 블록 */
export function cardBlocks(s: CardSettings): DspBlock[] {
  const f = (kind: 'highpass' | 'lowpass', freq: number): DspBlock => ({ kind, alignment: s.alignment, order: s.order, freq })
  switch (s.filter) {
    case 'none':
      return []
    case 'lowpass':
      return [f('lowpass', s.fc)]
    case 'highpass':
      return [f('highpass', s.fc)]
    case 'bandpass':
      return [f('highpass', s.fc), f('lowpass', s.fcHigh)]
  }
}

/**
 * 카드 값 적용 → 새 장면.
 *   패시브: designWay (R = 웨이 Re, L-pad = −레벨, Zobel 은 읽은 값). 여러 웨이 카드는 없음.
 *   액티브: 채널이 있으면 HP/LP 블록 교체 (EQ 는 뒤에 그대로), 게인·지연·극성. 없으면 새 채널 (새 노드) 에 묶음의 웨이를 옮겨 단다.
 */
export function applyCard(scene: SpeakerScene, card: Pick<WayCard, 'ways' | 'channelId'>, s: CardSettings): SpeakerScene {
  const active = isActive(scene)
  checkCard(active, s)
  if (!active) {
    const w = card.ways[0]
    const { ts } = wayTs(scene, w)
    return designWay(scene, {
      connectorId: w.connectorId,
      way: w.way,
      filter: s.filter,
      alignment: s.alignment as Alignment,
      order: s.order,
      fc: s.fc,
      fcHigh: s.fcHigh,
      R: ts.Re,
      lpadDb: -s.levelDb,
      zobel: s.zobel && s.filter !== 'none',
      inverted: s.inverted,
    })
  }
  const blocks = cardBlocks(s)
  const channels = scene.network.channels ?? []
  const ch = channels.find((c) => c.id === card.channelId)
  if (ch) {
    const n: AmpChannel = { ...ch, dsp: [...blocks, ...ch.dsp.filter((b) => !isFilterBlock(b))], gainDb: s.levelDb, delay: s.delay, invert: s.inverted }
    return checkTerminalsKept({ ...scene, network: { ...scene.network, channels: channels.map((c) => (c.id === ch.id ? n : c)) } })
  }
  // 채널 없음: 새 채널 + 단자 이동
  const id = uniqueId(allIds(scene), 'ch1')
  const node = freshNode(scene, 'ch')
  const n: AmpChannel = { id, name: card.ways.map((w) => w.label).join(' + ').slice(0, 80), node, dsp: blocks, gainDb: s.levelDb, delay: s.delay, invert: s.inverted }
  const connectors = scene.connectors.map((c) => {
    if (c.kind !== 'driver') return c
    let nc = c
    for (const w of card.ways) {
      if (w.connectorId !== c.id) continue
      const cur = wayTerm(nc, w.way)
      const t = cur.plus === 'gnd' ? { plus: 'gnd', minus: node } : { plus: node, minus: 'gnd' }
      nc = w.way === 'lf' ? { ...nc, terminals: t } : { ...nc, hfTerminals: t }
    }
    return nc
  })
  return checkTerminalsKept({ ...scene, connectors, network: { ...scene.network, channels: [...channels, n] } })
}
