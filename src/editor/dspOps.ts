/**
 * 액티브(DSP) 편집 연산 — 모두 순수 함수 `(scene, args) => scene` (ops.ts 와 같은 규칙).
 *   패시브 ↔ 액티브 전환, 앰프 채널 추가·삭제·값, DSP 블록 추가·삭제·순서·값, 액티브 자동 설계.
 * 검사는 scene/validate.ts 의 채널 규칙과 같다 (실패하면 한국어 Error → UI 가 보여 줌).
 * 단위 SI (Hz, s, dB).
 */
import { linkwitzBoostDb } from '../scene/dsp'
import { chamberVolume } from '../scene/geometry'
import type { AmpChannel, Connector, DriverConnector, DspBlock, SpeakerScene } from '../scene/types'
import { allIds, checkTerminalsKept, cleanNodeName, freshNode, networkNodes, terminalPairs, uniqueId, type DriverWay } from './ops'

/** 채널 최대 개수 */
export const MAX_CHANNELS = 8
/** 채널마다 DSP 블록 최대 개수 */
export const MAX_DSP_BLOCKS = 12
/** DSP 주파수 범위 [Hz] */
export const DSP_FREQ_RANGE = [10, 40000] as const
/** 채널 게인 범위 [dB] */
export const CHANNEL_GAIN_RANGE = [-60, 24] as const
/** EQ 블록 게인 범위 [dB] */
export const EQ_GAIN_RANGE = [-24, 24] as const
/** Q 범위 */
export const Q_RANGE = [0.1, 20] as const
/** 지연 최대 [s] (20 ms = 소리 약 6.9 m) */
export const DELAY_MAX = 0.02

export type DspKind = DspBlock['kind']
export type DspAlignment = Extract<DspBlock, { kind: 'highpass' | 'lowpass' }>['alignment']

/** 정렬별 가능한 DSP 차수 (scene/dsp.ts dspDenominator 가 계산하는 범위, validate.ts 와 같음) */
export const DSP_ORDERS: Readonly<Record<DspAlignment, readonly number[]>> = {
  butterworth: [1, 2, 3, 4, 5, 6, 7, 8],
  'linkwitz-riley': [2, 4, 6, 8],
  bessel: [1, 2],
}

export const isActive = (scene: SpeakerScene): boolean => (scene.network.channels ?? []).length > 0

function channelsOf(scene: SpeakerScene): readonly AmpChannel[] {
  return scene.network.channels ?? []
}

function findChannel(scene: SpeakerScene, id: string): AmpChannel {
  const ch = channelsOf(scene).find((c) => c.id === id)
  if (!ch) throw new Error(`채널 ${id} 가 없습니다`)
  return ch
}

function withChannels(scene: SpeakerScene, channels: readonly AmpChannel[]): SpeakerScene {
  return { ...scene, network: { ...scene.network, channels } }
}

function replaceChannel(scene: SpeakerScene, ch: AmpChannel): SpeakerScene {
  return withChannels(
    scene,
    channelsOf(scene).map((c) => (c.id === ch.id ? ch : c)),
  )
}

const inRange = (x: number, r: readonly [number, number]) => Number.isFinite(x) && x >= r[0] && x <= r[1]

/** DSP 블록 검사 (validate.ts 의 채널 규칙 + 화면 범위) */
export function checkDspBlock(b: DspBlock): void {
  if (!inRange(b.freq, DSP_FREQ_RANGE)) throw new Error(`주파수는 ${DSP_FREQ_RANGE[0]}~${DSP_FREQ_RANGE[1]} Hz 입니다`)
  switch (b.kind) {
    case 'highpass':
    case 'lowpass':
      if (!DSP_ORDERS[b.alignment].includes(b.order))
        throw new Error(`이 정렬은 ${DSP_ORDERS[b.alignment].join(', ')}차만 됩니다`)
      return
    case 'peak':
    case 'lowshelf':
    case 'highshelf':
      if (!inRange(b.gainDb, EQ_GAIN_RANGE)) throw new Error(`게인은 ${EQ_GAIN_RANGE[0]}~${EQ_GAIN_RANGE[1]} dB 입니다`)
      break
    case 'allpass':
      break
    case 'linkwitz': {
      if (!inRange(b.targetFreq, DSP_FREQ_RANGE)) throw new Error(`목표 공진은 ${DSP_FREQ_RANGE[0]}~${DSP_FREQ_RANGE[1]} Hz 입니다`)
      if (!inRange(b.targetQ, Q_RANGE)) throw new Error(`목표 Q 는 ${Q_RANGE[0]}~${Q_RANGE[1]} 입니다`)
      const boost = linkwitzBoostDb(b)
      if (!inRange(boost, EQ_GAIN_RANGE))
        throw new Error(`저음 끝 게인 ${boost.toFixed(1)} dB 가 ${EQ_GAIN_RANGE[0]}~${EQ_GAIN_RANGE[1]} dB 를 넘습니다. 목표 공진을 지금 공진에 더 가깝게 잡으세요`)
      break
    }
  }
  if (!inRange(b.q, Q_RANGE)) throw new Error(`Q 는 ${Q_RANGE[0]}~${Q_RANGE[1]} 입니다`)
}

