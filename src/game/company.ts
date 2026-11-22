/**
 * 회사 상태: 출시 기록·평판, 저장·불러오기 (localStorage 같은 저장소 — 시험에서 주입).
 *
 * 평판 갱신 (addRelease): 이번 출시 종합 점수 o (scores.overallScore, 0–100) 로
 *   rep' = clamp(rep + w·(o − rep) − 1.5·(거짓 판정 수), 0, 100),  w = max(0.25, 1/(n + 2)) (n = 이전 출시 수)
 *   첫 출시는 50 과 반반 (w = ½), 다음은 ⅓, 그 뒤로는 ¼ 로 고정 — 최근 리뷰가 늘 ¼ 은 움직이고, 거짓말은 추가로 깎는다.
 * 저장 형식: JSON, version 1. Infinity (밀폐 챔버 QL 등) 는 문자열 "Infinity" (editor/persist exportScene 과 같은 규약),
 *   NaN 은 null. 불러올 때 장면은 editor/persist parseScene (비엄격) 으로 되살리고, 모양이 하나라도 틀리면 null.
 */
import { parseScene } from '../editor/persist'
import { overallScore } from './scores'
import type { CompanyState, ProductRelease, ReleaseReport } from './types'

export const REPUTATION_START = 50
export const FALSE_REPUTATION_PENALTY = 1.5

/** 빈 회사 */
export function newCompany(name: string): CompanyState {
  return { version: 1, name, releases: [], reputation: REPUTATION_START }
}

/** 평판 갱신 가중치 */
export const reputationWeight = (previousReleases: number): number => Math.max(0.25, 1 / (previousReleases + 2))

/** 출시 기록 추가 (평판 갱신 포함) */
export function addRelease(company: CompanyState, release: ProductRelease): CompanyState {
  const o = overallScore(release.report.scores)
  const lies = release.report.verdicts.filter((v) => v.verdict === 'false').length
  const w = reputationWeight(company.releases.length)
  const rep = company.reputation + w * (o - company.reputation) - FALSE_REPUTATION_PENALTY * lies
  return { ...company, releases: [...company.releases, release], reputation: Math.max(0, Math.min(100, rep)) }
}

/** 저장소 (localStorage 같은 것 — 시험에서 주입) */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const COMPANY_STORAGE_KEY = 'speaker-sim.company.v1'

/** 회사 → JSON 글자 */
export function exportCompany(company: CompanyState): string {
  return JSON.stringify(company, (_k, v: unknown) => (v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v))
}

export function saveCompany(store: KeyValueStore, company: CompanyState): void {
  store.setItem(COMPANY_STORAGE_KEY, exportCompany(company))
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'

/** "Infinity" 글자·null 을 숫자로 되돌림 (장면 밖 — 보고서·스펙표) */
function revive(v: unknown): unknown {
  if (v === 'Infinity') return Infinity
  if (v === '-Infinity') return -Infinity
  if (Array.isArray(v)) return v.map(revive)
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === null ? NaN : revive(x)]))
  return v
}

const SCORE_KEYS = ['spec', 'ironLaw', 'realism', 'honesty', 'price'] as const
const GRAPH_KEYS = ['response', 'impedance', 'distortion', 'directivity'] as const

function release(v: unknown): ProductRelease | null {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.releasedAt)) return null
  const d = v.draft
  if (!isObj(d) || !isStr(d.name) || !isNum(d.price) || (d.units !== 1 && d.units !== 2)) return null
  const sh = d.sheet
  if (!isObj(sh) || !Array.isArray(sh.claims) || !Array.isArray(sh.ads) || !isObj(sh.graphs)) return null
  const g = sh.graphs
  if (!GRAPH_KEYS.every((k) => typeof g[k] === 'boolean')) return null
  if (!sh.claims.every((c) => isObj(c) && isStr(c.kind))) return null
  if (!sh.ads.every((a) => isObj(a) && isStr(a.id))) return null
  const parsed = parseScene(v.scene, false)
  if (!parsed.ok) return null
  const r = v.report
  if (!isObj(r) || !isObj(r.scores) || !isObj(r.cost) || !isObj(r.measured) || !Array.isArray(r.verdicts) || !isObj(r.review)) return null
  const sc = r.scores
  if (!SCORE_KEYS.every((k) => isNum(sc[k]) && sc[k] >= 0 && sc[k] <= 100)) return null
  if (!isNum(r.cost.total) || !Array.isArray(r.cost.lines)) return null
  const rv = r.review
  if (!isStr(rv.headline) || !Array.isArray(rv.paragraphs) || !isNum(rv.stars)) return null
  if (!r.verdicts.every((x) => isObj(x) && isStr(x.verdict) && isStr(x.note) && isNum(x.penalty))) return null
  return {
    id: v.id,
    releasedAt: v.releasedAt,
    draft: revive(d) as unknown as ProductRelease['draft'],
    scene: parsed.scene,
    report: revive(r) as unknown as ReleaseReport,
  }
}

/** JSON 글자 → 회사 (깨졌으면 null) */
export function importCompany(raw: string): CompanyState | null {
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObj(v) || v.version !== 1 || !isStr(v.name) || !isNum(v.reputation) || v.reputation < 0 || v.reputation > 100) return null
  if (!Array.isArray(v.releases)) return null
  const releases: ProductRelease[] = []
  for (const x of v.releases) {
    const r = release(x)
    if (!r) return null
    releases.push(r)
  }
  return { version: 1, name: v.name, releases, reputation: v.reputation }
}

/** 회사 불러오기 (없거나 깨졌으면 null) */
export function loadCompany(store: KeyValueStore): CompanyState | null {
  let raw: string | null
  try {
    raw = store.getItem(COMPANY_STORAGE_KEY)
  } catch {
    return null
  }
  return raw ? importCompany(raw) : null
}
