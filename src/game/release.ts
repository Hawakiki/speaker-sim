/**
 * 출시 → 리뷰 API (계약 — 함수 이름·인자·반환 모양은 그대로 둔다).
 *
 * ⚠ 임시 구현 (코디네이터 뼈대): 화면 워커가 먼저 돌 수 있게 자리만 채운 것. 핵심 워커가 원가 표·측정·판정·점수·리뷰 글을 제대로 바꾼다.
 * measureProduct·judgeRelease 는 스피노라마·클리펠 측정을 돌려 무겁다 (수 초) → 화면은 작업 스레드에서 부른다.
 */
import type { SpeakerScene } from '../scene/types'
import type { CompanyState, CostBreakdown, MeasuredSheet, ProductDraft, ProductRelease, ReleaseReport, SpecSheet } from './types'

/** 측정 리뷰어가 잰 정직한 스펙표 */
export function measureProduct(scene: SpeakerScene): MeasuredSheet {
  void scene
  return {
    range3dB: [60, 20000],
    f6: 50,
    sensitivity2V83: 85,
    impedanceNominal: 8,
    impedanceMin: 4,
    powerRms: 50,
    maxSpl: 100,
    thdAt90: 1,
    weightKg: 5,
    crossoverHz: [],
    listeningWindowSd: 2,
  }
}

/** 정직하게 자동 채운 스펙표 (출시 창의 시작값 — 플레이어가 여기서 구라를 친다) */
export function autoSheet(scene: SpeakerScene, measured: MeasuredSheet = measureProduct(scene)): SpecSheet {
  return {
    claims: [
      { kind: 'frequencyRange', low: measured.range3dB[0], high: measured.range3dB[1], toleranceDb: 3 },
      { kind: 'sensitivity', db: measured.sensitivity2V83, drive: '2.83V', distance: 1, space: 'half' },
      { kind: 'impedance', nominal: measured.impedanceNominal, minimum: measured.impedanceMin },
      { kind: 'power', watts: measured.powerRms, rating: 'rms' },
      { kind: 'weight', kg: measured.weightKg },
    ],
    graphs: { response: true, impedance: true, distortion: true, directivity: true },
    ads: [],
  }
}

/** 원가 (한 짝) */
export function estimateCost(scene: SpeakerScene): CostBreakdown {
  void scene
  return { drivers: 0, crossover: 0, cabinet: 0, electronics: 0, labor: 0, total: 0, lines: [] }
}

/** 출시 판정 전체 (원가·측정·주장 판정·점수·리뷰) */
export function judgeRelease(scene: SpeakerScene, draft: ProductDraft): ReleaseReport {
  void draft
  return {
    cost: estimateCost(scene),
    measured: measureProduct(scene),
    verdicts: [],
    scores: { spec: 50, ironLaw: 50, realism: 50, honesty: 100, price: 50 },
    review: { headline: '(임시) 리뷰가 아직 없습니다', paragraphs: ['핵심 워커가 리뷰 글을 채웁니다.'], stars: 2.5 },
  }
}

/** 빈 회사 */
export function newCompany(name: string): CompanyState {
  return { version: 1, name, releases: [], reputation: 50 }
}

/** 출시 기록 추가 (평판 갱신 포함) */
export function addRelease(company: CompanyState, release: ProductRelease): CompanyState {
  return { ...company, releases: [...company.releases, release] }
}

/** 저장소 (localStorage 같은 것 — 시험에서 주입) */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const COMPANY_STORAGE_KEY = 'speaker-sim.company.v1'

/** 회사 불러오기 (없거나 깨졌으면 null) */
export function loadCompany(store: KeyValueStore): CompanyState | null {
  const raw = store.getItem(COMPANY_STORAGE_KEY)
  if (!raw) return null
  try {
    const c = JSON.parse(raw) as CompanyState
    return c.version === 1 ? c : null
  } catch {
    return null
  }
}

export function saveCompany(store: KeyValueStore, company: CompanyState): void {
  store.setItem(COMPANY_STORAGE_KEY, JSON.stringify(company))
}