/** sealedBoxResonance 결과: 계산됐으면 값, 아니면 화면에 보여 줄 이유 (초보자용 한 문장) */
export type BoxResonance =
  | { readonly ok: true; readonly f: number; readonly q: number; readonly name: string; readonly basis: 'box' | 'sealedRear' }
  | { readonly ok: false; readonly reason: string }

/**
 * 채널에 바로 물린 밀폐형 유닛 하나의 공진 (링크위츠 변환 "지금 값" 넣기용, 단순 밀폐 공식):
 *   뒤가 상자 챔버면 α = Vas/Vb, fc = Fs·√(1 + α), Qtc = Qts·√(1 + α) (흡음재·상자 누설·공기 부하 변화는 뺀 근사).
 *   뒤가 자체 밀폐 (sealedRear — 뒤 공기가 이미 T/S 에 들어 있음) 면 fc = Fs, Qtc = Qts.
 * 조건: 채널 노드에 단자가 바로 달린 드라이버 (LF 웨이) 가 하나, 앞은 바깥, 뒤 챔버에 포트·PR·혼 통로가 없고
 *   뒤가 열린 다른 드라이버도 없음. 못 구하면 이유.
 */
export function sealedBoxResonance(scene: SpeakerScene, ch: AmpChannel): BoxResonance {
  const no = (reason: string): BoxResonance => ({ ok: false, reason })
  const on = scene.connectors.filter((c): c is DriverConnector => c.kind === 'driver' && (c.terminals.plus === ch.node || c.terminals.minus === ch.node))
  if (on.length === 0) return no('이 채널 노드에 바로 물린 드라이버가 없습니다. 크로스오버 소자를 거치면 계산하지 않습니다.')
  if (on.length > 1) return no(`이 채널에 드라이버가 ${on.length}개 물려 있습니다. 하나일 때만 계산합니다.`)
  const c = on[0]
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) return no(`${c.name} 의 모델을 찾을 수 없습니다.`)
  const sides = [c.sideA, c.sideB]
  if (!sides.some((s) => s.kind === 'outside')) return no(`${c.name} 은(는) 앞이 바깥이 아니라 계산하지 않습니다.`)
  const { Fs, Qms, Qes, Vas } = m.ts
  const Qts = (Qms * Qes) / (Qms + Qes)
  if (m.sealedRear) return { ok: true, f: Fs, q: Qts, name: c.name, basis: 'sealedRear' }
  const rear = sides.find((s) => s.kind === 'chamber')
  if (!rear || rear.kind !== 'chamber') return no(`${c.name} 은(는) 뒤도 바깥이라 (평판·오픈 배플) 밀폐 공진이 없습니다.`)
  const opensInto = (x: Connector) =>
    (x.sideA.kind === 'chamber' && x.sideA.chamberId === rear.chamberId) || (x.sideB.kind === 'chamber' && x.sideB.chamberId === rear.chamberId)
  for (const x of scene.connectors) {
    if (x.id === c.id || !opensInto(x)) continue
    if (x.kind !== 'driver') return no(`뒤 챔버에 ${x.name} 이(가) 있어 밀폐형이 아닙니다.`)
    if (!scene.driverModels.find((y) => y.id === x.modelId)?.sealedRear) return no(`뒤 챔버를 ${x.name} 와(과) 같이 씁니다. 혼자 쓸 때만 계산합니다.`)
  }
  const k = Math.sqrt(1 + Vas / chamberVolume(scene, rear.chamberId))
  return { ok: true, f: Fs * k, q: Qts * k, name: c.name, basis: 'box' }
}

