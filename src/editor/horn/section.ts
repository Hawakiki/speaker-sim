/**
 * 혼 단면 모양 (화면용) — 크기는 물리 단면 (src/sim/horn.hornSectionSize) 그대로라 그린 혼 = 계산한 혼.
 *   x = 목에서 잰 축 거리 [m] (0 … spec.length), 반환 = 그 자리 단면의 가로 (u) · 세로 (v) 크기 [m]
 *   (둥근 단면은 지름, 사각은 변. 둥근 목 → 사각 입은 sim 이 등가 치수에 원 ↔ 사각 계수를 보간).
 * 화면에서만 쓰는 것: 원 → 사각 그리기 섞음 (squareBlend) 과 그 섞음으로 잰 넓이·부피 (hornArea·hornVolume, 표시용).
 */
import { DEFAULT_HYPERBOLIC_T, hornSectionSize } from '../../sim/horn'
import type { HornProfile, HornSection, HornSectionProfile, HornSpec } from '../../scene/types'

export { DEFAULT_HYPERBOLIC_T }

/** 구간 하나의 시작·끝 크기와 축 위 범위 [m] */
export interface SectionSpan {
  readonly section: HornSection
  /** 목에서 잰 구간 시작·끝 x */
  readonly x0: number
  readonly x1: number
  readonly start: readonly [number, number]
  readonly end: readonly [number, number]
}

/** 구간들을 축 위에 펼침: 시작 크기 = startWidth/Height ?? 앞 구간 끝 (첫 구간 = 목 원). 곧은 관은 시작 = 끝 */
export function sectionSpans(spec: HornSpec): SectionSpan[] {
  const out: SectionSpan[] = []
  let x = 0
  let prev: readonly [number, number] = [spec.throatDiameter, spec.throatDiameter]
  ;(spec.sections ?? []).forEach((sec, i) => {
    const end: [number, number] = [sec.endWidth, sec.endHeight]
    const start: readonly [number, number] =
      sec.profile === 'straight' ? end : i > 0 && sec.startWidth !== undefined ? [sec.startWidth, sec.startHeight ?? sec.startWidth] : prev
    out.push({ section: sec, x0: x, x1: x + sec.length, start, end })
    x += sec.length
    prev = end
  })
  return out
}

/** 혼 단면 [가로, 세로] [m] at 목에서 x [m] = 물리 단면 (구간 경계에서는 뒤 = 입 쪽 구간 값) */
export function hornSection(spec: HornSpec, x: number): [number, number] {
  const [w, h] = hornSectionSize(spec, x)
  return [w, h]
}

/** 그리기용 단면 표본 (목 → 입). 구간 경계에서 크기가 갑자기 바뀌면 같은 x 에 두 점 (평평한 고리 면) */
export interface HornStation {
  readonly x: number
  readonly w: number
  readonly h: number
}

/** 단면 표본 n 칸 (구간 혼은 구간마다 칸을 나눠 경계를 꼭 지난다) */
export function hornStations(spec: HornSpec, n = 32): HornStation[] {
  if (!spec.sections || spec.sections.length === 0) {
    return Array.from({ length: n + 1 }, (_, i) => {
      const x = (spec.length * i) / n
      const [w, h] = hornSection(spec, x)
      return { x, w, h }
    })
  }
  const spans = sectionSpans(spec)
  const out: HornStation[] = []
  const per = Math.max(2, Math.ceil(n / spans.length))
  for (const sp of spans) {
    const m = sp.section.profile === 'straight' || sp.section.profile === 'conical' ? 1 : per
    for (let i = 0; i <= m; i++) {
      const x = sp.x0 + (sp.x1 - sp.x0) * (i / m)
      // 구간 끝 = 그 구간 끝 크기 (물리 단면도 끝에서 정확히 이 값 — 같은 x 의 다음 구간 값은 계단 뒤쪽)
      const [w, h] = i < m ? hornSection(spec, x) : sp.end
      const last = out[out.length - 1]
      // 앞 구간 끝과 같은 점이면 하나만 (계단이 아닌 이음)
      if (i === 0 && last && Math.abs(last.x - x) < 1e-12 && Math.abs(last.w - w) < 1e-12 && Math.abs(last.h - h) < 1e-12) continue
      out.push({ x, w, h })
    }
  }
  return out
}

/** 입이 둥근가 (가로 = 세로) */
export const isRoundMouth = (spec: HornSpec) => spec.mouthWidth === spec.mouthHeight

// ---------------------------------------------------------------------------
// 검증 (persist·ops 공용)
// ---------------------------------------------------------------------------

export const HORN_PROFILES: readonly HornProfile[] = [
  'conical',
  'exponential',
  'hyperbolic',
  'tractrix',
  'oblateSpheroidal',
  'constantDirectivity',
  'spherical',
]

/** 덮는 각 범위 [°] */
export const COVERAGE_RANGE = [10, 180] as const

