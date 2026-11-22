/**
 * 크로스오버 망 그래프 분석 — 드라이버를 지울 때 같이 지울 "전용 가지", 드라이버 없는 "유령 가지",
 * 앰프 부하 원인 후보인 직렬 LC.
 *   그래프: 노드 = 망 노드, 변 = 소자. 경계 노드 = 앰프 노드 (액티브면 채널 노드들) 와 gnd — 탐색이 넘지 않는다.
 *   경계를 잘라 낸 연결 성분 하나가 "가지" (경계에 닿는 소자도 그 가지에 속함).
 * 순수 함수, 단위 SI (H, F, Ω, Hz).
 */
import type { AmpChannel, CrossoverPart, SpeakerScene } from '../scene/types'
import { deleteChannel } from './dspOps'
import { checkTerminalsKept, deleteConnector, sourceNodes, terminalPairs } from './ops'

/** 경계 노드: 앰프 (채널) 노드와 gnd */
function boundaryNodes(scene: SpeakerScene): Set<string> {
  return new Set([...sourceNodes(scene), 'gnd'])
}

/** 드라이버 단자 노드 (exceptId 연결체 제외) */
function terminalNodes(scene: SpeakerScene, exceptId?: string): Set<string> {
  const out = new Set<string>()
  for (const c of scene.connectors) {
    if (c.id === exceptId) continue
    for (const t of terminalPairs(c)) {
      out.add(t.plus)
      out.add(t.minus)
    }
  }
  return out
}

interface Branch {
  /** 경계가 아닌 노드 */
  readonly nodes: Set<string>
  readonly parts: CrossoverPart[]
  /** 닿는 경계 노드 */
  readonly touches: Set<string>
}

/**
 * 경계를 잘라 낸 연결 성분들. 양 끝이 모두 경계인 소자 (앰프 ↔ gnd 바로) 는 그 소자 하나가 성분 하나 (nodes 비어 있음).
 */
function branches(scene: SpeakerScene): Branch[] {
  const bound = boundaryNodes(scene)
  const parts = scene.network.parts
  // 유니온-파인드 (경계 아닌 노드만)
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r) as string
    parent.set(x, r)
    return r
  }
  for (const p of parts) for (const n of [p.a, p.b]) if (!bound.has(n) && !parent.has(n)) parent.set(n, n)
  for (const p of parts) if (!bound.has(p.a) && !bound.has(p.b)) parent.set(find(p.a), find(p.b))
  const byRoot = new Map<string, Branch>()
  const out: Branch[] = []
  for (const p of parts) {
    const inner = [p.a, p.b].filter((n) => !bound.has(n))
    let br: Branch
    if (inner.length === 0) {
      br = { nodes: new Set(), parts: [], touches: new Set() }
      out.push(br)
    } else {
      const r = find(inner[0])
      const got = byRoot.get(r)
      if (got) br = got
      else {
        br = { nodes: new Set(), parts: [], touches: new Set() }
        byRoot.set(r, br)
        out.push(br)
      }
    }
    br.parts.push(p)
    for (const n of [p.a, p.b]) (bound.has(n) ? br.touches : br.nodes).add(n)
  }
  return out
}

/** 소자 순서를 망 순서대로 (화면·테스트가 안정적이게) */
function inNetworkOrder(scene: SpeakerScene, ids: Set<string>): CrossoverPart[] {
  return scene.network.parts.filter((p) => ids.has(p.id))
}

/**
 * 연결체 connectorId 를 지우면 쓸모없어지는 전용 소자 (망 순서).
 *   1) 지우는 드라이버 (동축이면 LF·HF) 단자가 있는 가지에 남은 드라이버 단자가 없으면 → 가지 전체
 *   2) 남은 드라이버와 함께 쓰는 가지면 → 지우는 단자에서 시작해 매달린 끝 (변이 하나뿐인 노드) 만 잘라 들어감
 *      (남은 단자·경계 노드에서 멈추고, 남은 단자 노드가 망에서 사라지게 하는 소자는 남김)
 * 드라이버가 아니거나 단자가 모두 경계 노드면 [].
 */
