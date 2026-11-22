/**
 * 에디터 응답 차트 (SVG, 로그 주파수 x축 + 선형 y축 하나 — 이중 축 없음).
 * ui/FrequencyChart 와 같은 CSS·키보드 동작에 더해:
 *   - 시리즈 톤: strong (합계·강조, 굵게) / normal / muted (얇고 흐리게 — "하나 강조, 나머지 배경")
 *   - 끝 직접 라벨은 endLabel 인 시리즈만 (합계·강조된 웨이)
 *   - 세로 표시선 (교차점·설계 차단), 배경 띠 (웨이가 맡는 대역), 짧은 주석 (기울기)
 *   - x축이 20 kHz 를 넘으면 그 위를 옅은 띠 + "가청대역 밖" 라벨 + 20 kHz 세로선으로 (초음파 범위)
 * 색은 엔티티 색 (series.ts), 글자는 글자색. 범례는 legend='static' 이면 차트가 그리고, 'none' 이면 바깥에서.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { FREQ_TICKS, formatHz, formatTick, nearestIndexLog, niceTicks } from '../../ui/format'

export type Tone = 'strong' | 'normal' | 'muted'

export interface EdSeries {
  readonly key: string
  readonly label: string
  readonly color: string
  readonly values: Float64Array
  readonly tone?: Tone
  /** 오른쪽 끝 직접 라벨 */
  readonly endLabel?: boolean
  /** 점선 (전기 전달 등 보조) */
  readonly dashed?: boolean
}

export interface EdMarker {
  readonly f: number
  readonly label: string
  /** cross: 실선 (실제 교차), design: 점선 (설계 차단), warn: 경고 (굵은 점선) */
  readonly kind: 'cross' | 'design' | 'warn'
}

export interface EdBand {
  readonly key: string
  readonly from: number
  readonly to: number
  readonly color: string
}

export interface EdNote {
  readonly key: string
  readonly f: number
  readonly v: number
  readonly text: string
}

interface Props {
  readonly title: string
  readonly unit: string
  readonly freqs: Float64Array
  readonly series: readonly EdSeries[]
  readonly domain: readonly [number, number]
  readonly hoverIndex: number | null
  readonly onHover: (i: number | null) => void
  readonly height?: number
  readonly help?: { readonly button: ReactNode; readonly panel: ReactNode }
  readonly references?: readonly { readonly value: number; readonly label: string }[]
  readonly markers?: readonly EdMarker[]
  /** 표시선 라벨 (좁은 차트는 끄고 아래 글 목록으로) */
  readonly markerLabels?: boolean
  readonly bands?: readonly EdBand[]
  readonly notes?: readonly EdNote[]
  /** static: 차트 위 범례 (시리즈 ≥ 2), none: 바깥에서 그림 */
  readonly legend?: 'static' | 'none'
  /** 제목 줄 오른쪽 (버튼 등) */
  readonly actions?: ReactNode
}

const M = { l: 44, r: 14, t: 10, b: 24 }
/** 사람 귀 상한 [Hz] — 이 위는 초음파 띠 */
export const AUDIBLE_LIMIT = 20000
/** 20 kHz 위 눈금 (ui/format FREQ_TICKS 는 20 kHz 까지) */
const ULTRA_TICKS = [40000]
const END_LABEL_W = 92
const LABEL_GAP = 13

const TONE_STYLE: Readonly<Record<Tone, { readonly width: number; readonly opacity: number }>> = {
  strong: { width: 2.5, opacity: 1 },
  normal: { width: 2, opacity: 1 },
  muted: { width: 1.25, opacity: 0.45 },
}