// ---------------------------------------------------------------------------
// 패시브 ↔ 액티브
// ---------------------------------------------------------------------------

/**
 * 패시브 ↔ 액티브 전환.
 *   → 액티브: 앰프 노드를 그대로 구동하는 채널 1개 (DSP 없음) → 소리는 패시브와 똑같다
 *   → 패시브: 첫 채널 노드가 앰프 노드가 되고, 다른 채널 노드는 그 노드로 합친다 (DSP·게인·지연은 사라짐).
 *     합친 뒤 소자 양 끝이나 드라이버 + − 가 같은 노드가 되면 Error.
 */
export function setNetworkMode(scene: SpeakerScene, mode: 'active' | 'passive'): SpeakerScene {
  const channels = channelsOf(scene)
  if (mode === 'active') {
    if (channels.length > 0) return scene
    const id = uniqueId(allIds(scene), 'ch1')
    const ch: AmpChannel = { id, name: '앰프 1', node: scene.network.ampNode, dsp: [], gainDb: 0, delay: 0, invert: false }
    return withChannels(scene, [ch])
  }
  if (channels.length === 0) return scene
  const amp = channels[0].node
  const merge = new Set(channels.map((c) => c.node))
  const m = (n: string) => (merge.has(n) ? amp : n)
  const parts = scene.network.parts.map((p) => {
    const a = m(p.a)
    const b = m(p.b)
    if (a === b) throw new Error(`소자 ${p.id} 가 두 채널 노드 사이에 있어 합치면 양 끝이 같아집니다. 먼저 소자를 지우세요`)
    return a === p.a && b === p.b ? p : { ...p, a, b }
  })
  const connectors = scene.connectors.map((c): Connector => {
    if (c.kind !== 'driver') return c
    const fix = (t: { readonly plus: string; readonly minus: string }) => {
      const plus = m(t.plus)
      const minus = m(t.minus)
      if (plus === minus) throw new Error(`${c.name} 의 + 와 − 가 모두 채널 노드라 합치면 같은 노드가 됩니다. 먼저 단자를 옮기세요`)
      return plus === t.plus && minus === t.minus ? t : { plus, minus }
    }
    const terminals = fix(c.terminals)
    const hf = c.hfTerminals ? fix(c.hfTerminals) : undefined
    if (terminals === c.terminals && hf === c.hfTerminals) return c
    return hf ? { ...c, terminals, hfTerminals: hf } : { ...c, terminals }
  })
  return { ...scene, network: { ampNode: amp, parts }, connectors }
}

// ---------------------------------------------------------------------------
// 채널
// ---------------------------------------------------------------------------

export interface AddChannelArgs {
  readonly id?: string
  readonly name?: string
  /** 기본: 새 노드 ch1, ch2… */
  readonly node?: string
}

/** 채널 추가 (액티브 장면만). DSP 없음, 게인 0 dB, 지연 0 */
export function addChannel(scene: SpeakerScene, args: AddChannelArgs = {}): SpeakerScene {
  const channels = channelsOf(scene)
  if (channels.length === 0) throw new Error('패시브 장면입니다. 먼저 액티브로 바꾸세요')
  if (channels.length >= MAX_CHANNELS) throw new Error(`채널은 ${MAX_CHANNELS}개까지입니다`)
  const ids = allIds(scene)
  const id = args.id ?? uniqueId(ids, `ch${channels.length + 1}`)
  if (ids.has(id)) throw new Error(`id ${id} 가 이미 있습니다`)
  const node = cleanNodeName(args.node ?? freshNode(scene, 'ch'))
  checkChannelNode(scene, node, null)
  const ch: AmpChannel = { id, name: (args.name ?? `앰프 ${channels.length + 1}`).slice(0, 80), node, dsp: [], gainDb: 0, delay: 0, invert: false }
  return withChannels(scene, [...channels, ch])
}

/** 채널 노드 검사: gnd 금지, 다른 채널과 겹침 금지 */
function checkChannelNode(scene: SpeakerScene, node: string, selfId: string | null): void {
  if (node === 'gnd') throw new Error('채널 노드는 gnd 일 수 없습니다')
  const other = channelsOf(scene).find((c) => c.id !== selfId && c.node === node)
  if (other) throw new Error(`노드 ${node} 는 채널 "${other.name}" 이(가) 이미 씁니다`)
}

