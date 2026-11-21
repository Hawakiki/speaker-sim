/**
 * 지향성 지도 히트맵: 가로 = 로그 주파수 (응답 차트와 같은 눈금), 세로 = 각도 (−180…180°, 위가 +), 색 = 축상 대비 dB.
 *   색: 한 색상 순차 램프 3 dB 칸 (--ed-seq-0…10, 밝은 화면은 밝음 → 어두움 = 작음 → 큼, 어두운 화면은 반대로 뒤집힘)
 *   색만으로 읽지 않게: −6 dB 빔폭 점선 (모양), 마우스·방향키 읽기값 (숫자), 범례 (칸마다 dB 글), 빔폭 표 (창).
 *   칸은 canvas (주파수 × 37줄), 눈금·선·커서는 SVG 위에 겹친다.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { MAP_ANGLES } from '../../scene/spinorama'
import { FREQ_TICKS, formatHz } from '../../ui/format'
import { beamEdges, BEAM_DB, binLabel, mapBin, MAP_BINS } from './mapView'

interface Props {
  readonly title: string
  readonly freqs: Float64Array
  /** MAP_ANGLES 줄 × 주파수, 축상 대비 dB */
  readonly rows: readonly Float64Array[]
  /** 공유 주파수 인덱스 (차트 크로스헤어와 같음) */
  readonly hoverIndex: number | null
  readonly onHover: (i: number | null) => void
  readonly height?: number
  readonly help?: { readonly button: ReactNode; readonly panel: ReactNode }
  /** 각도 + 쪽 이름 (예: "오른쪽", "위") */
  readonly plusLabel: string
}

const M = { l: 44, r: 14, t: 8, b: 24 }

/** 색 칸 CSS 변수 값 읽기 (테마 전환 반영) */
function readRamp(el: Element): string[] {
  const cs = getComputedStyle(el)
  return Array.from({ length: MAP_BINS }, (_, i) => cs.getPropertyValue(`--ed-seq-${i}`).trim() || '#888')
}