/** 혼 값 문제 (없으면 []). 지름·길이 > 0, 입 ≥ 목, hyperbolicT 0–1, 덮는 각 10–180° */
export function hornSpecIssues(spec: HornSpec): string[] {
  const out: string[] = []
  const pos = (x: number) => Number.isFinite(x) && x > 0
  if (!HORN_PROFILES.includes(spec.profile)) out.push('혼 형상을 알 수 없습니다')
  if (!pos(spec.throatDiameter)) out.push('혼 목 지름은 0 보다 커야 합니다')
  if (!pos(spec.mouthWidth) || !pos(spec.mouthHeight)) out.push('혼 입 크기는 0 보다 커야 합니다')
  if (!pos(spec.length)) out.push('혼 길이는 0 보다 커야 합니다')
  if (spec.mouthWidth < spec.throatDiameter || spec.mouthHeight < spec.throatDiameter)
    out.push('혼 입은 목보다 작을 수 없습니다')
  const T = spec.hyperbolicT
  if (T !== undefined && !(T >= 0 && T <= 1)) out.push('쌍곡 혼 T 는 0~1 입니다')
  if (spec.coverage && !spec.coverage.every((a) => a >= COVERAGE_RANGE[0] && a <= COVERAGE_RANGE[1]))
    out.push(`덮는 각은 ${COVERAGE_RANGE[0]}~${COVERAGE_RANGE[1]}° 입니다`)
  if (spec.sections) out.push(...sectionIssues(spec))
  return out
}

/** 구간 최대 개수 */
export const MAX_SECTIONS = 32
export const SECTION_PROFILES: readonly HornSectionProfile[] = ['straight', 'conical', 'exponential', 'hyperbolic']

/** 구간 값 문제 + 일관성 (length = Σ 구간, 입 = 마지막 끝, 곧은 관 시작 = 끝) */
function sectionIssues(spec: HornSpec): string[] {
  const secs = spec.sections ?? []
  const out: string[] = []
  const pos = (x: number) => Number.isFinite(x) && x > 0
  if (secs.length === 0 || secs.length > MAX_SECTIONS) out.push(`혼 구간은 1~${MAX_SECTIONS}개여야 합니다`)
  secs.forEach((s, i) => {
    const n = `구간 ${i + 1}`
    if (!SECTION_PROFILES.includes(s.profile)) out.push(`${n}: 모양을 알 수 없습니다`)
    if (!pos(s.length)) out.push(`${n}: 길이는 0 보다 커야 합니다`)
    if (!pos(s.endWidth) || !pos(s.endHeight)) out.push(`${n}: 끝 크기는 0 보다 커야 합니다`)
    if ((s.startWidth !== undefined && !pos(s.startWidth)) || (s.startHeight !== undefined && !pos(s.startHeight)))
      out.push(`${n}: 시작 크기는 0 보다 커야 합니다`)
    if (s.hyperbolicT !== undefined && !(s.hyperbolicT >= 0 && s.hyperbolicT <= 1)) out.push(`${n}: 쌍곡 T 는 0~1 입니다`)
    if (
      s.profile === 'straight' &&
      ((s.startWidth !== undefined && s.startWidth !== s.endWidth) || (s.startHeight !== undefined && s.startHeight !== s.endHeight))
    )
      out.push(`${n}: 곧은 관은 시작과 끝 크기가 같아야 합니다`)
  })
  if (out.length > 0) return out
  const sum = secs.reduce((a, s) => a + s.length, 0)
  if (Math.abs(sum - spec.length) > 1e-9 * Math.max(1, sum)) out.push('혼 길이가 구간 길이의 합과 다릅니다')
  const last = secs[secs.length - 1]
  if (last.endWidth !== spec.mouthWidth || last.endHeight !== spec.mouthHeight) out.push('혼 입 크기가 마지막 구간 끝과 다릅니다')
  return out
}

/** 혼 단면 넓이 [m²] — 둥근 입이면 원, 아니면 원 → 사각 사이를 s 로 섞은 근사 (그리기와 같은 섞음) */
export function hornArea(spec: HornSpec, x: number): number {
  const [w, h] = hornSection(spec, x)
  if (isRoundMouth(spec)) return (Math.PI * w * h) / 4
  const s = spec.length > 0 ? Math.min(1, Math.max(0, x / spec.length)) : 1
  const b = squareBlend(s)
  return w * h * ((1 - b) * (Math.PI / 4) + b)
}

/** 원 → 사각 섞는 비율 (0 = 원, 1 = 사각). 목 쪽은 원으로 오래 머문다 */
export function squareBlend(s: number): number {
  const t = Math.min(1, Math.max(0, s))
  return t * t * (3 - 2 * t)
}

/** 혼 몸통 공기 부피 [m³] (화면 표시용 근사: 사다리꼴 적분 64 칸) */
export function hornVolume(spec: HornSpec): number {
  const n = 64
  let v = 0
  for (let i = 0; i < n; i++) {
    const a = (spec.length * i) / n
    const b = (spec.length * (i + 1)) / n
    v += ((hornArea(spec, a) + hornArea(spec, b)) / 2) * (b - a)
  }
  return v
}
