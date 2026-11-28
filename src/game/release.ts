/**
 * 출시 → 리뷰 API (계약 — 함수 이름·인자·반환 모양은 그대로 둔다).
 * measureProduct·judgeRelease 는 스피노라마·클리펠 측정을 돌려 무겁다 (예제 장면 1–2 초) → 화면은 작업 스레드에서 부른다.
 *
 * 나눔: 측정 measure.ts · 부품·무게 parts.ts · 원가 cost.ts · 주장 판정 verdicts.ts · 광고 판정 adJudge.ts ·
 *   점수 scores.ts · 리뷰 글 review.ts · 회사 company.ts. 정의·근거는 각 파일 머리 주석.
 */
import type { SpeakerScene } from '../scene/types'
import { judgeAd } from './adJudge'
import { costBreakdown } from './cost'
import { MEASURE_STEPS, measureScene, type Measurement, type MeasureDetail, type ProgressFn } from './measure'
import { driverInfos } from './parts'
import { writeReview, type PastRelease } from './review'
import { fairPrice, ironLawScore, overallScore, priceScore, realismScore, specParts, specScore } from './scores'
import { hiddenGraphs, hiddenPenalty, judgeClaim, missingCoreClaims, missingPenalty } from './verdicts'
import type { ClaimVerdict, CompanyState, CostBreakdown, MeasuredSheet, ProductDraft, ReleaseReport, Scores, SpecClaim, SpecSheet } from './types'

export type { PastRelease } from './review'

/** 회사 출시 기록 → 리뷰 비교용 요약 (최근 n 개, 오래된 것 → 최근) */
export function pastReleases(company: CompanyState | null | undefined, n = 5): PastRelease[] {
  return (company?.releases ?? []).slice(-n).map((r) => ({
    name: r.draft.name,
    price: r.draft.price,
    units: r.draft.units,
    measured: r.report.measured,
    overall: r.report.overall ?? overallScore(r.report.scores),
    scene: r.scene,
    costTotal: r.report.cost.total,
  }))
}

export { addRelease, COMPANY_STORAGE_KEY, exportCompany, importCompany, loadCompany, newCompany, saveCompany, type KeyValueStore } from './company'

/** 측정 리뷰어가 잰 정직한 스펙표 */
export function measureProduct(scene: SpeakerScene, options: { readonly detail?: MeasureDetail } = {}): MeasuredSheet {
  return measureScene(scene, options).sheet
}

const floorTo = (x: number, step: number) => Math.floor(x / step + 1e-9) * step
/** 유효숫자 2 개로 내림 (정격 W) */
const floor2 = (x: number) => {
  if (!(x > 0) || !Number.isFinite(x)) return 0
  const p = 10 ** (Math.floor(Math.log10(x)) - 1)
  return Math.floor(x / p) * p
}
/** 유효숫자 2 개로 올림 (THD %) */
const ceil2 = (x: number) => {
  if (!(x > 0) || !Number.isFinite(x)) return x
  const p = 10 ** (Math.floor(Math.log10(x)) - 1)
  return Math.ceil(x / p - 1e-9) * p
}

/** 정직하게 자동 채운 스펙표 (출시 창의 시작값 — 플레이어가 여기서 구라를 친다) */
export function autoSheet(scene: SpeakerScene, measured: MeasuredSheet = measureProduct(scene)): SpecSheet {
  const m = measured
  const claims: SpecClaim[] = []
  claims.push({ kind: 'frequencyRange', low: Math.ceil(m.range3dB[0]), high: Math.floor(m.range3dB[1]), toleranceDb: m.rangeToleranceDb ?? 3 })
  claims.push({ kind: 'sensitivity', db: floorTo(m.sensitivity2V83, 0.5), drive: '2.83V', distance: 1, space: 'half' })
  if (!m.active) claims.push({ kind: 'impedance', nominal: m.impedanceNominal, minimum: floorTo(m.impedanceMin, 0.1) })
  if (m.powerRms > 0) claims.push({ kind: 'power', watts: floor2(m.powerRms), rating: 'rms' })
  if (Number.isFinite(m.maxSpl)) claims.push({ kind: 'maxSpl', db: Math.floor(m.maxSpl), distance: 1, peak: false })
  if (Number.isFinite(m.thdAt90) && m.thdLevelWatts !== undefined)
    claims.push({ kind: 'thd', percent: ceil2(m.thdAt90), watts: m.thdLevelWatts, freq: null })
  for (const d of driverInfos(scene)) {
    claims.push({ kind: 'driverSize', connectorId: d.connectorId, inches: d.frameInches, basis: 'frame' })
    if (d.material !== null) claims.push({ kind: 'material', connectorId: d.connectorId, material: d.material, coatingOnly: false })
  }
  claims.push({ kind: 'weight', kg: floorTo(m.weightKg, 0.1) })
  if (m.crossoverHz.length) claims.push({ kind: 'crossover', hz: m.crossoverHz.map((f) => Math.round(f / 10) * 10) })
  return { claims, graphs: { response: true, impedance: true, distortion: true, directivity: true }, ads: [] }
}

