/**
 * 끌기 중 장면 (히스토리에 아직 없음) 을 응답 패널에만 알리는 작은 저장소.
 * 편집기 전체를 다시 그리지 않으려고 React 상태 대신 useSyncExternalStore 로 구독한다.
 */
import type { SpeakerScene } from '../scene/types'

export interface DraftStore {
  readonly get: () => SpeakerScene | null
  readonly set: (s: SpeakerScene | null) => void
  readonly subscribe: (listener: () => void) => () => void
}

export function createDraftStore(): DraftStore {
  let value: SpeakerScene | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (s) => {
      if (s === value) return
      value = s
      for (const l of listeners) l()
    },
    subscribe: (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
  }
}
