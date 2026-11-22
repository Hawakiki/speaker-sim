/**
 * 크로스오버 탭 (초보자 중심):
 *   1) 패시브 / 액티브 전환
 *   2) 크로스오버 그래프 (작게) + '자세히' 창
 *   3) 웨이 카드: 웨이마다 필터·교차·기울기·레벨·극성·(액티브) 지연. 바꾸면 소자망 / DSP 블록을 바로 다시 만든다 (wayCards.ts)
 *   4) 고급 (접힘): 드라이버 단자, 소자 R/L/C 와 노드, 앰프 채널과 DSP 블록, 액티브 한 번에 설계
 * 모든 편집은 순수 연산 → apply (히스토리 1건, 실패하면 상태 줄·입력칸이 이유를 알림).
 */
import { useId, useMemo, useState } from 'react'
import { linkwitzBoostDb } from '../../scene/dsp'
import type { AmpChannel, CrossoverPart, DriverConnector, DspBlock, SpeakerScene } from '../../scene/types'
import { StatusIcon } from '../../ui/RealismBadge'
import {
  addChannel,
  addDspBlock,
  channelNodeOptions,
  channelWays,
  defaultActiveWays,
  defaultCrossovers,
  defaultDspBlock,
  deleteChannel,
  deleteDspBlock,
  designActive,
  DSP_ORDERS,
  isActive,
  listWays,
  moveDspBlock,
  sealedBoxResonance,
  setDspBlockKind,
  setNetworkMode,
  updateChannel,
  updateDspBlock,
  type DspAlignment,
  type DspKind,
  type WayRef,
} from '../dspOps'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { EDITOR_HELP, type EditorHelpKey } from '../help/editorHelpText'
import { addPart, deletePart, invertPolarity, networkNodes, setTerminals, uniqueId, updatePart, type DriverWay } from '../ops'
import { applyOrphanCleanup, orphanCleanup } from '../orphanXover'
import { CrossoverCharts } from '../response/CrossoverCharts'
import type { ResponseStore } from '../response/responseStore'
import { applyCard, PASSIVE_LEVEL_RANGE, wayCards, type CardSettings, type WayCard } from '../wayCards'
import { FC_RANGE, ORDERS, type WayFilter } from '../xover'
import { CircuitDiagram } from './CircuitDiagram'
import { CheckField, NumberField, SelectField, TextField } from './fields'
import { DB, HZ, MICROFARAD, MILLIHENRY, MS, NONE, OHM } from './units'

