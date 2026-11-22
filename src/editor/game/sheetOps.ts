/**
 * 출시 창 스펙표 편집 (순수 함수). 시작값은 src/game autoSheet (정직) — 여기서 플레이어가 숫자·조건을 고친다.
 * 판정은 하지 않는다 (출시 뒤 judgeRelease). 정직값과 다른 칸을 알려 주는 정보만 만든다.
 */
import { AD_CATALOG, type AdClaim, type MeasuredSheet, type ProductDraft, type PublishedGraphs, type SpecClaim, type SpecClaimKind, type SpecSheet } from '../../game'
import type { DiaphragmMaterialId, SpeakerScene } from '../../scene/types'
import { formatHz } from '../../ui/format'
import { MATERIAL_SHORT } from '../diaphragm'

// ---------------------------------------------------------------------------
// 주장 고치기
// ---------------------------------------------------------------------------

/** 같은 주장인지 가르는 열쇠 (유닛 주장은 유닛마다 하나) */
export function claimKey(c: SpecClaim): string {
  return c.kind === 'driverSize' || c.kind === 'material' ? `${c.kind}:${c.connectorId}` : c.kind
}

/** i 번째 주장을 바꾼다 (종류는 그대로여야 함) */
export function setClaim(sheet: SpecSheet, index: number, claim: SpecClaim): SpecSheet {
  const old = sheet.claims[index]
  if (!old) throw new Error('없는 주장입니다')
  if (old.kind !== claim.kind) throw new Error('주장 종류는 바꿀 수 없습니다')
  return { ...sheet, claims: sheet.claims.map((c, i) => (i === index ? claim : c)) }
}

/** 생략할 수 있는 조건 칸 (null = 생략) */
export const CONDITION_FIELDS = {
  frequencyRange: ['toleranceDb'],
  sensitivity: ['drive', 'distance', 'space'],
  impedance: ['minimum'],
  power: ['rating'],
  maxSpl: ['distance', 'peak'],
  thd: ['watts', 'freq'],
  driverSize: ['basis'],
  material: [],
  weight: [],
  crossover: [],
} as const satisfies Record<SpecClaimKind, readonly string[]>

export type ConditionField<K extends SpecClaimKind> = (typeof CONDITION_FIELDS)[K][number]

/** 조건 하나를 생략 (null) */
export function omitCondition(sheet: SpecSheet, index: number, field: string): SpecSheet {
  const c = sheet.claims[index]
  if (!c) throw new Error('없는 주장입니다')
  if (!(CONDITION_FIELDS[c.kind] as readonly string[]).includes(field)) throw new Error(`${field} 는 생략할 수 없는 칸입니다`)
  return setClaim(sheet, index, { ...c, [field]: null } as SpecClaim)
}

export function addClaim(sheet: SpecSheet, claim: SpecClaim): SpecSheet {
  if (sheet.claims.some((c) => claimKey(c) === claimKey(claim))) throw new Error('이미 있는 주장입니다')
  return { ...sheet, claims: [...sheet.claims, claim] }
}

export function removeClaim(sheet: SpecSheet, index: number): SpecSheet {
  if (!sheet.claims[index]) throw new Error('없는 주장입니다')
  return { ...sheet, claims: sheet.claims.filter((_, i) => i !== index) }
}

/** 스펙표 전체를 정직값으로 (주장·그래프 공개·광고 모두) */
export function resetHonest(honest: SpecSheet): SpecSheet {
  return { claims: [...honest.claims], graphs: { ...honest.graphs }, ads: [...honest.ads] }
}

/** 주장 하나만 정직값으로 (정직값에 없는 주장이면 그대로) */
export function resetClaim(sheet: SpecSheet, index: number, honest: SpecSheet): SpecSheet {
  const c = sheet.claims[index]
  const h = c && honestFor(c, honest)
  return h ? setClaim(sheet, index, h) : sheet
}

export function setGraph(sheet: SpecSheet, key: keyof PublishedGraphs, on: boolean): SpecSheet {
  return { ...sheet, graphs: { ...sheet.graphs, [key]: on } }
}

/** 광고 문구 넣기·빼기 (값을 받는 문구는 기본값으로 시작) */
export function setAd(sheet: SpecSheet, id: string, on: boolean, value?: number): SpecSheet {
  const def = AD_CATALOG[id]
  if (!def) throw new Error(`없는 광고 문구입니다: ${id}`)
  const rest = sheet.ads.filter((a) => a.id !== id)
  if (!on) return { ...sheet, ads: rest }
  const ad: AdClaim = def.valueLabel ? { id, value: value ?? sheet.ads.find((a) => a.id === id)?.value ?? 1000 } : { id }
  return { ...sheet, ads: [...rest, ad] }
}

