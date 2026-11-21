/**
 * 방 프리셋 (치수·재질 대표값) + 화면 라벨.
 *   한국 아파트 거실: 84 m² (34평형) 판상형 거실 대표 — 폭 ≈ 4.2 m (TV 벽 ~ 소파 벽 방향이 깊이 ≈ 5.4 m),
 *     천장 높이 2.3 m (주택건설기준 규정의 거실 반자 높이 2.2 m 이상, 실제 2.3–2.4 m 가 흔함).
 *     콘크리트 내력벽 (벽지), 콘크리트 위 마루, 석고보드 천장, 발코니 쪽 한 면은 창.
 *   작은 방: 3.0 × 2.3 × 3.3 m (≈ 10 m², 3평 침실·작업실), 청취자 뒤 벽이 창.
 *   흡음 처리한 방: 4.0 × 2.6 × 5.0 m, 스피커 뒷벽 저역 흡음 (200 mm), 옆벽·천장 흡음 패널 (50 mm), 카펫, 뒤 커튼.
 * 빈 방 가정 — 가구·사람의 흡음은 없다 (실제 가구 있는 거실은 RT60 이 이보다 짧다).
 */
import type { FaceId, RoomSpec, RoomSurfaceMaterialId, Vec3 } from '../../scene/types'
import type { RoomPlacement } from '../ops'

export type RoomPresetId = 'apartment' | 'small' | 'treated'

export interface RoomPreset {
  readonly id: RoomPresetId
  readonly label: string
  readonly size: Vec3
  readonly surfaces: RoomSpec['surfaces']
}

export const ROOM_PRESETS: readonly RoomPreset[] = [
  {
    id: 'apartment',
    label: '한국 아파트 거실',
    size: [4.2, 2.3, 5.4],
    surfaces: { '-x': 'concrete', '+x': 'glass', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'concrete' },
  },
  {
    id: 'small',
    label: '작은 방',
    size: [3.0, 2.3, 3.3],
    surfaces: { '-x': 'concrete', '+x': 'concrete', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'glass' },
  },
  {
    id: 'treated',
    label: '흡음 처리한 방',
    size: [4.0, 2.6, 5.0],
    surfaces: { '-x': 'absorber', '+x': 'absorber', '-y': 'carpet', '+y': 'absorber', '-z': 'bassTrap', '+z': 'curtain' },
  },
]

/** 방을 처음 넣을 때 스피커 배치: 뒷벽 0.5 m, 옆벽 1.0 m, 스탠드 0.6 m (흔한 북쉘프 스탠드 높이) */
export const DEFAULT_PLACEMENT: RoomPlacement = { back: 0.5, side: 1.0, stand: 0.6 }

export const MATERIAL_LABEL: Readonly<Record<RoomSurfaceMaterialId, string>> = {
  concrete: '콘크리트 (벽지)',
  gypsum: '석고보드',
  woodFloor: '마루 (콘크리트 위)',
  carpet: '카펫',
  glass: '창유리',
  curtain: '두꺼운 커튼',
  absorber: '흡음 패널 50 mm',
  bassTrap: '저역 흡음 200 mm',
}

export const ROOM_FACE_LABEL: Readonly<Record<FaceId, string>> = {
  '-z': '스피커 뒷벽 (−z)',
  '+z': '청취자 뒤 벽 (+z)',
  '-x': '옆벽 (−x)',
  '+x': '옆벽 (+x)',
  '-y': '바닥',
  '+y': '천장',
}

/** 화면에 보일 면 순서 */
export const ROOM_FACE_ORDER: readonly FaceId[] = ['-z', '+z', '-x', '+x', '-y', '+y']
