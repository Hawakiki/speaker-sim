import { useEffect, useState } from 'react'

/** 3D 색 — editor.css 의 CSS 변수에서 읽는다 (WebGL 은 CSS 변수를 직접 못 씀) */
export interface EditorColors {
  readonly wood: string
  readonly woodEdge: string
  readonly divider: string
  readonly select: string
  readonly frame: string
  readonly cone: string
  readonly dome: string
  readonly magnet: string
  readonly port: string
  readonly pr: string
  /** 포트 구멍 안 */
  readonly hole: string
  readonly handle: string
  readonly handleHover: string
  readonly gridCell: string
  readonly gridSection: string
  /** 청취 위치 표시 */
  readonly listener: string
  /** 방 벽 (반투명), 모서리 선, 바닥 */
  readonly roomWall: string
  readonly roomEdge: string
  readonly roomFloor: string
  /** 움직임 잔상 띠 · Xmax 넘음 · 포트 공기 덩어리 */
  readonly motion: string
  readonly motionWarn: string
  readonly motionAir: string
}

const VARS: Readonly<Record<keyof EditorColors, string>> = {
  wood: '--ed-wood',
  woodEdge: '--ed-wood-edge',
  divider: '--ed-divider',
  select: '--ed-select',
  frame: '--ed-frame',
  cone: '--ed-cone',
  dome: '--ed-dome',
  magnet: '--ed-magnet',
  port: '--ed-port',
  pr: '--ed-pr',
  hole: '--ed-hole',
  handle: '--ed-handle',
  handleHover: '--ed-handle-hover',
  gridCell: '--ed-grid-cell',
  gridSection: '--ed-grid-section',
  listener: '--ed-listener',
  roomWall: '--ed-room-wall',
  roomEdge: '--ed-room-edge',
  roomFloor: '--ed-room-floor',
  motion: '--ed-motion',
  motionWarn: '--ed-motion-warn',
  motionAir: '--ed-motion-air',
}

/** CSS 변수가 아직 없을 때 쓰는 값 (editor.css 다크 값과 같음) */
const FALLBACK: EditorColors = {
  wood: '#9a7650',
  woodEdge: '#3b2c1c',
  divider: '#b99368',
  select: '#f2b33d',
  frame: '#4a4a4a',
  cone: '#262626',
  dome: '#c9c9c9',
  magnet: '#6b6f76',
  port: '#2f2f2f',
  pr: '#3c3c3c',
  hole: '#080808',
  handle: '#3987e5',
  handleHover: '#79b0ff',
  gridCell: '#2c2c2a',
  gridSection: '#45443f',
  listener: '#e8e6df',
  roomWall: '#9fb4c8',
  roomEdge: '#7f93a8',
  roomFloor: '#5b4a39',
  motion: '#5fb8ff',
  motionWarn: '#ff5a3c',
  motionAir: '#a8dcff',
}

function read(el: Element | null): EditorColors {
  if (!el) return FALLBACK
  const cs = getComputedStyle(el)
  const out = { ...FALLBACK }
  for (const k of Object.keys(VARS) as (keyof EditorColors)[]) {
    const v = cs.getPropertyValue(VARS[k]).trim()
    if (v) out[k] = v
  }
  return out
}

/** root 요소의 CSS 변수 색. 라이트/다크 전환 때 다시 읽음 */
export function useEditorColors(root: Element | null): EditorColors {
  const [colors, setColors] = useState<EditorColors>(FALLBACK)
  useEffect(() => {
    const update = () => setColors(read(root))
    update()
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [root])
  return colors
}
