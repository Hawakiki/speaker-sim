import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { FREQ_TICKS, formatHz, formatTick, nearestIndexLog, niceTicks } from './format'
import { HelpTip } from './help/HelpTip'
import type { HelpKey } from './help/helpText'

export interface ChartReference {
  readonly value: number
  readonly label: string
}

interface Props {
  title: string
  unit: string
  freqs: Float64Array
  values: Float64Array
  domain: readonly [number, number]
  hoverIndex: number | null
  onHover: (i: number | null) => void
  reference?: ChartReference
  height?: number
  /** 제목 옆 설명 버튼 (카드는 제목 아래에 펼침) */
  helpTopic?: HelpKey
}

const M = { l: 44, r: 14, t: 10, b: 24 }

/** 로그 주파수 x축 + 선형 y축 단일 시리즈 라인 차트 (SVG). */
export function FrequencyChart({
  title,
  unit,
  freqs,
  values,
  domain,
  hoverIndex,
  onHover,
  reference,
  height = 190,
  helpTopic,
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

  const fMin = freqs[0]
  const fMax = freqs[freqs.length - 1]
  const pw = Math.max(10, width - M.l - M.r)
  const ph = height - M.t - M.b
  const [d0, d1] = domain
  const x = (f: number) => M.l + (Math.log(f / fMin) / Math.log(fMax / fMin)) * pw
  const y = (v: number) => M.t + (1 - (v - d0) / (d1 - d0)) * ph

  const path = useMemo(() => {
    const lx = Math.log(fMax / fMin)
    let s = ''
    for (let i = 0; i < freqs.length; i++) {
      const px = M.l + (Math.log(freqs[i] / fMin) / lx) * pw
      const py = M.t + (1 - (values[i] - d0) / (d1 - d0)) * ph
      s += `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`
    }
    return s
  }, [freqs, values, fMin, fMax, pw, ph, d0, d1])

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

  const hv = hoverIndex !== null ? values[hoverIndex] : null
  const hoverInDomain = hv !== null && hv >= d0 && hv <= d1

  return (
    <figure className="chart">
      {helpTopic ? (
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
      <div ref={boxRef} className="chart-box">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${title} (${unit}), ${formatHz(fMin)}–${formatHz(fMax)} Hz. 방향키로 주파수 이동`}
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

          {reference && reference.value >= d0 && reference.value <= d1 && (
            <g>
              <line className="reference" x1={M.l} x2={M.l + pw} y1={y(reference.value)} y2={y(reference.value)} />
              <text className="reference-label" x={M.l + pw - 4} y={y(reference.value) - 5} textAnchor="end">
                {reference.label}
              </text>
            </g>
          )}

          <path className="series" d={path} clipPath={`url(#${clipId})`} />

          {hoverIndex !== null && (
            <g pointerEvents="none">
              <line className="crosshair" x1={x(freqs[hoverIndex])} x2={x(freqs[hoverIndex])} y1={M.t} y2={M.t + ph} />
              {hoverInDomain && <circle className="marker" cx={x(freqs[hoverIndex])} cy={y(hv)} r={4} />}
            </g>
          )}

          {/* 포인터 히트 영역: 플롯 전체 */}
          <rect x={M.l} y={M.t} width={pw} height={ph} fill="transparent" />
        </svg>
      </div>
    </figure>
  )
}