export function setAdValue(sheet: SpecSheet, id: string, value: number): SpecSheet {
  if (!sheet.ads.some((a) => a.id === id)) throw new Error('먼저 문구를 고르세요')
  if (!Number.isFinite(value)) throw new Error('숫자를 적어 주세요')
  return { ...sheet, ads: sheet.ads.map((a) => (a.id === id ? { ...a, value } : a)) }
}

// ---------------------------------------------------------------------------
// 정직값과 비교 (정보만 — 판정은 출시 뒤)
// ---------------------------------------------------------------------------

export function honestFor(c: SpecClaim, honest: SpecSheet): SpecClaim | undefined {
  const k = claimKey(c)
  return honest.claims.find((h) => claimKey(h) === k)
}

export interface ClaimDiff {
  /** 다른 칸 (CLAIM_FIELD_LABEL 키) */
  readonly field: string
  /** 정직값 글자 */
  readonly honest: string
}

const same = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)) : JSON.stringify(a) === JSON.stringify(b)

/** 정직 주장과 다른 칸들 (정직값이 없으면 빈 목록) */
export function claimDiffs(c: SpecClaim, honest: SpecClaim | undefined): readonly ClaimDiff[] {
  if (!honest || honest.kind !== c.kind) return []
  const out: ClaimDiff[] = []
  const a = c as unknown as Record<string, unknown>
  const b = honest as unknown as Record<string, unknown>
  for (const f of Object.keys(b)) {
    if (f === 'kind' || f === 'connectorId') continue
    if (!same(a[f], b[f])) out.push({ field: f, honest: fieldText(honest, f) })
  }
  return out
}

/** 칸 이름 (화면 표시) */
export const CLAIM_FIELD_LABEL: Readonly<Record<string, string>> = {
  low: '아래 끝',
  high: '위 끝',
  toleranceDb: '허용 오차',
  db: '숫자',
  drive: '구동 기준',
  distance: '거리',
  space: '공간',
  nominal: '공칭',
  minimum: '최저',
  watts: '출력',
  rating: '정격 기준',
  peak: '기준',
  percent: '숫자',
  freq: '주파수',
  inches: '크기',
  basis: '무엇의 지름',
  material: '재질',
  coatingOnly: '코팅만',
  kg: '무게',
  hz: '주파수',
}

export const SPACE_LABEL = { free: '자유 공간', half: '반공간', room: '방 안' } as const
export const RATING_LABEL = { rms: '연속 (RMS)', peak: '순간 (PEAK)', max: '최대 (MAX)', pmpo: 'PMPO' } as const
export const BASIS_LABEL = { effective: '진동 지름', frame: '프레임 지름' } as const
const OMIT = '생략'

const num = (x: number, d = 1) => String(Number(x.toFixed(d)))
export const hzText = (f: number) => `${formatHz(f)}Hz`

/** 한 칸의 값 글자 (정직값 표시·비교 표) */
export function fieldText(c: SpecClaim, field: string): string {
  const v = (c as unknown as Record<string, unknown>)[field]
  if (v === null || v === undefined) return OMIT
  switch (field) {
    case 'low':
    case 'high':
    case 'freq':
      return hzText(v as number)
    case 'hz':
      return (v as readonly number[]).length ? (v as readonly number[]).map(hzText).join(', ') : '없음'
    case 'toleranceDb':
      return `±${num(v as number)} dB`
    case 'db':
      return `${num(v as number)} dB`
    case 'distance':
      return `${num(v as number, 2)} m`
    case 'space':
      return SPACE_LABEL[v as keyof typeof SPACE_LABEL]
    case 'nominal':
    case 'minimum':
      return `${num(v as number)} Ω`
    case 'watts':
      return `${num(v as number, 0)} W`
    case 'rating':
      return RATING_LABEL[v as keyof typeof RATING_LABEL]
    case 'peak':
      return v ? '순간 봉우리' : '연속'
    case 'percent':
      return `${num(v as number, 2)} %`
    case 'inches':
      return `${num(v as number, 2)}″`
    case 'basis':
      return BASIS_LABEL[v as keyof typeof BASIS_LABEL]
    case 'material':
      return MATERIAL_SHORT[v as keyof typeof MATERIAL_SHORT] ?? String(v)
    case 'coatingOnly':
      return v ? '코팅이라고 적음' : '통째로 그 재질'
    case 'kg':
      return `${num(v as number)} kg`
    default:
      return String(v)
  }
}