export function DirectivityMap(p: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(400)
  const [angleIdx, setAngleIdx] = useState<number | null>(null)
  const [themeTick, setThemeTick] = useState(0)
  const height = p.height ?? 200
  const { freqs, rows } = p
  const nf = freqs.length
  const fMin = freqs[0]
  const fMax = freqs[nf - 1]
  const pw = Math.max(10, width - M.l - M.r)
  const ph = height - M.t - M.b
  const lx = Math.log(fMax / fMin)
  const x = (f: number) => M.l + (Math.log(f / fMin) / lx) * pw
  const y = (a: number) => M.t + (1 - (a + 180) / 360) * ph

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 밝은/어두운 화면 전환 → 다시 그림
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const on = () => setThemeTick((t) => t + 1)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const dpr = window.devicePixelRatio || 1
    cv.width = Math.round(pw * dpr)
    cv.height = Math.round(ph * dpr)
    const g = cv.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const ramp = readRamp(cv)
    // 칸 경계: 이웃 표본의 기하 평균 (로그 격자라 등간격), 각도는 ±5°
    const cw = pw / (nf - 1)
    const rh = ph / (MAP_ANGLES.length - 1)
    for (let j = 0; j < MAP_ANGLES.length; j++) {
      const row = rows[j]
      const top = (1 - (MAP_ANGLES[j] + 180) / 360) * ph - rh / 2
      for (let i = 0; i < nf; i++) {
        g.fillStyle = ramp[mapBin(row[i])]
        // 0.5 px 겹쳐 칸 사이 틈 (안티에일리어싱 줄) 을 없앰
        g.fillRect(i * cw - cw / 2, top, cw + 0.5, rh + 0.5)
      }
    }
  }, [rows, pw, ph, nf, themeTick])

  const edges = beamEdges(rows)
  const contour = (vals: readonly (number | null)[]) => {
    let d = ''
    let pen = false
    for (let i = 0; i < nf; i++) {
      const a = vals[i]
      if (a === null) {
        pen = false
        continue
      }
      d += `${pen ? 'L' : 'M'}${x(freqs[i]).toFixed(1)},${y(a).toFixed(1)}`
      pen = true
    }
    return d
  }

  const yTicks = ph < 170 ? [-180, -90, 0, 90, 180] : [-180, -120, -60, 0, 60, 120, 180]
  const xTicks = FREQ_TICKS.filter((f) => f >= fMin && f <= fMax && (pw > 260 || ![20, 200, 2000].includes(f)))

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const tx = Math.min(1, Math.max(0, (e.clientX - r.left - M.l) / pw))
    const ty = Math.min(1, Math.max(0, (e.clientY - r.top - M.t) / ph))
    p.onHover(Math.round(tx * (nf - 1)))
    setAngleIdx(Math.round((1 - ty) * (MAP_ANGLES.length - 1)))
  }
  const zero = MAP_ANGLES.indexOf(0)
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const fi = p.hoverIndex ?? Math.round((nf - 1) / 2)
    const ai = angleIdx ?? zero
    const step = e.shiftKey ? 12 : 1
    const last = MAP_ANGLES.length - 1
    let nfi = fi
    let nai = ai
    if (e.key === 'ArrowRight') nfi = Math.min(nf - 1, fi + step)
    else if (e.key === 'ArrowLeft') nfi = Math.max(0, fi - step)
    else if (e.key === 'ArrowUp') nai = Math.min(last, ai + 1)
    else if (e.key === 'ArrowDown') nai = Math.max(0, ai - 1)
    else if (e.key === 'Escape') {
      p.onHover(null)
      setAngleIdx(null)
      return
    } else return
    e.preventDefault()
    p.onHover(nfi)
    setAngleIdx(nai)
  }

  const h = p.hoverIndex !== null && p.hoverIndex < nf ? p.hoverIndex : null
  const a = angleIdx ?? zero
  const value = h !== null ? rows[a][h] : null
  const angle = MAP_ANGLES[a]
  const angleText = angle === 0 ? '0°' : `${angle > 0 ? '+' : '−'}${Math.abs(angle)}° (${angle > 0 ? p.plusLabel : '반대쪽'})`
  const readout =
    h !== null && value !== null
      ? `${formatHz(freqs[h])} Hz · ${angleText} · ${Number.isFinite(value) ? `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)} dB` : '—'} (정면 대비)`
      : '지도 위에 마우스를 올리거나 방향키로 값을 봅니다'
  const cw = pw / (nf - 1)
  const rh = ph / (MAP_ANGLES.length - 1)

  return (
    <figure className="chart ed-chart ed-dirmap">
      <figcaption>
        <span className="chart-title">{p.title}</span>
        <span className="chart-unit">dB (정면 대비)</span>
        {p.help?.button}
      </figcaption>
      {p.help?.panel}
      <p className="ed-dirmap-read" aria-live="polite">
        {readout}
      </p>
      <div ref={boxRef} className="chart-box ed-dirmap-box" style={{ height }}>
        <canvas ref={canvasRef} className="ed-dirmap-canvas" style={{ left: M.l, top: M.t, width: pw, height: ph }} aria-hidden="true" />
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${p.title}: 가로 주파수 ${formatHz(fMin)}–${formatHz(fMax)} Hz, 세로 각도 −180…180°, 색은 정면 대비 dB. 점선은 ${BEAM_DB} dB 경계. 방향키로 칸 이동, 위아래는 각도`}
          tabIndex={0}
          onPointerMove={pick}
          onPointerLeave={() => {
            p.onHover(null)
            setAngleIdx(null)
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setAngleIdx(null)}
        >
          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line className="ed-dirmap-grid" x1={M.l} x2={M.l + pw} y1={y(v)} y2={y(v)} />
              <text className="tick" x={M.l - 6} y={y(v)} dy="0.32em" textAnchor="end">
                {v > 0 ? `+${v}` : v}°
              </text>
            </g>
          ))}
          {xTicks.map((f) => (
            <g key={`x${f}`}>
              <line className="ed-dirmap-grid" x1={x(f)} x2={x(f)} y1={M.t + ph} y2={M.t + ph + 4} />
              <text className="tick" x={x(f)} y={M.t + ph + 16} textAnchor="middle">
                {formatHz(f)}
              </text>
            </g>
          ))}
          <rect className="ed-dirmap-frame" x={M.l} y={M.t} width={pw} height={ph} />
          <path className="ed-dirmap-beam" d={contour(edges.plus)} />
          <path className="ed-dirmap-beam" d={contour(edges.minus)} />
          {h !== null && (
            <g pointerEvents="none">
              <line className="crosshair" x1={x(freqs[h])} x2={x(freqs[h])} y1={M.t} y2={M.t + ph} />
              {/* 겉 (표면색) + 안 (글자색) 이중 테두리: 램프 어느 칸 위에서도 보이게 */}
              <rect className="ed-dirmap-cursor-halo" x={x(freqs[h]) - Math.max(3, cw / 2)} y={y(angle) - rh / 2} width={Math.max(6, cw)} height={rh} />
              <rect className="ed-dirmap-cursor" x={x(freqs[h]) - Math.max(3, cw / 2)} y={y(angle) - rh / 2} width={Math.max(6, cw)} height={rh} />
            </g>
          )}
        </svg>
      </div>
    </figure>
  )
}

/** 지도 범례 (두 지도 공통): 칸마다 색 견본 + dB 글, 점선 = −6 dB 경계 */
export function DirectivityMapLegend() {
  return (
    <div className="ed-dirmap-legend">
      <span className="ed-dirmap-legend-title">정면 대비 dB</span>
      <ul aria-label="지도 색 범례 (3 dB 칸)">
        {Array.from({ length: MAP_BINS }, (_, i) => (
          <li key={i}>
            <span className="ed-dirmap-swatch" style={{ background: `var(--ed-seq-${i})` }} aria-hidden="true" />
            {binLabel(i)}
          </li>
        ))}
      </ul>
      <span className="ed-dirmap-legend-beam">
        <svg width="22" height="8" aria-hidden="true">
          <line x1="1" x2="21" y1="4" y2="4" className="ed-dirmap-beam" />
        </svg>
        {BEAM_DB} dB 경계
      </span>
    </div>
  )
}
