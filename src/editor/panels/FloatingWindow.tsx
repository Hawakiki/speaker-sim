/**
 * 에디터 안에 떠 있는 창 (비모달 dialog). 여러 개 열 수 있다.
 *   - 제목줄 끌기 = 이동, 오른쪽 아래 모서리 끌기 = 크기
 *   - 끌기 대안 (WCAG 2.5.7): 제목줄에 포커스 → 방향키 이동, Shift+방향키 크기, 버튼 (오른쪽 절반·가운데·최대화)
 *   - 열면 제목줄로 포커스, Esc·닫기 → 닫고 연 버튼으로 포커스 복귀
 *   - 창은 화면 밖으로 못 나간다 (clampRect)
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

import { clampRect, presetRect, WINDOW_STEP, type Rect } from './windowRect'

interface Props {
  readonly title: string
  readonly initial: Rect
  readonly z: number
  readonly onClose: () => void
  /** 창을 누르면 맨 앞으로 */
  readonly onRaise: () => void
  readonly children: ReactNode
}

const viewport = () => ({ vw: window.innerWidth, vh: window.innerHeight })

export function FloatingWindow(p: Props) {
  const titleId = useId()
  const [rect, setRect] = useState<Rect>(() => clampRect(p.initial, viewport().vw, viewport().vh))
  const barRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ mode: 'move' | 'size'; sx: number; sy: number; start: Rect } | null>(null)
  const [announce, setAnnounce] = useState('')

  const set = (r: Rect) => {
    const { vw, vh } = viewport()
    setRect(clampRect(r, vw, vh))
  }

  // 열면 제목줄로 포커스, 화면 크기가 바뀌면 다시 안으로
  useEffect(() => {
    barRef.current?.focus()
    const onResize = () => setRect((r) => clampRect(r, viewport().vw, viewport().vh))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const onPointerDown = (mode: 'move' | 'size') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (mode === 'move' && (e.target as HTMLElement).closest('button'))) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, sx: e.clientX, sy: e.clientY, start: rect }
    p.onRaise()
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    set(d.mode === 'move' ? { ...d.start, x: d.start.x + dx, y: d.start.y + dy } : { ...d.start, w: d.start.w + dx, h: d.start.h + dy })
  }
  const onPointerUp = () => {
    drag.current = null
  }

  const onBarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!dir) return
    e.preventDefault()
    e.stopPropagation()
    const k = WINDOW_STEP * (e.ctrlKey ? 4 : 1)
    const resize = e.shiftKey
    const { vw, vh } = viewport()
    // 연속 입력에도 최신 값에서 (함수형 갱신)
    setRect((r) => {
      const c = clampRect(resize ? { ...r, w: r.w + dir[0] * k, h: r.h + dir[1] * k } : { ...r, x: r.x + dir[0] * k, y: r.y + dir[1] * k }, vw, vh)
      setAnnounce(resize ? `크기 ${c.w} × ${c.h}` : `위치 ${c.x}, ${c.y}`)
      return c
    })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      e.stopPropagation()
      p.onClose()
    }
  }

  const preset = (k: 'right' | 'center' | 'max') => {
    const { vw, vh } = viewport()
    setRect(presetRect(k, vw, vh))
  }

  return (
    <section
      role="dialog"
      aria-labelledby={titleId}
      className="ed-window"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: p.z }}
      onKeyDown={onKeyDown}
      onPointerDownCapture={p.onRaise}
    >
      <div
        ref={barRef}
        className="ed-window-bar"
        tabIndex={0}
        aria-describedby={`${titleId}keys`}
        onKeyDown={onBarKey}
        onPointerDown={onPointerDown('move')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <h2 id={titleId}>{p.title}</h2>
        <span id={`${titleId}keys`} className="ed-visually-hidden">
          방향키로 창 이동, Shift+방향키로 크기 조절, Esc 로 닫기
        </span>
        <span className="ed-window-buttons">
          <button type="button" onClick={() => preset('right')}>
            오른쪽 절반
          </button>
          <button type="button" onClick={() => preset('center')}>
            가운데
          </button>
          <button type="button" onClick={() => preset('max')}>
            최대화
          </button>
          <button type="button" onClick={p.onClose} aria-label={`${p.title} 창 닫기`}>
            닫기
          </button>
        </span>
      </div>
      <p className="ed-visually-hidden" role="status">
        {announce}
      </p>
      <div className="ed-window-body">{p.children}</div>
      <div
        className="ed-window-resize"
        aria-hidden="true"
        onPointerDown={onPointerDown('size')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
    </section>
  )
}
