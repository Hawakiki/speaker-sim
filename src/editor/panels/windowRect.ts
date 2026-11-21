/** 떠 있는 창 자리 계산 (순수): 화면 안으로 clamp, 미리 정한 자리 */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** 최소 창 크기 [px] */
export const MIN_WINDOW = { w: 320, h: 220 } as const
/** 방향키 한 번 이동·크기 [px] (Ctrl 누르면 ×4) */
export const WINDOW_STEP = 20

/** 창을 화면 (vw × vh) 안으로: 크기는 최소~화면, 위치는 완전히 안쪽 */
export function clampRect(r: Rect, vw: number, vh: number): Rect {
  const w = Math.round(Math.min(Math.max(r.w, MIN_WINDOW.w), vw))
  const h = Math.round(Math.min(Math.max(r.h, MIN_WINDOW.h), vh))
  return { x: Math.round(Math.min(Math.max(r.x, 0), vw - w)), y: Math.round(Math.min(Math.max(r.y, 0), vh - h)), w, h }
}

/** 미리 정한 자리 */
export function presetRect(kind: 'right' | 'center' | 'max', vw: number, vh: number): Rect {
  const m = 8
  if (kind === 'right') return clampRect({ x: vw / 2, y: m, w: vw / 2 - m, h: vh - 2 * m }, vw, vh)
  if (kind === 'max') return clampRect({ x: m, y: m, w: vw - 2 * m, h: vh - 2 * m }, vw, vh)
  const w = Math.min(960, vw * 0.7)
  const h = Math.min(720, vh * 0.8)
  return clampRect({ x: (vw - w) / 2, y: (vh - h) / 2, w, h }, vw, vh)
}
