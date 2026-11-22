import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { FREQ_TICKS, formatHz, formatTick, nearestIndexLog, niceTicks } from './format'
import { HelpTip } from './help/HelpTip'
import type { HelpKey } from './help/helpText'

export interface ChartReference {
  readonly value: number
  readonly label: string
}

export interface ChartSeries {
  /** 범례·끝 라벨 이름 (시리즈가 2개 이상일 때 표시) */
  readonly label: string
  readonly values: Float64Array
  /** React key (없으면 label). 라벨이 겹칠 수 있을 때 */
  readonly key?: string
  /** 선 색 (CSS 색, var(--x) 가능). 없으면 고정 순서 series-1, series-2 클래스 */
  readonly color?: string
  /** 굵은 선 (합계 등) */
  readonly strong?: boolean
}

interface Props {
  title: string
  unit: string
  freqs: Float64Array
  /** 같은 단위의 시리즈들 (축 하나). 색은 고정 순서 series-1, series-2 */
  series: readonly ChartSeries[]
  domain: readonly [number, number]
  hoverIndex: number | null
  onHover: (i: number | null) => void
  references?: readonly ChartReference[]
  height?: number
  /** 제목 옆 설명 버튼 (카드는 제목 아래에 펼침) */
  helpTopic?: HelpKey
  /** helpTopic 대신 바깥에서 만든 설명 버튼·카드 */
  help?: { readonly button: ReactNode; readonly panel: ReactNode }
  /** 시리즈 ≥ 2 일 때 오른쪽 끝 직접 라벨 (기본 true) */
  endLabels?: boolean
}

const M = { l: 44, r: 14, t: 10, b: 24 }
/** 시리즈 2개 이상일 때 끝 직접 라벨 자리 */
const END_LABEL_W = 58
/** 끝 라벨끼리 최소 세로 간격 [px] */
const LABEL_GAP = 13

