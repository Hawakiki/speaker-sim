/**
 * 직육면체 방 기하: 면적·부피, 거울 반사, 거울상 격자, 구면 표본점.
 * 좌표: 월드 [m]. 방 안쪽 = origin ≤ p ≤ origin + size (types.ts RoomSpec).
 * 면 이름은 FaceId 와 같다: −x/+x 옆벽, −y 바닥, +y 천장, −z 스피커 뒷벽, +z 청취자 뒤 벽.
 */
import type { FaceId, RoomSpec, Vec3 } from '../scene/types'
import { airIntensityAttenuation } from './airAbsorption'
import { furnitureArea } from './furniture'
import { absorptionAt } from './materials'

/** 방 면 (축 순서: x, y, z / 각 축 − 다음 +) */
export const ROOM_FACES: readonly FaceId[] = ['-x', '+x', '-y', '+y', '-z', '+z']

/** 면 → (축 번호, 높은 쪽 벽인지) */
export function faceAxis(face: FaceId): { readonly axis: 0 | 1 | 2; readonly high: boolean } {
  const axis = face[1] === 'x' ? 0 : face[1] === 'y' ? 1 : 2
  return { axis, high: face[0] === '+' }
}

/** 면 흡음률 α(face, f) */
export type AbsorptionFn = (face: FaceId, f: number) => number

/** 방 치수만 (재질과 무관한 계산용) */
export interface RoomBox {
  /** 안쪽 치수 [m] */
  readonly size: Vec3
  /** 최소 모서리 [m] (월드) */
  readonly origin: Vec3
}

/** RoomSpec 의 면 재질 → α(face, f) */
export function roomAbsorption(room: RoomSpec): AbsorptionFn {
  return (face, f) => absorptionAt(room.surfaces[face], f)
}

/** 면에 붙지 않은 흡음 면적 A_x(f) [m²] (가구·사람 + 공기 4mV) */
export type ExtraAbsorptionFn = (f: number) => number

/**
 * RoomSpec 의 가구·사람 + 공기 흡음: A_x(f) = Σ count·A_item(f) + 4·m(f)·V  [m²].
 * 4mV: 세기 e^{−m·c·t} 감쇠를 Sabine 꼴 (에너지 감쇠율 cA/(4V)) 로 바꾼 등가 면적 (Kuttruff, *Room Acoustics* 잔향 장의 공기 흡음 항).
 */
export function roomExtraAbsorption(room: Pick<RoomSpec, 'size' | 'furniture'>): ExtraAbsorptionFn {
  const V = roomVolume(room.size)
  return (f) => furnitureArea(room.furniture, f) + 4 * airIntensityAttenuation(f) * V
}

/** 부피 V [m³] */
export const roomVolume = (size: Vec3): number => size[0] * size[1] * size[2]

/** 면 하나의 넓이 [m²] (그 축에 수직인 두 치수의 곱) */
export function faceArea(size: Vec3, face: FaceId): number {
  const { axis } = faceAxis(face)
  return axis === 0 ? size[1] * size[2] : axis === 1 ? size[0] * size[2] : size[0] * size[1]
}

/** 전체 겉넓이 S [m²] */
export const roomSurface = (size: Vec3): number => 2 * (size[0] * size[1] + size[1] * size[2] + size[0] * size[2])

/** 흡음 면적 A(f) = Σ α_i·S_i [m²] (Sabine) */
export function absorptionArea(size: Vec3, alpha: AbsorptionFn, f: number): number {
  let A = 0
  for (const face of ROOM_FACES) A += alpha(face, f) * faceArea(size, face)
  return A
}

/** 총 흡음 면적 A_total(f) = Σ α_i·S_i + A_x(f) [m²] (extra 없으면 면만) */
export const totalAbsorptionArea = (size: Vec3, alpha: AbsorptionFn, f: number, extra?: ExtraAbsorptionFn): number =>
  absorptionArea(size, alpha, f) + (extra ? extra(f) : 0)

/** 평균 흡음률 ᾱ(f) = A_total/S (extra 없으면 면적 가중 평균 흡음률) */
export const meanAbsorption = (size: Vec3, alpha: AbsorptionFn, f: number, extra?: ExtraAbsorptionFn): number =>
  totalAbsorptionArea(size, alpha, f, extra) / roomSurface(size)

