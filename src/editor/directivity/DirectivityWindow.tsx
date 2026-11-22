/**
 * 지향성 창 내용: 스피노라마 (정면·청취창·초기 반사·음향 파워·예상 실내 응답), 지향 지수 (별도 차트, 축 하나),
 * 수평·수직 지향성 지도, 옥타브 빔폭 표. 정보만 보여 준다 (무엇을 고치라는 답은 내지 않음).
 * 계산은 useDirectivity (작업 스레드, 장면 변경 뒤 지연), 계산 중에는 이전 결과를 흐리게.
 */
import { memo, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { MAP_ANGLES, type Spinorama } from '../../scene/spinorama'
import type { SpeakerScene } from '../../scene/types'
import { formatHz } from '../../ui/format'
import type { DraftStore } from '../draft'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { EditorChart, type EdSeries } from '../response/EditorChart'
import { slotColor, TOTAL_COLOR } from '../response/series'
import { DirectivityMap, DirectivityMapLegend } from './DirectivityMap'
import { beamEdges, beamWidth, nearestIndex, OCTAVES } from './mapView'
import { useDirectivity } from './useDirectivity'

interface Props {
  readonly scene: SpeakerScene
  readonly draft: DraftStore
}

export function DirectivityWindow(p: Props) {
  const draft = useSyncExternalStore(p.draft.subscribe, p.draft.get)
  const st = useDirectivity(draft ?? p.scene)
  const last = st.last
  const stale = st.busy || st.problems !== null

  return (
    <div className="ed-dir">
      <EditorHelpTip topic="dirStatus">
        {(h) => (
          <>
            <p className="ed-hint ed-resp-status" role="status">
              {last
                ? `${last.axes.label} 음향 중심 기준 · ${last.spin.distance} m 에서 계산, 1 m 환산 · 자유 공간 + 배플 회절 · 계산 ${last.ms.toFixed(0)} ms (${st.worker ? '작업 스레드' : '메인 스레드'})`
                : st.problems
                  ? '계산할 수 없습니다'
                  : '계산 중…'}
              {last && st.busy ? ' · 다시 계산 중…' : ''}
              {st.refining ? ' · 지도를 5° 간격으로 다듬는 중…' : ''}
              {h.button}
            </p>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {st.problems && (
        <div className="ed-resp-problem" role="alert">
          <strong>계산하지 않음</strong> — 장면에 문제가 있습니다{last ? '. 마지막 결과를 흐리게 보여 줍니다' : ''}.
          <ul>
            {st.problems.slice(0, 3).map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      {last && <DirectivityCharts spin={last.spin} stale={stale} />}
    </div>
  )
}

/** 스피노라마 곡선 이름·색 (색은 곡선 정체에 고정: DI 차트의 ER·SP 도 같은 색) */
const CURVES = {
  on: { label: '정면', color: TOTAL_COLOR },
  lw: { label: '청취창', color: slotColor(0) },
  er: { label: '초기 반사', color: slotColor(1) },
  sp: { label: '음향 파워', color: slotColor(2) },
  pir: { label: '예상 실내 응답', color: slotColor(3) },
} as const

const DirectivityCharts = memo(function DirectivityCharts({ spin, stale }: { spin: Spinorama; stale: boolean }) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const h = hover !== null && hover < spin.freqs.length ? hover : null

  const spinSeries: EdSeries[] = useMemo(
    () => [
      { key: 'on', ...CURVES.on, values: spin.onAxis, tone: 'strong' },
      { key: 'lw', ...CURVES.lw, values: spin.listeningWindow },
      { key: 'er', ...CURVES.er, values: spin.earlyReflections },
      { key: 'sp', ...CURVES.sp, values: spin.soundPower },
      { key: 'pir', ...CURVES.pir, values: spin.pir, dashed: true },
    ],
    [spin],
  )
  const diSeries: EdSeries[] = useMemo(
    () => [
      { key: 'erDi', label: '초기 반사 DI', color: CURVES.er.color, values: spin.erDi, endLabel: true },
      { key: 'spDi', label: '음향 파워 DI', color: CURVES.sp.color, values: spin.spDi, endLabel: true },
    ],
    [spin],
  )
  const d = useMemo(() => {
    const top = Math.ceil((Math.max(...spin.onAxis.filter(Number.isFinite), ...spin.listeningWindow) + 3) / 5) * 5
    const diMax = Math.max(...spin.spDi, ...spin.erDi)
    const diMin = Math.min(...spin.spDi, ...spin.erDi)
    return {
      spl: [top - 50, top] as const,
      di: [Math.min(-2, Math.floor(diMin)), Math.max(10, Math.ceil(diMax / 2) * 2 + 2)] as const,
    }
  }, [spin])

  const db = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} dB` : '—')
  const at = (v: Float64Array) => (h !== null ? db(v[h]) : '—')

  return (
    <div className={stale ? 'ed-resp-body stale' : 'ed-resp-body'}>
      <div className="ed-readouts" aria-live="polite">
        <div className="ed-read-group">
          <h3>주파수</h3>
          <ul>
            <li>
              <strong>{h !== null ? `${formatHz(spin.freqs[h])} Hz` : '—'}</strong>
            </li>
          </ul>
        </div>
        <div className="ed-read-group">
          <h3>스피노라마 (1 m)</h3>
          <ul>
            {spinSeries.map((s) => (
              <Read key={s.key} color={s.color} label={s.label} value={at(s.values)} dashed={s.dashed} />
            ))}
          </ul>
        </div>
        <div className="ed-read-group">
          <h3>지향 지수</h3>
          <ul>
            {diSeries.map((s) => (
              <Read key={s.key} color={s.color} label={s.label} value={at(s.values)} />
            ))}
          </ul>
        </div>
      </div>

      <div className="ed-chart-grid">
        <div className="ed-chart-cell">
          <EditorHelpTip topic="dirSpinorama">
            {(help) => (
              <EditorChart
                title="스피노라마 (CTA-2034-A)"
                unit="dB · 1 m"
                freqs={spin.freqs}
                series={spinSeries}
                domain={d.spl}
                hoverIndex={h}
                onHover={setHover}
                height={260}
                help={help}
                legend="none"
              />
            )}
          </EditorHelpTip>
          <ul className="ed-spl-legend ed-dir-terms" aria-label="스피노라마 곡선 (설명 버튼)">
            <Term topic="dirOnAxis" curve="on" />
            <Term topic="dirListeningWindow" curve="lw" />
            <Term topic="dirEarlyReflections" curve="er" />
            <Term topic="dirSoundPower" curve="sp" />
            <Term topic="dirPir" curve="pir" />
          </ul>
        </div>
        <div className="ed-chart-cell">
          <EditorHelpTip topic="dirDi">
            {(help) => (
              <EditorChart
                title="지향 지수 (청취창 − 평균)"
                unit="dB"
                freqs={spin.freqs}
                series={diSeries}
                domain={d.di}
                hoverIndex={h}
                onHover={setHover}
                height={260}
                help={help}
                references={[{ value: 0, label: '0 dB = 사방 같음' }]}
              />
            )}
          </EditorHelpTip>
        </div>
        <div className="ed-chart-cell">
          <EditorHelpTip topic="dirMap">
            {(help) => (
              <DirectivityMap title="수평 지향성 지도" freqs={spin.freqs} rows={spin.horizontalMap} hoverIndex={h} onHover={setHover} help={help} plusLabel="오른쪽" />
            )}
          </EditorHelpTip>
        </div>
        <div className="ed-chart-cell">
          <EditorHelpTip topic="dirMap">
            {(help) => (
              <DirectivityMap title="수직 지향성 지도" freqs={spin.freqs} rows={spin.verticalMap} hoverIndex={h} onHover={setHover} help={help} plusLabel="위" />
            )}
          </EditorHelpTip>
        </div>
        <div className="ed-chart-cell ed-chart-cell-wide">
          <DirectivityMapLegend />
        </div>
      </div>

      <EditorHelpTip topic="dirTable">
        {(hp) => (
          <div className="ed-tool">
            <button type="button" className="table-toggle" aria-expanded={table} onClick={() => setTable(!table)}>
              {table ? '빔폭 표 닫기' : '빔폭 표 보기 (옥타브)'}
            </button>
            {hp.button}
            {hp.panel}
          </div>
        )}
      </EditorHelpTip>
      {table && <BeamTable spin={spin} />}
    </div>
  )
})

function Term(p: { topic: EditorHelpKey; curve: keyof typeof CURVES }) {
  const c = CURVES[p.curve]
  return (
    <EditorHelpTip topic={p.topic}>
      {(h) => (
        <li className="ed-tool">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="1" x2="17" y1="4" y2="4" style={{ stroke: c.color }} strokeWidth={p.curve === 'on' ? 3 : 2} strokeDasharray={p.curve === 'pir' ? '3 2' : undefined} />
          </svg>
          <span>{c.label}</span>
          {h.button}
          {h.panel}
        </li>
      )}
    </EditorHelpTip>
  )
}

function Read(p: { color: string; label: string; value: ReactNode; dashed?: boolean }) {
  return (
    <li>
      <strong className="ed-read-value">{p.value}</strong>
      <svg width="14" height="8" aria-hidden="true" className="ed-swatch">
        <line x1="1" x2="13" y1="4" y2="4" style={{ stroke: p.color }} strokeWidth={2} strokeDasharray={p.dashed ? '3 2' : undefined} />
      </svg>
      <span>{p.label}</span>
    </li>
  )
}

/** 옥타브별 −6 dB 빔폭 (수평·수직) + 지향 지수 */
function BeamTable({ spin }: { spin: Spinorama }) {
  const he = useMemo(() => beamEdges(spin.horizontalMap, MAP_ANGLES), [spin])
  const ve = useMemo(() => beamEdges(spin.verticalMap, MAP_ANGLES), [spin])
  const deg = (w: number | null) => (w === null ? '넓음' : `${w.toFixed(0)}°`)
  return (
    <div className="ed-table-wrap" tabIndex={0} role="region" aria-label="빔폭 표 (가로로 스크롤)">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">주파수 (Hz)</th>
            <th scope="col">수평 −6 dB 빔폭</th>
            <th scope="col">수직 −6 dB 빔폭</th>
            <th scope="col">초기 반사 DI (dB)</th>
            <th scope="col">음향 파워 DI (dB)</th>
          </tr>
        </thead>
        <tbody>
          {OCTAVES.map((f) => {
            const i = nearestIndex(spin.freqs, f)
            return (
              <tr key={f}>
                <th scope="row">{formatHz(f)}</th>
                <td>{deg(beamWidth(he.plus[i], he.minus[i]))}</td>
                <td>{deg(beamWidth(ve.plus[i], ve.minus[i]))}</td>
                <td>{spin.erDi[i].toFixed(1)}</td>
                <td>{spin.spDi[i].toFixed(1)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
