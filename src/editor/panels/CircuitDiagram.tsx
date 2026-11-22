/**
 * 패시브 웨이 회로도 (SVG): 앰프 → 직렬 소자 (가로) → 드라이버, 접지로 내려가는 병렬 소자 (세로).
 * 웨이 전용 소자가 사다리 꼴 (직렬 경로 + 노드마다 gnd 로 가는 소자 1개 또는 R–C 2개 직렬 = Zobel) 일 때만 그린다.
 * 노드 이름 대신 그림 + 값 라벨로 이해되게. 같은 내용을 글 목록으로도 준다 (스크린리더).
 */
import type { CrossoverPart } from '../../scene/types'
import { partValueText, readLadder } from './ladder'

const KIND = { R: '저항', L: '코일', C: '콘덴서' } as const

/** 가로 기호 (가운데 0, 길이 36). 세로는 바깥에서 90° 돌림 */
function Symbol({ kind }: { kind: CrossoverPart['kind'] }) {
  if (kind === 'R') return <path d="M-18,0 H-12 L-9,-6 L-3,6 L3,-6 L9,6 L12,0 H18" />
  if (kind === 'L') return <path d="M-18,0 H-14 a3.5,3.5 0 0 1 7,0 a3.5,3.5 0 0 1 7,0 a3.5,3.5 0 0 1 7,0 a3.5,3.5 0 0 1 7,0 H18" />
  return <path d="M-18,0 H-3 M-3,-8 V8 M3,-8 V8 M3,0 H18" />
}

const COL = 64
const TOP = 26
const BOT = 112

export function CircuitDiagram(p: {
  parts: readonly CrossoverPart[]
  amp: string
  terminals: { readonly plus: string; readonly minus: string }
  label: string
}) {
  const inverted = p.terminals.plus === 'gnd'
  const drive = inverted ? p.terminals.minus : p.terminals.plus
  const lad = readLadder(p.parts, p.amp, drive)
  if (!lad) return <p className="ed-muted">사다리 꼴이 아니라 그림을 그리지 않습니다. 고급에서 소자 목록을 보세요.</p>
  // 열: [앰프] [노드0 가지들] [직렬0] [노드1 가지들] … [드라이버]
  type Col = { x: number; kind: 'series' | 'shunt'; part?: CrossoverPart; pair?: readonly CrossoverPart[] }
  const cols: Col[] = []
  let x = 52
  lad.shunts.forEach((sh, i) => {
    for (const s of sh) {
      cols.push({ x: x + COL / 2, kind: 'shunt', pair: s.parts })
      x += COL
    }
    const sp = lad.series[i]
    if (sp) {
      cols.push({ x: x + COL / 2, kind: 'series', part: sp })
      x += COL
    }
  })
  const W = x + 70
  const text = [
    `앰프 +`,
    ...lad.series.map((s, i) => [
      ...lad.shunts[i].map((sh) => `접지로 ${sh.parts.map((q) => `${KIND[q.kind]} ${partValueText(q)}`).join(' + ')}`),
      `직렬 ${KIND[s.kind]} ${partValueText(s)}`,
    ]).flat(),
    ...lad.shunts[lad.series.length].map((sh) => `접지로 ${sh.parts.map((q) => `${KIND[q.kind]} ${partValueText(q)}`).join(' + ')}`),
    `드라이버${inverted ? ' (극성 반전)' : ''}`,
  ]
  return (
    <figure className="ed-circuit">
      <svg width={W} height={BOT + 22} role="img" aria-label={`${p.label} 회로: ${text.join(' → ')}`}>
        {/* 위 선 (신호), 아래 선 (gnd) */}
        <line className="ed-wire" x1={30} x2={x + 20} y1={TOP} y2={TOP} />
        <line className="ed-wire" x1={30} x2={x + 20} y1={BOT} y2={BOT} />
        <circle className="ed-node" cx={30} cy={TOP} r={3} />
        <circle className="ed-node" cx={30} cy={BOT} r={3} />
        <text className="ed-circuit-label" x={4} y={TOP + 4}>
          앰프+
        </text>
        <text className="ed-circuit-label" x={4} y={BOT + 4}>
          −
        </text>
        {cols.map((c, i) =>
          c.kind === 'series' && c.part ? (
            <g key={i}>
              <rect className="ed-wire-gap" x={c.x - 18} y={TOP - 9} width={36} height={18} />
              <g className="ed-sym" transform={`translate(${c.x},${TOP})`}>
                <Symbol kind={c.part.kind} />
              </g>
              <text className="ed-circuit-value" x={c.x} y={TOP - 12} textAnchor="middle">
                {partValueText(c.part)}
              </text>
            </g>
          ) : (
            <g key={i}>
              <line className="ed-wire" x1={c.x} x2={c.x} y1={TOP} y2={BOT} />
              <circle className="ed-node" cx={c.x} cy={TOP} r={2.5} />
              {(c.pair ?? []).map((q, k, arr) => {
                const cy = arr.length === 1 ? (TOP + BOT) / 2 : TOP + ((BOT - TOP) * (k + 1)) / 3
                return (
                  <g key={q.id}>
                    <rect className="ed-wire-gap" x={c.x - 9} y={cy - 18} width={18} height={36} />
                    <g className="ed-sym" transform={`translate(${c.x},${cy}) rotate(90)`}>
                      <Symbol kind={q.kind} />
                    </g>
                    <text className="ed-circuit-value" x={c.x + 11} y={cy + 4}>
                      {partValueText(q)}
                    </text>
                  </g>
                )
              })}
            </g>
          ),
        )}
        {/* 드라이버 */}
        <g transform={`translate(${x + 20},${(TOP + BOT) / 2})`} className="ed-sym">
          <line x1={0} x2={0} y1={TOP - (TOP + BOT) / 2} y2={-14} />
          <line x1={0} x2={0} y1={14} y2={BOT - (TOP + BOT) / 2} />
          <rect x={-6} y={-14} width={12} height={28} />
          <path d="M6,-14 L22,-26 V26 L6,14" />
        </g>
        <text className="ed-circuit-label" x={x + 6} y={TOP - 6}>
          {inverted ? '−' : '+'}
        </text>
        <text className="ed-circuit-label" x={x + 6} y={BOT + 16}>
          {inverted ? '+ (반전)' : '−'}
        </text>
      </svg>
    </figure>
  )
}
