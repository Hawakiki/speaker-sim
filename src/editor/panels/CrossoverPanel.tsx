/**
 * 크로스오버 편집: 드라이버 단자(극성) · 소자 목록(R / L+DCR / C+ESR, 노드 a·b) · 웨이 자동 설계.
 * 모든 편집은 ops.ts / xover.ts 순수 연산 → apply (히스토리 1건, 실패하면 상태 줄·입력칸이 이유를 알림).
 */
import { useId, useState } from 'react'
import type { CrossoverPart, DriverConnector, SpeakerScene } from '../../scene/types'
import type { Alignment } from '../../sim/crossover'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { EDITOR_HELP, type EditorHelpKey } from '../help/editorHelpText'
import { addPart, deletePart, invertPolarity, networkNodes, setTerminals, uniqueId, updatePart } from '../ops'
import { defaultWayDesign, designWay, FC_RANGE, LPAD_RANGE, ORDERS, type WayDesign, type WayFilter } from '../xover'
import { CheckField, NumberField, SelectField } from './fields'
import { DB, HZ, MICROFARAD, MILLIHENRY, OHM } from './units'

type Apply = (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void

interface Props {
  readonly scene: SpeakerScene
  readonly apply: Apply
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

export function CrossoverPanel(p: Props) {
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
              {drivers.map((d) => (
                <TerminalRow key={d.id} driver={d} nodes={nodes} apply={p.apply} />
              ))}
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

      {drivers.length > 0 && <AutoDesign scene={p.scene} apply={p.apply} drivers={drivers} />}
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

function TerminalRow(p: { driver: DriverConnector; nodes: readonly string[]; apply: Apply }) {
  const d = p.driver
  const options = p.nodes.map((n) => ({ value: n, label: n }))
  const inverted = d.terminals.plus === 'gnd'
  return (
    <li className="ed-terminal">
      <strong>{d.name}</strong>
      <NodeSelect
        label={`${d.name} + 단자`}
        short="+"
        value={d.terminals.plus}
        options={options}
        onChange={(plus) => p.apply((s) => setTerminals(s, d.id, { plus }), `${d.name} + 단자 → ${plus}`)}
      />
      <NodeSelect
        label={`${d.name} − 단자`}
        short="−"
        value={d.terminals.minus}
        options={options}
        onChange={(minus) => p.apply((s) => setTerminals(s, d.id, { minus }), `${d.name} − 단자 → ${minus}`)}
      />
      <button
        type="button"
        aria-pressed={inverted}
        onClick={() => act(() => p.apply((s) => invertPolarity(s, d.id), `${d.name} 극성을 뒤집었습니다`))}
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

const FILTER_NAME: Readonly<Record<WayFilter, string>> = { lowpass: '로우패스', highpass: '하이패스', bandpass: '밴드패스' }

const ALIGN_LABEL: Readonly<Record<Alignment, string>> = {
  butterworth: '버터워스 (BW)',
  'linkwitz-riley': '링크위츠-라일리 (LR)',
  bessel: '베셀',
}

function AutoDesign(p: { scene: SpeakerScene; apply: Apply; drivers: readonly DriverConnector[] }) {
  const [form, setForm] = useState<WayDesign>(() => defaultWayDesign(p.scene, p.drivers[0].id))
  // 고른 드라이버가 사라지면 첫 드라이버로
  const target = p.drivers.some((d) => d.id === form.connectorId) ? form : defaultWayDesign(p.scene, p.drivers[0].id)
  const set = (patch: Partial<WayDesign>) => setForm({ ...target, ...patch })
  const name = p.drivers.find((d) => d.id === target.connectorId)?.name ?? target.connectorId
  return (
    <EditorHelpTip topic="autoDesign">
      {(h) => (
        <section className="ed-auto" aria-labelledby="ed-auto-title">
          <h3 id="ed-auto-title">
            자동 설계 {h.button}
          </h3>
          {h.panel}
          <SelectField
            label="드라이버"
            help="autoWay"
            value={target.connectorId}
            options={p.drivers.map((d) => ({ value: d.id, label: d.name }))}
            onChange={(id) => setForm(defaultWayDesign(p.scene, id))}
          />
          <SelectField<WayFilter>
            label="필터 종류"
            help="autoFilter"
            value={target.filter}
            options={[
              { value: 'lowpass', label: '로우패스 (낮은 소리)' },
              { value: 'highpass', label: '하이패스 (높은 소리)' },
              { value: 'bandpass', label: '밴드패스 (가운데, 3웨이 미드)' },
            ]}
            onChange={(filter) => set({ filter })}
          />
          <SelectField<Alignment>
            label="정렬"
            help="autoAlignment"
            value={target.alignment}
            options={(Object.keys(ALIGN_LABEL) as Alignment[]).map((a) => ({ value: a, label: ALIGN_LABEL[a] }))}
            onChange={(alignment) =>
              set({ alignment, order: ORDERS[alignment].includes(target.order) ? target.order : ORDERS[alignment][0] })
            }
          />
          <SelectField
            label="차수"
            help="autoOrder"
            value={String(target.order)}
            options={ORDERS[target.alignment].map((o) => ({ value: String(o), label: `${o}차 (${6 * o} dB/옥타브)` }))}
            onChange={(o) => set({ order: Number(o) })}
          />
          <NumberField label={target.filter === 'bandpass' ? '아래쪽 차단' : '차단 주파수'} help="autoFc" value={target.fc} unit={HZ} min={FC_RANGE[0]} max={FC_RANGE[1]} step={100} digits={0} onCommit={(fc) => set({ fc })} />
          {target.filter === 'bandpass' && (
            <NumberField label="위쪽 차단" help="autoFcHigh" value={target.fcHigh} unit={HZ} min={FC_RANGE[0]} max={FC_RANGE[1]} step={100} digits={0} onCommit={(fcHigh) => set({ fcHigh })} />
          )}
          <NumberField label="공칭 임피던스" help="autoR" value={target.R} unit={OHM} min={0.1} max={100} step={0.1} digits={2} onCommit={(R) => set({ R })} />
          <NumberField label="L-pad" help="autoLpad" value={target.lpadDb} unit={DB} min={LPAD_RANGE[0]} max={LPAD_RANGE[1]} step={0.5} digits={2} onCommit={(lpadDb) => set({ lpadDb })} />
          <CheckField label="Zobel 넣기" help="autoZobel" checked={target.zobel} onChange={(zobel) => set({ zobel })} />
          <CheckField label="반전해서 잇기" help="autoInvert" checked={target.inverted} onChange={(inverted) => set({ inverted })} />
          <div className="ed-actions">
            <button
              type="button"
              onClick={() =>
                act(() =>
                  p.apply(
                    (s) => designWay(s, target),
                    `${name}: ${ALIGN_LABEL[target.alignment]} ${target.order}차 ${FILTER_NAME[target.filter]} ${target.filter === 'bandpass' ? `${target.fc}–${target.fcHigh}` : target.fc} Hz 로 설계했습니다`,
                  ),
                )
              }
            >
              {name} 에 적용
            </button>
          </div>
        </section>
      )}
    </EditorHelpTip>
  )
}