type Apply = (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void

interface Props {
  readonly scene: SpeakerScene
  readonly apply: Apply
  readonly store: ResponseStore
  readonly onOpenDetail: (opener: HTMLElement) => void
}

/** 버튼 동작: 실패는 apply 가 상태 줄에 알림 */
function act(f: () => void) {
  try {
    f()
  } catch {
    // 상태 줄 (role=status) 이 이유를 읽어 줌
  }
}

const KIND_NAME: Readonly<Record<CrossoverPart['kind'], string>> = { R: '저항', L: '코일', C: '콘덴서' }

const FILTER_LABEL: Readonly<Record<WayFilter, string>> = {
  none: '없음 (모든 소리)',
  lowpass: '로우패스 (낮은 소리)',
  bandpass: '밴드패스 (가운데)',
  highpass: '하이패스 (높은 소리)',
}

const ROLE_TEXT: Readonly<Record<WayFilter, string>> = { none: '전대역', lowpass: '저역', bandpass: '중역', highpass: '고역' }

const ALIGN_LABEL: Readonly<Record<DspAlignment, string>> = {
  butterworth: '버터워스 (BW)',
  'linkwitz-riley': '링크위츠-라일리 (LR)',
  bessel: '베셀',
}

export function CrossoverPanel(p: Props) {
  const active = isActive(p.scene)
  const cards = useMemo(() => wayCards(p.scene), [p.scene])
  return (
    <>
      <EditorHelpTip topic="networkMode">
        {(h) => (
          <div className="ed-tool ed-mode" role="group" aria-label="크로스오버 방식">
            <button
              type="button"
              aria-pressed={!active}
              onClick={() => act(() => p.apply((s) => setNetworkMode(s, 'passive'), '패시브로 바꿨습니다. 채널을 앰프 하나로 합쳤습니다'))}
            >
              패시브 (소자 회로)
            </button>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => act(() => p.apply((s) => setNetworkMode(s, 'active'), '액티브로 바꿨습니다. 지금 망을 채널 1이 구동합니다'))}
            >
              액티브 (DSP 채널)
            </button>
            {h.button}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>

      <div className="ed-resp-head">
        <h3>크로스오버 그래프</h3>
        <button type="button" onClick={(e) => p.onOpenDetail(e.currentTarget)}>
          자세히 (큰 창)
        </button>
      </div>
      <CrossoverCharts store={p.store} size="small" />

      <EditorHelpTip topic="wayCards">
        {(h) => (
          <>
            <h3>
              웨이 카드 {cards.length}개 {h.button}
            </h3>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {cards.length === 0 && <p className="ed-muted">드라이버가 없습니다.</p>}
      <ul className="ed-cards">
        {cards.map((c) => (
          <WayCardView key={c.key} card={c} scene={p.scene} apply={p.apply} active={active} />
        ))}
      </ul>

      <EditorHelpTip topic="xoAdvanced">
        {(h) => (
          <details className="ed-advanced">
            <summary>
              고급: 단자 · 소자 · {active ? '채널 · DSP 블록' : '노드'} {h.button}
            </summary>
            {h.panel}
            <Advanced scene={p.scene} apply={p.apply} active={active} />
          </details>
        )}
      </EditorHelpTip>
    </>
  )
}

// ---------------------------------------------------------------------------
// 웨이 카드
// ---------------------------------------------------------------------------

const STATUS_TEXT = {
  auto: { icon: 'good', text: '카드 설정' },
  manual: { icon: 'warning', text: '직접 편집됨' },
  shared: { icon: 'neutral', text: '다른 웨이와 망 공유' },
  unassigned: { icon: 'neutral', text: '채널 없음 — 바꾸면 새 채널' },
} as const

function WayCardView(p: { card: WayCard; scene: SpeakerScene; apply: Apply; active: boolean }) {
  const c = p.card
  const s = c.settings
  const [confirm, setConfirm] = useState(false)
  const editable = c.status === 'auto' || c.status === 'unassigned'
  const set = (patch: Partial<CardSettings>, what: string) =>
    p.apply((sc) => applyCard(sc, c, { ...s, ...patch }), `${c.label}: ${what}`, `card:${c.key}`)
  const orders = p.active ? DSP_ORDERS[s.alignment] : (ORDERS[s.alignment] ?? [])
  const alignments = (Object.keys(ALIGN_LABEL) as DspAlignment[]).filter((a) => (p.active ? DSP_ORDERS[a] : ORDERS[a]).length > 0)
  const st = STATUS_TEXT[c.status]
  const driver = p.scene.connectors.find((x) => x.id === c.ways[0].connectorId) as DriverConnector | undefined
  const term = driver ? (c.ways[0].way === 'hf' ? driver.hfTerminals : driver.terminals) : undefined
  const ch = c.channelId ? p.scene.network.channels?.find((x) => x.id === c.channelId) : undefined
  return (
    <li className={`ed-card ed-card-${c.status}`}>
      <div className="ed-card-head">
        <strong>{c.label}</strong>
        <span className="ed-card-role">{ROLE_TEXT[s.filter]}</span>
        <EditorHelpTip topic="cardStatus">
          {(h) => (
            <span className="ed-card-status">
              <StatusIcon status={st.icon} /> {st.text}
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
      </div>
      {c.reason && c.status !== 'unassigned' && <p className="ed-hint">{c.reason}</p>}
      {c.status === 'manual' && (
        <div className="ed-actions">
          {!confirm ? (
            <button type="button" onClick={() => setConfirm(true)}>
              카드 값으로 덮어쓰기…
            </button>
          ) : (
            <>
              <span className="ed-field-error" role="alert">
                손으로 고친 {p.active ? '필터 블록' : '소자'}가 사라집니다.
              </span>
              <button
                type="button"
                className="ed-danger"
                onClick={() => act(() => p.apply((sc) => applyCard(sc, c, s), `${c.label}: 카드 값으로 덮어썼습니다`))}
              >
                덮어쓰기
              </button>
              <button type="button" onClick={() => setConfirm(false)}>
                취소
              </button>
            </>
          )}
        </div>
      )}
      {c.status !== 'shared' && (
        <fieldset className="ed-card-fields" disabled={!editable}>
          <legend className="ed-visually-hidden">{c.label} 설정</legend>
          <SelectField<WayFilter>
            label="필터"
            help="cardFilter"
            value={s.filter}
            options={(Object.keys(FILTER_LABEL) as WayFilter[]).map((f) => ({ value: f, label: FILTER_LABEL[f] }))}
            onChange={(filter) => set({ filter }, FILTER_LABEL[filter])}
          />
          {s.filter !== 'none' && (
            <>
              <NumberField
                label={s.filter === 'bandpass' ? '아래쪽 교차' : '교차 주파수'}
                help="cardFc"
                value={s.fc}
                unit={HZ}
                min={FC_RANGE[0]}
                max={FC_RANGE[1]}
                step={10}
                digits={0}
                onCommit={(fc) => set({ fc }, `교차 ${Math.round(fc)} Hz`)}
              />
              {s.filter === 'bandpass' && (
                <NumberField label="위쪽 교차" help="cardFcHigh" value={s.fcHigh} unit={HZ} min={FC_RANGE[0]} max={FC_RANGE[1]} step={10} digits={0} onCommit={(fcHigh) => set({ fcHigh }, `위쪽 교차 ${Math.round(fcHigh)} Hz`)} />
              )}
              <SelectField
                label="기울기"
                help="cardOrder"
                value={String(s.order)}
                options={orders.map((o) => ({ value: String(o), label: `${o}차 · ${6 * o} dB/옥타브` }))}
                onChange={(o) => set({ order: Number(o) }, `${o}차`)}
              />
              <SelectField<DspAlignment>
                label="정렬"
                help="cardAlignment"
                value={s.alignment}
                options={alignments.map((a) => ({ value: a, label: ALIGN_LABEL[a] }))}
                onChange={(alignment) => {
                  const os = p.active ? DSP_ORDERS[alignment] : ORDERS[alignment]
                  set({ alignment, order: os.includes(s.order) ? s.order : os.reduce((b, o) => (Math.abs(o - s.order) < Math.abs(b - s.order) ? o : b), os[0]) }, ALIGN_LABEL[alignment])
                }}
              />
            </>
          )}
          <NumberField
            label={p.active ? '레벨 (채널 게인)' : '레벨 (L-pad)'}
            help="cardLevel"
            value={s.levelDb}
            unit={DB}
            min={p.active ? -60 : PASSIVE_LEVEL_RANGE[0]}
            max={p.active ? 24 : 0}
            step={0.5}
            digits={2}
            onCommit={(levelDb) => set({ levelDb }, `레벨 ${levelDb} dB`)}
          />
          <CheckField label="극성 반전" help="cardPolarity" checked={s.inverted} onChange={(inverted) => set({ inverted }, inverted ? '극성 반전' : '극성 정상')} />
          {p.active && (
            <NumberField label="지연" help="cardDelay" value={s.delay} unit={MS} min={0} max={20} step={0.01} digits={3} onCommit={(delay) => set({ delay }, `지연 ${(delay * 1e3).toFixed(3)} ms`)} />
          )}
        </fieldset>
      )}
      {!p.active && c.status !== 'shared' && term && (
        <EditorHelpTip topic="circuitDiagram">
          {(h) => (
            <div className="ed-card-circuit">
              <p className="ed-hint">
                회로도 {h.button}
              </p>
              {h.panel}
              <CircuitDiagram parts={c.parts} amp={p.scene.network.ampNode} terminals={term} label={c.label} />
            </div>
          )}
        </EditorHelpTip>
      )}
      {p.active && ch && (
        <p className="ed-hint">
          채널 "{ch.name}" (노드 {ch.node}){c.eqCount > 0 ? ` · EQ 블록 ${c.eqCount}개는 그대로 둠` : ''}
        </p>
      )}
    </li>
  )
}

// ---------------------------------------------------------------------------
// 고급
// ---------------------------------------------------------------------------

function Advanced(p: { scene: SpeakerScene; apply: Apply; active: boolean }) {
  const drivers = p.scene.connectors.filter((c): c is DriverConnector => c.kind === 'driver')
  const nodes = networkNodes(p.scene)
  const listId = useId()
  return (
    <>
      <datalist id={listId}>
        {nodes.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      <EditorHelpTip topic="terminalsEdit">
        {(h) => (
          <>
            <h3>
              드라이버 단자 {h.button}
            </h3>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {drivers.length === 0 && <p className="ed-muted">드라이버가 없습니다.</p>}
      <EditorHelpTip topic="polarity">
        {(h) => (
          <>
            <ul className="ed-terminals">
              {drivers.flatMap((d) => [
                <TerminalRow key={d.id} driver={d} way="lf" nodes={nodes} apply={p.apply} />,
                ...(d.hfTerminals ? [<TerminalRow key={`${d.id}#hf`} driver={d} way="hf" nodes={nodes} apply={p.apply} />] : []),
              ])}
            </ul>
            {drivers.length > 0 && (
              <p className="ed-hint">
                극성 반전 버튼 설명 {h.button}
              </p>
            )}
            {h.panel}
          </>
        )}
      </EditorHelpTip>

      {p.active && <ChannelList scene={p.scene} apply={p.apply} />}
      {p.active && <ActiveDesignForm scene={p.scene} apply={p.apply} />}

      <EditorHelpTip topic="xoParts">
        {(h) => (
          <>
            <h3>
              소자 {p.scene.network.parts.length}개 {h.button}
            </h3>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      <div className="ed-help-chips" aria-label="소자 칸 설명">
        <HelpChip topic="partNodes" />
        <HelpChip topic="partR" />
        <HelpChip topic="partL" />
        <HelpChip topic="partDcr" />
        <HelpChip topic="partC" />
        <HelpChip topic="partEsr" />
      </div>
      <ul className="ed-parts">
        {p.scene.network.parts.map((part) => (
          <PartRow key={part.id} part={part} listId={listId} apply={p.apply} />
        ))}
      </ul>
      <EditorHelpTip topic="xoAdd">
        {(h) => (
          <div className="ed-actions" role="group" aria-label="소자 추가">
            {(['R', 'L', 'C'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() =>
                  act(() => {
                    const id = uniqueId(p.scene, `${k}1`)
                    p.apply((s) => addPart(s, { kind: k, id }), `${KIND_NAME[k]} ${id} 를 넣었습니다`)
                  })
                }
              >
                + {k}
              </button>
            ))}
            {h.button}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
    </>
  )
}

function HelpChip({ topic }: { topic: EditorHelpKey }) {
  return (
    <EditorHelpTip topic={topic}>
      {(h) => (
        <span className="ed-help-chip">
          <span>{EDITOR_HELP[topic].term}</span>
          {h.button}
          {h.panel}
        </span>
      )}
    </EditorHelpTip>
  )
}

function TerminalRow(p: { driver: DriverConnector; way: DriverWay; nodes: readonly string[]; apply: Apply }) {
  const d = p.driver
  const t = p.way === 'hf' ? d.hfTerminals : d.terminals
  if (!t) return null
  const name = d.hfTerminals ? `${d.name} ${p.way === 'hf' ? 'HF' : 'LF'}` : d.name
  const options = p.nodes.map((n) => ({ value: n, label: n }))
  const inverted = t.plus === 'gnd'
  return (
    <li className="ed-terminal">
      <strong>{name}</strong>
      <NodeSelect
        label={`${name} + 단자`}
        short="+"
        value={t.plus}
        options={options}
        onChange={(plus) => p.apply((s) => setTerminals(s, d.id, { plus }, p.way), `${name} + 단자 → ${plus}`)}
      />
      <NodeSelect
        label={`${name} − 단자`}
        short="−"
        value={t.minus}
        options={options}
        onChange={(minus) => p.apply((s) => setTerminals(s, d.id, { minus }, p.way), `${name} − 단자 → ${minus}`)}
      />
      <button
        type="button"
        aria-pressed={inverted}
        onClick={() => act(() => p.apply((s) => invertPolarity(s, d.id, p.way), `${name} 극성을 뒤집었습니다`))}
      >
        극성 반전
      </button>
    </li>
  )
}

function NodeSelect(p: {
  label: string
  short: string
  value: string
  options: readonly { value: string; label: string }[]
  onChange: (v: string) => void
}) {
  const id = useId()
  return (
    <span className="ed-node-select">
      <label htmlFor={id} aria-label={p.label}>
        {p.short}
      </label>
      <select id={id} value={p.value} onChange={(e) => act(() => p.onChange(e.target.value))}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  )
}

/** 노드 이름 입력 (목록 제안 + 새 이름). Enter·포커스 이동 때 반영 */
function NodeInput(p: { label: string; value: string; listId: string; onCommit: (v: string) => void }) {
  const id = useId()
  const [text, setText] = useState(p.value)
  const [prev, setPrev] = useState(p.value)
  const [error, setError] = useState<string | null>(null)
  if (prev !== p.value) {
    setPrev(p.value)
    setText(p.value)
    setError(null)
  }
  const commit = () => {
    if (text === p.value) return
    try {
      p.onCommit(text)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <span className="ed-node-input">
      <label htmlFor={id}>{p.label}</label>
      <input
        id={id}
        type="text"
        list={p.listId}
        value={text}
        maxLength={40}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}err` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          else if (e.key === 'Escape') {
            setText(p.value)
            setError(null)
          }
        }}
      />
      {error && (
        <span id={`${id}err`} className="ed-field-error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}

function PartRow(p: { part: CrossoverPart; listId: string; apply: Apply }) {
  const x = p.part
  const up = (patch: Parameters<typeof updatePart>[2], what: string) =>
    p.apply((s) => updatePart(s, x.id, patch), `${x.id} ${what}`, `part:${x.id}`)
  return (
    <li className="ed-part">
      <fieldset className="ed-group">
        <legend>
          {x.id} · {KIND_NAME[x.kind]}
        </legend>
        <div className="ed-part-nodes">
          <NodeInput label="a" value={x.a} listId={p.listId} onCommit={(a) => up({ a }, `a → ${a}`)} />
          <NodeInput label="b" value={x.b} listId={p.listId} onCommit={(b) => up({ b }, `b → ${b}`)} />
        </div>
        {x.kind === 'R' && (
          <NumberField label="R" value={x.ohms} unit={OHM} min={0.001} max={1e6} step={0.1} digits={3} onCommit={(v) => up({ ohms: v }, `R ${v} Ω`)} />
        )}
        {x.kind === 'L' && (
          <>
            <NumberField label="L" value={x.henries} unit={MILLIHENRY} min={0.001} max={1000} step={0.05} digits={4} onCommit={(v) => up({ henries: v }, `L ${(v * 1e3).toFixed(3)} mH`)} />
            <NumberField label="DCR" value={x.dcr} unit={OHM} min={0} max={100} step={0.05} digits={3} onCommit={(v) => up({ dcr: v }, `DCR ${v} Ω`)} />
          </>
        )}
        {x.kind === 'C' && (
          <>
            <NumberField label="C" value={x.farads} unit={MICROFARAD} min={0.001} max={100000} step={0.5} digits={3} onCommit={(v) => up({ farads: v }, `C ${(v * 1e6).toFixed(2)} µF`)} />
            <NumberField label="ESR" value={x.esr} unit={OHM} min={0} max={100} step={0.01} digits={3} onCommit={(v) => up({ esr: v }, `ESR ${v} Ω`)} />
          </>
        )}
        <div className="ed-actions">
          <button type="button" className="ed-danger" onClick={() => act(() => p.apply((s) => deletePart(s, x.id), `${x.id} 를 지웠습니다`))}>
            삭제
          </button>
        </div>
      </fieldset>
    </li>
  )
}

// ---------------------------------------------------------------------------
// 채널 · DSP 블록
// ---------------------------------------------------------------------------

const DSP_KIND_LABEL: Readonly<Record<DspKind, string>> = {
  highpass: '하이패스',
  lowpass: '로우패스',
  peak: '피크 EQ',
  lowshelf: '로우 셸프',
  highshelf: '하이 셸프',
  allpass: '올패스 (위상)',
  linkwitz: '링크위츠 변환 (밀폐 저음)',
}

function ChannelList(p: { scene: SpeakerScene; apply: Apply }) {
  const channels = p.scene.network.channels ?? []
  return (
    <EditorHelpTip topic="channels">
      {(h) => (
        <section aria-labelledby="ed-channels-title">
          <h3 id="ed-channels-title">
            앰프 채널 {channels.length}개 {h.button}
          </h3>
          {h.panel}
          <ul className="ed-channels">
            {channels.map((ch) => (
              <ChannelRow key={ch.id} ch={ch} scene={p.scene} apply={p.apply} />
            ))}
          </ul>
          <div className="ed-actions">
            <button type="button" onClick={() => act(() => p.apply((s) => addChannel(s), '채널을 추가했습니다'))}>
              + 채널
            </button>
          </div>
        </section>
      )}
    </EditorHelpTip>
  )
}

function ChannelRow(p: { ch: AmpChannel; scene: SpeakerScene; apply: Apply }) {
  const ch = p.ch
  const up = (patch: Parameters<typeof updateChannel>[2], what: string) =>
    p.apply((s) => updateChannel(s, ch.id, patch), `${ch.name}: ${what}`, `ch:${ch.id}`)
  const ways = channelWays(p.scene, ch)
  const [kind, setKind] = useState<DspKind>('peak')
  return (
    <li className="ed-channel">
      <fieldset className="ed-group">
        <legend>
          {ch.name} <span className="ed-muted">({ways.length ? ways.join(', ') : '단 웨이 없음'})</span>
        </legend>
        <TextField label="이름" help="channelName" value={ch.name} onCommit={(name) => up({ name }, '이름')} />
        <SelectField
          label="출력 노드"
          help="channelNode"
          value={ch.node}
          options={channelNodeOptions(p.scene, ch).map((n) => ({ value: n, label: n }))}
          onChange={(node) => up({ node }, `노드 → ${node}`)}
        />
        <NumberField label="게인" help="channelGain" value={ch.gainDb} unit={DB} min={-60} max={24} step={0.5} digits={2} onCommit={(gainDb) => up({ gainDb }, `게인 ${gainDb} dB`)} />
        <NumberField label="지연" help="channelDelay" value={ch.delay} unit={MS} min={0} max={20} step={0.01} digits={3} onCommit={(delay) => up({ delay }, `지연 ${(delay * 1e3).toFixed(3)} ms`)} />
        <CheckField label="극성 반전" help="channelInvert" checked={ch.invert} onChange={(invert) => up({ invert }, invert ? '극성 반전' : '극성 정상')} />

        <EditorHelpTip topic="dspBlocks">
          {(h) => (
            <>
              <h4>
                DSP 블록 {ch.dsp.length}개 {h.button}
              </h4>
              {h.panel}
            </>
          )}
        </EditorHelpTip>
        <ol className="ed-dsp">
          {ch.dsp.map((b, i) => (
            <DspRow key={i} scene={p.scene} ch={ch} index={i} block={b} apply={p.apply} />
          ))}
        </ol>
        <div className="ed-actions">
          <SelectField<DspKind>
            label="추가할 블록"
            help="dspKind"
            value={kind}
            options={(Object.keys(DSP_KIND_LABEL) as DspKind[]).map((k) => ({ value: k, label: DSP_KIND_LABEL[k] }))}
            onChange={setKind}
          />
          <button type="button" onClick={() => act(() => p.apply((s) => addDspBlock(s, ch.id, defaultDspBlock(kind)), `${ch.name}: ${DSP_KIND_LABEL[kind]} 추가`))}>
            + 블록
          </button>
          <button type="button" className="ed-danger" onClick={() => act(() => p.apply((s) => deleteChannel(s, ch.id), `${ch.name} 채널을 지웠습니다`))}>
            채널 삭제
          </button>
        </div>
      </fieldset>
    </li>
  )
}

function DspRow(p: { scene: SpeakerScene; ch: AmpChannel; index: number; block: DspBlock; apply: Apply }) {
  const { ch, index: i, block: b } = p
  const key = `dsp:${ch.id}:${i}`
  const up = (patch: Parameters<typeof updateDspBlock>[3], what: string) =>
    p.apply((s) => updateDspBlock(s, ch.id, i, patch), `${ch.name} 블록 ${i + 1}: ${what}`, key)
  return (
    <li className="ed-dsp-row">
      <SelectField<DspKind>
        label={`${i + 1}. 종류`}
        help="dspKind"
        value={b.kind}
        options={(Object.keys(DSP_KIND_LABEL) as DspKind[]).map((k) => ({ value: k, label: DSP_KIND_LABEL[k] }))}
        onChange={(k) => p.apply((s) => setDspBlockKind(s, ch.id, i, k), `${ch.name} 블록 ${i + 1}: ${DSP_KIND_LABEL[k]}`)}
      />
      {b.kind === 'linkwitz' ? (
        <LinkwitzFields scene={p.scene} ch={ch} block={b} up={up} />
      ) : (
        <NumberField label="주파수" help="dspFreq" value={b.freq} unit={HZ} min={10} max={40000} step={10} digits={1} onCommit={(freq) => up({ freq }, `${freq} Hz`)} />
      )}
      {(b.kind === 'highpass' || b.kind === 'lowpass') && (
        <>
          <SelectField<DspAlignment>
            label="정렬"
            help="cardAlignment"
            value={b.alignment}
            options={(Object.keys(ALIGN_LABEL) as DspAlignment[]).map((a) => ({ value: a, label: ALIGN_LABEL[a] }))}
            onChange={(alignment) => up({ alignment }, ALIGN_LABEL[alignment])}
          />
          <SelectField
            label="기울기"
            help="cardOrder"
            value={String(b.order)}
            options={DSP_ORDERS[b.alignment].map((o) => ({ value: String(o), label: `${o}차 · ${6 * o} dB/옥타브` }))}
            onChange={(o) => up({ order: Number(o) }, `${o}차`)}
          />
        </>
      )}
      {(b.kind === 'peak' || b.kind === 'lowshelf' || b.kind === 'highshelf') && (
        <NumberField label="게인" help="dspGain" value={b.gainDb} unit={DB} min={-24} max={24} step={0.5} digits={2} onCommit={(gainDb) => up({ gainDb }, `${gainDb} dB`)} />
      )}
      {'q' in b && b.kind !== 'linkwitz' && (
        <NumberField label="Q" help="dspQ" value={b.q} unit={NONE} min={0.1} max={20} step={0.1} digits={3} onCommit={(q) => up({ q }, `Q ${q}`)} />
      )}
      <div className="ed-actions" role="group" aria-label={`블록 ${i + 1} 순서·삭제`}>
        <button type="button" disabled={i === 0} onClick={() => act(() => p.apply((s) => moveDspBlock(s, ch.id, i, -1), `블록 ${i + 1} 위로`))}>
          ↑ 위로
        </button>
        <button type="button" disabled={i === ch.dsp.length - 1} onClick={() => act(() => p.apply((s) => moveDspBlock(s, ch.id, i, 1), `블록 ${i + 1} 아래로`))}>
          ↓ 아래로
        </button>
        <button type="button" className="ed-danger" onClick={() => act(() => p.apply((s) => deleteDspBlock(s, ch.id, i), `블록 ${i + 1} 삭제`))}>
          삭제
        </button>
      </div>
    </li>
  )
}

/**
 * 링크위츠 변환 칸: 지금 공진·Q (밀폐 상자 값) → 목표 공진·Q. 저음 끝 게인을 함께 보여 준다 (올린 만큼 와트·편심 청구서).
 * "지금 상자 값 넣기" 는 채널에 밀폐형 유닛 하나가 바로 물렸을 때만 (단순 밀폐 공식, 목표는 사용자가 정함).
 */
function LinkwitzFields(p: {
  scene: SpeakerScene
  ch: AmpChannel
  block: Extract<DspBlock, { kind: 'linkwitz' }>
  up: (patch: Parameters<typeof updateDspBlock>[3], what: string) => void
}) {
  const { block: b, up } = p
  const box = sealedBoxResonance(p.scene, p.ch)
  const boost = linkwitzBoostDb(b)
  const reasonId = useId()
  return (
    <>
      <NumberField label="지금 공진" help="dspLtFreq" value={b.freq} unit={HZ} min={10} max={1000} step={1} digits={1} onCommit={(freq) => up({ freq }, `지금 공진 ${freq} Hz`)} />
      <NumberField label="지금 Q" help="dspLtQ" value={b.q} unit={NONE} min={0.1} max={20} step={0.05} digits={3} onCommit={(q) => up({ q }, `지금 Q ${q}`)} />
      <NumberField
        label="목표 공진"
        help="dspLtTargetFreq"
        value={b.targetFreq}
        unit={HZ}
        min={10}
        max={1000}
        step={1}
        digits={1}
        hint={`저음 끝 ${boost >= 0 ? '+' : ''}${boost.toFixed(1)} dB`}
        onCommit={(targetFreq) => up({ targetFreq }, `목표 공진 ${targetFreq} Hz`)}
      />
      <NumberField label="목표 Q" help="dspLtTargetQ" value={b.targetQ} unit={NONE} min={0.1} max={20} step={0.05} digits={3} onCommit={(targetQ) => up({ targetQ }, `목표 Q ${targetQ}`)} />
      <EditorHelpTip topic="dspLtFromBox">
        {(h) => (
          <span className="ed-tool ed-lt-box">
            {box.ok ? (
              <button
                type="button"
                onClick={() => act(() => up({ freq: Number(box.f.toFixed(1)), q: Number(box.q.toFixed(3)) }, `지금 값 = ${box.name} ${box.basis === 'box' ? '밀폐 상자' : '자체 뒤 밀폐'}`))}
              >
                지금 상자 값 넣기 (≈ {box.f.toFixed(0)} Hz, Q {box.q.toFixed(2)})
              </button>
            ) : (
              <>
                <button type="button" disabled aria-describedby={`${reasonId}`}>
                  지금 상자 값 넣기
                </button>
                <span id={reasonId} className="ed-hint">
                  {box.reason}
                </span>
              </>
            )}
            {h.button}
            {h.panel}
          </span>
        )}
      </EditorHelpTip>
    </>
  )
}

/** 액티브 한 번에 설계: 웨이 고르기 (낮은 웨이부터) + 교차 주파수들 + 정렬·차수 */
function ActiveDesignForm(p: { scene: SpeakerScene; apply: Apply }) {
  const all = listWays(p.scene)
  const [picked, setPicked] = useState<WayRef[] | null>(null)
  const ways = (picked ?? defaultActiveWays(p.scene)).filter((w) => all.some((a) => a.connectorId === w.connectorId && a.way === w.way))
  const [xo, setXo] = useState<string | null>(null)
  const xoText = xo ?? defaultCrossovers(ways.length).join(', ')
  const [alignment, setAlignment] = useState<DspAlignment>('linkwitz-riley')
  const [order, setOrder] = useState(4)
  const key = (w: WayRef) => `${w.connectorId}:${w.way}`
  const ordered = [...all].sort((a, b) => a.rank - b.rank)
  // 설계 뒤 드라이버 없이 남은 예전 패시브 소자를 지울지 묻기 (되돌리기 등으로 사라지면 물음도 사라짐)
  const [ask, setAsk] = useState(false)
  const cleanup = ask ? orphanCleanup(p.scene) : null
  const askId = useId()
  return (
    <EditorHelpTip topic="activeDesign">
      {(h) => (
        <section className="ed-auto" aria-labelledby="ed-active-title">
          <h3 id="ed-active-title">
            액티브 한 번에 설계 {h.button}
          </h3>
          {h.panel}
          <EditorHelpTip topic="activeWays">
            {(hw) => (
              <fieldset className="ed-group">
                <legend>
                  웨이 (낮은 소리부터) {hw.button}
                </legend>
                {hw.panel}
                {ordered.map((w) => {
                  const on = ways.some((x) => key(x) === key(w))
                  return (
                    <label key={key(w)} className="ed-field-check">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => {
                          const next = e.target.checked ? [...ways, w] : ways.filter((x) => key(x) !== key(w))
                          next.sort((a, b) => ordered.findIndex((x) => key(x) === key(a)) - ordered.findIndex((x) => key(x) === key(b)))
                          setPicked(next.map((x) => ({ connectorId: x.connectorId, way: x.way })))
                          setXo(null)
                        }}
                      />{' '}
                      {w.label}
                    </label>
                  )
                })}
              </fieldset>
            )}
          </EditorHelpTip>
          <TextField label="교차 주파수들 (Hz, 쉼표)" help="activeCrossovers" value={xoText} onCommit={setXo} />
          <SelectField<DspAlignment>
            label="정렬"
            help="cardAlignment"
            value={alignment}
            options={(Object.keys(ALIGN_LABEL) as DspAlignment[]).map((a) => ({ value: a, label: ALIGN_LABEL[a] }))}
            onChange={(a) => {
              setAlignment(a)
              if (!DSP_ORDERS[a].includes(order)) setOrder(DSP_ORDERS[a][0])
            }}
          />
          <SelectField
            label="기울기"
            help="cardOrder"
            value={String(order)}
            options={DSP_ORDERS[alignment].map((o) => ({ value: String(o), label: `${o}차 · ${6 * o} dB/옥타브` }))}
            onChange={(o) => setOrder(Number(o))}
          />
          <div className="ed-actions">
            <button
              type="button"
              onClick={() =>
                act(() => {
                  const crossovers = xoText
                    .split(/[,\s]+/)
                    .filter((x) => x.length > 0)
                    .map(Number)
                  p.apply((s) => designActive(s, { ways, crossovers, alignment, order }), `액티브 설계: 웨이 ${ways.length}개, 교차 ${crossovers.join(' / ')} Hz`)
                  setAsk(true)
                })
              }
            >
              채널·필터 만들기
            </button>
          </div>
          {cleanup && (
            <div className="ed-orphan-ask" role="group" aria-labelledby={askId}>
              <p id={askId} role="status">
                예전 패시브 소자 {cleanup.parts.length}개
                {cleanup.channels.length > 0 && <> 와 채널 {cleanup.channels.map((c) => `"${c.name}"`).join(', ')}</>} 이(가) 이제 어떤 유닛에도
                이어지지 않습니다. 소리는 안 내고 앰프 전류만 씁니다. 지울까요?
              </p>
              <div className="ed-actions">
                <button
                  type="button"
                  onClick={() => {
                    act(() =>
                      p.apply((s) => {
                        const plan = orphanCleanup(s)
                        return plan ? applyOrphanCleanup(s, plan) : s
                      }, `예전 패시브 소자 ${cleanup.parts.length}개${cleanup.channels.length > 0 ? `와 채널 ${cleanup.channels.length}개` : ''}를 지웠습니다`),
                    )
                    setAsk(false)
                  }}
                >
                  지우기
                </button>
                <button type="button" onClick={() => setAsk(false)}>
                  남겨 두기
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </EditorHelpTip>
  )
}
