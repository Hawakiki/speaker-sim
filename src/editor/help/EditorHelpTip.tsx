import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { splitFull } from '../../ui/help/helpText'
import { ACTION_KEYS, EDITOR_HELP, GRAPH_KEYS, type EditorHelpKey } from './editorHelpText'

/*
 * 에디터용 설명 토글팁. src/ui/help/HelpTip.tsx 와 같은 동작·CSS 클래스 (그 컴포넌트는 HelpKey 만 받아서 따로 둠).
 * - 클릭으로만 열림, 포커스가 떠나도 유지, Esc·닫기·바깥 클릭으로 닫힘 (1.4.13)
 * - 카드 자리는 항상 있는 role="status" → 열 때 스크린리더가 읽음
 */

let openId: string | null = null
const listeners = new Set<() => void>()

function setOpenId(id: string | null) {
  if (openId === id) return
  openId = id
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export interface EditorHelpParts {
  readonly button: ReactNode
  readonly panel: ReactNode
}

interface Props {
  topic: EditorHelpKey
  children: (parts: EditorHelpParts) => ReactNode
}

/** ⓘ 버튼과 설명 카드 자리를 받아 배치하는 렌더 함수 컴포넌트 */
export function EditorHelpTip({ topic, children }: Props) {
  return children(useEditorHelpTip(topic))
}

function useEditorHelpTip(topic: EditorHelpKey): EditorHelpParts {
  const id = useId()
  const panelId = `${id}help`
  const open = useSyncExternalStore(subscribe, () => openId === id)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const entry = EDITOR_HELP[topic]

  useEffect(
    () => () => {
      if (openId === id) setOpenId(null)
    },
    [id],
  )

  useEffect(() => {
    if (!open) return
    const inside = (n: EventTarget | Element | null) =>
      n instanceof Node && (buttonRef.current?.contains(n) || cardRef.current?.contains(n))
    const onPointerDown = (e: PointerEvent) => {
      if (!inside(e.target)) setOpenId(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 에디터 Esc(선택 해제) 가 같은 키로 또 동작하지 않게
      e.preventDefault()
      const focusInside = inside(document.activeElement)
      setOpenId(null)
      if (focusInside) buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    // 캡처: 에디터 Esc(선택 해제) 보다 먼저 닫기
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const button = (
    <button
      ref={buttonRef}
      type="button"
      className="helptip-button"
      aria-label={`${entry.term} 설명 보기`}
      aria-expanded={open}
      aria-controls={panelId}
      onClick={() => setOpenId(open ? null : id)}
    >
      <span aria-hidden="true">?</span>
    </button>
  )

  const action = (ACTION_KEYS as readonly EditorHelpKey[]).includes(topic)
  const graph = (GRAPH_KEYS as readonly EditorHelpKey[]).includes(topic)
  const { ko, en } = splitFull(entry.full)
  const panel = (
    <div id={panelId} className="helptip-slot" role="status">
      {open && (
        <div ref={cardRef} className="helptip-card">
          <p className="helptip-head">
            <strong>{entry.term}</strong> {ko}
            {en && (
              <>
                {' '}
                (<span lang="en">{en}</span>)
              </>
            )}
          </p>
          <p>{entry.plain}</p>
          <p>
            <strong>{action ? '쓰면' : graph ? '읽는 법' : '값이 바뀌면'}</strong> {entry.effect}
          </p>
          <p>
            <strong>{action || graph ? '참고' : '흔한 값'}</strong> {entry.typical}
          </p>
          <button
            type="button"
            className="helptip-close"
            aria-label={`${entry.term} 설명 닫기`}
            onClick={() => {
              setOpenId(null)
              buttonRef.current?.focus()
            }}
          >
            닫기
          </button>
        </div>
      )}
    </div>
  )

  return { button, panel }
}
