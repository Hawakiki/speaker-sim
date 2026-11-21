/**
 * 방 면 재질의 옥타브 밴드 흡음률 α (랜덤 입사, Sabine 흡음률).
 *
 * 출처 (대표값을 골라 반올림 — 실제 제품·시공에 따라 ±50 % 도 흔하다)
 *   - F. A. Everest & K. C. Pohlmann, *Master Handbook of Acoustics* (5th ed.), 부록 표
 *     "Absorption coefficients of general building materials and furnishings" (125 Hz – 4 kHz)
 *   - H. Kuttruff, *Room Acoustics* (5th ed.), Table 6.x (흡음재·커튼·바닥재)
 *   - 63 Hz·8 kHz 는 표에 거의 없어서 125 Hz·4 kHz 값과 재질 거동 (판 진동은 저역 증가, 다공질은 저역 감소)
 *     으로 외삽한 값이다.
 * 재질별 고른 줄
 *   concrete: "plaster on brick/concrete, smooth" + 벽지 (약간 높임)
 *   gypsum: "gypsum board ½ in. on studs" (공기층 판 진동 → 저역 흡음)
 *   woodFloor: "wood parquet on concrete" (콘크리트 위 마루 — 한국 아파트 강마루와 비슷)
 *   carpet: "heavy carpet on concrete", glass: "ordinary window glass"
 *   curtain: "heavy velour, draped to half area", absorber: 50 mm 유리섬유 판 (벽에 붙임), bassTrap: 200 mm 다공질
 * α 는 0.99 로 자른다 (반사 계수 √(1−α) > 0 유지, Sabine α > 1 측정값은 면적 효과).
 */
import type { RoomSurfaceMaterialId } from '../scene/types'

/** 옥타브 밴드 중심 주파수 [Hz] */
export const OCTAVE_BANDS = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const

/** 재질 → 옥타브 밴드 α (OCTAVE_BANDS 순서) */
export const ABSORPTION: Readonly<Record<RoomSurfaceMaterialId, readonly number[]>> = {
  concrete: [0.01, 0.02, 0.02, 0.03, 0.04, 0.05, 0.05, 0.06],
  gypsum: [0.28, 0.29, 0.1, 0.05, 0.04, 0.07, 0.09, 0.09],
  woodFloor: [0.04, 0.04, 0.04, 0.07, 0.06, 0.06, 0.07, 0.07],
  carpet: [0.02, 0.02, 0.06, 0.14, 0.37, 0.6, 0.65, 0.65],
  glass: [0.3, 0.35, 0.25, 0.18, 0.12, 0.07, 0.04, 0.03],
  curtain: [0.07, 0.14, 0.35, 0.55, 0.72, 0.7, 0.65, 0.6],
  absorber: [0.05, 0.2, 0.65, 0.95, 0.99, 0.99, 0.99, 0.95],
  bassTrap: [0.4, 0.85, 0.99, 0.99, 0.99, 0.99, 0.99, 0.95],
}

export const ROOM_MATERIAL_IDS = Object.keys(ABSORPTION) as RoomSurfaceMaterialId[]

/**
 * 밴드 표 → 주파수 f 의 값: log f 에 대해 선형 보간, 표 밖은 끝 값 유지.
 * (흡음률 표는 옥타브 대표값이라 그 사이를 로그 주파수로 잇는 것이 관례.)
 */
export function interpBands(values: readonly number[], f: number): number {
  const b = OCTAVE_BANDS
  if (!(f > b[0])) return values[0]
  const last = b.length - 1
  if (f >= b[last]) return values[last]
  let i = 0
  while (f >= b[i + 1]) i++
  const t = Math.log(f / b[i]) / Math.log(b[i + 1] / b[i])
  return values[i] * (1 - t) + values[i + 1] * t
}

/** 재질 흡음률 α(f) (로그 주파수 보간) */
export function absorptionAt(material: RoomSurfaceMaterialId, f: number): number {
  return interpBands(ABSORPTION[material], f)
}

/**
 * 반사 계수 크기 |R| = √(1 − α).
 * 한계: α 는 랜덤 입사 평균이라 각도 의존 (스침 입사에서 |R| → 1) 과 반사 위상은 무시한다 (R 은 양의 실수).
 */
export function reflectionMagnitude(alpha: number): number {
  return Math.sqrt(Math.max(0, 1 - alpha))
}
