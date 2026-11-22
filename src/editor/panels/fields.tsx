/**
 * 인스펙터 입력칸: 숫자(단위 환산), 글자, 고르기, 체크. 모든 칸에 설명창(EditorHelpTip).
 * 숫자는 입력 중에는 바꾸지 않고, Enter·포커스 이동 때 한 번 반영 (히스토리 1건). Esc 는 되돌림.
 */
import { useId, useState, type ReactNode } from 'react'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { formatNumber, parseUnitInput, type Unit } from './units'

/** 고르기·체크 변경: 실패 이유는 편집기 상태 줄이 알림 */
function safe(f: () => void) {
  try {
    f()
  } catch {
    // 상태 줄 (role=status) 이 이유를 읽어 줌
  }
}

interface NumberFieldProps {
  readonly label: string
  readonly help?: EditorHelpKey
  /** SI 값 */
  readonly value: number
  readonly unit: Unit
  /** 화면 단위 기준 범위 */
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly digits?: number
  readonly disabled?: boolean
  /** 칸 아래 덧붙임 (예: 설계 문제). 입력의 aria-describedby 로 이어진다 */
  readonly note?: ReactNode
  /** 단위 옆 짧은 환산 (예: "≈ 5.12″"). 입력의 aria-describedby 로 이어진다 */
  readonly hint?: string
  /** SI 값으로 반영. Error 를 던지면 메시지를 칸 아래에 보여 준다 */
  readonly onCommit: (si: number) => void
}

export function NumberField(p: NumberFieldProps) {
  const id = useId()
  const shown = formatNumber(p.value * p.unit.factor, p.digits ?? 2)
  const [text, setText] = useState(shown)
  const [error, setError] = useState<string | null>(null)
  // 바깥에서 값이 바뀌면 (되돌리기·끌기) 입력칸도 따라감 — 렌더 중 이전 값 비교 (effect 없이)
  const [prevShown, setPrevShown] = useState(shown)
  if (prevShown !== shown) {
    setPrevShown(shown)
    setText(shown)
    setError(null)
  }

  const commit = () => {
    if (text === shown) return
    const v = parseUnitInput(text, p.unit)
    if (v === null) return setError(p.unit.label === 'mm' ? '숫자를 적어 주세요 (인치는 6.5" 처럼)' : '숫자를 적어 주세요')
    if (p.min !== undefined && v < p.min) return setError(`${p.min} ${p.unit.label} 이상이어야 합니다`)
    if (p.max !== undefined && v > p.max) return setError(`${p.max} ${p.unit.label} 이하여야 합니다`)
    try {
      p.onCommit(v / p.unit.factor)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const body = (help: { button: ReactNode; panel: ReactNode } | null) => (
    <div className="ed-field">
      <span className="ed-field-label">
        <label htmlFor={id}>{p.label}</label>
        {help?.button}
      </span>
      <span className="ed-field-input">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={text}
          disabled={p.disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={[p.hint ? `${id}hint` : '', error ? `${id}err` : '', p.note ? `${id}note` : ''].filter(Boolean).join(' ') || undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            else if (e.key === 'Escape') {
              setText(shown)
              setError(null)
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              // 위/아래 화살표: step 만큼 바로 반영
              e.preventDefault()
              const base = parseUnitInput(text, p.unit) ?? p.value * p.unit.factor
              const k = (e.shiftKey ? 10 : 1) * (p.step ?? 1) * (e.key === 'ArrowUp' ? 1 : -1)
              const v = Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, base + k))
              try {
                p.onCommit(Number(v.toFixed(6)) / p.unit.factor)
                setError(null)
              } catch (err) {
                setError((err as Error).message)
              }
            }
          }}
        />
        <span className="ed-unit" aria-hidden={p.unit.label === '' ? true : undefined}>
          {p.unit.label}
        </span>
        {p.hint && (
          <span id={`${id}hint`} className="ed-unit-hint">
            {p.hint}
          </span>
        )}
      </span>
      {error && (
        <span id={`${id}err`} className="ed-field-error" role="alert">
          {error}
        </span>
      )}
      {p.note && (
        <span id={`${id}note`} className="ed-field-note">
          {p.note}
        </span>
      )}
      {help?.panel}
    </div>
  )
  return p.help ? <EditorHelpTip topic={p.help}>{(h) => body(h)}</EditorHelpTip> : body(null)
}

export function TextField(p: { label: string; help: EditorHelpKey; value: string; onCommit: (v: string) => void }) {
  const id = useId()
  const [text, setText] = useState(p.value)
  const [prev, setPrev] = useState(p.value)
  if (prev !== p.value) {
    setPrev(p.value)
    setText(p.value)
  }
  const commit = () => {
    if (text !== p.value) safe(() => p.onCommit(text))
  }
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <div className="ed-field">
          <span className="ed-field-label">
            <label htmlFor={id}>{p.label}</label>
            {h.button}
          </span>
          <span className="ed-field-input">
            <input
              id={id}
              type="text"
              value={text}
              maxLength={80}
              onChange={(e) => setText(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                else if (e.key === 'Escape') setText(p.value)
              }}
            />
          </span>
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

export function SelectField<T extends string>(p: {
  label: string
  help: EditorHelpKey
  value: T
  options: readonly { readonly value: T; readonly label: string }[]
  onChange: (v: T) => void
}) {
  const id = useId()
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <div className="ed-field">
          <span className="ed-field-label">
            <label htmlFor={id}>{p.label}</label>
            {h.button}
          </span>
          <span className="ed-field-input">
            <select id={id} value={p.value} onChange={(e) => safe(() => p.onChange(e.target.value as T))}>
              {p.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </span>
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

export function CheckField(p: { label: string; help: EditorHelpKey; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId()
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <div className="ed-field ed-field-check">
          <span className="ed-field-label">
            <input id={id} type="checkbox" checked={p.checked} onChange={(e) => safe(() => p.onChange(e.target.checked))} />
            <label htmlFor={id}>{p.label}</label>
            {h.button}
          </span>
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

/** 읽기 전용 값 (계산 결과) */
export function ReadoutField(p: { label: string; help: EditorHelpKey; children: ReactNode }) {
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <div className="ed-field">
          <span className="ed-field-label">
            <span>{p.label}</span>
            {h.button}
          </span>
          <output className="ed-field-input ed-readout">{p.children}</output>
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

/** 여러 칸을 묶는 fieldset + 설명창 하나 (x/y/z, u/v 처럼) */
export function FieldGroup(p: { legend: string; help: EditorHelpKey; children: ReactNode }) {
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <fieldset className="ed-group">
          <legend>
            {p.legend}
            {h.button}
          </legend>
          {h.panel}
          {p.children}
        </fieldset>
      )}
    </EditorHelpTip>
  )
}
