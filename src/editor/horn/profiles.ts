/**
 * 혼 형상 이름과 한 줄 쉬운 설명 (WCAG 3.1.5) + 프리셋 찾기. 설명은 정보만 — 어느 것이 "좋다" 고 고르지 않는다.
 */
import { DRIVER_HORN_PRESETS, HORN_PASSAGE_PRESETS } from '../../scene/hornPresets'
import type { DriverHorn, HornProfile, HornSpec } from '../../scene/types'

export interface HornProfileText {
  /** 고르기 목록 이름 */
  readonly label: string
  /** 한 줄 쉬운 설명 (60자 이하, 존댓말 평서문) */
  readonly plain: string
}

export const HORN_PROFILE_TEXT: Readonly<Record<HornProfile, HornProfileText>> = {
  conical: { label: '원뿔', plain: '벽이 곧게 벌어지는 깔때기입니다. 만들기 가장 쉽습니다.' },
  exponential: { label: '지수', plain: '목에서 천천히, 입 쪽에서 빠르게 벌어집니다. 낮은 소리를 잘 모읍니다.' },
  hyperbolic: { label: '쌍곡-지수', plain: '지수 혼보다 목이 더 오래 좁습니다. T 로 벌어지는 모양을 고릅니다.' },
  tractrix: { label: '트랙트릭스', plain: '입 끝 벽이 바깥으로 말려 앞을 봅니다. 입 끝 반사가 적습니다.' },
  oblateSpheroidal: { label: '납작 회전타원 (웨이브가이드)', plain: '목에서 매끈하게 시작하는 얕은 깔때기입니다. 돔 트위터에 씁니다.' },
  constantDirectivity: { label: '정지향성', plain: '입 쪽 벽이 곧아서 퍼지는 각이 넓은 대역에서 거의 같습니다.' },
  spherical: { label: '구면파', plain: '큰 둥근 입이 바깥으로 말린 혼입니다. 상자 밖으로 크게 튀어나옵니다.' },
}

/** 덮는 각 값을 쓰는 형상 (types.ts: constantDirectivity·conical·oblateSpheroidal) */
export const USES_COVERAGE: readonly HornProfile[] = ['constantDirectivity', 'conical', 'oblateSpheroidal']

const sameSpec = (a: HornSpec, b: HornSpec) =>
  a.profile === b.profile &&
  a.throatDiameter === b.throatDiameter &&
  a.mouthWidth === b.mouthWidth &&
  a.mouthHeight === b.mouthHeight &&
  a.length === b.length &&
  (a.hyperbolicT ?? null) === (b.hyperbolicT ?? null) &&
  (a.coverage?.[0] ?? null) === (b.coverage?.[0] ?? null) &&
  (a.coverage?.[1] ?? null) === (b.coverage?.[1] ?? null) &&
  (a.folded ?? false) === (b.folded ?? false)

/** 지금 값과 똑같은 드라이버 혼 프리셋 id (고쳤으면 null) */
export function matchDriverHornPreset(h: DriverHorn): string | null {
  return DRIVER_HORN_PRESETS.find((p) => p.horn.protrusion === h.protrusion && sameSpec(p.horn.spec, h.spec))?.id ?? null
}

/** 지금 값과 똑같은 혼 통로 프리셋 id (고쳤으면 null) */
export function matchPassagePreset(s: HornSpec): string | null {
  return HORN_PASSAGE_PRESETS.find((p) => sameSpec(p.spec, s))?.id ?? null
}
