/**
 * 방 프리셋 적용 (ops.ts 의 방 연산 조합). 스피커·청취점은 그대로 두고 방만 바뀐다.
 * 배치: 지금 방이 있으면 그 거리 (뒷벽·옆벽·스탠드) 를 유지, 없거나 새 방에 안 맞으면 DEFAULT_PLACEMENT,
 * 그것도 안 맞으면 스피커를 방 가운데 바닥에.
 */
import { FURNITURE_IDS, FURNITURE_MAX_COUNT } from '../../room/furniture'
import type { RoomFurniture, RoomFurnitureId, RoomSpec, SpeakerScene } from '../../scene/types'
import { placeRoom, roomPlacement, setRoom, speakerBounds, type RoomPlacement } from '../ops'
import { DEFAULT_PLACEMENT, type RoomPreset } from './presets'

/** 방의 가구 개수 (없으면 0) */
export function furnitureCount(room: RoomSpec, item: RoomFurnitureId): number {
  return room.furniture?.find((x) => x.item === item)?.count ?? 0
}

/** furniture 키를 뺀 방 (빈 방) */
function withoutFurniture(room: RoomSpec): RoomSpec {
  const next: { -readonly [K in keyof RoomSpec]: RoomSpec[K] } = { ...room }
  delete next.furniture
  return next
}

/**
 * 가구 개수 바꾸기 (0–50 정수). 목록은 FURNITURE_IDS 순서, 0 개는 빼고, 하나도 없으면 furniture 키를 지운다 (빈 방).
 * 같으면 장면을 그대로 돌려준다.
 */
export function setRoomFurniture(scene: SpeakerScene, item: RoomFurnitureId, count: number): SpeakerScene {
  const room = scene.room
  if (!room) throw new Error('방이 없습니다. 먼저 방을 넣어 주세요')
  if (!Number.isInteger(count) || count < 0 || count > FURNITURE_MAX_COUNT)
    throw new Error(`가구 개수는 0~${FURNITURE_MAX_COUNT} 사이 정수여야 합니다`)
  if (furnitureCount(room, item) === count) return scene
  const list: RoomFurniture[] = []
  for (const id of FURNITURE_IDS) {
    const n = id === item ? count : furnitureCount(room, id)
    if (n > 0) list.push({ item: id, count: n })
  }
  return setRoom(scene, list.length > 0 ? { ...room, furniture: list } : withoutFurniture(room))
}

/** 가구·사람 모두 빼기 (빈 방). 이미 비었으면 그대로 */
export function clearRoomFurniture(scene: SpeakerScene): SpeakerScene {
  const room = scene.room
  if (!room || room.furniture === undefined) return scene
  return setRoom(scene, withoutFurniture(room))
}

export function applyRoomPreset(scene: SpeakerScene, preset: RoomPreset): SpeakerScene {
  const keep = roomPlacement(scene)
  // 임시 원점으로 방을 넣고 배치로 옮긴다
  const b = speakerBounds(scene)
  const base = setRoom(scene, {
    size: preset.size,
    origin: [b.min[0], b.min[1], b.min[2]],
    surfaces: preset.surfaces,
    ...(preset.furniture.length > 0 ? { furniture: preset.furniture } : {}),
  })
  const span = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  const center: RoomPlacement = {
    side: Math.max(0, (preset.size[0] - span[0]) / 2),
    stand: 0,
    back: Math.max(0, (preset.size[2] - span[2]) / 2),
  }
  for (const p of [keep, DEFAULT_PLACEMENT, center]) {
    if (!p) continue
    try {
      return placeRoom(base, p, 0.001)
    } catch {
      // 안 맞으면 다음 배치
    }
  }
  return base
}
