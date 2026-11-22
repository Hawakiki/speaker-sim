/**
 * 응답 패널: 장면(끌기 중이면 draft) → Web Worker 계산 → 작은 차트 (합계 중심) + '자세히' 창 (차트 그리드).
 *   SPL: 합계는 굵게, 웨이별 곡선은 얇고 흐리게 (하나 강조·나머지 배경). 범례 버튼으로 웨이 하나 강조, 보이기 켜고 끄기,
 *        '합계만 / 웨이 포함' 전환. 끝 라벨은 합계와 강조된 웨이만.
 *   방 모드면 무향 (자유 공간 + 회절) 합계를 회색 점선으로 겹친다 (토글, 읽기값·표에도 같이).
 *   크로스헤어는 모든 차트가 같은 주파수 인덱스를 공유. 읽기값은 값 먼저·라벨 다음, 모든 시리즈.
 * 결과는 responseStore 로 크로스오버 탭·'자세히' 창과 나눈다.
 */
import { memo, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { PORT_NOISE_VELOCITY } from '../../ui/design'
import { formatHz, interpLog, niceAxisMax, THIRD_OCTAVE } from '../../ui/format'
import type { DraftStore } from '../draft'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { BAND_LABEL, SPACE_LABEL, type FreqBand, type SpaceMode } from './compute'
import { CrossoverCharts } from './CrossoverCharts'
import { EditorChart, type EdSeries, type Tone } from './EditorChart'
import { useSharedResponse, type ResponseStore } from './responseStore'
import { assignSlots, buildView, colorIds, type ResponseView, type ViewSeries } from './series'
import { useSceneResponse } from './useSceneResponse'

interface Props {
  readonly scene: SpeakerScene
  readonly draft: DraftStore
  readonly space: SpaceMode
  /** 그래프 주파수 범위 (응답 계산 범위도 같이) */
  readonly band: FreqBand
  readonly onBand: (b: FreqBand) => void
  readonly store: ResponseStore
  /** '자세히' 창 열기 (연 버튼 = 포커스 돌아올 곳) */
  readonly onOpenDetail: (opener: HTMLElement) => void
  /** 지향성 창 열기 (연 버튼 = 포커스 돌아올 곳) */
  readonly onOpenDirectivity?: (opener: HTMLElement) => void
  /** 왜곡 (큰 신호) 창 열기 */
  readonly onOpenDistortion?: (opener: HTMLElement) => void
  /** 듣기 창 열기 (연 버튼 = 포커스 돌아올 곳) */
  readonly onOpenListen?: (opener: HTMLElement) => void
}

const maxFinite = (arrs: readonly Float64Array[]) => {
  let m = -Infinity
  for (const a of arrs) for (const v of a) if (Number.isFinite(v) && v > m) m = v
  return m
}

export function ResponsePanel(p: Props) {
  const draft = useSyncExternalStore(p.draft.subscribe, p.draft.get)
  const st = useSceneResponse(draft ?? p.scene, p.space, p.band)

  // 색 칸: 엔티티 id 목록이 바뀔 때만 다시 배정 (렌더 중 이전 값 비교 패턴)
  const idsKey = colorIds(p.scene).join('\n')
  const [slotState, setSlotState] = useState(() => ({ key: idsKey, slots: assignSlots(new Map(), colorIds(p.scene)) }))
  if (slotState.key !== idsKey) {
    // 겹치는 id 가 하나도 없으면 (예제·가져오기로 장면이 통째로 바뀜) 첫 칸부터 다시
    const ids = colorIds(p.scene)
    const prevIds = new Set(slotState.key.split('\n'))
    const fresh = !ids.some((id) => prevIds.has(id))
    setSlotState({ key: idsKey, slots: assignSlots(fresh ? new Map() : slotState.slots, ids) })
  }

  const { store } = p
  const stale = st.problems !== null
  useEffect(() => {
    store.set({ reply: st.last, scene: p.scene, slots: slotState.slots, stale })
  }, [store, st.last, p.scene, slotState.slots, stale])

  const view = useMemo(
    () => (st.last ? buildView(p.scene, st.last.response, slotState.slots, st.last.room?.anechoicSplDb) : null),
    [st.last, p.scene, slotState.slots],
  )

  return (
    <section className="ed-panel ed-response" aria-labelledby="ed-response-title">
      <div className="ed-resp-head">
        <h2 id="ed-response-title">응답</h2>
        <EditorHelpTip topic="respDetail">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={(e) => p.onOpenDetail(e.currentTarget)} disabled={!view}>
                자세히 (큰 창)
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        {p.onOpenDirectivity && (
          <EditorHelpTip topic="dirOpen">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={(e) => p.onOpenDirectivity?.(e.currentTarget)}>
                  지향성
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
        )}
        {p.onOpenDistortion && (
          <EditorHelpTip topic="distOpen">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={(e) => p.onOpenDistortion?.(e.currentTarget)}>
                  왜곡
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
        )}
        {p.onOpenListen && (
          <EditorHelpTip topic="listenOpen">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={(e) => p.onOpenListen?.(e.currentTarget)}>
                  듣기
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
        )}
      </div>
      <BandToggle band={p.band} onBand={p.onBand} />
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
      {view && <ResponseCharts view={view} stale={stale} voltage={p.scene.drive.voltage} layout="panel" />}
    </section>
  )
}

/** 가청대역 / 초음파까지 전환 (응답 패널·'자세히' 창 공통) */
export function BandToggle(p: { band: FreqBand; onBand: (b: FreqBand) => void }) {
  return (
    <EditorHelpTip topic="freqRange">
      {(h) => (
        <>
          <div className="ed-tool ed-band-toggle" role="group" aria-label="그래프 주파수 범위">
            {(['audible', 'ultrasonic'] as const).map((b) => (
              <button key={b} type="button" aria-pressed={p.band === b} onClick={() => p.onBand(b)}>
                {BAND_LABEL[b]}
              </button>
            ))}
            {h.button}
          </div>
          {h.panel}
        </>
      )}
    </EditorHelpTip>
  )
}

/** '자세히' 창 내용: 같은 결과로 차트 그리드 (창이 넓으면 2열) */
export function ResponseDetail(p: { store: ResponseStore; band: FreqBand; onBand: (b: FreqBand) => void }) {
  const shared = useSharedResponse(p.store)
  const view = useMemo(
    () => (shared?.reply ? buildView(shared.scene, shared.reply.response, shared.slots, shared.reply.room?.anechoicSplDb) : null),
    [shared],
  )
  if (!view || !shared) return <p className="ed-muted">응답이 아직 없습니다.</p>
  return (
    <>
      <BandToggle band={p.band} onBand={p.onBand} />
      <ResponseCharts view={view} stale={shared.stale} voltage={shared.scene.drive.voltage} layout="grid" store={p.store} />
    </>
  )
}

type SplMode = 'total' | 'ways'

/** SPL 시리즈 → 톤·끝 라벨 (합계 strong, 강조 웨이 strong, 나머지 muted, 숨김 제외) */
function splSeries(spl: readonly ViewSeries[], mode: SplMode, focus: string | null, hidden: ReadonlySet<string>): EdSeries[] {
  return spl
    .filter((s) => s.key === 'total' || (mode === 'ways' && !hidden.has(s.key)))
    .map((s) => {
      const tone: Tone = s.key === 'total' ? 'strong' : focus === s.key ? 'strong' : focus ? 'muted' : 'muted'
      return { key: s.key, label: s.label, color: s.color, values: s.values, tone, endLabel: s.key === 'total' || focus === s.key }
    })
}

/** 무향 비교 곡선: 합계 바로 아래 층의 점선 (normal 톤 — 웨이 muted 보다 진하고 합계 strong 보다 가늘게) */
const anechoicSeries = (a: ViewSeries | null, shown: boolean): EdSeries[] =>
  a && shown ? [{ key: a.key, label: a.label, color: a.color, values: a.values, tone: 'normal', dashed: true, endLabel: true }] : []

const toSeries = (s: readonly ViewSeries[], tone: Tone = 'normal', labels = s.length <= 4): EdSeries[] =>
  s.map((x) => ({ key: x.key, label: x.label, color: x.color, values: x.values, tone: x.strong ? 'strong' : tone, endLabel: labels }))

const ResponseCharts = memo(function ResponseCharts(p: {
  view: ResponseView
  stale: boolean
  voltage: number
  layout: 'panel' | 'grid'
  store?: ResponseStore
}) {
  const v = p.view
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const [mode, setMode] = useState<SplMode>('ways')
  const [focus, setFocus] = useState<string | null>(null)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [showAnechoic, setShowAnechoic] = useState(true)
  const h = hover !== null && hover < v.freqs.length ? hover : null
  const ways = v.spl.filter((s) => s.key !== 'total')
  const focusKey = focus && ways.some((s) => s.key === focus) && !hidden.has(focus) ? focus : null

  const d = useMemo(() => {
    const splTop = Math.ceil((maxFinite([...v.spl, ...(v.anechoic ? [v.anechoic] : [])].map((s) => s.values)) + 2) / 5) * 5
    // 축은 400 % 에서 자름 (트위터를 맨몸으로 물리면 저음에서 수천 % — 선은 잘려 보이고 표·읽기값에 실제 값)
    const excMax = Math.min(400, Math.max(100, maxFinite(v.excursion.map((s) => s.values))))
    const portMax = Math.max(PORT_NOISE_VELOCITY, maxFinite(v.ports.map((s) => s.values)))
    const zs = v.channelImpedance.length > 0 ? v.channelImpedance.map((s) => s.values) : [v.impedance.values]
    const gTop = Math.ceil((maxFinite(v.channelGain.map((s) => s.values)) + 3) / 5) * 5
    return {
      spl: [splTop - 50, splTop] as const,
      z: [0, niceAxisMax(Math.min(200, maxFinite(zs)) * 1.05)] as const,
      exc: [0, niceAxisMax(excMax * 1.15)] as const,
      port: [0, niceAxisMax(portMax * 1.15)] as const,
      gain: [gTop - 50, gTop] as const,
    }
  }, [v])

  const at = (s: ViewSeries, fmt: (x: number) => string) => (h !== null ? fmt(s.values[h]) : '—')
  const db = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} dB` : '—')
  const pct = (x: number) => `${x.toFixed(x < 10 ? 1 : 0)} %`
  const ms = (x: number) => `${x.toFixed(1)} m/s`
  const ohm = (i: number) => (s: ViewSeries) => (h !== null ? `${s.values[h].toFixed(2)} Ω ∠${(v.channelImpedancePhaseDeg[i]?.[h] ?? 0).toFixed(0)}°` : '—')

  const common = { freqs: v.freqs, hoverIndex: h, onHover: setHover }
  const grid = p.layout === 'grid'
  const height = grid ? 240 : 190
  const active = v.channelImpedance.length > 0

  const splControls = (
    <SplControls
      ways={ways}
      mode={mode}
      onMode={setMode}
      focus={focusKey}
      onFocus={setFocus}
      hidden={hidden}
      onHidden={setHidden}
    />
  )
  const anechoicToggle = v.anechoic && <AnechoicToggle s={v.anechoic} shown={showAnechoic} onShown={setShowAnechoic} />
  const splMain = [...anechoicSeries(v.anechoic, showAnechoic), ...splSeries(v.spl, grid ? 'total' : mode, focusKey, hidden)]

  const charts: { key: string; node: ReactNode }[] = [
    {
      key: 'spl',
      node: (
        <ChartBox topic="chartSpl" title={`SPL · ${p.voltage} V · 청취 위치`} unit="dB" series={splMain} domain={d.spl} legend="none" {...common} height={height}>
          {anechoicToggle}
          {!grid && splControls}
        </ChartBox>
      ),
    },
    ...(grid
      ? [
          {
            key: 'splWays',
            node: (
              <ChartBox topic="chartSplWays" title="웨이별 SPL" unit="dB" series={splSeries(v.spl, 'ways', focusKey, hidden).map((s) => (s.key === 'total' ? { ...s, tone: 'muted' as const, endLabel: false } : focusKey ? s : { ...s, tone: 'normal' as const, endLabel: ways.length <= 4 }))} domain={d.spl} legend="none" {...common} height={height}>
                {splControls}
              </ChartBox>
            ),
          },
        ]
      : []),
    {
      key: 'z',
      node: active ? (
        <ChartBox topic="chartChannelImpedance" title="채널별 입력 임피던스 (앰프 채널에서 봄)" unit="Ω" series={toSeries(v.channelImpedance)} domain={d.z} {...common} height={height} />
      ) : (
        <ChartBox topic="chartImpedance" title="임피던스 크기 (앰프에서 봄)" unit="Ω" series={[{ ...v.impedance, tone: 'strong' as const }]} domain={d.z} {...common} height={height} />
      ),
    },
    ...(active
      ? [
          {
            key: 'gain',
            node: <ChartBox topic="chartChannelGain" title="채널 전기 전달 (출력 전압 ÷ 입력)" unit="dB" series={toSeries(v.channelGain)} domain={d.gain} {...common} height={height} />,
          },
        ]
      : []),
    ...(v.excursion.length > 0
      ? [
          {
            key: 'exc',
            node: (
              <ChartBox topic="chartExcursion" title={`편심 (peak) · 자기 Xmax 대비 · ${p.voltage} V`} unit="%" series={toSeries(v.excursion)} domain={d.exc} references={EXC_REF} {...common} height={height} />
            ),
          },
        ]
      : []),
    ...(v.ports.length > 0
      ? [
          {
            key: 'port',
            node: (
              <ChartBox topic="chartPort" title={`포트 공기 속도 (peak) · ${p.voltage} V`} unit="m/s" series={toSeries(v.ports)} domain={d.port} references={PORT_REF} {...common} height={height} />
            ),
          },
        ]
      : []),
  ]

  return (
    <div className={`${p.stale ? 'ed-resp-body stale' : 'ed-resp-body'}${grid ? ' ed-resp-grid-wrap' : ''}`}>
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
          {v.anechoic && <ReadItem s={v.anechoic} value={at(v.anechoic, db)} dashed />}
        </ReadGroup>
        <ReadGroup topic="readImpedance" title={active ? '채널 임피던스' : '임피던스'}>
          {active ? (
            v.channelImpedance.map((s, i) => <ReadItem key={s.key} s={s} value={ohm(i)(s)} />)
          ) : (
            <ReadItem s={v.impedance} value={h !== null ? `${v.impedance.values[h].toFixed(2)} Ω ∠${v.impedancePhaseDeg[h].toFixed(0)}°` : '—'} />
          )}
        </ReadGroup>
        {active && (
          <ReadGroup topic="readChannelGain" title="채널 전달">
            {v.channelGain.map((s) => (
              <ReadItem key={s.key} s={s} value={at(s, db)} />
            ))}
          </ReadGroup>
        )}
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

      <div className={grid ? 'ed-chart-grid' : 'ed-chart-stack'}>
        {charts.map((c) => (
          <div key={c.key} className="ed-chart-cell">
            {c.node}
          </div>
        ))}
        {grid && p.store && (
          <div className="ed-chart-cell ed-chart-cell-wide">
            <h3 className="ed-xo-title">크로스오버 (어디서 나뉘고 어디서 끊기는지)</h3>
            <CrossoverCharts store={p.store} size="large" />
          </div>
        )}
      </div>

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

/** 방 모드: 무향 비교 곡선 범례 겸 보이기 토글 (점선 견본 + 이름) */
function AnechoicToggle(p: { s: ViewSeries; shown: boolean; onShown: (v: boolean) => void }) {
  return (
    <EditorHelpTip topic="splAnechoic">
      {(h) => (
        <div className="ed-spl-anechoic">
          <label className="ed-legend-show">
            <input type="checkbox" checked={p.shown} onChange={(e) => p.onShown(e.target.checked)} />
            <svg width="18" height="8" aria-hidden="true">
              <line x1="1" x2="17" y1="4" y2="4" style={{ stroke: p.s.color }} strokeWidth={2} strokeDasharray="4 3" />
            </svg>
            <span>{p.s.label} 겹쳐 보기</span>
          </label>
          {h.button}
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

/** SPL 범례 겸 조작: 합계만/웨이 포함, 웨이마다 강조 (누르면 그 웨이만 굵게) · 보이기 */
function SplControls(p: {
  ways: readonly ViewSeries[]
  mode: SplMode
  onMode: (m: SplMode) => void
  focus: string | null
  onFocus: (k: string | null) => void
  hidden: ReadonlySet<string>
  onHidden: (s: ReadonlySet<string>) => void
}) {
  return (
    <div className="ed-spl-controls">
      <EditorHelpTip topic="splMode">
        {(h) => (
          <div className="ed-tool" role="group" aria-label="SPL 곡선">
            <button type="button" aria-pressed={p.mode === 'total'} onClick={() => p.onMode('total')}>
              합계만
            </button>
            <button type="button" aria-pressed={p.mode === 'ways'} onClick={() => p.onMode('ways')}>
              웨이 포함
            </button>
            {h.button}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      <EditorHelpTip topic="splLegend">
        {(h) => (
          <>
            <ul className="ed-spl-legend" aria-label="SPL 범례 (웨이 강조·보이기)">
              <li>
                <svg width="18" height="8" aria-hidden="true">
                  <line x1="1" x2="17" y1="4" y2="4" style={{ stroke: 'var(--ed-total)' }} strokeWidth={3} />
                </svg>
                <span>합계</span>
                {h.button}
              </li>
              {p.ways.map((s) => {
                const shown = !p.hidden.has(s.key)
                const on = p.focus === s.key
                return (
                  <li key={s.key} className={shown ? undefined : 'ed-legend-off'}>
                    <svg width="18" height="8" aria-hidden="true">
                      <line x1="1" x2="17" y1="4" y2="4" style={{ stroke: s.color }} strokeWidth={on ? 3 : 1.5} />
                    </svg>
                    <button
                      type="button"
                      className="ed-legend-btn"
                      aria-pressed={on}
                      disabled={p.mode === 'total' || !shown}
                      onClick={() => p.onFocus(on ? null : s.key)}
                    >
                      {s.label}
                    </button>
                    <label className="ed-legend-show">
                      <input
                        type="checkbox"
                        checked={shown}
                        disabled={p.mode === 'total'}
                        onChange={(e) => {
                          const n = new Set(p.hidden)
                          if (e.target.checked) n.delete(s.key)
                          else n.add(s.key)
                          p.onHidden(n)
                        }}
                      />
                      <span className="ed-visually-hidden">{s.label} </span>보이기
                    </label>
                  </li>
                )
              })}
            </ul>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
    </div>
  )
}

function ChartBox(p: {
  topic: EditorHelpKey
  title: string
  unit: string
  series: readonly EdSeries[]
  domain: readonly [number, number]
  references?: readonly { value: number; label: string }[]
  freqs: Float64Array
  hoverIndex: number | null
  onHover: (i: number | null) => void
  height: number
  legend?: 'static' | 'none'
  children?: ReactNode
}) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(help) => (
        <>
          <EditorChart
            title={p.title}
            unit={p.unit}
            freqs={p.freqs}
            series={p.series}
            domain={p.domain}
            hoverIndex={p.hoverIndex}
            onHover={p.onHover}
            references={p.references}
            height={p.height}
            help={help}
            legend={p.legend}
          />
          {p.children}
        </>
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

/** 값 먼저, 라벨 다음. 색은 옆 선 견본에만, 글자는 글자색 */
function ReadItem({ s, value, dashed }: { s: ViewSeries; value: string; dashed?: boolean }) {
  return (
    <li>
      <strong className="ed-read-value">{value}</strong>
      <svg width="14" height="8" aria-hidden="true" className="ed-swatch">
        <line x1="1" x2="13" y1="4" y2="4" style={{ stroke: s.color }} strokeWidth={s.strong ? 3 : 2} strokeDasharray={dashed ? '3 2' : undefined} />
      </svg>
      <span>{s.label}</span>
    </li>
  )
}

function ResponseTable({ view: v }: { view: ResponseView }) {
  const cols: { key: string; head: string; values: Float64Array; digits: number }[] = [
    ...v.spl.map((s) => ({ key: `spl:${s.key}`, head: `SPL ${s.label} (dB)`, values: s.values, digits: 1 })),
    ...(v.anechoic ? [{ key: 'spl:anechoic', head: `SPL ${v.anechoic.label} (dB)`, values: v.anechoic.values, digits: 1 }] : []),
    { key: 'z', head: '|Z| (Ω)', values: v.impedance.values, digits: 2 },
    { key: 'zph', head: '위상 (°)', values: v.impedancePhaseDeg, digits: 0 },
    ...v.channelImpedance.map((s) => ({ key: `chz:${s.key}`, head: `채널 ${s.label} |Z| (Ω)`, values: s.values, digits: 2 })),
    ...v.channelGain.map((s) => ({ key: `chg:${s.key}`, head: `채널 ${s.label} 전달 (dB)`, values: s.values, digits: 1 })),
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