// ---------------------------------------------------------------------------
// 글자 (스펙표 한 줄)
// ---------------------------------------------------------------------------

export const CLAIM_KIND_LABEL: Readonly<Record<SpecClaimKind, string>> = {
  frequencyRange: '주파수 응답',
  sensitivity: '감도',
  impedance: '임피던스',
  power: '허용 입력',
  maxSpl: '최대 음압',
  thd: '왜곡 (THD)',
  driverSize: '유닛 크기',
  material: '진동판 재질',
  weight: '무게',
  crossover: '크로스오버',
}

/** 유닛 이름 (장면의 연결체 이름) */
export function unitName(scene: SpeakerScene | null, connectorId: string): string {
  return scene?.connectors.find((c) => c.id === connectorId)?.name ?? connectorId
}

const cond = (parts: readonly (string | null)[]) => {
  const p = parts.filter((x): x is string => x !== null)
  return p.length ? ` (${p.join(', ')})` : ''
}

/** 스펙표 한 줄의 제목 (유닛 주장은 유닛 이름) */
export function claimHead(c: SpecClaim, scene: SpeakerScene | null = null): string {
  return c.kind === 'driverSize' || c.kind === 'material' ? `${unitName(scene, c.connectorId)} ${CLAIM_KIND_LABEL[c.kind]}` : CLAIM_KIND_LABEL[c.kind]
}

/** 스펙표 한 줄의 값 (예: "45Hz – 20kHz ±3 dB") */
export function claimValueText(c: SpecClaim): string {
  switch (c.kind) {
    case 'frequencyRange':
      return `${hzText(c.low)} – ${hzText(c.high)}${c.toleranceDb === null ? '' : ` ±${num(c.toleranceDb)} dB`}`
    case 'sensitivity':
      return `${num(c.db)} dB${cond([c.drive, c.distance === null ? null : `${num(c.distance, 2)} m`, c.space && SPACE_LABEL[c.space]])}`
    case 'impedance':
      return `${num(c.nominal)} Ω${c.minimum === null ? '' : ` (최저 ${num(c.minimum)} Ω)`}`
    case 'power':
      return `${num(c.watts, 0)} W${c.rating ? ` ${RATING_LABEL[c.rating]}` : ''}`
    case 'maxSpl':
      return `${num(c.db)} dB${cond([c.distance === null ? null : `${num(c.distance, 2)} m`, c.peak === null ? null : c.peak ? '순간' : '연속'])}`
    case 'thd':
      return `${num(c.percent, 2)} %${cond([c.watts === null ? null : `${num(c.watts, 0)} W`, c.freq === null ? null : hzText(c.freq)])}`
    case 'driverSize':
      return `${num(c.inches, 2)}″${c.basis ? ` (${BASIS_LABEL[c.basis]})` : ''}`
    case 'material':
      return `${MATERIAL_SHORT[c.material]}${c.coatingOnly ? ' 코팅' : ''}`
    case 'weight':
      return `${num(c.kg)} kg`
    case 'crossover':
      return c.hz.length ? c.hz.map(hzText).join(', ') : '없음'
  }
}

/** 스펙표에 인쇄되는 한 줄 (예: "주파수 응답 45Hz – 20kHz ±3 dB") */
export function claimText(c: SpecClaim, scene: SpeakerScene | null = null): string {
  return `${claimHead(c, scene)} ${claimValueText(c)}`
}

/** 광고 문구 글자 ({v} 채움) */
export function adText(a: AdClaim): string {
  const def = AD_CATALOG[a.id]
  if (!def) return a.id
  return def.text.replace('{v}', a.value === undefined ? '?' : a.value.toLocaleString('ko-KR'))
}

/** 원 (천 단위 구분) */
export function formatWon(won: number): string {
  return `${Math.round(won).toLocaleString('ko-KR')} 원`
}

// ---------------------------------------------------------------------------
// 주장 추가 (스펙표에 없는 것)
// ---------------------------------------------------------------------------

export interface DriverUnit {
  readonly connectorId: string
  readonly name: string
  /** 프레임 바깥 지름 [m] */
  readonly frame: number
  /** 유효 진동 지름 [m] (Sd 에서) */
  readonly effective: number
  readonly material: DiaphragmMaterialId | null
}

