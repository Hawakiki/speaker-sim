/**
 * 게임 창 공용 조각: 설명창 붙은 동작 버튼, 가격 칸, 점수 막대, 별점.
 */
import { useId, useState, type ReactNode } from 'react'
import { GRADE_TEXT, gradeOf, type Grade, type GradeCut } from '../../game'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { parseWon } from './sheetOps'

/** 설명창(?) 이 붙은 버튼 */
export function HelpButton(p: {
  readonly help: EditorHelpKey
  readonly onClick: (el: HTMLElement) => void
  readonly disabled?: boolean
  readonly primary?: boolean
  readonly label?: string
  readonly children: ReactNode
}) {
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <span className="ed-tool gm-action">
          <button
            type="button"
            className={p.primary ? 'gm-primary' : undefined}
            disabled={p.disabled}
            aria-label={p.label}
            onClick={(e) => p.onClick(e.currentTarget)}
          >
            {p.children}
          </button>
          {h.button}
          {h.panel}
        </span>
      )}
    </EditorHelpTip>
  )
}

/** 가격 [원] 칸: 쉼표·"120만" 허용, Enter·포커스 이동 때 반영 */
export function PriceField(p: { readonly value: number; readonly onCommit: (won: number) => void }) {
  const id = useId()
  const shown = Math.round(p.value).toLocaleString('ko-KR')
  const [text, setText] = useState(shown)
  const [prev, setPrev] = useState(shown)
  const [error, setError] = useState<string | null>(null)
  if (prev !== shown) {
    setPrev(shown)
    setText(shown)
    setError(null)
  }
  const commit = () => {
    const v = parseWon(text)
    if (v === null) return setError('숫자를 적어 주세요 (예: 450,000 또는 45만)')
    setError(null)
    setText(Math.round(v).toLocaleString('ko-KR'))
    if (v !== p.value) p.onCommit(v)
  }
  return (
    <EditorHelpTip topic="productPrice">
      {(h) => (
        <div className="ed-field">
          <span className="ed-field-label">
            <label htmlFor={id}>가격</label>
            {h.button}
          </span>
          <span className="ed-field-input">
            <input
              id={id}
              type="text"
              inputMode="numeric"
              value={text}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}err` : undefined}
              onChange={(e) => setText(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                else if (e.key === 'Escape') {
                  setText(shown)
                  setError(null)
                }
              }}
            />
            <span className="ed-unit">원</span>
          </span>
          {error && (
            <span id={`${id}err`} className="ed-field-error" role="alert">
              {error}
            </span>
          )}
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

const GRADE_CLASS: Readonly<Record<Grade, string>> = { good: 'high', fair: 'mid', low: 'low' }

/** 0–100 점수 막대 (숫자도 같이 — 색·길이만으로 전하지 않음). cut = 등급 경계 (기본 80·50, 성능은 SPEC_GRADE) */
export function ScoreBar(p: { readonly label: string; readonly value: number; readonly help: EditorHelpKey; readonly note?: string; readonly cut?: GradeCut }) {
  const v = Math.max(0, Math.min(100, p.value))
  const g = gradeOf(v, p.cut)
  const grade = GRADE_TEXT[g]
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <div className="gm-score">
          <span className="gm-score-label">
            {p.label}
            {h.button}
          </span>
          <span
            className={`gm-score-bar gm-score-${GRADE_CLASS[g]}`}
            role="meter"
            aria-label={p.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(v)}
            aria-valuetext={`${Math.round(v)}점, ${grade}`}
          >
            <span style={{ width: `${v}%` }} />
          </span>
          <span className="gm-score-num">
            {Math.round(v)}
            <span className="gm-score-grade">{grade}</span>
          </span>
          {p.note && <span className="gm-score-note">{p.note}</span>}
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

/** 별점 (0–5, 0.5 단위) — 숫자 글자도 같이 */
export function Stars(p: { readonly stars: number }) {
  const s = Math.max(0, Math.min(5, Math.round(p.stars * 2) / 2))
  return (
    <span className="gm-stars" role="img" aria-label={`별 5개 중 ${s}개`}>
      <span className="gm-stars-track" aria-hidden="true">
        ★★★★★
        <span className="gm-stars-fill" style={{ width: `${(s / 5) * 100}%` }}>
          ★★★★★
        </span>
      </span>
      <span className="gm-stars-num" aria-hidden="true">
        {s.toFixed(1)} / 5
      </span>
    </span>
  )
}
