/**
 * 응답 → 차트 시리즈 (순수). 색은 연결체(엔티티)에 고정한다:
 *   assignSlots 가 연결체 id → 팔레트 칸(0~7)을 기억하고, 지우거나 걸러도 남은 것의 칸은 그대로.
 *   동시에 8개를 넘으면 칸이 없는 것들은 "기타" 하나로 묶는다 (SPL 은 복소 합, 편심·속도는 최댓값).
 * 합계·임피던스처럼 연결체가 아닌 시리즈는 중립색 (TOTAL_COLOR).
 */
import type { SceneResponse } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { P_REF } from '../../sim/air'

/** 범주 팔레트 칸 수 (editor.css --ed-cat-1 … --ed-cat-8) */
export const SLOT_COUNT = 8
/** 기억해 둘 최대 id 수 (지운 것 포함) */
const MEMORY = 64

export const slotColor = (slot: number) => `var(--ed-cat-${slot + 1})`
export const OTHER_COLOR = 'var(--ed-cat-other)'
export const TOTAL_COLOR = 'var(--ed-total)'

/**
 * 칸 배정. prev = 지금까지의 기억 (지운 id 포함 → 되돌리기 하면 같은 색).
 *   1) 이미 칸이 있는 id 는 유지 (같은 칸을 둘이 기억하면 ids 순서가 앞선 쪽이 가짐)
 *   2) 새 id 는 지금 쓰는 칸을 피하고, 지운 id 가 기억하는 칸도 되도록 피해 가장 낮은 칸
 *   3) 빈 칸이 없으면 배정 안 함 (→ 기타)
 */
export function assignSlots(prev: ReadonlyMap<string, number>, ids: readonly string[], count = SLOT_COUNT): Map<string, number> {
  const next = new Map(prev)
  const taken = new Map<number, string>()
  for (const id of ids) {
    const s = next.get(id)
    if (s === undefined) continue
    if (s >= count || taken.has(s)) next.delete(id)
    else taken.set(s, id)
  }
  const present = new Set(ids)
  const remembered = new Set([...next.entries()].filter(([id]) => !present.has(id)).map(([, s]) => s))
  for (const id of ids) {
    if (next.has(id)) continue
    let pick = -1
    for (let s = 0; s < count && pick < 0; s++) if (!taken.has(s) && !remembered.has(s)) pick = s
    for (let s = 0; s < count && pick < 0; s++) if (!taken.has(s)) pick = s
    if (pick < 0) continue
    // 다른 (지운) id 가 이 칸을 기억하고 있었다면 그 기억은 버림
    for (const [oid, s] of next) if (s === pick && !present.has(oid)) next.delete(oid)
    next.set(id, pick)
    taken.set(pick, id)
  }
  // 기억이 너무 많으면 지운 것부터 버림
  if (next.size > MEMORY) for (const id of [...next.keys()]) if (next.size > MEMORY && !present.has(id)) next.delete(id)
  return next
}

/** 색이 필요한 연결체 id (장면 순서) */
export function colorIds(scene: SpeakerScene): string[] {
  return scene.connectors.map((c) => c.id)
}

export interface ViewSeries {
  /** React key·표 열 key (장면 안 유일) */
  readonly key: string
  readonly label: string
  readonly color: string
  readonly values: Float64Array
  /** 합계처럼 굵게 */
  readonly strong?: boolean
}

export interface ResponseView {
  readonly freqs: Float64Array
  /** 합계 + 방사체별 (기타 포함) */
  readonly spl: readonly ViewSeries[]
  readonly impedance: ViewSeries
  /** 위상 [°] (읽기값·표 전용) */
  readonly impedancePhaseDeg: Float64Array
  /** 드라이버·PR 편심 / 자기 Xmax [%] */
  readonly excursion: readonly ViewSeries[]
  /** 포트 공기 속도 peak [m/s] */
  readonly ports: readonly ViewSeries[]
}