/** 장면의 드라이버 유닛 (크기·재질 주장 대상) */
export function driverUnits(scene: SpeakerScene): readonly DriverUnit[] {
  const out: DriverUnit[] = []
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const m = scene.driverModels.find((x) => x.id === c.modelId)
    if (!m) continue
    out.push({
      connectorId: c.id,
      name: c.name,
      frame: m.geometry.frameDiameter,
      effective: Math.sqrt((4 * m.ts.Sd) / Math.PI),
      material: m.material?.material ?? m.design?.diaphragm.material ?? null,
    })
  }
  return out
}

export interface AddableClaim {
  readonly key: string
  readonly label: string
  readonly claim: SpecClaim
}

const INCH = 0.0254
const roundHalf = (x: number) => Math.max(0.5, Math.round(x * 2) / 2)

/**
 * 아직 스펙표에 없는 주장 (추가 목록). 정직값에 있으면 그것, 없으면 리뷰어 측정값·장면으로 채운 기본값
 * (유닛 크기는 업계 관행대로 프레임 지름).
 */
export function addableClaims(sheet: SpecSheet, honest: SpecSheet, measured: MeasuredSheet, scene: SpeakerScene): readonly AddableClaim[] {
  const base: SpecClaim[] = [
    { kind: 'frequencyRange', low: measured.range3dB[0], high: measured.range3dB[1], toleranceDb: 3 },
    { kind: 'sensitivity', db: measured.sensitivity2V83, drive: '2.83V', distance: 1, space: 'half' },
    { kind: 'impedance', nominal: measured.impedanceNominal, minimum: measured.impedanceMin },
    { kind: 'power', watts: measured.powerRms, rating: 'rms' },
    { kind: 'maxSpl', db: measured.maxSpl, distance: 1, peak: false },
    { kind: 'thd', percent: measured.thdAt90, watts: null, freq: null },
    { kind: 'weight', kg: measured.weightKg },
    { kind: 'crossover', hz: measured.crossoverHz },
  ]
  for (const u of driverUnits(scene)) {
    base.push({ kind: 'driverSize', connectorId: u.connectorId, inches: roundHalf(u.frame / INCH), basis: 'frame' })
    if (u.material) base.push({ kind: 'material', connectorId: u.connectorId, material: u.material, coatingOnly: false })
  }
  const have = new Set(sheet.claims.map(claimKey))
  return base
    .map((c) => honestFor(c, honest) ?? c)
    .filter((c) => !have.has(claimKey(c)))
    .map((c) => ({ key: claimKey(c), label: claimHead(c, scene), claim: c }))
}

// ---------------------------------------------------------------------------
// 조건 고르기 목록 · 제품 검사
// ---------------------------------------------------------------------------

/** 숫자 조건 고르기 (흔한 값 + 지금 값, 맨 앞에 생략) — select value 는 'omit' 또는 숫자 글자 */
export function numberChoices(common: readonly number[], current: number | null, format: (v: number) => string) {
  const vals = [...common]
  if (current !== null && !vals.some((v) => same(v, current))) vals.push(current)
  vals.sort((a, b) => a - b)
  return [{ value: 'omit', label: OMIT }, ...vals.map((v) => ({ value: String(v), label: format(v) }))]
}

export const parseChoice = (v: string): number | null => (v === 'omit' ? null : Number(v))

/** 출시 전에 막는 것 (이름·가격) — 비어 있으면 출시 가능 */
export function draftProblems(d: Pick<ProductDraft, 'name' | 'price'>): readonly string[] {
  const out: string[] = []
  if (d.name.trim().length === 0) out.push('제품 이름을 적어 주세요')
  if (!Number.isFinite(d.price) || d.price < 1000) out.push('가격은 1,000 원 이상이어야 합니다')
  if (d.price > 1e10) out.push('가격이 너무 큽니다 (100억 원 이하)')
  return out
}

/** 가격 입력 글자 → 원 ("1,200,000" · "120만" 허용). 실패하면 null */
export function parseWon(text: string): number | null {
  const t = text.replace(/[\s,원]/g, '')
  const m = /^(\d+(?:\.\d+)?)(만)?$/.exec(t)
  if (!m) return null
  const v = Number(m[1]) * (m[2] ? 10000 : 1)
  return Number.isFinite(v) ? Math.round(v) : null
}
