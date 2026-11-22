import { useId, useState, type ReactNode } from 'react'
import { HelpTip } from './help/HelpTip'
import { HELP_TEXT, type HelpKey } from './help/helpText'
import { useRealismFindings } from './realism'
import { FieldRealismNote } from './RealismBadge'

/*
 * 입력 칸 공통 부품. 라벨·설명은 모두 HELP_TEXT[topic] 에서 가져온다.
 * (helpText.test 는 화면 소스의 topic="..." 리터럴을 긁으므로 부품을 쓰는 쪽에서 topic 을 리터럴로 줄 것)
 * 현실성 발견이 있으면 칸 아래에 작은 표시를 두고 aria-describedby 로 잇는다.
 * data-realism-field={topic} 은 현실성 목록의 "입력칸으로 이동" 이 찾는 표식.
 */

/** 이 칸의 현실성 표시: 연결할 id 와 표시 요소 */
function useRealismNote(topic: HelpKey, baseId: string) {
  const findings = useRealismFindings(topic)
  const id = `${baseId}rl`
  return {
    describedBy: findings.length > 0 ? id : undefined,
    note: findings.length > 0 ? <FieldRealismNote id={id} findings={findings} /> : null,
  }
}

/** 계산값 한 줄: 용어 + 설명 버튼 / 값 / 설명 카드 (용어의 설명이므로 dd) */
export function Derived({ topic, children }: { topic: HelpKey; children: ReactNode }) {
  return (
    <HelpTip topic={topic}>
      {({ button, panel }) => (
        <>
          <dt>
            <span>{HELP_TEXT[topic].term}</span>
            {button}
          </dt>
          <dd>{children}</dd>
          <dd className="help-dd">{panel}</dd>
        </>
      )}
    </HelpTip>
  )
}

interface NumberProps {
  topic: HelpKey
  unit: string
  value: number
  onChange: (v: number) => void
  allowZero?: boolean
  /** 1 이상 정수만 */
  integer?: boolean
  /** 상한 (포함) */
  max?: number
}

export function NumberField({ topic, unit, value, onChange, allowZero = false, integer = false, max }: NumberProps) {
  const inputId = useId()
  const [text, setText] = useState(String(value))
  const [shown, setShown] = useState(value)
  // 바깥에서 값이 바뀌면 (프리셋 선택 등) 입력칸도 갱신
  if (value !== shown) {
    setShown(value)
    setText(String(value))
  }
  const isValid = (v: number) =>
    Number.isFinite(v) &&
    (allowZero ? v >= 0 : v > 0) &&
    (!integer || Number.isInteger(v)) &&
    (max === undefined || v <= max)
  const invalid = text.trim() === '' || !isValid(Number(text))
  const realism = useRealismNote(topic, inputId)

  return (
    <HelpTip topic={topic}>
      {({ button, panel }) => (
        <div className="field">
          <span className="field-label">
            <label htmlFor={inputId}>{HELP_TEXT[topic].term}</label>
            {button}
          </span>
          <input
            id={inputId}
            inputMode={integer ? 'numeric' : 'decimal'}
            value={text}
            aria-invalid={invalid}
            aria-describedby={realism.describedBy}
            data-realism-field={topic}
            onChange={(e) => {
              setText(e.target.value)
              const v = Number(e.target.value)
              if (e.target.value.trim() !== '' && isValid(v)) {
                setShown(v)
                onChange(v)
              }
            }}
          />
          <span className="unit">{unit}</span>
          {realism.note}
          {panel}
        </div>
      )}
    </HelpTip>
  )
}

interface SelectProps<T extends string> {
  topic: HelpKey
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (v: T) => void
}

export function SelectField<T extends string>({ topic, value, options, onChange }: SelectProps<T>) {
  const id = useId()
  const realism = useRealismNote(topic, id)
  return (
    <HelpTip topic={topic}>
      {({ button, panel }) => (
        <div className="field field-wide">
          <span className="field-label">
            <label htmlFor={id}>{HELP_TEXT[topic].term}</label>
            {button}
          </span>
          <select
            id={id}
            value={value}
            aria-describedby={realism.describedBy}
            data-realism-field={topic}
            onChange={(e) => {
              const hit = options.find(([v]) => v === e.target.value)
              if (hit) onChange(hit[0])
            }}
          >
            {options.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          {realism.note}
          {panel}
        </div>
      )}
    </HelpTip>
  )
}

interface CheckProps {
  topic: HelpKey
  checked: boolean
  onChange: (v: boolean) => void
  /** 체크박스 옆 문구 */
  text: string
}

export function CheckField({ topic, checked, onChange, text }: CheckProps) {
  const id = useId()
  const realism = useRealismNote(topic, id)
  return (
    <HelpTip topic={topic}>
      {({ button, panel }) => (
        <div className="field field-wide">
          <span className="field-label">
            <label htmlFor={id}>{HELP_TEXT[topic].term}</label>
            {button}
          </span>
          <span className="check">
            <input
              id={id}
              type="checkbox"
              checked={checked}
              aria-describedby={realism.describedBy}
              data-realism-field={topic}
              onChange={(e) => onChange(e.target.checked)}
            />
            <label htmlFor={id}>{text}</label>
          </span>
          {realism.note}
          {panel}
        </div>
      )}
    </HelpTip>
  )
}