export function dedicatedParts(scene: SpeakerScene, connectorId: string): CrossoverPart[] {
  const c = scene.connectors.find((x) => x.id === connectorId)
  if (!c || c.kind !== 'driver') return []
  const bound = boundaryNodes(scene)
  const mine = new Set(terminalPairs(c).flatMap((t) => [t.plus, t.minus]).filter((n) => !bound.has(n)))
  if (mine.size === 0) return []
  const others = terminalNodes(scene, connectorId)
  const picked = new Set<string>()
  for (const br of branches(scene)) {
    if (![...mine].some((n) => br.nodes.has(n))) continue
    if (![...br.nodes].some((n) => others.has(n))) {
      for (const p of br.parts) picked.add(p.id)
      continue
    }
    // 공유 가지: 매달린 끝 잘라 내기
    const live = new Set(br.parts.map((p) => p.id))
    const degree = (n: string) => br.parts.filter((p) => live.has(p.id) && (p.a === n || p.b === n)).length
    const queue = [...mine].filter((n) => br.nodes.has(n) && !others.has(n))
    while (queue.length > 0) {
      const n = queue.pop() as string
      if (bound.has(n) || others.has(n) || degree(n) !== 1) continue
      const p = br.parts.find((x) => live.has(x.id) && (x.a === n || x.b === n)) as CrossoverPart
      const far = p.a === n ? p.b : p.a
      // 남은 단자 노드의 마지막 소자는 남김 (단자가 망에서 사라지면 안 됨)
      if (others.has(far) && degree(far) <= 1) continue
      live.delete(p.id)
      picked.add(p.id)
      queue.push(far)
    }
  }
  return inNetworkOrder(scene, picked)
}

/**
 * 연결체를 (전용 소자와 함께) 지운 뒤 쓸 데가 없어지는 액티브 채널: 그 드라이버 단자가 채널 노드에 바로 달렸거나
 * 채널 노드에 닿는 소자가 모두 전용 소자이고, 남은 드라이버 단자도 남은 소자도 그 채널 노드에 없음. 패시브면 [].
 */
export function dedicatedChannels(scene: SpeakerScene, connectorId: string, removed: readonly CrossoverPart[]): AmpChannel[] {
  const channels = scene.network.channels ?? []
  const c = scene.connectors.find((x) => x.id === connectorId)
  if (channels.length === 0 || !c || c.kind !== 'driver') return []
  const mine = new Set(terminalPairs(c).flatMap((t) => [t.plus, t.minus]))
  const others = terminalNodes(scene, connectorId)
  const gone = new Set(removed.map((p) => p.id))
  const out = channels.filter((ch) => {
    if (others.has(ch.node)) return false
    const touching = scene.network.parts.filter((p) => p.a === ch.node || p.b === ch.node)
    if (touching.some((p) => !gone.has(p.id))) return false
    return mine.has(ch.node) || touching.length > 0
  })
  // 마지막 채널은 지울 수 없음 (패시브로 바꾸기) → 모두 해당하면 하나는 남김
  return out.length >= channels.length ? out.slice(0, channels.length - 1) : out
}

/** 드라이버 없는 소자 묶음 (유령 가지) */
export interface OrphanGroup {
  /** 망 순서 */
  readonly parts: readonly CrossoverPart[]
  /** 이 묶음이 닿는 앰프 (채널) 노드 */
  readonly sources: readonly string[]
  /** 묶음 안 직렬 LC 공진 (앰프 → L/C → 노드 → C/L → gnd) */
  readonly resonances: readonly SeriesLc[]
}

/**
 * 유령 가지: 어떤 드라이버 단자도 없는 가지 중 앰프 (채널) 노드와 gnd 에 함께 닿는 것 — 앰프가 소리 없는 부하를 본다.
 * 한쪽만 닿는 (매달린) 가지는 전류가 흐르지 않아 제외 (방금 추가한 소자 등).
 */
