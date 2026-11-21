/**
 * 마지막 응답 결과를 응답 패널 밖 (크로스오버 탭 그래프, '자세히' 창) 과 나누는 작은 저장소.
 * 응답 패널이 계산·색 칸 배정을 하고 여기에 넣는다 → 다른 곳은 useSyncExternalStore 로 읽기만.
 */
import { useSyncExternalStore } from 'react'
import type { SpeakerScene } from '../../scene/types'
import type { OkReply } from './useSceneResponse'

export interface SharedResponse {
  /** 마지막 유효 결과 (없으면 null) */
  readonly reply: OkReply | null
  /** 결과를 그릴 때 쓰는 장면 (이름·색 엔티티) */
  readonly scene: SpeakerScene
  readonly slots: ReadonlyMap<string, number>
  /** 지금 장면에 문제가 있어 결과가 낡았는지 */
  readonly stale: boolean
}

export interface ResponseStore {
  readonly get: () => SharedResponse | null
  readonly set: (v: SharedResponse) => void
  readonly subscribe: (l: () => void) => () => void
}

export function createResponseStore(): ResponseStore {
  let value: SharedResponse | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (v) => {
      if (value && v.reply === value.reply && v.scene === value.scene && v.slots === value.slots && v.stale === value.stale) return
      value = v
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

export function useSharedResponse(store: ResponseStore): SharedResponse | null {
  return useSyncExternalStore(store.subscribe, store.get)
}
