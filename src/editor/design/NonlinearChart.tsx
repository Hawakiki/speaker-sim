/**
 * 큰 신호 곡선 Bl(x)·Kms(x)·Le(x) (작은 신호 대비 %, x = 변위 mm). 차트 CSS 는 EditorChart 와 같다.
 * 세로선: ±Xmax (실선), ±Xmech (점선), 지금 움직임 자리 (가는 선). 글자 대안은 아래 표.
 */
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { niceTicks } from '../../ui/format'
import { sampleAt, type NonlinearSamples } from './designView'

const M = { l: 40, r: 56, t: 10, b: 26 }

const SERIES = [
  { key: 'bl', label: 'Bl', color: 'var(--ed-cat-1)' },
  { key: 'kms', label: 'Kms', color: 'var(--ed-cat-2)' },
  { key: 'le', label: 'Le', color: 'var(--ed-cat-3)' },
] as const

export function NonlinearChart(p: { samples: NonlinearSamples; x: number; help: { button: ReactNode; panel: ReactNode } }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(320)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver((e) => setW(e[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const s = p.samples
  const h = 190
  const pw = Math.max(10, w - M.l - M.r)
  const ph = h - M.t - M.b
  const xs = s.x
  const x0 = xs[0]
  const x1 = xs[xs.length - 1]
  let lo = Infinity
  let hi = -Infinity
  for (const k of ['bl', 'kms', 'le'] as const)
    for (const v of s[k]) {
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
  // 위는 250 % 에서 자름 (Xmech 밖 Kms 가 치솟아도 Xmax 근처 모양이 보이게 — 값은 아래 표)
  lo = Math.max(0, Math.floor(Math.min(lo, 0.8) * 10) / 10)
  hi = Math.min(2.5, Math.ceil(Math.max(hi, 1.2) * 10) / 10)
  const X = (x: number) => M.l + ((x - x0) / (x1 - x0)) * pw
  const Y = (v: number) => M.t + (1 - (v - lo) / (hi - lo)) * ph
  const path = (ys: Float64Array) => Array.from(ys, (v, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const yTicks = niceTicks(lo, hi, 4)
  const xTicks = niceTicks(x0 * 1e3, x1 * 1e3, 6)
  const clipId = useId()
  const ends = SERIES.map((c) => ({ ...c, y: Math.max(M.t, Math.min(M.t + ph, Y(s[c.key][s[c.key].length - 1]))) })).sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 13)
  const pct = (v: number) => `${Math.round(v * 100)} %`
  const at = (k: 'bl' | 'kms' | 'le', x: number) => sampleAt(xs, s[k], x)

  return (
    <figure className="chart ed-chart">
      <figcaption>
        <span className="chart-title">큰 신호 곡선</span>
        <span className="chart-unit">작은 신호 대비 % · 변위 mm</span>
        {p.help.button}
      </figcaption>
      {p.help.panel}
      <ul className="chart-legend" aria-hidden="true">
        {SERIES.map((c) => (
          <li key={c.key}>
            <svg width="16" height="8" className="swatch">
              <line x1="1" x2="15" y1="4" y2="4" style={{ stroke: c.color, strokeWidth: 2 }} />
            </svg>
            {c.label}(x)
          </li>
        ))}
      </ul>
      <div ref={ref} className="chart-box">
        <svg width={w} height={h} role="img" aria-label="Bl, Kms, Le 의 변위에 따른 변화. 값은 아래 표에 있습니다.">
          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line className="grid" x1={M.l} x2={M.l + pw} y1={Y(v)} y2={Y(v)} />
              <text className="tick" x={M.l - 6} y={Y(v)} dy="0.32em" textAnchor="end">
                {Math.round(v * 100)}
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <g key={`x${v}`}>
              <line className="grid" x1={X(v / 1e3)} x2={X(v / 1e3)} y1={M.t} y2={M.t + ph} />
              <text className="tick" x={X(v / 1e3)} y={M.t + ph + 16} textAnchor="middle">
                {Number(v.toPrecision(3))}
              </text>
            </g>
          ))}
          <line className="axis" x1={M.l} x2={M.l + pw} y1={M.t + ph} y2={M.t + ph} />
          <line className="reference" x1={M.l} x2={M.l + pw} y1={Y(1)} y2={Y(1)} />
          {[s.xmax, -s.xmax].map((v) => (
            <line key={`xm${v}`} className="ds-nl-xmax" x1={X(v)} x2={X(v)} y1={M.t} y2={M.t + ph} />
          ))}
          {[s.xmech, -s.xmech].map((v) => (
            <line key={`xh${v}`} className="ds-nl-xmech" x1={X(v)} x2={X(v)} y1={M.t} y2={M.t + ph} />
          ))}
          <text className="ds-nl-label" x={X(s.xmax) + 3} y={M.t + 10}>
            Xmax
          </text>
          <text className="ds-nl-label ds-nl-label-mech" x={Math.min(X(s.xmech) + 3, M.l + pw - 30)} y={M.t + 22}>
            Xmech
          </text>
          <defs>
            <clipPath id={clipId}>
              <rect x={M.l} y={M.t} width={pw} height={ph} />
            </clipPath>
          </defs>
          {SERIES.map((c) => (
            <path key={c.key} className="series" style={{ stroke: c.color, strokeWidth: 2 }} d={path(s[c.key])} clipPath={`url(#${clipId})`} />
          ))}
          {p.x >= x0 && p.x <= x1 && <line className="crosshair" x1={X(p.x)} x2={X(p.x)} y1={M.t} y2={M.t + ph} />}
          {ends.map((c) => (
            <text key={c.key} className="end-label-text" x={M.l + pw + 6} y={c.y} dy="0.32em" style={{ fill: c.color }}>
              {c.label}
            </text>
          ))}
        </svg>
      </div>
      <table className="ds-nl-table">
        <caption className="ed-visually-hidden">큰 신호 곡선 값</caption>
        <thead>
          <tr>
            <th scope="col">변위</th>
            <th scope="col">Bl</th>
            <th scope="col">Kms</th>
            <th scope="col">Le</th>
          </tr>
        </thead>
        <tbody>
          {[
            { label: '−Xmax (뒤)', x: -s.xmax },
            { label: '+Xmax (앞)', x: s.xmax },
            { label: '+Xmech', x: s.xmech },
          ].map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>{pct(at('bl', r.x))}</td>
              <td>{pct(at('kms', r.x))}</td>
              <td>{pct(at('le', r.x))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