/** 원가 (한 짝) */
export function estimateCost(scene: SpeakerScene): CostBreakdown {
  return costBreakdown(scene)
}

export interface JudgeOptions {
  readonly detail?: MeasureDetail
  /** 진행률 (화면 단계 표시) */
  readonly onProgress?: ProgressFn
  /** 이미 잰 측정을 다시 쓰기 (같은 장면일 때만) */
  readonly measurement?: Measurement
  /** 회사의 지난 출시 (리뷰가 "지난번 ○○ 보다…" 로 비교 — pastReleases(company)) */
  readonly history?: readonly PastRelease[]
}

/** judgeRelease 진행률 전체 단계 수 */
export const JUDGE_STEPS = MEASURE_STEPS + 3

/** 주장·광고 판정 전체 */
export function judgeSheet(m: Measurement, sheet: SpecSheet): ClaimVerdict[] {
  const out: ClaimVerdict[] = []
  for (const c of sheet.claims) out.push({ claim: c, ...judgeClaim(m, c) })
  for (const a of sheet.ads) out.push({ claim: a, ...judgeAd({ m, sheet }, a.id, a.value) })
  return out
}

/** 출시 판정 전체 (원가·측정·주장 판정·점수·리뷰) */
export function judgeRelease(scene: SpeakerScene, draft: ProductDraft, options: JudgeOptions = {}): ReleaseReport {
  const progress = options.onProgress
  const m = options.measurement ?? measureScene(scene, { detail: options.detail, onProgress: progress, extraSteps: 3 })
  let done = MEASURE_STEPS
  const step = (stage: string) => progress?.(done++, JUDGE_STEPS, stage)
  step('원가 계산')
  const cost = costBreakdown(scene, m.drivers)
  step('주장 판정')
  const verdicts = judgeSheet(m, draft.sheet)
  step('점수·리뷰')
  const parts = specParts(m)
  const spec = specScore(m, parts)
  const iron = ironLawScore(m)
  const fair = fairPrice(cost, draft.units, spec)
  const missing = missingCoreClaims(m, draft.sheet.claims)
  const penalty =
    verdicts.reduce((a, v) => a + v.penalty, 0) + hiddenPenalty(m, draft.sheet.graphs, draft.sheet.claims) + missingPenalty(m, draft.sheet.claims)
  const scores: Scores = {
    spec,
    ironLaw: iron.score,
    realism: realismScore(m.scene),
    honesty: Math.max(0, Math.min(100, 100 - penalty)),
    price: priceScore(draft.price, fair),
  }
  const overall = overallScore(scores)
  const hidden = hiddenGraphs(m, draft.sheet.graphs)
  const review = writeReview({
    draft,
    m,
    cost,
    verdicts,
    scores,
    overall,
    parts,
    hidden,
    fair,
    ironRatio: iron.ratio,
    scene,
    ironEta0: iron.eta0,
    missing,
    history: options.history,
  })
  progress?.(JUDGE_STEPS, JUDGE_STEPS, '끝')
  return { cost, measured: m.sheet, verdicts, scores, review, overall, hiddenGraphs: hidden, specParts: parts, fairPrice: fair, missingClaims: missing }
}