export function EditorChart(p: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(400)
  const clipId = useId()
  const height = p.height ?? 190

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { freqs, series, domain } = p
  const labelled = series.filter((s) => s.endLabel)
  const mr = M.r + (labelled.length > 0 ? END_LABEL_W : 0)
  const fMin = freqs[0]
  const fMax = freqs[freqs.length - 1]
  const pw = Math.max(10, width - M.l - mr)
  const ph = height - M.t - M.b
  const [d0, d1] = domain
  const x = (f: number) => M.l + (Math.log(f / fMin) / Math.log(fMax / fMin)) * pw
  const y = (v: number) => M.t + (1 - (v - d0) / (d1 - d0)) * ph

  // muted 먼저 그리고 strong 을 맨 위에
  const drawOrder = useMemo(() => {
    const rank: Record<Tone, number> = { muted: 0, normal: 1, strong: 2 }
    return series.map((s, i) => ({ s, i })).sort((a, b) => rank[a.s.tone ?? 'normal'] - rank[b.s.tone ?? 'normal'] || a.i - b.i)
  }, [series])

  const paths = useMemo(() => {
    const lx = Math.log(fMax / fMin)
    const out = new Map<string, string>()
    for (const { values, key } of series) {
      let d = ''
      let pen = false
      for (let i = 0; i < freqs.length; i++) {
        const v = values[i]
        if (!Number.isFinite(v)) {
          pen = false
          continue
        }
        const px = M.l + (Math.log(freqs[i] / fMin) / lx) * pw
        const py = M.t + (1 - (Math.max(d0 - (d1 - d0), Math.min(d1 + (d1 - d0), v)) - d0) / (d1 - d0)) * ph
        d += `${pen ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`
        pen = true
      }
      out.set(key, d)
    }
    return out
  }, [freqs, series, fMin, fMax, pw, ph, d0, d1])

  const endLabels = useMemo(() => {
    const clamp = (v: number) => Math.min(M.t + ph, Math.max(M.t, v))
    const items = labelled
      .map((s) => {
        const last = [...s.values].reverse().find(Number.isFinite) ?? d0
        return { key: s.key, label: s.label, color: s.color, y: clamp(M.t + (1 - (last - d0) / (d1 - d0)) * ph) }
      })
      .sort((a, b) => a.y - b.y)
    for (let k = 1; k < items.length; k++) items[k].y = Math.max(items[k].y, items[k - 1].y + LABEL_GAP)
    const over = items.length ? items[items.length - 1].y - (M.t + ph) : 0
    if (over > 0) for (const it of items) it.y -= over
    return items
  }, [labelled, d0, d1, ph])

  const yTicks = niceTicks(d0, d1, 5)
  const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1
  const ultra = fMax > AUDIBLE_LIMIT * 1.001
  const xTicks = [...FREQ_TICKS, ...ULTRA_TICKS].filter((f) => f >= fMin && f <= fMax && (pw > 260 || ![20, 200, 2000].includes(f)))
  const inX = (f: number) => f >= fMin && f <= fMax

  const indexAt = (clientX: number, rect: DOMRect) => {
    const t = Math.min(1, Math.max(0, (clientX - rect.left - M.l) / pw))
    return nearestIndexLog(freqs, fMin * (fMax / fMin) ** t)
  }
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => p.onHover(indexAt(e.clientX, e.currentTarget.getBoundingClientRect()))
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const last = freqs.length - 1
    const cur = p.hoverIndex ?? Math.round(last / 2)
    const step = e.shiftKey ? 12 : 1
    let next: number | null = null
    if (e.key === 'ArrowRight') next = Math.min(last, cur + step)
    else if (e.key === 'ArrowLeft') next = Math.max(0, cur - step)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = last
    else if (e.key === 'Escape') {
      p.onHover(null)
      return
    }
    if (next !== null) {
      e.preventDefault()
      p.onHover(next)
    }
  }

  const names = series.length > 1 ? `: ${series.map((s) => s.label).join(', ')}` : ''
  const markerText = (p.markers ?? []).map((m) => m.label).join('; ')
  const h = p.hoverIndex

  return (
    <figure className="chart ed-chart">
      <figcaption>
        <span className="chart-title">{p.title}</span>
        <span className="chart-unit">{p.unit}</span>
        {p.help?.button}
        {p.actions && <span className="ed-chart-actions">{p.actions}</span>}
      </figcaption>
      {p.help?.panel}
      {p.legend !== 'none' && series.length > 1 && (
        <ul className="chart-legend" aria-hidden="true">
          {series.map((s) => (
            <li key={s.key}>
              <svg width="16" height="8" className="swatch">
                <line x1="1" x2="15" y1="4" y2="4" style={{ stroke: s.color, strokeWidth: TONE_STYLE[s.tone ?? 'normal'].width }} strokeDasharray={s.dashed ? '3 2' : undefined} />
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
          aria-label={`${p.title} (${p.unit})${names}, ${formatHz(fMin)}–${formatHz(fMax)} Hz.${ultra ? ' 20 kHz 위는 가청대역 밖.' : ''}${markerText ? ` 표시: ${markerText}.` : ''} 방향키로 주파수 이동`}
          tabIndex={0}
          onPointerMove={onPointerMove}
          onPointerLeave={() => p.onHover(null)}
          onKeyDown={onKeyDown}
          onBlur={() => p.onHover(null)}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={M.l} y={M.t} width={pw} height={ph} />
            </clipPath>
          </defs>

          {(p.bands ?? []).map((b) => {
            const x0 = x(Math.max(fMin, b.from))
            const x1 = x(Math.min(fMax, b.to))
            return x1 > x0 ? <rect key={b.key} x={x0} y={M.t} width={x1 - x0} height={ph} style={{ fill: b.color }} className="ed-chart-band" /> : null
          })}

          {ultra && (
            <g className="ed-ultra">
              <rect className="ed-ultra-band" x={x(AUDIBLE_LIMIT)} y={M.t} width={M.l + pw - x(AUDIBLE_LIMIT)} height={ph} />
              <line className="ed-ultra-line" x1={x(AUDIBLE_LIMIT)} x2={x(AUDIBLE_LIMIT)} y1={M.t} y2={M.t + ph} />
              {/* 띠가 좁아(작은 패널 ≈ 30 px) 세로 글씨로 띠 안에 */}
              <text
                className="ed-ultra-label"
                x={x(AUDIBLE_LIMIT) + 5}
                y={M.t + ph - 4}
                transform={`rotate(-90 ${x(AUDIBLE_LIMIT) + 5} ${M.t + ph - 4})`}
                dy="0.8em"
              >
                가청대역 밖
              </text>
            </g>
          )}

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

          {(p.references ?? []).map((ref) =>
            ref.value >= d0 && ref.value <= d1 ? (
              <g key={ref.label}>
                <line className="reference" x1={M.l} x2={M.l + pw} y1={y(ref.value)} y2={y(ref.value)} />
                <text className="reference-label" x={M.l + pw - 4} y={y(ref.value) - 5} textAnchor="end">
                  {ref.label}
                </text>
              </g>
            ) : null,
          )}

          {(p.markers ?? []).filter((m) => inX(m.f)).map((m, k) => {
            const mx = x(m.f)
            const right = mx < M.l + pw * 0.6
            return (
              <g key={`${m.kind}${m.f}`} className={`ed-marker ed-marker-${m.kind}`}>
                <line x1={mx} x2={mx} y1={M.t} y2={M.t + ph} />
                {p.markerLabels !== false && (
                  <text x={right ? mx + 4 : mx - 4} y={M.t + 11 + (k % 3) * 13} textAnchor={right ? 'start' : 'end'}>
                    {m.label}
                  </text>
                )}
              </g>
            )
          })}

          {drawOrder.map(({ s }) => {
            const st = TONE_STYLE[s.tone ?? 'normal']
            return (
              <path
                key={s.key}
                className="series"
                style={{ stroke: s.color, strokeWidth: st.width, opacity: st.opacity }}
                strokeDasharray={s.dashed ? '5 3' : undefined}
                d={paths.get(s.key)}
                clipPath={`url(#${clipId})`}
              />
            )
          })}

          {(p.notes ?? []).filter((n) => inX(n.f) && n.v >= d0 && n.v <= d1).map((n) => (
            <text key={n.key} className="ed-chart-note" x={x(n.f)} y={y(n.v) - 6} textAnchor="middle">
              {n.text}
            </text>
          ))}

          {endLabels.map((l) => (
            <g key={l.key} className="end-label">
              <line className="series" style={{ stroke: l.color }} x1={M.l + pw + 4} x2={M.l + pw + 12} y1={l.y} y2={l.y} />
              <text className="end-label-text" x={M.l + pw + 15} y={l.y} dy="0.32em">
                {l.label.length > 12 ? `${l.label.slice(0, 11)}…` : l.label}
              </text>
            </g>
          ))}

          {h !== null && h < freqs.length && (
            <g pointerEvents="none">
              <line className="crosshair" x1={x(freqs[h])} x2={x(freqs[h])} y1={M.t} y2={M.t + ph} />
              {series.map((s) => {
                const v = s.values[h]
                return v >= d0 && v <= d1 && s.tone !== 'muted' ? (
                  <circle key={s.key} className="marker" style={{ fill: s.color }} cx={x(freqs[h])} cy={y(v)} r={4} />
                ) : null
              })}
            </g>
          )}
          <rect x={M.l} y={M.t} width={pw} height={ph} fill="transparent" />
        </svg>
      </div>
    </figure>
  )
}
