import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { GRAPH_KEYS, HELP_TEXT, REALISM_META_KEYS, REALISM_RULE_KEYS, splitFull, type HelpKey } from './helpText'

/*
 * 토글팁: ⓘ 버튼 + 버튼 바로 뒤(DOM 순서)에 펼쳐지는 설명 카드.
 * - 위치: 포털 대신 제자리 펼침 → 스크롤 패널(overflow:auto)에서 잘리지 않고, 좁은 화면에서도 부모 폭을 따름
 * - 스크린리더: 카드 자리는 항상 있는 role="status" 영역 → 열 때 내용이 읽힘 (포커스는 버튼에 그대로)
 * - 1.4.13: 클릭으로만 열리고, 포커스/포인터가 떠나도 유지, Esc·닫기 버튼·바깥 클릭으로 닫음
 */

// ---- 한 번에 하나만 열리도록 모듈 전역 상태 ----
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

export interface HelpTipParts {
  /** 라벨 옆에 둘 ⓘ 버튼 */
  readonly button: ReactNode
  /** 설명 카드 자리 (닫혀 있으면 빈 status 영역). 버튼 뒤, 폭 전체 자리에 둔다 */
  readonly panel: ReactNode
}

interface Props {
  topic: HelpKey
  /** 버튼과 카드를 배치하는 렌더 함수 (둘을 서로 다른 자리에 둘 수 있게) */
  children: (parts: HelpTipParts) => ReactNode
}

/** 초보자용 설명 토글팁. 내용은 helpText.ts 의 HELP_TEXT[topic]. */
export function HelpTip({ topic, children }: Props) {
  return children(useHelpTip(topic))
}

interface GroupProps {
  topics: readonly HelpKey[]
  children: (parts: readonly HelpTipParts[]) => ReactNode
}

/** 여러 토글팁의 버튼·카드를 한 번에 받아 배치 (읽기값 줄처럼 버튼과 카드 자리가 떨어진 경우). */
export function HelpTipGroup({ topics, children }: GroupProps) {
  return <Nest topics={topics} acc={[]} render={children} />
}

function Nest({
  topics,
  acc,
  render,
}: {
  topics: readonly HelpKey[]
  acc: readonly HelpTipParts[]
  render: GroupProps['children']
}) {
  if (topics.length === 0) return render(acc)
  return (
    <HelpTip topic={topics[0]}>
      {(parts) => <Nest topics={topics.slice(1)} acc={[...acc, parts]} render={render} />}
    </HelpTip>
  )
}

function useHelpTip(topic: HelpKey): HelpTipParts {
  const id = useId()
  const panelId = `${id}help`
  const open = useSyncExternalStore(subscribe, () => openId === id)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const entry = HELP_TEXT[topic]

  // 사라질 때 열려 있었으면 닫기 (예: 무한 배플로 바꿔 Vb 칸이 없어짐)
  useEffect(() => () => {
    if (openId === id) setOpenId(null)
  }, [id])

  useEffect(() => {
    if (!open) return
    const inside = (n: EventTarget | Element | null) =>
      n instanceof Node && (buttonRef.current?.contains(n) || cardRef.current?.contains(n))
    const onPointerDown = (e: PointerEvent) => {
      if (!inside(e.target)) setOpenId(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 포커스가 팁 안에 있을 때만 버튼으로 되돌림 (다른 입력칸의 포커스는 뺏지 않음)
      const focusInside = inside(document.activeElement)
      setOpenId(null)
      if (focusInside) buttonRef.current?.focus()
    }
    // 캡처 단계: 3D 캔버스 등이 전파를 막아도 바깥 클릭을 받음
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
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

  const graph = (GRAPH_KEYS as readonly HelpKey[]).includes(topic)
  const rule = (REALISM_RULE_KEYS as readonly HelpKey[]).includes(topic)
  const meta = (REALISM_META_KEYS as readonly HelpKey[]).includes(topic)
  // 현실성 항목은 3.1.5 순서 (쉬운 설명 → 왜 문제 → 흔한 범위 → 원래 용어) 로 원래 용어를 맨 끝에
  const termLast = rule || meta
  const [effectLabel, typicalLabel] = rule
    ? ['왜 문제', '흔한 범위']
    : graph || meta
      ? ['읽는 법', '참고']
      : ['값이 바뀌면', '흔한 값']
  const { ko, en } = splitFull(entry.full)
  const original = (
    <>
      {ko}
      {en && (
        <>
          {' '}
          (<span lang="en">{en}</span>)
        </>
      )}
    </>
  )
  const panel = (
    <div id={panelId} className="helptip-slot" role="status">
      {open && (
        <div ref={cardRef} className="helptip-card">
          <p className="helptip-head">
            <strong>{entry.term}</strong> {!termLast && original}
          </p>
          <p>{entry.plain}</p>
          <p>
            <strong>{effectLabel}</strong> {entry.effect}
          </p>
          <p>
            <strong>{typicalLabel}</strong> {entry.typical}
          </p>
          {termLast && (
            <p className="helptip-head">
              <strong>원래 용어</strong> {original}
            </p>
          )}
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
