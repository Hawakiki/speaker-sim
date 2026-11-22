/**
 * 장면 혼 (HornSpec·DriverHorn·HornConnector) ↔ sim/horn·directivity 연결 보조.
 *   - 덮는 각 기본값, 혼 빔·입 개구 (지향성)
 *   - 드라이버 앞 혼의 상자 안 깊이·몸통 부피 (geometry 가 씀)
 * 장면 타입과 sim 타입이 같은 모양인지 컴파일 때 확인한다 (HornSpec → HornShape 를 그대로 넘김).
 */
import type { Air } from '../sim/air'
import {
  hornPathLength,
  hornSectionSize,
  hornVolume,
  type CompressionShape,
  type HornProfileId,
  type HornSectionProfileId,
  type HornShape,
} from '../sim/horn'
import { makeHornBeam, type Aperture, type HornBeam } from './directivity'
import type { CompressionSection, DriverHorn, HornProfile, HornSectionProfile, HornSpec, Vec3 } from './types'

// 장면 형상 id 와 sim id 가 같은 집합인지, HornSpec 이 HornShape 로 넘어가는지 컴파일 때 확인
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const PROFILE_IDS_MATCH: Same<HornProfile, HornProfileId> = true
const SECTION_IDS_MATCH: Same<HornSectionProfile, HornSectionProfileId> = true
const SPEC_IS_SHAPE: HornSpec extends HornShape ? true : never = true
const COMPRESSION_IS_SHAPE: CompressionSection extends CompressionShape ? true : never = true
void [PROFILE_IDS_MATCH, SECTION_IDS_MATCH, SPEC_IS_SHAPE, COMPRESSION_IS_SHAPE]

/** 덮는 각 기본값 하한·상한 [°] (아주 좁거나 반구 넘게는 이 빔 모델이 의미 없음) */
export const COVERAGE_LIMITS_DEG = [20, 180] as const

/**
 * 설계 덮는 각 [°] (가로, 세로). spec.coverage 가 있으면 그것, 없으면 형상·입·길이에서:
 *   θ = 2·atan((W/2 − r_t)/L)   — 목과 입을 곧은 벽으로 이은 평균 벽 각 (원뿔 혼의 덮는 각 ≈ 벽 사이 각).
 * 지수·트랙트릭스처럼 입 쪽이 휘어 나가는 혼은 실제 고역 빔이 이보다 좁고 주파수에 따라 변한다 (모델 밖,
 * 목 지향 상한이 고역 좁아짐을 일부 흉내).
 */
export function hornCoverageDeg(spec: HornSpec): readonly [number, number] {
  if (spec.coverage) return spec.coverage
  const L = hornPathLength(spec)
  const rt = spec.throatDiameter / 2
  const clamp = (x: number) => Math.min(COVERAGE_LIMITS_DEG[1], Math.max(COVERAGE_LIMITS_DEG[0], x))
  const ang = (W: number) => clamp(((2 * Math.atan(Math.max(0, W / 2 - rt) / L)) * 180) / Math.PI)
  return [ang(spec.mouthWidth), ang(spec.mouthHeight)]
}

/**
 * 혼 빔 (directivity.makeHornBeam). 접은 혼은 null — 접힘 모서리를 지나면 벽이 빔을 만들지 못하고
 * (저음 혼은 어차피 입이 파장보다 작은 대역) 입 피스톤 지향성만 남긴다.
 */
export function hornBeam(spec: HornSpec, air: Air): HornBeam | null {
  if (spec.folded) return null
  return makeHornBeam(hornCoverageDeg(spec), [spec.mouthWidth, spec.mouthHeight], spec.throatDiameter, air)
}

/** 입 개구 (둥근 입 = 원, 아니면 사각 — 장착면 u = 가로, v = 세로) + 혼 빔 */
export function hornMouthAperture(spec: HornSpec, u: Vec3, v: Vec3, air: Air): Aperture {
  const beam = hornBeam(spec, air)
  const horn = beam ? { horn: beam } : {}
  return spec.mouthWidth === spec.mouthHeight
    ? { kind: 'circle', radius: spec.mouthWidth / 2, ...horn }
    : { kind: 'rect', width: spec.mouthWidth, height: spec.mouthHeight, u, v, ...horn }
}

/** 드라이버 앞 혼에서 장착면 안쪽 (상자 쪽) 에 든 혼 길이 [m] = length − protrusion (0 이상) */
export function hornInsideLength(h: DriverHorn): number {
  return Math.max(0, hornPathLength(h.spec) - h.protrusion)
}

/**
 * 장착면 평면에서의 혼 단면 반폭 [m] (가로, 세로) — 배플 구멍 크기.
 * 입이 장착면에 있으면 (protrusion 0) 입 크기, 일부 돌출이면 장착면 자리 단면 (hornSectionSize), 전부 돌출이면 목.
 */
export function hornHoleHalfSpan(h: DriverHorn): readonly [number, number] {
  const L = hornPathLength(h.spec)
  const x = Math.min(L, Math.max(0, L - h.protrusion))
  if (x >= L) return [h.spec.mouthWidth / 2, h.spec.mouthHeight / 2]
  const [w, hh] = hornSectionSize(h.spec, x)
  return [w / 2, hh / 2]
}

/**
 * 상자 안에 든 혼 몸통 부피 [m³]: 장착면 벽 두께를 지난 뒤의 ∫S dx (목 쪽 x ∈ [0, length − protrusion − wall]).
 * 벽 안 구간은 벽 재료 자리라 공기 부피에서 빼지 않는다 (포트와 같은 규약).
 */
export function driverHornBodyVolume(h: DriverHorn, wall: number): number {
  const xIn = hornInsideLength(h) - wall
  return xIn > 0 ? hornVolume(h.spec, 0, xIn) : 0
}

/** 혼 통로 몸통 부피 [m³]: 벽 (또는 칸막이) 두께를 지난 뒤의 ∫S dx. 접은 혼도 같다 (경로 길이는 자유) */
export function passageBodyVolume(spec: HornSpec, wall: number): number {
  const xIn = hornPathLength(spec) - wall
  return xIn > 0 ? hornVolume(spec, 0, xIn) : 0
}
