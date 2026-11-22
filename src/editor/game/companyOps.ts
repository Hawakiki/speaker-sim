/**
 * 회사 창·출시 기록 (순수 + 저장소 주입). 저장 형식·평판 계산은 src/game (loadCompany/saveCompany/addRelease).
 */
import { addRelease, loadCompany, newCompany, saveCompany, type CompanyState, type KeyValueStore, type ProductDraft, type ProductRelease, type ReleaseReport } from '../../game'
import type { SpeakerScene } from '../../scene/types'

/** 브라우저 저장소 (막혀 있으면 null) */
export function browserStore(): KeyValueStore | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readCompany(store: KeyValueStore | null): CompanyState | null {
  if (!store) return null
  try {
    return loadCompany(store)
  } catch {
    return null
  }
}

/** 저장 (실패하면 false — 저장소 없음·꽉 참) */
export function writeCompany(store: KeyValueStore | null, company: CompanyState): boolean {
  if (!store) return false
  try {
    saveCompany(store, company)
    return true
  } catch {
    return false
  }
}

export const COMPANY_NAME_MAX = 40

/** 회사 세우기 (이름 검사) */
export function foundCompany(name: string): CompanyState {
  const n = name.trim()
  if (n.length === 0) throw new Error('회사 이름을 적어 주세요')
  if (n.length > COMPANY_NAME_MAX) throw new Error(`회사 이름은 ${COMPANY_NAME_MAX}자 이하여야 합니다`)
  return newCompany(n)
}

/** 출시 기록 id (같은 회사 안에서 겹치지 않게) */
export function releaseId(company: CompanyState, now: Date): string {
  const base = `r${now.getTime().toString(36)}`
  let id = base
  for (let n = 2; company.releases.some((r) => r.id === id); n++) id = `${base}-${n}`
  return id
}

/** 출시 결과를 회사 기록에 (장면·초안은 출시 당시 그대로 스냅숏) */
export function recordRelease(
  company: CompanyState,
  x: { readonly draft: ProductDraft; readonly scene: SpeakerScene; readonly report: ReleaseReport; readonly now: Date },
): { readonly company: CompanyState; readonly release: ProductRelease } {
  const release: ProductRelease = { id: releaseId(company, x.now), releasedAt: x.now.toISOString(), draft: x.draft, scene: x.scene, report: x.report }
  return { company: addRelease(company, release), release }
}

export function findRelease(company: CompanyState | null, id: string): ProductRelease | undefined {
  return company?.releases.find((r) => r.id === id)
}

/** 출시 날짜 (화면) */
export function releaseDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 판매 단위 글자 */
export const UNITS_LABEL = { 1: '한 짝', 2: '한 쌍' } as const
