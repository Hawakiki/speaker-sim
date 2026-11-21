/**
 * 고역: 거울상 반사 (Allen & Berkley 1979 의 직육면체 거울상 격자, 낮은 차수만).
 *
 * 거울상 청취점 = 거울상 음원 (등가):
 *   벽 반사 M (거울 반사의 합성) 은 등거리 변환이다. 거울상 음원 M(s) 에서 실제 청취점 L 로 가는 소리는
 *   음원 s 에서 거울상 청취점 M⁻¹(L) 로 가는 소리와 거리·방향 (음원 좌표계 기준) 이 같다. 그래서
 *   sceneField(sol, M⁻¹(L)) 를 부르면 그 방사체의 지향성·배플 회절·그림자가 거울상 음원 쪽 방향으로 저절로 들어간다.
 *   (거울 반사는 오른손/왼손을 바꾸지만 원형 피스톤·직사각형 배플 경로 길이는 그대로라 결과가 같다.)
 *   직육면체에서는 M⁻¹ 도 같은 격자의 반사라 청취점의 거울상 격자를 쓰면 된다.
 * 반사 크기: 면마다 |R_i(f)| = √(1 − α_i(f)) 를 반사 횟수만큼 곱한다 (각도 무관, 위상 0 — materials.ts 한계).
 * 위상 기준: 직접음과 같은 dRef 를 넘겨 모든 반사가 같은 시간 기준 (e^{+jk·dRef}) 을 쓴다.
 */
import { sceneField, type FieldOptions, type SceneSolution } from '../scene/physics'
import type { FaceId, Vec3 } from '../scene/types'
import { imagePoints, ROOM_FACES, type ImagePoint, type RoomBox } from './geometry'

/** 면 반사 계수 크기 |R|(face, f) */
export type ReflectionFn = (face: FaceId, f: number) => number

/** 거울상 하나의 합산 기여 */
export interface ImageResult extends ImagePoint {
  /** 방사체들까지 최소 거리 [m] (반사 경로 길이) */
  readonly path: number
  /** 이 반사의 합산 복소 음압 [Pa RMS] (반사 계수 포함, 위상 기준 dRef) */
  readonly re: Float64Array
  readonly im: Float64Array
}

export interface ImageFieldResult {
  /** 방사체별 반사음 합 (sol.radiators 순서) */
  readonly radiators: readonly { readonly re: Float64Array; readonly im: Float64Array }[]
  /** 거울상별 합산 (차수 오름차순) */
  readonly images: readonly ImageResult[]
}

const minDist = (sol: SceneSolution, p: Vec3) =>
  Math.min(...sol.radiators.map((r) => Math.hypot(p[0] - r.position[0], p[1] - r.position[1], p[2] - r.position[2])))

/** 1 ~ maxOrder 차 거울상 반사음 (직접음 제외). keepImages = false 면 거울상별 배열을 만들지 않음 */
export function imageField(
  sol: SceneSolution,
  room: RoomBox,
  listener: Vec3,
  options: FieldOptions,
  dRef: number,
  maxOrder: number,
  reflection: ReflectionFn,
  keepImages = true,
): ImageFieldResult {
  const nf = sol.freqs.length
  const radiators = sol.radiators.map(() => ({ re: new Float64Array(nf), im: new Float64Array(nf) }))
  // 면별 |R(f)| 미리
  const R = ROOM_FACES.map((face) => Float64Array.from(sol.freqs, (f) => reflection(face, f)))
  const images: ImageResult[] = []
  for (const img of imagePoints(room, listener, maxOrder)) {
    const field = sceneField(sol, img.point, options, dRef)
    const gain = new Float64Array(nf).fill(1)
    img.hits.forEach((h, fi) => {
      if (h === 0) return
      const r = R[fi]
      for (let i = 0; i < nf; i++) gain[i] *= r[i] ** h
    })
    field.radiators.forEach((c, j) => {
      const out = radiators[j]
      for (let i = 0; i < nf; i++) {
        out.re[i] += gain[i] * c.re[i]
        out.im[i] += gain[i] * c.im[i]
      }
    })
    if (keepImages) {
      const re = new Float64Array(nf)
      const im = new Float64Array(nf)
      for (let i = 0; i < nf; i++) {
        re[i] = gain[i] * field.re[i]
        im[i] = gain[i] * field.im[i]
      }
      images.push({ ...img, path: minDist(sol, img.point), re, im })
    }
  }
  return { radiators, images }
}