/** 방 안쪽 (경계에서 margin 이상 떨어짐) 인지 */
export function insideRoom(room: RoomBox, p: Vec3, margin = 0): boolean {
  for (let a = 0; a < 3; a++) {
    const u = p[a] - room.origin[a]
    if (!(u >= margin && u <= room.size[a] - margin)) return false
  }
  return true
}

/** 점을 한 면 (무한 평면) 에 거울 반사 */
export function mirrorPoint(room: RoomBox, face: FaceId, p: Vec3): Vec3 {
  const { axis, high } = faceAxis(face)
  const wall = room.origin[axis] + (high ? room.size[axis] : 0)
  const q: [number, number, number] = [p[0], p[1], p[2]]
  q[axis] = 2 * wall - p[axis]
  return q
}

/** 거울상 점 하나: 위치와 면별 반사 횟수 (ROOM_FACES 순서) */
export interface ImagePoint {
  readonly point: Vec3
  /** 반사 차수 = Σ hits */
  readonly order: number
  /** 면별 반사 횟수 (ROOM_FACES 순서: −x, +x, −y, +y, −z, +z) */
  readonly hits: readonly [number, number, number, number, number, number]
}

/**
 * 1차원 거울상: 정수 m 에 대해 x_m = m·L + (m 짝수 ? u : L − u)  (u = 방 안 좌표, 0 ≤ u ≤ L).
 *   m = 0 원래 점, ±1 높은/낮은 벽 1번, ±2 두 벽 한 번씩, … 차수 = |m|.
 *   m > 0: 높은 벽 ⌈m/2⌉ 번, 낮은 벽 ⌊m/2⌋ 번 (m < 0 은 반대).
 */
function image1d(u: number, L: number, m: number): { x: number; low: number; high: number } {
  const x = m * L + (m % 2 === 0 ? u : L - u)
  const a = Math.abs(m)
  const more = Math.ceil(a / 2)
  const less = Math.floor(a / 2)
  return m >= 0 ? { x, low: less, high: more } : { x, low: more, high: less }
}

/**
 * 점 p 의 거울상 격자 (차수 1 ~ maxOrder, 직육면체라 모든 거울상이 유효). 개수: 차수 k 마다 4k² + 2.
 * 반사는 등거리 변환이라 "음원 → 거울상 청취점" 거리·방향 = "거울상 음원 → 청취점" (images.ts 머리 주석).
 */
export function imagePoints(room: RoomBox, p: Vec3, maxOrder: number): ImagePoint[] {
  const out: ImagePoint[] = []
  const u = [0, 1, 2].map((a) => p[a] - room.origin[a])
  for (let mx = -maxOrder; mx <= maxOrder; mx++)
    for (let my = -maxOrder; my <= maxOrder; my++)
      for (let mz = -maxOrder; mz <= maxOrder; mz++) {
        const order = Math.abs(mx) + Math.abs(my) + Math.abs(mz)
        if (order === 0 || order > maxOrder) continue
        const ix = image1d(u[0], room.size[0], mx)
        const iy = image1d(u[1], room.size[1], my)
        const iz = image1d(u[2], room.size[2], mz)
        out.push({
          point: [room.origin[0] + ix.x, room.origin[1] + iy.x, room.origin[2] + iz.x],
          order,
          hits: [ix.low, ix.high, iy.low, iy.high, iz.low, iz.high],
        })
      }
  return out.sort((a, b) => a.order - b.order)
}

/**
 * 단위 구면 위 거의 고른 n 점 (Fibonacci 격자, 황금각 나선). 각 점이 4π/n 의 입체각을 대표한다.
 * 상수 함수 적분은 정확하고, 매끄러운 함수의 적분 오차는 O(1/n) 보다 빨리 준다.
 */
export function fibonacciSphere(n: number): Vec3[] {
  const out: Vec3[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(1 - y * y)
    const t = golden * i
    out.push([r * Math.cos(t), y, r * Math.sin(t)])
  }
  return out
}
