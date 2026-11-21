/**
 * 방 응답을 시간 영역 (듣기 IR, src/audio/roomImpulse.ts) 으로 옮길 때 쓰는 도우미.
 *   roomTransition: response.ts roomResponse 와 같은 이음 구간 (슈뢰더 주파수 중심 한 옥타브, 모드 개수 상한이면 내림).
 *     roomResponse 안의 계산을 그대로 옮긴 것 — 둘이 같은지는 테스트가 확인한다 (병합 때 roomResponse 가 이 함수를 쓰게 정리 가능).
 *   imageArrivals: 거울상 차수별 경로 길이 (가장 짧은·에너지 평균·가장 긴) — 초기 반사 격자 길이와 잔향 꼬리 시작 시각.
 */
import type { Vec3 } from '../scene/types'
import { imagePoints, roomSurface, roomVolume, type AbsorptionFn, type ExtraAbsorptionFn, type RoomBox } from './geometry'
import { modeCountEstimate } from './modes'
import { roomSchroeder } from './response'

export interface RoomTransition {
  /** 슈뢰더 주파수 f_S [Hz] (중역 Eyring T60) */
  readonly schroederHz: number
  /** 이음 아래 끝 f_a = f_b/2 [Hz] */
  readonly fromHz: number
  /** 이음 위 끝 f_b = f_S·√2 [Hz] (모드 상한에 걸리면 더 낮음) */
  readonly toHz: number
  /** 모드 합 상한 f_b × modeFactor [Hz] */
  readonly modeMaxFreq: number
  /** 모드 개수 상한 때문에 이음 구간을 내렸는지 */
  readonly limited: boolean
}

/** roomResponse 와 같은 이음 구간. maxModes 기본 8000, modeFactor 기본 3 (RoomOptions 와 같음) */
export function roomTransition(
  size: Vec3,
  alpha: AbsorptionFn,
  c: number,
  extra?: ExtraAbsorptionFn,
  options: { readonly maxModes?: number; readonly modeFactor?: number } = {},
): RoomTransition {
  const fS = roomSchroeder(size, alpha, c, extra)
  const modeFactor = options.modeFactor ?? 3
  const maxModes = options.maxModes ?? 8000
  let fb = fS * Math.SQRT2
  let fMode = fb * modeFactor
  let limited = false
  if (modeCountEstimate(size, fMode, c) > maxModes) {
    let lo = 1
    let hi = fMode
    for (let k = 0; k < 60; k++) {
      const mid = Math.sqrt(lo * hi)
      if (modeCountEstimate(size, mid, c) > maxModes) hi = mid
      else lo = mid
    }
    fMode = lo
    fb = fMode / modeFactor
    limited = true
  }
  return { schroederHz: fS, fromHz: fb / 2, toHz: fb, modeMaxFreq: fMode, limited }
}

/** 한 차수의 거울상 경로 [m] (음원 = source) */
export interface OrderArrivals {
  readonly order: number
  readonly count: number
  readonly minPath: number
  /** 1/r² (구면 확산 에너지) 가중 평균 경로 */
  readonly meanPath: number
  readonly maxPath: number
}

/**
 * 청취점의 order 차 거울상 (정확히 그 차수만) 에서 source 까지 경로 통계. 반사는 등거리라 경로 = 거울상 음원 → 청취점 (images.ts).
 * 에너지 평균은 반사 계수를 빼고 구면 확산 1/r² 만 가중 — 시각 통계라 재질 차이 (같은 차수 안 몇 dB) 는 작은 몫.
 */
export function imageArrivals(room: RoomBox, listener: Vec3, source: Vec3, order: number): OrderArrivals {
  const pts = imagePoints(room, listener, order).filter((p) => p.order === order)
  let min = Infinity
  let max = 0
  let w = 0
  let wr = 0
  for (const p of pts) {
    const r = Math.hypot(p.point[0] - source[0], p.point[1] - source[1], p.point[2] - source[2])
    min = Math.min(min, r)
    max = Math.max(max, r)
    const e = 1 / Math.max(r * r, 1e-6)
    w += e
    wr += e * r
  }
  return { order, count: pts.length, minPath: min, meanPath: w > 0 ? wr / w : 0, maxPath: max }
}

/** 평균 자유 행로 ℓ = 4V/S [m] (Kuttruff, 확산 음장에서 반사 사이 평균 거리) */
export const meanFreePath = (size: Vec3): number => (4 * roomVolume(size)) / roomSurface(size)
