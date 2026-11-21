/**
 * 되돌리기/다시하기 스택 (순수). 끌기는 놓을 때 1건, 같은 대상의 연속 화살표 이동은 mergeKey 로 1건으로 합친다.
 */
import type { SpeakerScene } from '../scene/types'

export interface History {
  readonly past: readonly SpeakerScene[]
  readonly present: SpeakerScene
  readonly future: readonly SpeakerScene[]
  /** 마지막 기록의 합치기 키 (null = 합치지 않음) */
  readonly mergeKey: string | null
}

/** 보관할 최대 단계 */
export const HISTORY_LIMIT = 200

export function createHistory(scene: SpeakerScene): History {
  return { past: [], present: scene, future: [], mergeKey: null }
}

/** 새 상태 기록. 같은 객체면 그대로. mergeKey 가 직전과 같으면 직전 기록을 덮어쓴다 */
export function commit(h: History, scene: SpeakerScene, mergeKey: string | null = null): History {
  if (scene === h.present) return h
  if (mergeKey !== null && mergeKey === h.mergeKey && h.past.length > 0)
    return { past: h.past, present: scene, future: [], mergeKey }
  const past = [...h.past, h.present]
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT)
  return { past, present: scene, future: [], mergeKey }
}

/** 기록 없이 통째로 바꾸기 (예제 불러오기·가져오기도 되돌릴 수 있게 commit 을 쓰는 것이 기본) */
export function reset(scene: SpeakerScene): History {
  return createHistory(scene)
}

export function undo(h: History): History {
  if (h.past.length === 0) return h
  const prev = h.past[h.past.length - 1]
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], mergeKey: null }
}

export function redo(h: History): History {
  if (h.future.length === 0) return h
  const [next, ...rest] = h.future
  return { past: [...h.past, h.present], present: next, future: rest, mergeKey: null }
}
