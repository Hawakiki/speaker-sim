/**
 * 청취 위치 ↔ (수평 거리, 좌우 각도, 높이). 원점 = 바닥 중앙, 0° = +z (앞), + 각도 = +x (오른쪽) 쪽.
 *   x = d·sin θ, z = d·cos θ, y = 높이   (d = 바닥면 위 원점까지 거리)
 */
import type { Vec3 } from '../scene/types'

export interface ListenerPolar {
  /** 수평 거리 [m] */
  readonly distance: number
  /** 좌우 각도 [°] (−180, 180] */
  readonly angleDeg: number
  /** 높이 [m] */
  readonly height: number
}

export function toPolar(p: Vec3): ListenerPolar {
  const distance = Math.hypot(p[0], p[2])
  const angleDeg = distance === 0 ? 0 : (Math.atan2(p[0], p[2]) * 180) / Math.PI
  return { distance, angleDeg, height: p[1] }
}

export function fromPolar(q: ListenerPolar): Vec3 {
  const t = (q.angleDeg * Math.PI) / 180
  return [Number((q.distance * Math.sin(t)).toFixed(9)), q.height, Number((q.distance * Math.cos(t)).toFixed(9))]
}
