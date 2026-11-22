/**
 * 구간 혼 편집 (순수 함수, HornSpec → HornSpec). 모든 결과는 normalizeSections 를 거쳐 일관성 규칙을 지킨다:
 *   length = Σ 구간 length, 입 (mouthWidth·mouthHeight) = 마지막 구간 끝, 첫 구간 시작 = 목 (startWidth/Height 없음),
 *   곧은 관 구간은 시작 = 끝 (턱 표시로 startWidth 를 남기면 끝 크기와 같게).
 */
import type { HornProfile, HornSection, HornSectionProfile, HornSpec } from '../../scene/types'
import { MAX_SECTIONS } from './section'

type Mut<T> = { -readonly [K in keyof T]: T[K] }

/** 길이 합을 부동소수 꼬리 없이 (0.1 + 0.2 같은) */
const tidy = (x: number) => Number(x.toPrecision(12))

/** 구간 하나 정리: 곧은 관 시작 = 끝, 시작 세로만 있으면 가로로 채움 */
function cleanSection(s: HornSection, first: boolean): HornSection {
  const o: Mut<HornSection> = { ...s }
  if (first || o.startWidth === undefined) {
    delete o.startWidth
    delete o.startHeight
  } else if (o.profile === 'straight') {
    o.startWidth = o.endWidth
    o.startHeight = o.endHeight
  } else if (o.startHeight === undefined) o.startHeight = o.startWidth
  if (o.profile !== 'hyperbolic') delete o.hyperbolicT
  return o
}

/** top-level 값을 구간에 맞춘다 (구간이 없으면 그대로) */
export function normalizeSections(spec: HornSpec): HornSpec {
  const secs = spec.sections
  if (!secs || secs.length === 0) {
    if (!secs) return spec
    const o: Mut<HornSpec> = { ...spec }
    delete o.sections
    return o
  }
  const sections = secs.map((s, i) => cleanSection(s, i === 0))
  const last = sections[sections.length - 1]
  return {
    ...spec,
    sections,
    length: tidy(sections.reduce((a, s) => a + s.length, 0)),
    mouthWidth: last.endWidth,
    mouthHeight: last.endHeight,
  }
}

/** 단순 형상 → 가까운 구간 모양 (구간에는 4가지뿐) */
const SECTION_OF: Readonly<Record<HornProfile, HornSectionProfile>> = {
  conical: 'conical',
  exponential: 'exponential',
  hyperbolic: 'hyperbolic',
  tractrix: 'exponential',
  spherical: 'exponential',
  oblateSpheroidal: 'conical',
  constantDirectivity: 'conical',
}

/** 단순 혼 → 구간 1개 혼 (같은 목·입·길이. 트랙트릭스·구면파는 지수, 웨이브가이드·정지향성은 원뿔로) */
export function toSections(spec: HornSpec): HornSpec {
  if (spec.sections && spec.sections.length > 0) return spec
  const p = SECTION_OF[spec.profile]
  const sec: HornSection = {
    profile: p,
    length: spec.length,
    endWidth: spec.mouthWidth,
    endHeight: spec.mouthHeight,
    ...(p === 'hyperbolic' && spec.hyperbolicT !== undefined ? { hyperbolicT: spec.hyperbolicT } : {}),
  }
  return normalizeSections({ ...spec, sections: [sec] })
}

/** 구간 없애기: 지금 목·입·길이를 단순 형상으로 (profile 은 대표 형상 그대로) */
export function toSimple(spec: HornSpec): HornSpec {
  if (!spec.sections) return spec
  const o: Mut<HornSpec> = { ...spec }
  delete o.sections
  return o
}

function requireSections(spec: HornSpec): readonly HornSection[] {
  if (!spec.sections || spec.sections.length === 0) throw new Error('구간 혼이 아닙니다. 먼저 구간 혼으로 바꾸세요')
  return spec.sections
}

const inRange = (secs: readonly HornSection[], i: number) => {
  if (!(Number.isInteger(i) && i >= 0 && i < secs.length)) throw new Error(`구간 ${i + 1} 이 없습니다`)
}

/**
 * 구간 추가: index 뒤 (없으면 맨 끝) 에 곧은 관 하나. 크기 = 그 자리 끝 크기, 길이 = 50 mm.
 * 새 구간이 끝에 붙으면 입은 그대로 (곧은 관이라 끝 = 앞 끝).
 */
export function addSection(spec: HornSpec, index?: number): HornSpec {
  const secs = requireSections(spec)
  if (secs.length >= MAX_SECTIONS) throw new Error(`구간은 ${MAX_SECTIONS}개까지입니다`)
  const at = index === undefined ? secs.length - 1 : index
  inRange(secs, at)
  const ref = secs[at]
  const sec: HornSection = { profile: 'straight', length: NEW_SECTION_LENGTH, endWidth: ref.endWidth, endHeight: ref.endHeight }
  return normalizeSections({ ...spec, sections: [...secs.slice(0, at + 1), sec, ...secs.slice(at + 1)] })
}

/** 새 구간 길이 [m] */
export const NEW_SECTION_LENGTH = 0.05

/** 구간 삭제 (마지막 하나는 못 지움 — "구간 없애기" 를 쓴다) */
export function removeSection(spec: HornSpec, i: number): HornSpec {
  const secs = requireSections(spec)
  inRange(secs, i)
  if (secs.length === 1) throw new Error('구간이 하나뿐입니다. 단순 혼으로 돌리려면 "구간 없애기" 를 쓰세요')
  return normalizeSections({ ...spec, sections: secs.filter((_, k) => k !== i) })
}

/** 구간 순서 바꾸기 (dir = −1 앞으로, +1 뒤로) */
export function moveSection(spec: HornSpec, i: number, dir: -1 | 1): HornSpec {
  const secs = requireSections(spec)
  inRange(secs, i)
  const j = i + dir
  if (j < 0 || j >= secs.length) return spec
  const next = [...secs]
  ;[next[i], next[j]] = [next[j], next[i]]
  return normalizeSections({ ...spec, sections: next })
}

/** 구간 값 패치. startWidth = null 이면 "앞 구간 끝에서 시작" (턱 없음) */
export interface SectionPatch {
  readonly profile?: HornSectionProfile
  readonly length?: number
  readonly endWidth?: number
  readonly endHeight?: number
  readonly startWidth?: number | null
  readonly startHeight?: number
  readonly hyperbolicT?: number
}

export function updateSection(spec: HornSpec, i: number, p: SectionPatch): HornSpec {
  const secs = requireSections(spec)
  inRange(secs, i)
  const s: Mut<HornSection> = { ...secs[i] }
  if (p.profile !== undefined) s.profile = p.profile
  if (p.length !== undefined) s.length = p.length
  if (p.endWidth !== undefined) s.endWidth = p.endWidth
  if (p.endHeight !== undefined) s.endHeight = p.endHeight
  if (p.startWidth === null) {
    delete s.startWidth
    delete s.startHeight
  } else if (p.startWidth !== undefined) s.startWidth = p.startWidth
  if (p.startHeight !== undefined) s.startHeight = p.startHeight
  if (p.hyperbolicT !== undefined) s.hyperbolicT = p.hyperbolicT
  // 곧은 관 크기를 시작 쪽으로 고쳤으면 끝도 같이 (시작 = 끝)
  if (s.profile === 'straight' && p.startWidth != null && p.endWidth === undefined) s.endWidth = p.startWidth
  if (s.profile === 'straight' && p.startHeight !== undefined && p.endHeight === undefined) s.endHeight = p.startHeight
  return normalizeSections({ ...spec, sections: secs.map((x, k) => (k === i ? s : x)) })
}