/** 채널 삭제. 마지막 채널은 못 지움 (패시브로 바꾸기), 그 노드에만 달린 드라이버 단자가 있으면 Error */
export function deleteChannel(scene: SpeakerScene, id: string): SpeakerScene {
  findChannel(scene, id)
  const channels = channelsOf(scene)
  if (channels.length <= 1) throw new Error('마지막 채널은 지울 수 없습니다. 패시브로 바꾸세요')
  return checkTerminalsKept(withChannels(scene, channels.filter((c) => c.id !== id)))
}

export interface ChannelPatch {
  readonly name?: string
  /** 앰프 출력 노드. 바꾸면 예전 노드에 달린 단자는 그대로 (망에서 사라지면 Error) */
  readonly node?: string
  readonly gainDb?: number
  /** [s] */
  readonly delay?: number
  readonly invert?: boolean
}

export function updateChannel(scene: SpeakerScene, id: string, patch: ChannelPatch): SpeakerScene {
  const ch = findChannel(scene, id)
  let n = ch
  if (patch.name !== undefined && patch.name !== n.name) n = { ...n, name: patch.name.slice(0, 80) }
  if (patch.node !== undefined) {
    const node = cleanNodeName(patch.node)
    if (node !== n.node) {
      checkChannelNode(scene, node, id)
      n = { ...n, node }
    }
  }
  if (patch.gainDb !== undefined && patch.gainDb !== n.gainDb) {
    if (!inRange(patch.gainDb, CHANNEL_GAIN_RANGE)) throw new Error(`채널 게인은 ${CHANNEL_GAIN_RANGE[0]}~${CHANNEL_GAIN_RANGE[1]} dB 입니다`)
    n = { ...n, gainDb: patch.gainDb }
  }
  if (patch.delay !== undefined && patch.delay !== n.delay) {
    if (!inRange(patch.delay, [0, DELAY_MAX])) throw new Error(`지연은 0~${DELAY_MAX * 1000} ms 입니다`)
    n = { ...n, delay: patch.delay }
  }
  if (patch.invert !== undefined && patch.invert !== n.invert) n = { ...n, invert: patch.invert }
  if (n === ch) return scene
  const next = replaceChannel(scene, n)
  return n.node === ch.node ? next : checkTerminalsKept(next)
}

// ---------------------------------------------------------------------------
// DSP 블록
// ---------------------------------------------------------------------------

/** 블록 종류별 기본값 (freq 를 주면 그 주파수) */
export function defaultDspBlock(kind: DspKind, freq = 1000): DspBlock {
  switch (kind) {
    case 'highpass':
    case 'lowpass':
      return { kind, alignment: 'linkwitz-riley', order: 4, freq }
    case 'peak':
      return { kind, freq, gainDb: 0, q: 1 }
    case 'lowshelf':
    case 'highshelf':
      return { kind, freq, gainDb: 0, q: 0.707 }
    case 'allpass':
      return { kind, freq, q: 0.707 }
    case 'linkwitz': {
      // 처음엔 목표 = 지금 (소리 변화 없음). 저음 블록이라 1 kHz 같은 기본 주파수면 60 Hz 로
      const f0 = freq <= 300 ? freq : 60
      return { kind, freq: f0, q: 0.707, targetFreq: f0, targetQ: 0.707 }
    }
  }
}

function setBlocks(scene: SpeakerScene, ch: AmpChannel, dsp: readonly DspBlock[]): SpeakerScene {
  return replaceChannel(scene, { ...ch, dsp })
}

function blockAt(ch: AmpChannel, index: number): DspBlock {
  const b = ch.dsp[index]
  if (!b) throw new Error(`${ch.name}: DSP ${index + 1}번 블록이 없습니다`)
  return b
}

/** 블록을 채널 끝에 추가 */
export function addDspBlock(scene: SpeakerScene, channelId: string, block: DspBlock): SpeakerScene {
  const ch = findChannel(scene, channelId)
  if (ch.dsp.length >= MAX_DSP_BLOCKS) throw new Error(`DSP 블록은 채널마다 ${MAX_DSP_BLOCKS}개까지입니다`)
  checkDspBlock(block)
  return setBlocks(scene, ch, [...ch.dsp, block])
}

