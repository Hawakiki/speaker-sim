/**
 * 리본·AMT 유닛 (DriverModel.geometry.ribbon) 의 화면 치수. 부품 로컬 x = u (가로), y = v (세로).
 *   앞판: 개구 w × h 에 같은 여백 m 을 둘러 프레임 원 (frameDiameter) 에 내접하는 사각형
 *     (w + 2m)² + (h + 2m)² = D² → m = (−(w + h) + √((w + h)² − 2(w² + h² − D²)))/4
 *     → 장착면 차지 영역 (geometry.footprint 의 프레임 원) 안에 앞판이 들어간다.
 *   몸통 (자석 막대·뒤 캔): 앞판보다 사방 BODY_INSET 작은 사각형 — 장착면 구멍 (plates.ts) 도 이 크기.
 */
import type { DriverModel } from '../../scene/types'

/** 몸통이 앞판보다 사방으로 작은 폭 [m] (앞판 테두리가 구멍을 덮음) */
export const BODY_INSET = 0.006

export interface RibbonShape {
  /** 개구 (진동판이 보이는 창) 반폭 [m] */
  readonly aperture: readonly [number, number]
  /** 앞판 반폭 [m] */
  readonly plate: readonly [number, number]
  /** 몸통 = 장착면 구멍 반폭 [m] */
  readonly body: readonly [number, number]
}

/** 리본 모델이면 화면 치수, 아니면 null */
export function ribbonShape(m: DriverModel): RibbonShape | null {
  const r = m.geometry.ribbon
  if (!r) return null
  const { width: w, height: h } = r
  const D = m.geometry.frameDiameter
  const s = w + h
  const disc = s * s - 2 * (w * w + h * h - D * D)
  // 개구가 프레임보다 크면 (persist 가 막음) 여백 0
  const margin = disc > 0 ? Math.max(0, (-s + Math.sqrt(disc)) / 4) : 0
  const pu = w / 2 + margin
  const pv = h / 2 + margin
  const inset = Math.min(BODY_INSET, margin)
  return { aperture: [w / 2, h / 2], plate: [pu, pv], body: [Math.max(w / 2, pu - inset), Math.max(h / 2, pv - inset)] }
}
