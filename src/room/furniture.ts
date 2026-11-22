/**
 * 가구·사람의 옥타브 밴드 등가 흡음 면적 A_item [m² Sabine, 한 개당] (OCTAVE_BANDS 순서 63 Hz – 8 kHz).
 *
 * 출처 (공개 대표값을 골라 반올림 — 제품·천·두께에 따라 ±50 % 도 흔하다)
 *   - person: F. A. Everest & K. C. Pohlmann, *Master Handbook of Acoustics* 부록 "audience, seated, per person"
 *     (2.5, 3.5, 4.2, 4.6, 5.0, 5.0 sabin ft² → × 0.0929 m²), H. Kuttruff, *Room Acoustics* 표 "persons" 와 같은 크기.
 *     집에서는 사람이 소파에 앉으므로 의자 몫은 sofa/armchair 쪽에 있다 (겹치는 몫은 작다고 본다).
 *   - sofa / armchair: L. L. Beranek, *Concert Halls and Opera Houses* 의 빈 천 의자 객석 흡음률
 *     (≈ 0.5 – 0.8, 중고역) × 겉넓이 (3인 소파 앉는 면 + 등받이 + 팔걸이 ≈ 2.2 m², 1인 ≈ 0.9 m²).
 *   - bed: 매트리스 + 이불 (윗면 1.5 × 2.0 m) — 두꺼운 다공질 (Kuttruff 표의 매트·쿠션류) 대표값.
 *   - bookshelf: 책이 찬 책장 정면 ≈ 1.6 m² × α ≈ 0.05 – 0.2 (Everest 의 "wood, books" 류). 가린 벽 몫은 콘크리트라 무시.
 *   - rug: 2 × 3 m 러그, (얇은 카펫 α − 마루 α) × 6 m² — 원래 바닥 흡음 위에 더해지는 순 증가량.
 * 63 Hz·8 kHz 는 표에 없어 외삽: 다공질·천은 두께 (≤ 0.2 m) 가 파장 (63 Hz 5.4 m) 의 1/4 보다 훨씬 얇아
 *   흡음이 거의 0 으로 간다 → 63 Hz 는 125 Hz 값의 약 1/3 – 1/5 (사람은 몸이 흡음재가 아니라 더 작게), 8 kHz 는 4 kHz 값 유지 (다공질 포화) 또는 약간 낮춤.
 *   그래서 숫자에 "가구는 저역 (≤ 125 Hz) 을 거의 먹지 않는다" 가 그대로 드러난다 — 저음 봉우리·패임 (룸 모드) 은
 *   가구로 거의 줄지 않는다.
 * 한계: 위치·가림·산란은 보지 않는다 (흡음 면적만). 거울상 반사는 가구가 가리는 효과 없이 계산한다 (images.ts).
 */
import type { RoomFurniture, RoomFurnitureId } from '../scene/types'
import { interpBands } from './materials'

/** item → 한 개의 옥타브 밴드 흡음 면적 [m²] (OCTAVE_BANDS 순서) */
export const FURNITURE_ABSORPTION: Readonly<Record<RoomFurnitureId, readonly number[]>> = {
  sofa: [0.1, 0.3, 0.8, 1.3, 1.6, 1.7, 1.7, 1.6],
  armchair: [0.04, 0.12, 0.3, 0.5, 0.65, 0.7, 0.7, 0.65],
  bed: [0.1, 0.3, 0.9, 1.8, 2.2, 2.3, 2.3, 2.2],
  bookshelf: [0.03, 0.08, 0.15, 0.25, 0.3, 0.3, 0.3, 0.3],
  rug: [0.01, 0.03, 0.15, 0.5, 1.3, 2.1, 2.6, 2.8],
  person: [0.05, 0.23, 0.33, 0.39, 0.43, 0.46, 0.46, 0.46],
}

/** 화면·검증 순서 */
export const FURNITURE_IDS: readonly RoomFurnitureId[] = ['sofa', 'armchair', 'bed', 'bookshelf', 'rug', 'person']

/** 항목당 개수 상한 (UI·persist) */
export const FURNITURE_MAX_COUNT = 50

/** 한 개의 흡음 면적 A_item(f) [m²] (로그 주파수 보간, 표 밖은 끝 값) */
export function furnitureAbsorptionAt(item: RoomFurnitureId, f: number): number {
  return interpBands(FURNITURE_ABSORPTION[item], f)
}

/** 가구 전체 흡음 면적 Σ count·A_item(f) [m²] (없으면 0) */
export function furnitureArea(furniture: readonly RoomFurniture[] | undefined, f: number): number {
  let A = 0
  for (const x of furniture ?? []) A += x.count * furnitureAbsorptionAt(x.item, f)
  return A
}