export function deleteDspBlock(scene: SpeakerScene, channelId: string, index: number): SpeakerScene {
  const ch = findChannel(scene, channelId)
  blockAt(ch, index)
  return setBlocks(
    scene,
    ch,
    ch.dsp.filter((_, i) => i !== index),
  )
}

/** 블록 순서 바꾸기 (delta = −1 위로, +1 아래로). 끝이면 그대로 */
export function moveDspBlock(scene: SpeakerScene, channelId: string, index: number, delta: -1 | 1): SpeakerScene {
  const ch = findChannel(scene, channelId)
  blockAt(ch, index)
  const j = index + delta
  if (j < 0 || j >= ch.dsp.length) return scene
  const dsp = [...ch.dsp]
  ;[dsp[index], dsp[j]] = [dsp[j], dsp[index]]
  return setBlocks(scene, ch, dsp)
}

export interface DspBlockPatch {
  readonly alignment?: DspAlignment
  readonly order?: number
  readonly freq?: number
  readonly gainDb?: number
  readonly q?: number
  /** 링크위츠 변환 목표 공진 [Hz] */
  readonly targetFreq?: number
  /** 링크위츠 변환 목표 Q */
  readonly targetQ?: number
}

/**
 * 블록 값 변경. 종류에 없는 필드는 무시. 정렬을 바꾸면 차수가 안 맞을 때 그 정렬의 가까운 차수로.
 */
export function updateDspBlock(scene: SpeakerScene, channelId: string, index: number, patch: DspBlockPatch): SpeakerScene {
  const ch = findChannel(scene, channelId)
  const b = blockAt(ch, index)
  let n: DspBlock = b
  if (patch.freq !== undefined) n = { ...n, freq: patch.freq }
  switch (n.kind) {
    case 'highpass':
    case 'lowpass': {
      const alignment = patch.alignment ?? n.alignment
      let order = patch.order ?? n.order
      if (patch.alignment !== undefined && patch.order === undefined && !DSP_ORDERS[alignment].includes(order)) {
        const opts = DSP_ORDERS[alignment]
        order = opts.reduce((best, o) => (Math.abs(o - order) < Math.abs(best - order) ? o : best), opts[0])
      }
      n = { ...n, alignment, order }
      break
    }
    case 'peak':
    case 'lowshelf':
    case 'highshelf':
      n = { ...n, q: patch.q ?? n.q, gainDb: patch.gainDb ?? n.gainDb }
      break
    case 'allpass':
      n = { ...n, q: patch.q ?? n.q }
      break
    case 'linkwitz':
      n = { ...n, q: patch.q ?? n.q, targetFreq: patch.targetFreq ?? n.targetFreq, targetQ: patch.targetQ ?? n.targetQ }
      break
  }
  const before = b as Readonly<Record<string, unknown>>
  const after = n as Readonly<Record<string, unknown>>
  if (Object.keys(after).every((k) => after[k] === before[k])) return scene
  checkDspBlock(n)
  return setBlocks(
    scene,
    ch,
    ch.dsp.map((x, i) => (i === index ? n : x)),
  )
}

/** 블록 종류 바꾸기 (주파수는 유지, 나머지는 새 종류 기본값) */
export function setDspBlockKind(scene: SpeakerScene, channelId: string, index: number, kind: DspKind): SpeakerScene {
  const ch = findChannel(scene, channelId)
  const b = blockAt(ch, index)
  if (b.kind === kind) return scene
  const n = defaultDspBlock(kind, b.freq)
  checkDspBlock(n)
  return setBlocks(
    scene,
    ch,
    ch.dsp.map((x, i) => (i === index ? n : x)),
  )
}

// ---------------------------------------------------------------------------
// 웨이 · 액티브 자동 설계
// ---------------------------------------------------------------------------

/** 드라이버 웨이 하나 (동축이면 LF·HF 각각) */
export interface WayRef {
  readonly connectorId: string
  readonly way: DriverWay
}

export interface WayInfo extends WayRef {
  /** 화면 이름 ("동축 유닛 HF") */
  readonly label: string
  /** 정렬용 역할 순위: 서브 0 · 우퍼 1 · 풀레인지 2 · 미드 3 · 트위터 4 */
  readonly rank: number
  /** + 단자 노드 (반전 배선이면 − 쪽 노드) */
  readonly drive: string
}