/** 로그 주파수 x축 + 선형 y축 라인 차트 (SVG). 여러 시리즈는 같은 단위·같은 축만. */
export function FrequencyChart({
  title,
  unit,
  freqs,
  series,
  domain,
  hoverIndex,
  onHover,
  references = [],
  height = 190,
  helpTopic,
  help,
  endLabels: showEndLabels = true,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(480)
  const clipId = useId()

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const multi = series.length > 1
  const labelled = multi && showEndLabels
  const mr = M.r + (labelled ? END_LABEL_W : 0)
  const fMin = freqs[0]
  const fMax = freqs[freqs.length - 1]
  const pw = Math.max(10, width - M.l - mr)
  const ph = height - M.t - M.b
  const [d0, d1] = domain
  const x = (f: number) => M.l + (Math.log(f / fMin) / Math.log(fMax / fMin)) * pw
  const y = (v: number) => M.t + (1 - (v - d0) / (d1 - d0)) * ph

  const paths = useMemo(() => {
    const lx = Math.log(fMax / fMin)
    return series.map(({ values }) => {
      let s = ''
      for (let i = 0; i < freqs.length; i++) {
        const px = M.l + (Math.log(freqs[i] / fMin) / lx) * pw
        const py = M.t + (1 - (values[i] - d0) / (d1 - d0)) * ph
        s += `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`
      }
      return s
    })
  }, [freqs, series, fMin, fMax, pw, ph, d0, d1])

  // 끝 직접 라벨: 마지막 값 위치, 겹치면 아래로 밀고 플롯 안으로 끼움
  const endLabels = useMemo(() => {
    if (!labelled) return []
    const clamp = (v: number) => Math.min(M.t + ph, Math.max(M.t, v))
    const items = series
      .map((s, i) => ({ i, key: s.key ?? s.label, label: s.label, color: s.color, y: clamp(M.t + (1 - (s.values[s.values.length - 1] - d0) / (d1 - d0)) * ph) }))
      .sort((a, b) => a.y - b.y)
    for (let k = 1; k < items.length; k++) items[k].y = Math.max(items[k].y, items[k - 1].y + LABEL_GAP)
    const over = items.length ? items[items.length - 1].y - (M.t + ph) : 0
    if (over > 0) for (const it of items) it.y -= over
    return items
  }, [labelled, series, d0, d1, ph])

  const yTicks = niceTicks(d0, d1, 5)
  const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1
  const xTicks = FREQ_TICKS.filter((f) => f >= fMin && f <= fMax)

  const indexAt = (clientX: number, rect: DOMRect) => {
    const t = Math.min(1, Math.max(0, (clientX - rect.left - M.l) / pw))
    return nearestIndexLog(freqs, fMin * (fMax / fMin) ** t)
  }

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    onHover(indexAt(e.clientX, e.currentTarget.getBoundingClientRect()))
  }

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const last = freqs.length - 1
    const cur = hoverIndex ?? Math.round(last / 2)
    const step = e.shiftKey ? 12 : 1
    let next: number | null = null
    if (e.key === 'ArrowRight') next = Math.min(last, cur + step)
    else if (e.key === 'ArrowLeft') next = Math.max(0, cur - step)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = last
    else if (e.key === 'Escape') {
      onHover(null)
      return
    }
    if (next !== null) {
      e.preventDefault()
      onHover(next)
    }
  }

  const caption = (help: ReactNode) => (
    <figcaption>
      <span className="chart-title">{title}</span>
      <span className="chart-unit">{unit}</span>
      {help}
    </figcaption>
  )

  const names = multi ? `: ${series.map((s) => s.label).join(', ')}` : ''

  return (
    <figure className="chart">
      {help ? (
        <>
          {caption(help.button)}
          {help.panel}
        </>
      ) : helpTopic ? (
        <HelpTip topic={helpTopic}>
          {({ button, panel }) => (
            <>
              {caption(button)}
              {panel}
            </>
          )}
        </HelpTip>
      ) : (
        caption(null)
      )}
      {multi && (
        <ul className="chart-legend" aria-hidden="true">
          {series.map((s, i) => (
            <li key={s.key ?? s.label}>
              <svg width="16" height="8" className={`swatch series-${i + 1}`}>
                <line x1="1" x2="15" y1="4" y2="4" style={s.color ? { stroke: s.color } : undefined} />
              </svg>
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <div ref={boxRef} className="chart-box">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${title} (${unit})${names}, ${formatHz(fMin)}–${formatHz(fMax)} Hz. 방향키로 주파수 이동`}
          tabIndex={0}
          onPointerMove={onPointerMove}
          onPointerLeave={() => onHover(null)}
          onKeyDown={onKeyDown}
          onBlur={() => onHover(null)}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={M.l} y={M.t} width={pw} height={ph} />
            </clipPath>
          </defs>

          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line className="grid" x1={M.l} x2={M.l + pw} y1={y(v)} y2={y(v)} />
              <text className="tick" x={M.l - 6} y={y(v)} dy="0.32em" textAnchor="end">
                {formatTick(v, yStep)}
              </text>
            </g>
          ))}
          {xTicks.map((f) => (
            <g key={`x${f}`}>
              <line className="grid" x1={x(f)} x2={x(f)} y1={M.t} y2={M.t + ph} />
              <text className="tick" x={x(f)} y={M.t + ph + 16} textAnchor="middle">
                {formatHz(f)}
              </text>
            </g>
          ))}
          <line className="axis" x1={M.l} x2={M.l + pw} y1={M.t + ph} y2={M.t + ph} />

          {references.map((ref, k) =>
            ref.value >= d0 && ref.value <= d1 ? (
              <g key={ref.label}>
                <line className="reference" x1={M.l} x2={M.l + pw} y1={y(ref.value)} y2={y(ref.value)} />
                {/* 기준선이 둘이면 라벨을 오른쪽/왼쪽으로 나눠 겹치지 않게 */}
                <text
                  className="reference-label"
                  x={k % 2 === 0 ? M.l + pw - 4 : M.l + 4}
                  y={y(ref.value) - 5}
                  textAnchor={k % 2 === 0 ? 'end' : 'start'}
                >
                  {ref.label}
                </text>
              </g>
            ) : null,
          )}

          {paths.map((d, i) => (
            <path
              key={series[i].key ?? series[i].label}
              className={`series series-${i + 1}${series[i].strong ? ' series-strong' : ''}`}
              style={series[i].color ? { stroke: series[i].color } : undefined}
              d={d}
              clipPath={`url(#${clipId})`}
            />
          ))}

          {endLabels.map((l) => (
            <g key={l.key} className="end-label">
              <line className={`series series-${l.i + 1}`} style={l.color ? { stroke: l.color } : undefined} x1={M.l + pw + 4} x2={M.l + pw + 12} y1={l.y} y2={l.y} />
              <text className="end-label-text" x={M.l + pw + 15} y={l.y} dy="0.32em">
                {l.label}
              </text>
            </g>
          ))}

          {hoverIndex !== null && (
            <g pointerEvents="none">
              <line className="crosshair" x1={x(freqs[hoverIndex])} x2={x(freqs[hoverIndex])} y1={M.t} y2={M.t + ph} />
              {series.map((s, i) => {
                const v = s.values[hoverIndex]
                return v >= d0 && v <= d1 ? (
                  <circle
                    key={s.key ?? s.label}
                    className={`marker series-${i + 1}`}
                    style={s.color ? { fill: s.color } : undefined}
                    cx={x(freqs[hoverIndex])} cy={y(v)} r={4} />
                ) : null
              })}
            </g>
          )}

          {/* 포인터 히트 영역: 플롯 전체 */}
          <rect x={M.l} y={M.t} width={pw} height={ph} fill="transparent" />
        </svg>
      </div>
    </figure>
  )
}
