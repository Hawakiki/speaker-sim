/**
 * 방 프리셋 적용 (ops.ts 의 방 연산 조합). 스피커·청취점은 그대로 두고 방만 바뀐다.
 * 배치: 지금 방이 있으면 그 거리 (뒷벽·옆벽·스탠드) 를 유지, 없거나 새 방에 안 맞으면 DEFAULT_PLACEMENT,
 * 그것도 안 맞으면 스피커를 방 가운데 바닥에.
 */
import type { SpeakerScene } from '../../scene/types'
import { placeRoom, roomPlacement, setRoom, speakerBounds, type RoomPlacement } from '../ops'
import { DEFAULT_PLACEMENT, type RoomPreset } from './presets'

export function applyRoomPreset(scene: SpeakerScene, preset: RoomPreset): SpeakerScene {
  const keep = roomPlacement(scene)
  // 임시 원점으로 방을 넣고 배치로 옮긴다
  const b = speakerBounds(scene)
  const base = setRoom(scene, { size: preset.size, origin: [b.min[0], b.min[1], b.min[2]], surfaces: preset.surfaces })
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