const ROLE_RANK = { subwoofer: 0, woofer: 1, fullrange: 2, midrange: 3, tweeter: 4 } as const

/** 장면의 모든 웨이 (연결체 순서, 동축은 LF 다음 HF) */
export function listWays(scene: SpeakerScene): WayInfo[] {
  const out: WayInfo[] = []
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const m = scene.driverModels.find((x) => x.id === c.modelId)
    const drive = (t: { plus: string; minus: string }) => (t.plus === 'gnd' ? t.minus : t.plus)
    out.push({
      connectorId: c.id,
      way: 'lf',
      label: c.hfTerminals ? `${c.name} LF` : c.name,
      rank: m ? ROLE_RANK[m.role] : 2,
      drive: drive(c.terminals),
    })
    if (c.hfTerminals)
      out.push({
        connectorId: c.id,
        way: 'hf',
        label: `${c.name} HF`,
        rank: m?.coaxial ? ROLE_RANK[m.coaxial.role] : 4,
        drive: drive(c.hfTerminals),
      })
  }
  return out
}

/** 자동 설계 기본 웨이: 낮은 역할부터, 같은 노드를 쓰는 웨이는 첫 것만 (병렬 우퍼 2개 = 웨이 1개) */
export function defaultActiveWays(scene: SpeakerScene): WayRef[] {
  const ways = listWays(scene)
    .map((w, i) => ({ w, i }))
    .sort((a, b) => a.w.rank - b.w.rank || a.i - b.i)
    .map((x) => x.w)
  const seen = new Set<string>()
  const out: WayRef[] = []
  for (const w of ways) {
    if (seen.has(w.drive)) continue
    seen.add(w.drive)
    out.push({ connectorId: w.connectorId, way: w.way })
  }
  return out
}

/** 웨이 n개의 기본 교차 주파수 n−1개 [Hz]: 2웨이 2500, 3웨이 300·3000, 그 이상은 200~4000 Hz 로그 등간격 */
export function defaultCrossovers(n: number): number[] {
  if (n <= 1) return []
  if (n === 2) return [2500]
  if (n === 3) return [300, 3000]
  return Array.from({ length: n - 1 }, (_, i) => Math.round(200 * 20 ** (i / (n - 2))))
}

export interface ActiveDesign {
  /** 낮은 소리 웨이부터 */
  readonly ways: readonly WayRef[]
  /** 교차 주파수 [Hz], ways.length − 1 개, 오름차순 */
  readonly crossovers: readonly number[]
  readonly alignment: DspAlignment
  readonly order: number
}

/** 웨이 i 의 필터 블록: 맨 아래는 LP, 맨 위는 HP, 가운데는 HP(아래 교차) → LP(위 교차) */
export function activeBlocks(d: Pick<ActiveDesign, 'crossovers' | 'alignment' | 'order'>, i: number): DspBlock[] {
  const n = d.crossovers.length + 1
  const out: DspBlock[] = []
  if (i > 0) out.push({ kind: 'highpass', alignment: d.alignment, order: d.order, freq: d.crossovers[i - 1] })
  if (i < n - 1) out.push({ kind: 'lowpass', alignment: d.alignment, order: d.order, freq: d.crossovers[i] })
  return out
}

function checkActiveDesign(scene: SpeakerScene, d: ActiveDesign): void {
  if (d.ways.length < 2) throw new Error('웨이를 2개 이상 고르세요')
  if (d.ways.length > MAX_CHANNELS) throw new Error(`웨이는 ${MAX_CHANNELS}개까지입니다`)
  if (d.crossovers.length !== d.ways.length - 1) throw new Error('교차 주파수 개수는 웨이 수 − 1 입니다')
  if (!DSP_ORDERS[d.alignment].includes(d.order)) throw new Error(`이 정렬은 ${DSP_ORDERS[d.alignment].join(', ')}차만 됩니다`)
  d.crossovers.forEach((f, i) => {
    if (!inRange(f, DSP_FREQ_RANGE)) throw new Error(`교차 주파수는 ${DSP_FREQ_RANGE[0]}~${DSP_FREQ_RANGE[1]} Hz 입니다`)
    if (i > 0 && !(f > d.crossovers[i - 1])) throw new Error('교차 주파수는 낮은 웨이부터 커져야 합니다')
  })
  const keys = new Set<string>()
  for (const w of d.ways) {
    const k = `${w.connectorId}:${w.way}`
    if (keys.has(k)) throw new Error('같은 웨이를 두 번 골랐습니다')
    keys.add(k)
    const c = scene.connectors.find((x) => x.id === w.connectorId)
    if (!c || c.kind !== 'driver') throw new Error(`드라이버 ${w.connectorId} 가 없습니다`)
    if (w.way === 'hf' && !c.hfTerminals) throw new Error(`${c.name} 은(는) 동축이 아닙니다`)
  }
}

