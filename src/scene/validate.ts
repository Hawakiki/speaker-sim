import type { Side, SpeakerScene } from './types'

/** 참조 무결성 검사 (형상 검사 — 면 범위·칸 인접성·겹침 — 는 geometry 모듈 몫). 문제 목록, 없으면 []. */
export function validateSceneRefs(s: SpeakerScene): string[] {
  const issues: string[] = []
  const ids = new Set<string>()
  const dup = (id: string, what: string) => {
    if (ids.has(id)) issues.push(`id 중복: ${id} (${what})`)
    ids.add(id)
  }

  const enclosures = new Map(s.enclosures.map((e) => [e.id, e]))
  for (const e of s.enclosures) {
    dup(e.id, 'enclosure')
    if (!e.size.every((v) => v > 2 * e.wall)) issues.push(`${e.id}: 치수가 벽 두께의 2배보다 작음`)
    for (const d of e.dividers) {
      dup(d.id, 'divider')
      if (!(d.at > 0 && d.at < 1)) issues.push(`${d.id}: at 은 0~1 사이`)
    }
  }

  const chambers = new Map(s.chambers.map((c) => [c.id, c]))
  for (const c of s.chambers) {
    dup(c.id, 'chamber')
    const e = enclosures.get(c.enclosureId)
    if (!e) issues.push(`${c.id}: 없는 상자 ${c.enclosureId}`)
    else if (!(Number.isInteger(c.cell) && c.cell >= 0 && c.cell <= e.dividers.length))
      issues.push(`${c.id}: 칸 번호 ${c.cell} 범위 밖 (0~${e.dividers.length})`)
  }

  const models = new Set(s.driverModels.map((m) => m.id))
  const nodes = new Set<string>([s.network.ampNode, 'gnd'])
  for (const p of s.network.parts) {
    dup(p.id, 'part')
    nodes.add(p.a)
    nodes.add(p.b)
  }

  const checkSide = (cid: string, side: Side) => {
    if (side.kind === 'chamber' && !chambers.has(side.chamberId)) issues.push(`${cid}: 없는 챔버 ${side.chamberId}`)
  }

  for (const c of s.connectors) {
    dup(c.id, 'connector')
    const e = enclosures.get(c.mount.enclosureId)
    if (!e) issues.push(`${c.id}: 없는 상자 ${c.mount.enclosureId}`)
    else if (c.mount.kind === 'divider') {
      const divId = c.mount.dividerId
      if (!e.dividers.some((d) => d.id === divId)) issues.push(`${c.id}: 없는 칸막이 ${divId}`)
    }
    checkSide(c.id, c.sideA)
    checkSide(c.id, c.sideB)
    if (c.sideA.kind === 'outside' && c.sideB.kind === 'outside') issues.push(`${c.id}: 양면이 모두 바깥`)
    if (c.kind === 'driver') {
      if (!models.has(c.modelId)) issues.push(`${c.id}: 없는 드라이버 모델 ${c.modelId}`)
      for (const t of [c.terminals.plus, c.terminals.minus])
        if (!nodes.has(t)) issues.push(`${c.id}: 네트워크에 없는 단자 노드 ${t}`)
      if (c.terminals.plus === c.terminals.minus) issues.push(`${c.id}: + 와 − 단자가 같은 노드`)
    }
  }

  return issues
}
