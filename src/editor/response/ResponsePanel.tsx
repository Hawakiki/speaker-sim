/**
 * 응답 패널: 장면(끌기 중이면 draft) → Web Worker 계산 → SPL(합계·부품별) / 임피던스 / 편심 % Xmax / 포트 속도.
 * 크로스헤어는 모든 차트가 같은 주파수 인덱스를 공유한다. 읽기값과 표에 모든 시리즈 값.
 */
import { memo, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { PORT_NOISE_VELOCITY } from '../../ui/design'
import { FrequencyChart, type ChartSeries } from '../../ui/FrequencyChart'
import { formatHz, interpLog, niceAxisMax, THIRD_OCTAVE } from '../../ui/format'
import type { DraftStore } from '../draft'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { SPACE_LABEL, type SpaceMode } from './compute'
import { assignSlots, buildView, colorIds, type ResponseView, type ViewSeries } from './series'
import { useSceneResponse } from './useSceneResponse'

/** 시리즈가 이보다 많으면 끝 직접 라벨 대신 범례만 (겹침 방지) */
const MAX_END_LABELS = 4

interface Props {
  readonly scene: SpeakerScene
  readonly draft: DraftStore
  readonly space: SpaceMode
}

const maxFinite = (arrs: readonly Float64Array[]) => {
  let m = -Infinity
  for (const a of arrs) for (const v of a) if (Number.isFinite(v) && v > m) m = v
  return m
}

export function ResponsePanel(p: Props) {
  const draft = useSyncExternalStore(p.draft.subscribe, p.draft.get)
  const st = useSceneResponse(draft ?? p.scene, p.space)

  // 색 칸: 연결체 id 목록이 바뀔 때만 다시 배정 (렌더 중 이전 값 비교 패턴)
  const idsKey = colorIds(p.scene).join('\n')
  const [slotState, setSlotState] = useState(() => ({ key: idsKey, slots: assignSlots(new Map(), colorIds(p.scene)) }))
  if (slotState.key !== idsKey) {
    // 겹치는 id 가 하나도 없으면 (예제·가져오기로 장면이 통째로 바뀜) 첫 칸부터 다시
    const ids = colorIds(p.scene)
    const prevIds = new Set(slotState.key.split('\n'))
    const fresh = !ids.some((id) => prevIds.has(id))
    setSlotState({ key: idsKey, slots: assignSlots(fresh ? new Map() : slotState.slots, ids) })
  }

  const view = useMemo(
    () => (st.last ? buildView(p.scene, st.last.response, slotState.slots) : null),
    [st.last, p.scene, slotState.slots],
  )

  return (
    <section className="ed-panel ed-response" aria-labelledby="ed-response-title">
      <h2 id="ed-response-title">응답</h2>
      <EditorHelpTip topic="respStatus">
        {(h) => (
          <>
            <p className="ed-hint ed-resp-status">
              {st.last
                ? `${SPACE_LABEL[st.last.space]} · 계산 ${st.last.ms.toFixed(0)} ms (${st.worker ? '작업 스레드' : '메인 스레드'})`
                : st.problems
                  ? '계산할 수 없습니다'
                  : '계산 중…'}
              {h.button}
            </p>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {st.problems && (
        <div className="ed-resp-problem" role="alert">
          <strong>계산하지 않음</strong> — 장면에 문제가 있습니다{st.last ? '. 마지막 결과를 흐리게 보여 줍니다' : ''}.
          <ul>
            {st.problems.slice(0, 3).map((m, i) => (
              <li key={i}>{m}</li>
            ))}
            {st.problems.length > 3 && <li>외 {st.problems.length - 3}건 (아래 문제 목록)</li>}
          </ul>
        </div>
      )}
      {view && <ResponseCharts view={view} stale={st.problems !== null} voltage={p.scene.drive.voltage} />}
    </section>
  )
}

const toChart = (s: readonly ViewSeries[]): ChartSeries[] =>
  s.map((x) => ({ key: x.key, label: x.label, values: x.values, color: x.color, strong: x.strong }))

const ResponseCharts = memo(function ResponseCharts(p: { view: ResponseView; stale: boolean; voltage: number }) {
  const v = p.view
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const h = hover !== null && hover < v.freqs.length ? hover : null

  const d = useMemo(() => {
    const splTop = Math.ceil((maxFinite(v.spl.map((s) => s.values)) + 2) / 5) * 5
    // 축은 400 % 에서 자름 (트위터를 맨몸으로 물리면 저음에서 수천 % — 선은 잘려 보이고 표·읽기값에 실제 값)
    const excMax = Math.min(400, Math.max(100, maxFinite(v.excursion.map((s) => s.values))))
    const portMax = Math.max(PORT_NOISE_VELOCITY, maxFinite(v.ports.map((s) => s.values)))
    return {
      spl: [splTop - 50, splTop] as const,
      z: [0, niceAxisMax(maxFinite([v.impedance.values]) * 1.05)] as const,
      exc: [0, niceAxisMax(excMax * 1.15)] as const,
      port: [0, niceAxisMax(portMax * 1.15)] as const,
    }
  }, [v])

  const at = (s: ViewSeries, fmt: (x: number) => string) => (h !== null ? fmt(s.values[h]) : '—')
  const db = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} dB` : '—')
  const pct = (x: number) => `${x.toFixed(x < 10 ? 1 : 0)} %`
  const ms = (x: number) => `${x.toFixed(1)} m/s`

  const common = { freqs: v.freqs, hover: h, onHover: setHover }

  return (
    <div className={p.stale ? 'ed-resp-body stale' : 'ed-resp-body'}>
      <div className="ed-readouts" aria-live="polite">
        <ReadGroup topic="readFreq" title="주파수">
          <li>
            <strong>{h !== null ? `${formatHz(v.freqs[h])} Hz` : '—'}</strong>
          </li>
        </ReadGroup>
        <ReadGroup topic="readSpl" title="SPL">
          {v.spl.map((s) => (
            <ReadItem key={s.key} s={s} value={at(s, db)} />
          ))}
        </ReadGroup>
        <ReadGroup topic="readImpedance" title="임피던스">
          <ReadItem
            s={v.impedance}
            value={h !== null ? `${v.impedance.values[h].toFixed(2)} Ω ∠${v.impedancePhaseDeg[h].toFixed(0)}°` : '—'}
          />
        </ReadGroup>
        {v.excursion.length > 0 && (
          <ReadGroup topic="readExcursion" title="편심 (Xmax 대비)">
            {v.excursion.map((s) => (
              <ReadItem key={s.key} s={s} value={at(s, pct)} />
            ))}
          </ReadGroup>
        )}
        {v.ports.length > 0 && (
          <ReadGroup topic="readPort" title="포트 속도">
            {v.ports.map((s) => (
              <ReadItem key={s.key} s={s} value={at(s, ms)} />
            ))}
          </ReadGroup>
        )}
      </div>

      <ChartBox topic="chartSpl" title={`SPL · ${p.voltage} V · 청취 위치`} unit="dB" series={v.spl} domain={d.spl} {...common} />
      <ChartBox topic="chartImpedance" title="임피던스 크기 (앰프에서 봄)" unit="Ω" series={[v.impedance]} domain={d.z} {...common} />
      {v.excursion.length > 0 && (
        <ChartBox
          topic="chartExcursion"
          title={`편심 (peak) · 자기 Xmax 대비 · ${p.voltage} V`}
          unit="%"
          series={v.excursion}
          domain={d.exc}
          references={EXC_REF}
          {...common}
        />
      )}
      {v.ports.length > 0 && (
        <ChartBox
          topic="chartPort"
          title={`포트 공기 속도 (peak) · ${p.voltage} V`}
          unit="m/s"
          series={v.ports}
          domain={d.port}
          references={PORT_REF}
          {...common}
        />
      )}

      <EditorHelpTip topic="respTable">
        {(hp) => (
          <div className="ed-tool">
            <button type="button" className="table-toggle" aria-expanded={table} onClick={() => setTable(!table)}>
              {table ? '표 닫기' : '표 보기 (1/3 옥타브)'}
            </button>
            {hp.button}
            {hp.panel}
          </div>
        )}
      </EditorHelpTip>
      {table && <ResponseTable view={v} />}
    </div>
  )
})

const EXC_REF = [{ value: 100, label: 'Xmax 100 %' }]
const PORT_REF = [{ value: PORT_NOISE_VELOCITY, label: `${PORT_NOISE_VELOCITY} m/s 바람 소리 주의 (경험칙)` }]

function ChartBox(p: {
  topic: EditorHelpKey
  title: string
  unit: string
  series: readonly ViewSeries[]
  domain: readonly [number, number]
  references?: readonly { value: number; label: string }[]
  freqs: Float64Array
  hover: number | null
  onHover: (i: number | null) => void
}) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(help) => (
        <FrequencyChart
          title={p.title}
          unit={p.unit}
          freqs={p.freqs}
          series={toChart(p.series)}
          domain={p.domain}
          hoverIndex={p.hover}
          onHover={p.onHover}
          references={p.references}
          height={170}
          help={help}
          endLabels={p.series.length <= MAX_END_LABELS}
        />
      )}
    </EditorHelpTip>
  )
}

function ReadGroup(p: { topic: EditorHelpKey; title: string; children: ReactNode }) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(h) => (
        <div className="ed-read-group">
          <h3>
            {p.title} {h.button}
          </h3>
          {h.panel}
          <ul>{p.children}</ul>
        </div>
      )}
    </EditorHelpTip>
  )
}

/** 색은 옆 선 견본에만, 글자는 글자색 */
function ReadItem({ s, value }: { s: ViewSeries; value: string }) {
  return (
    <li>
      <svg width="14" height="8" aria-hidden="true" className="ed-swatch">
        <line x1="1" x2="13" y1="4" y2="4" style={{ stroke: s.color }} strokeWidth={s.strong ? 3 : 2} />
      </svg>
      <span>{s.label}</span> <strong>{value}</strong>
    </li>
  )
}

function ResponseTable({ view: v }: { view: ResponseView }) {
  const cols: { key: string; head: string; values: Float64Array; digits: number }[] = [
    ...v.spl.map((s) => ({ key: `spl:${s.key}`, head: `SPL ${s.label} (dB)`, values: s.values, digits: 1 })),
    { key: 'z', head: '|Z| (Ω)', values: v.impedance.values, digits: 2 },
    { key: 'zph', head: '위상 (°)', values: v.impedancePhaseDeg, digits: 0 },
    ...v.excursion.map((s) => ({ key: `exc:${s.key}`, head: `편심 ${s.label} (% Xmax)`, values: s.values, digits: 1 })),
    ...v.ports.map((s) => ({ key: `port:${s.key}`, head: `포트 ${s.label} (m/s)`, values: s.values, digits: 2 })),
  ]
  return (
    <div className="ed-table-wrap" tabIndex={0} role="region" aria-label="응답 표 (가로로 스크롤)">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">주파수 (Hz)</th>
            {cols.map((c) => (
              <th key={c.key} scope="col">
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {THIRD_OCTAVE.map((f) => (
            <tr key={f}>
              <th scope="row">{formatHz(f)}</th>
              {cols.map((c) => {
                const x = interpLog(v.freqs, c.values, f)
                return <td key={c.key}>{Number.isFinite(x) ? x.toFixed(c.digits) : '—'}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
