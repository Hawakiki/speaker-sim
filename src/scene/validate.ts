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

  const models = new Map(s.driverModels.map((m) => [m.id, m]))
  const channels = s.network.channels ?? []
  const nodes = new Set<string>(['gnd'])
  if (channels.length === 0) nodes.add(s.network.ampNode)
  for (const p of s.network.parts) {
    dup(p.id, 'part')
    nodes.add(p.a)
    nodes.add(p.b)
  }

  // 액티브 채널: 노드는 서로 다르고 gnd 가 아니며, DSP 값이 말이 되어야 함
  const channelNodes = new Set<string>()
  for (const ch of channels) {
    dup(ch.id, 'channel')
    if (ch.node === 'gnd') issues.push(`${ch.id}: 채널 노드가 gnd`)
    if (channelNodes.has(ch.node)) issues.push(`${ch.id}: 다른 채널과 같은 노드 ${ch.node}`)
    channelNodes.add(ch.node)
    nodes.add(ch.node)
    if (!(ch.delay >= 0)) issues.push(`${ch.id}: 지연은 0 이상`)
    if (!Number.isFinite(ch.gainDb)) issues.push(`${ch.id}: 게인이 숫자가 아님`)
    ch.dsp.forEach((b, i) => {
      if (!(b.freq > 0)) issues.push(`${ch.id}: DSP ${i + 1} 주파수는 0 보다 커야 함`)
      if (b.kind === 'highpass' || b.kind === 'lowpass') {
        if (!(Number.isInteger(b.order) && b.order >= 1 && b.order <= 8)) issues.push(`${ch.id}: DSP ${i + 1} 차수는 1~8`)
        if (b.alignment === 'linkwitz-riley' && b.order % 2 !== 0) issues.push(`${ch.id}: DSP ${i + 1} 링크위츠-라일리는 짝수 차수`)
        if (b.alignment === 'bessel' && b.order > 2) issues.push(`${ch.id}: DSP ${i + 1} 베셀은 2차까지 지원`)
      } else if ('q' in b && !(b.q > 0)) issues.push(`${ch.id}: DSP ${i + 1} Q 는 0 보다 커야 함`)
      if (b.kind === 'linkwitz' && !(b.targetFreq > 0 && b.targetQ > 0)) issues.push(`${ch.id}: DSP ${i + 1} 링크위츠 변환 목표 주파수·Q 는 0 보다 커야 함`)
    })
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
      const m = models.get(c.modelId)
      if (!m) issues.push(`${c.id}: 없는 드라이버 모델 ${c.modelId}`)
      const pairs = [c.terminals, ...(c.hfTerminals ? [c.hfTerminals] : [])]
      for (const pair of pairs) {
        for (const t of [pair.plus, pair.minus]) if (!nodes.has(t)) issues.push(`${c.id}: 네트워크에 없는 단자 노드 ${t}`)
        if (pair.plus === pair.minus) issues.push(`${c.id}: + 와 − 단자가 같은 노드`)
      }
      if (m?.coaxial && !c.hfTerminals) issues.push(`${c.id}: 동축 유닛인데 HF 단자(hfTerminals)가 없음`)
      if (m && !m.coaxial && c.hfTerminals) issues.push(`${c.id}: 동축이 아닌데 HF 단자가 있음`)
    }
  }

  return issues
}
