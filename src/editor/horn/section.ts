/**
 * 혼 단면 모양 (화면용). 물리 단면은 src/sim/horn (H1) — 병합 뒤 hornSection 을 물리 함수로 바꿀 수 있게
 * 시그니처를 (spec, x) → [가로, 세로] 로 단순히 둔다.
 *   x = 목에서 잰 축 거리 [m] (0 … spec.length), 반환 = 그 자리 단면의 가로 (u) · 세로 (v) 크기 [m].
 * 가로·세로는 따로 같은 형상 식을 쓴다: 목 지름 d_t → 입 크기 (W 또는 H). 사각 입은 그리기에서 원 → 사각으로 섞는다.
 */
import type { HornProfile, HornSection, HornSectionProfile, HornSpec } from '../../scene/types'

/** hyperbolicT 기본값 (types.ts 주석) */
export const DEFAULT_HYPERBOLIC_T = 0.7

/** 정지향성 혼에서 "목 근처 벌어짐" 이 끝나는 길이 비율 (그 뒤는 곧은 벽) */
const CD_FLARE = 0.3

/** 이분법: f 가 [lo, hi] 에서 단조, f(lo) ≤ 0 ≤ f(hi) (또는 반대) 인 근 */
function bisect(f: (x: number) => number, lo: number, hi: number): number {
  let a = lo
  let b = hi
  const fa = f(a)
  for (let i = 0; i < 80; i++) {
    const m = (a + b) / 2
    if (f(m) * fa > 0) a = m
    else b = m
  }
  return (a + b) / 2
}

/** 트랙트릭스: 입 반지름 R 에서 반지름 r 까지의 축 거리 x(r) = R·ln((R + √(R²−r²))/r) − √(R²−r²) */
function tractrixDepth(R: number, r: number): number {
  const q = Math.sqrt(Math.max(0, R * R - r * r))
  return R * Math.log((R + q) / r) - q
}

/**
 * 한 축의 크기 (지름처럼) — 목 d0 에서 입 d1 까지, s = x / L ∈ [0, 1].
 * 모든 식은 s = 0 에서 d0, s = 1 에서 d1 이고 d1 ≥ d0 이면 단조 증가.
 */
export function profileSize(profile: HornProfile, d0: number, d1: number, s: number, T = DEFAULT_HYPERBOLIC_T): number {
  const t = Math.min(1, Math.max(0, s))
  if (d1 === d0 || !(d0 > 0)) return d0
  const k = d1 / d0
  // 좁아지는 구간 (구간 혼에서만): 원뿔은 곧게, 나머지는 지수로
  if (d1 < d0) return profile === 'conical' ? d0 + (d1 - d0) * t : d0 * k ** t
  switch (profile) {
    case 'conical':
      // 원뿔: 반지름이 x 에 비례해 곧게 (S ∝ x²)
      return d0 + (d1 - d0) * t
    case 'exponential':
      // 지수: d = d0·k^s  (S = S_t·e^{m x})
      return d0 * k ** t
    case 'hyperbolic': {
      // 쌍곡-지수: d = d0·(cosh(a s) + T sinh(a s)), a 는 d(1) = d1 이 되게
      const g = (a: number) => Math.cosh(a) + T * Math.sinh(a) - k
      const a = bisect(g, 0, Math.acosh(k) + 1)
      return d0 * (Math.cosh(a * t) + T * Math.sinh(a * t))
    }
    case 'oblateSpheroidal': {
      // 납작 회전타원: r = √(r_t² + (x tanθ)²) — 목에서 기울기 0
      const r0 = d0 / 2
      const r1 = d1 / 2
      return 2 * Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * t * t)
    }
    case 'constantDirectivity': {
      // 목 근처 2차로 벌어지다가 (기울기 연속) 곧은 벽: f = a s² (s < s0), a(2 s0 s − s0²) (s ≥ s0)
      const a = 1 / (2 * CD_FLARE - CD_FLARE * CD_FLARE)
      const f = t < CD_FLARE ? a * t * t : a * (2 * CD_FLARE * t - CD_FLARE * CD_FLARE)
      return d0 + (d1 - d0) * f
    }
    case 'tractrix':
    case 'spherical': {
      // 트랙트릭스 (구면파 혼도 같은 꼴, 입에서 벽이 축과 90°): 펼친 깊이를 길이에 맞춰 늘이고 줄인다
      const R = d1 / 2
      const r0 = d0 / 2
      const total = tractrixDepth(R, r0)
      if (t >= 1) return d1
      if (t <= 0) return d0
      // 입에서 잰 깊이 (1 − s)·total 인 반지름 (깊이는 r 에 대해 단조 감소)
      const r = bisect((r) => tractrixDepth(R, r) - (1 - t) * total, r0, R)
      return 2 * r
    }
  }
}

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

/** 구간 안 크기 (한 축). 곧은 관은 일정 */
function sectionSize(p: HornSectionProfile, d0: number, d1: number, s: number, T: number): number {
  return p === 'straight' ? d1 : profileSize(p, d0, d1, s, T)
}

/** 구간 x 에서 단면. 구간 경계 x 는 다음 구간의 시작 크기 (계단이면 뒤쪽 값), 끝 x = length 는 마지막 끝 */
function sectionedSize(spans: readonly SectionSpan[], x: number): [number, number] {
  const k = spans.findIndex((sp) => x < sp.x1)
  const sp = spans[k < 0 ? spans.length - 1 : k]
  const s = sp.x1 > sp.x0 ? (x - sp.x0) / (sp.x1 - sp.x0) : 1
  const T = sp.section.hyperbolicT ?? DEFAULT_HYPERBOLIC_T
  return [
    sectionSize(sp.section.profile, sp.start[0], sp.end[0], s, T),
    sectionSize(sp.section.profile, sp.start[1], sp.end[1], s, T),
  ]
}

/** 혼 단면 [가로, 세로] [m] at 목에서 x [m] (구간이 있으면 구간들이 정한다) */
export function hornSection(spec: HornSpec, x: number): [number, number] {
  if (spec.sections && spec.sections.length > 0) return sectionedSize(sectionSpans(spec), x)
  const s = spec.length > 0 ? x / spec.length : 1
  const T = spec.hyperbolicT ?? DEFAULT_HYPERBOLIC_T
  return [
    profileSize(spec.profile, spec.throatDiameter, spec.mouthWidth, s, T),
    profileSize(spec.profile, spec.throatDiameter, spec.mouthHeight, s, T),
  ]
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
    const T = sp.section.hyperbolicT ?? DEFAULT_HYPERBOLIC_T
    const m = sp.section.profile === 'straight' || sp.section.profile === 'conical' ? 1 : per
    for (let i = 0; i <= m; i++) {
      const s = i / m
      const x = sp.x0 + (sp.x1 - sp.x0) * s
      const w = sectionSize(sp.section.profile, sp.start[0], sp.end[0], s, T)
      const h = sectionSize(sp.section.profile, sp.start[1], sp.end[1], s, T)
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