const nameOf = (scene: SpeakerScene, id: string) => scene.connectors.find((c) => c.id === id)?.name ?? id

function maxOf(arrays: readonly Float64Array[], n: number): Float64Array {
  const out = new Float64Array(n).fill(-Infinity)
  for (const a of arrays) for (let i = 0; i < n; i++) out[i] = Math.max(out[i], a[i])
  return out
}

/** 응답 + 그 응답을 만든 장면 + 칸 배정 → 차트 시리즈 */
export function buildView(scene: SpeakerScene, r: SceneResponse, slots: ReadonlyMap<string, number>): ResponseView {
  const n = r.freqs.length
  const slotOf = (id: string) => slots.get(id)

  // ---- SPL ----
  const spl: ViewSeries[] = [{ key: 'total', label: '합계', color: TOTAL_COLOR, values: r.splDb, strong: true }]
  const otherRe = new Float64Array(n)
  const otherIm = new Float64Array(n)
  let others = 0
  for (const rad of r.radiators) {
    const s = slotOf(rad.connectorId)
    if (s === undefined) {
      others++
      for (let i = 0; i < n; i++) {
        otherRe[i] += rad.re[i]
        otherIm[i] += rad.im[i]
      }
      continue
    }
    const side = rad.side === 'B' ? ' (뒷면)' : ''
    spl.push({ key: `${rad.connectorId}:${rad.side}`, label: `${nameOf(scene, rad.connectorId)}${side}`, color: slotColor(s), values: rad.splDb })
  }
  if (others > 0) {
    const v = new Float64Array(n)
    for (let i = 0; i < n; i++) v[i] = 20 * Math.log10(Math.hypot(otherRe[i], otherIm[i]) / P_REF)
    spl.push({ key: 'other', label: `기타 ${others}개 (합)`, color: OTHER_COLOR, values: v })
  }

  // ---- 편심 % Xmax ----
  const excursion: ViewSeries[] = []
  const excOther: Float64Array[] = []
  for (const c of scene.connectors) {
    let peak: Float64Array | undefined
    let xmax = 0
    if (c.kind === 'driver') {
      peak = r.drivers[c.id]?.excursionPeak
      xmax = scene.driverModels.find((m) => m.id === c.modelId)?.ts.Xmax ?? 0
    } else if (c.kind === 'pr') {
      peak = r.prs[c.id]?.excursionPeak
      xmax = c.Xmax
    }
    if (!peak || !(xmax > 0)) continue
    const pct = peak.map((x) => (100 * x) / xmax)
    const s = slotOf(c.id)
    if (s === undefined) excOther.push(pct)
    else excursion.push({ key: c.id, label: c.name, color: slotColor(s), values: pct })
  }
  if (excOther.length > 0)
    excursion.push({ key: 'other', label: `기타 ${excOther.length}개 (최대)`, color: OTHER_COLOR, values: maxOf(excOther, n) })

  // ---- 포트 ----
  const ports: ViewSeries[] = []
  const portOther: Float64Array[] = []
  for (const c of scene.connectors) {
    const v = c.kind === 'port' ? r.ports[c.id]?.velocityPeak : undefined
    if (!v) continue
    const s = slotOf(c.id)
    if (s === undefined) portOther.push(v)
    else ports.push({ key: c.id, label: c.name, color: slotColor(s), values: v })
  }
  if (portOther.length > 0)
    ports.push({ key: 'other', label: `기타 ${portOther.length}개 (최대)`, color: OTHER_COLOR, values: maxOf(portOther, n) })

  return {
    freqs: r.freqs,
    spl,
    impedance: { key: 'z', label: '|Z|', color: TOTAL_COLOR, values: r.impedanceMag },
    impedancePhaseDeg: r.impedancePhase.map((x) => (x * 180) / Math.PI),
    excursion,
    ports,
  }
}