/**
 * 액티브 자동 설계: 웨이마다 채널 하나에 HP/LP 블록 (activeBlocks).
 *   - 패시브 장면이면 먼저 액티브로 바꾼다 (setNetworkMode)
 *   - 웨이 + 단자가 이미 채널 노드면 그 채널의 DSP 블록만 바꾼다 (이름·게인·지연·극성 유지).
 *     같은 노드에 병렬로 달린 다른 드라이버 (예: 우퍼 2개) 도 같은 필터를 받는다.
 *   - 아니면 새 채널 (새 노드) 을 만들고 그 웨이 단자를 옮긴다 (− = gnd, 반전 배선이면 + = gnd 유지)
 *   - 고른 웨이 둘이 같은 채널을 쓰면 Error (필터를 따로 줄 수 없음)
 */
export function designActive(scene0: SpeakerScene, d: ActiveDesign): SpeakerScene {
  checkActiveDesign(scene0, d)
  let scene = setNetworkMode(scene0, 'active')
  const infos = listWays(scene)
  const claimed = new Map<string, string>()
  d.ways.forEach((w, i) => {
    const info = infos.find((x) => x.connectorId === w.connectorId && x.way === w.way)
    if (!info) throw new Error(`웨이 ${w.connectorId} 가 없습니다`)
    const blocks = activeBlocks(d, i)
    const ch = channelsOf(scene).find((c) => c.node === info.drive)
    if (ch) {
      const prev = claimed.get(ch.id)
      if (prev) throw new Error(`${prev} 와(과) ${info.label} 가 같은 채널 "${ch.name}" 을 씁니다. 먼저 단자를 다른 채널로 옮기세요`)
      claimed.set(ch.id, info.label)
      scene = setBlocks(scene, ch, blocks)
      return
    }
    if (channelsOf(scene).length >= MAX_CHANNELS) throw new Error(`채널은 ${MAX_CHANNELS}개까지입니다`)
    const id = uniqueId(allIds(scene), 'ch1')
    const node = freshNode(scene, 'ch')
    const nch: AmpChannel = { id, name: info.label.slice(0, 80), node, dsp: blocks, gainDb: 0, delay: 0, invert: false }
    claimed.set(id, info.label)
    scene = withChannels(scene, [...channelsOf(scene), nch])
    const c = scene.connectors.find((x) => x.id === w.connectorId) as DriverConnector
    const cur = w.way === 'lf' ? c.terminals : (c.hfTerminals as NonNullable<DriverConnector['hfTerminals']>)
    const t = cur.plus === 'gnd' ? { plus: 'gnd', minus: node } : { plus: node, minus: 'gnd' }
    const nc: DriverConnector = w.way === 'lf' ? { ...c, terminals: t } : { ...c, hfTerminals: t }
    scene = { ...scene, connectors: scene.connectors.map((x) => (x.id === c.id ? nc : x)) }
  })
  return checkTerminalsKept(scene)
}

/** 채널에 달린 웨이 이름들 (채널 목록 표시용) */
export function channelWays(scene: SpeakerScene, ch: AmpChannel): string[] {
  return listWays(scene)
    .filter((w) => {
      const c = scene.connectors.find((x) => x.id === w.connectorId)
      const t = c ? terminalPairs(c)[w.way === 'lf' ? 0 : 1] : undefined
      return t !== undefined && (t.plus === ch.node || t.minus === ch.node)
    })
    .map((w) => w.label)
}

/** 망 노드 중 채널 노드로 고를 수 있는 것 (gnd·다른 채널 노드 제외) */
export function channelNodeOptions(scene: SpeakerScene, ch: AmpChannel): string[] {
  const others = new Set(channelsOf(scene).filter((c) => c.id !== ch.id).map((c) => c.node))
  return networkNodes(scene).filter((n) => n !== 'gnd' && !others.has(n))
}
