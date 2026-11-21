/**
 * 방 프리셋 (치수·재질 대표값) + 화면 라벨.
 *   한국 아파트 거실: 84 m² (34평형) 판상형 거실 대표 — 폭 ≈ 4.2 m (TV 벽 ~ 소파 벽 방향이 깊이 ≈ 5.4 m),
 *     천장 높이 2.3 m (주택건설기준 규정의 거실 반자 높이 2.2 m 이상, 실제 2.3–2.4 m 가 흔함).
 *     콘크리트 내력벽 (벽지), 콘크리트 위 마루, 석고보드 천장, 발코니 쪽 한 면은 창.
 *   작은 방: 3.0 × 2.3 × 3.3 m (≈ 10 m², 3평 침실·작업실), 청취자 뒤 벽이 창.
 *   흡음 처리한 방: 4.0 × 2.6 × 5.0 m, 스피커 뒷벽 저역 흡음 (200 mm), 옆벽·천장 흡음 패널 (50 mm), 카펫, 뒤 커튼.
 * 가구·사람 (흡음표 src/room/furniture.ts):
 *   거실 = 3인 소파·1인 의자·러그·책장 1개·사람 2, 작은 방 = 침대·책장·사람 1, 흡음 처리한 방 = 사람 1.
 *   가구를 넣은 거실 중역 (500 Hz·1 kHz) Eyring RT60 ≈ 0.8 s (빈 방 ≈ 1.5 s). 문헌의 가구 있는 주거 거실은 보통
 *   0.4–0.8 s (ISO 10052 의 가구 있는 방 기본값 0.5 s, Díaz & Pedrero 2005 스페인 주거 실측) — 이 프리셋은 그 위쪽 끝이다.
 *   부엌·복도로 트인 개구부, 커튼·쿠션·잡동사니는 넣지 않았으니 실제보다 조금 더 울리는 쪽이다.
 */
import type { FaceId, RoomFurniture, RoomFurnitureId, RoomSpec, RoomSurfaceMaterialId, Vec3 } from '../../scene/types'
import type { RoomPlacement } from '../ops'

export type RoomPresetId = 'apartment' | 'small' | 'treated'

export interface RoomPreset {
  readonly id: RoomPresetId
  readonly label: string
  readonly size: Vec3
  readonly surfaces: RoomSpec['surfaces']
  readonly furniture: readonly RoomFurniture[]
}

export const ROOM_PRESETS: readonly RoomPreset[] = [
  {
    id: 'apartment',
    label: '한국 아파트 거실',
    size: [4.2, 2.3, 5.4],
    surfaces: { '-x': 'concrete', '+x': 'glass', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'concrete' },
    furniture: [
      { item: 'sofa', count: 1 },
      { item: 'armchair', count: 1 },
      { item: 'bookshelf', count: 1 },
      { item: 'rug', count: 1 },
      { item: 'person', count: 2 },
    ],
  },
  {
    id: 'small',
    label: '작은 방',
    size: [3.0, 2.3, 3.3],
    surfaces: { '-x': 'concrete', '+x': 'concrete', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'glass' },
    furniture: [
      { item: 'bed', count: 1 },
      { item: 'bookshelf', count: 1 },
      { item: 'person', count: 1 },
    ],
  },
  {
    id: 'treated',
    label: '흡음 처리한 방',
    size: [4.0, 2.6, 5.0],
    surfaces: { '-x': 'absorber', '+x': 'absorber', '-y': 'carpet', '+y': 'absorber', '-z': 'bassTrap', '+z': 'curtain' },
    furniture: [{ item: 'person', count: 1 }],
  },
]

export const FURNITURE_LABEL: Readonly<Record<RoomFurnitureId, string>> = {
  sofa: '천 소파 (3인)',
  armchair: '천 1인 의자',
  bed: '침대 (매트리스·이불)',
  bookshelf: '책이 찬 책장',
  rug: '러그 (2 × 3 m)',
  person: '사람 (앉음)',
}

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
