/** 패시브 웨이 소자 → 사다리 (직렬 경로 + 노드마다 gnd 가지) 읽기 (순수) */
import type { CrossoverPart } from '../../scene/types'
import { formatNumber } from './units'

export interface Shunt {
  readonly parts: readonly CrossoverPart[]
}

export interface Ladder {
  /** 직렬 소자 (앰프 → 드라이버 순) */
  readonly series: readonly CrossoverPart[]
  /** 경로 노드마다 (series.length + 1 개) 그 노드에서 gnd 로 가는 가지 */
  readonly shunts: readonly (readonly Shunt[])[]
}

/** 소자들을 사다리로 읽기. 사다리가 아니면 null */
export function readLadder(parts: readonly CrossoverPart[], amp: string, drive: string): Ladder | null {
  const other = (p: CrossoverPart, n: string) => (p.a === n ? p.b : p.a)
  // 경로: amp → drive (gnd 를 지나지 않는 BFS)
  const prev = new Map<string, { node: string; part: CrossoverPart }>()
  const seen = new Set([amp])
  const queue = [amp]
  while (queue.length > 0 && !seen.has(drive)) {
    const n = queue.shift() as string
    for (const p of parts) {
      if (p.a !== n && p.b !== n) continue
      const o = other(p, n)
      if (o === 'gnd' || seen.has(o)) continue
      seen.add(o)
      prev.set(o, { node: n, part: p })
      queue.push(o)
    }
  }
  if (!seen.has(drive)) return parts.length === 0 && amp === drive ? { series: [], shunts: [[]] } : null
  const path = [drive]
  const series: CrossoverPart[] = []
  for (let n = drive; n !== amp; ) {
    const s = prev.get(n)
    if (!s) return null
    series.unshift(s.part)
    path.unshift(s.node)
    n = s.node
  }
  const used = new Set(series.map((p) => p.id))
  const onPath = new Set(path)
  const shunts = path.map((n) => {
    const out: Shunt[] = []
    for (const p of parts) {
      if (used.has(p.id) || (p.a !== n && p.b !== n)) continue
      const o = other(p, n)
      if (o === 'gnd') {
        out.push({ parts: [p] })
        used.add(p.id)
      } else if (!onPath.has(o)) {
        const rest = parts.filter((q) => q.id !== p.id && (q.a === o || q.b === o))
        if (rest.length === 1 && other(rest[0], o) === 'gnd') {
          out.push({ parts: [p, rest[0]] })
          used.add(p.id)
          used.add(rest[0].id)
        }
      }
    }
    return out
  })
  return used.size === parts.length ? { series, shunts } : null
}

export function partValueText(p: CrossoverPart): string {
  if (p.kind === 'R') return `${formatNumber(p.ohms, 2)} Ω`
  if (p.kind === 'L') return `${formatNumber(p.henries * 1e3, 3)} mH`
  return `${formatNumber(p.farads * 1e6, 2)} µF`
}