export function orphanGroups(scene: SpeakerScene): OrphanGroup[] {
  const terms = terminalNodes(scene)
  const src = new Set(sourceNodes(scene))
  const lcs = seriesLc(scene)
  const out: OrphanGroup[] = []
  for (const br of branches(scene)) {
    if ([...br.nodes].some((n) => terms.has(n))) continue
    const sources = [...src].filter((n) => br.touches.has(n))
    if (sources.length === 0 || !br.touches.has('gnd')) continue
    const ids = new Set(br.parts.map((p) => p.id))
    out.push({
      parts: inNetworkOrder(scene, ids),
      sources,
      resonances: lcs.filter((x) => ids.has(x.l.id) && ids.has(x.c.id)),
    })
  }
  return out
}

/** 앰프 노드에서 gnd 까지 L 과 C 하나씩이 직렬로 놓인 가지 */
export interface SeriesLc {
  readonly l: Extract<CrossoverPart, { kind: 'L' }>
  readonly c: Extract<CrossoverPart, { kind: 'C' }>
  /** 앰프 (채널) 노드 */
  readonly source: string
  /** L·C 사이 노드 */
  readonly mid: string
  /** 공진 f0 = 1/(2π√(LC)) [Hz] */
  readonly f0: number
  /** 공진에서 남는 직렬 저항 = DCR + ESR [Ω] */
  readonly resistance: number
}

/**
 * 직렬 LC 찾기: 한 소자가 앰프 (채널) 노드 ↔ 노드 m, 다른 소자가 m ↔ gnd 이고 둘이 L·C 한 쌍.
 * 공진에서 jωL + 1/(jωC) = 0 → 앰프가 보는 |Z| 는 DCR + ESR (m 에 달린 다른 것과 병렬) 까지 떨어질 수 있다.
 */
export function seriesLc(scene: SpeakerScene, source?: string): SeriesLc[] {
  const src = source !== undefined ? [source] : sourceNodes(scene)
  const parts = scene.network.parts
  const out: SeriesLc[] = []
  for (const s of src) {
    for (const p of parts) {
      if (p.kind === 'R' || (p.a !== s && p.b !== s)) continue
      const mid = p.a === s ? p.b : p.a
      if (mid === 'gnd' || src.includes(mid)) continue
      for (const q of parts) {
        if (q === p || q.kind === 'R' || q.kind === p.kind) continue
        if (!((q.a === mid && q.b === 'gnd') || (q.b === mid && q.a === 'gnd'))) continue
        const l = (p.kind === 'L' ? p : q) as SeriesLc['l']
        const c = (p.kind === 'C' ? p : q) as SeriesLc['c']
        out.push({ l, c, source: s, mid, f0: 1 / (2 * Math.PI * Math.sqrt(l.henries * c.farads)), resistance: l.dcr + c.esr })
      }
    }
  }
  return out
}

/** 공진 주파수 글자: 1 kHz 이상이면 "3.33 kHz", 아니면 "850 Hz" */
export function freqText(f: number): string {
  return f >= 1000 ? `${(f / 1000).toFixed(2)} kHz` : `${f.toFixed(0)} Hz`
}

/** "C2·L2 직렬 공진 3.33 kHz (DCR+ESR ≈ 0.27 Ω)" — 망 순서대로 이름 */
export function seriesLcText(scene: SpeakerScene, x: SeriesLc): string {
  const order = (id: string) => scene.network.parts.findIndex((p) => p.id === id)
  const names = [x.l.id, x.c.id].sort((a, b) => order(a) - order(b)).join('·')
  return `${names} 직렬 공진 ${freqText(x.f0)} (DCR+ESR ≈ ${x.resistance.toFixed(2)} Ω)`
}

/** 유령 가지 경고 글자 */
export function orphanMessage(scene: SpeakerScene, g: OrphanGroup): string {
  const ids = g.parts.map((p) => p.id).join(', ')
  if (g.resonances.length > 0)
    return `연결된 드라이버 없는 크로스오버 소자: ${ids} — 앰프에 직렬 공진 부하를 만들 수 있음 (${g.resonances.map((x) => seriesLcText(scene, x)).join(', ')})`
  return `연결된 드라이버 없는 크로스오버 소자: ${ids} — 소리 없이 앰프 전류만 씀`
}

// ---------------------------------------------------------------------------
// 연산
// ---------------------------------------------------------------------------

/** 소자 여러 개 삭제 (없는 id 는 Error). 드라이버 단자 노드가 망에서 사라지면 Error */
export function deleteParts(scene: SpeakerScene, ids: readonly string[]): SpeakerScene {
  const want = new Set(ids)
  for (const id of want) if (!scene.network.parts.some((p) => p.id === id)) throw new Error(`소자 ${id} 가 없습니다`)
  if (want.size === 0) return scene
  const parts = scene.network.parts.filter((p) => !want.has(p.id))
  return checkTerminalsKept({ ...scene, network: { ...scene.network, parts } })
}

export interface DeleteCleanup {
  /** 같이 지울 소자 id */
  readonly partIds?: readonly string[]
  /** 같이 지울 채널 id */
  readonly channelIds?: readonly string[]
}

/** 연결체 + 전용 소자 + 전용 채널을 한 번에 지운다 (히스토리 1건) */
export function deleteConnectorWithCleanup(scene: SpeakerScene, id: string, cleanup: DeleteCleanup = {}): SpeakerScene {
  let next = deleteParts(deleteConnector(scene, id), cleanup.partIds ?? [])
  for (const ch of cleanup.channelIds ?? []) next = deleteChannel(next, ch)
  return next
}

/** 드라이버 삭제 확인에 보여 줄 정리 후보 (없으면 null → 바로 지워도 됨) */
export interface DeletePlan {
  readonly connectorId: string
  readonly name: string
  readonly parts: readonly CrossoverPart[]
  readonly channels: readonly AmpChannel[]
}

/** 유령 가지 정리 후보: 유령 가지 소자 전부 + 그 소자만 물고 있던 채널 (지운 뒤 드라이버 단자도 소자도 없는 채널 노드) */
export interface OrphanCleanup {
  readonly parts: readonly CrossoverPart[]
  readonly channels: readonly AmpChannel[]
}

/**
 * 장면의 유령 가지를 지울 계획 (없으면 null). 액티브 자동 설계가 드라이버를 새 채널로 옮기면 예전 패시브 망이
 * 첫 채널 ("앰프 1") 에 드라이버 없이 남는다 → 그 소자와 채널을 같이 지울지 묻는 데 쓴다. 마지막 채널은 남긴다.
 */
export function orphanCleanup(scene: SpeakerScene): OrphanCleanup | null {
  const parts = orphanGroups(scene).flatMap((g) => g.parts)
  if (parts.length === 0) return null
  const gone = new Set(parts.map((p) => p.id))
  const terms = terminalNodes(scene)
  const all = scene.network.channels ?? []
  const touched = new Set(parts.flatMap((p) => [p.a, p.b]))
  const dead = all.filter(
    (ch) => touched.has(ch.node) && !terms.has(ch.node) && !scene.network.parts.some((p) => !gone.has(p.id) && (p.a === ch.node || p.b === ch.node)),
  )
  const channels = dead.length >= all.length ? dead.slice(0, all.length - 1) : dead
  return { parts, channels }
}

/** orphanCleanup 계획대로 소자·채널을 지운다 (히스토리 1건) */
export function applyOrphanCleanup(scene: SpeakerScene, plan: OrphanCleanup): SpeakerScene {
  let next = deleteParts(
    scene,
    plan.parts.map((p) => p.id),
  )
  for (const ch of plan.channels) next = deleteChannel(next, ch.id)
  return next
}

export function deletePlan(scene: SpeakerScene, id: string): DeletePlan | null {
  const c = scene.connectors.find((x) => x.id === id)
  if (!c || c.kind !== 'driver') return null
  const parts = dedicatedParts(scene, id)
  const channels = dedicatedChannels(scene, id, parts)
  if (parts.length === 0 && channels.length === 0) return null
  return { connectorId: id, name: c.name, parts, channels }
}
