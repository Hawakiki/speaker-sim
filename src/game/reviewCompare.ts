/**
 * 리뷰의 "지난 제품과 비교" 문장 (순수 함수, 결정적).
 *
 * 비교 대상: 회사 기록의 가장 최근 출시. 그 설계 (장면) 가 지금과 똑같으면 (이름만 빼고 JSON 이 같음) "같은 설계를 다시 냈다" 를
 *   말하고, 설계가 다른 가장 최근 출시와 한 번 더 견준다 (스펙표만 고쳐 다시 낸 뒤에도 진짜 전작과 비교되게).
 * 이름은 출시 이름 (draft.name). 예전 기록에 장면·원가가 없으면 그 몫만 건너뛴다.
 *
 * "의미 있는 차이" 문턱 (이보다 작으면 같은 값으로 본다 — 측정 격자 1/12 옥타브·클리펠 톤 간격보다 넉넉히):
 *   청취창 σ ±0.15 dB · f6 ±0.15 옥타브 (≈ 11 %) · 최대 음압 ±1.5 dB · 90 dB THD ×1.4 (둘 다 0.2 % 아래면 무시) ·
 *   감도 ±1 dB · 무게 ±15 % · 원가 (한 짝) ±10 % · 판매가 ±10 % (짝 수가 바뀌면 늘 다름)
 * 설계 변화: 포트·PR 추가/제거 (밀폐 ↔ 벤트), 상자 순부피 ±5 %, 유닛 교체 (같은 자리 다른 모델)·추가·제거,
 *   유닛 자리 이동 (같은 모델, 장착 위치·면이 바뀜), 패시브 ↔ 액티브, 크로스오버·DSP 변경.
 */
import type { SpeakerScene } from '../scene/types'
import { isActive, netVolume } from './parts'
import { josa, won } from './reviewFacts'
import type { MeasuredSheet } from './types'
import { hz, num } from './verdicts'

/** 회사의 지난 출시 (비교용 — 가벼운 요약) */
export interface PastRelease {
  /** 출시 이름 (draft.name) */
  readonly name: string
  readonly price: number
  readonly units: 1 | 2
  readonly measured: MeasuredSheet
  readonly overall: number
  /** 출시 당시 설계 (설계 변화 감지 — 없으면 숫자만 비교) */
  readonly scene?: SpeakerScene
  /** 원가 한 짝 [원] */
  readonly costTotal?: number
}

/** 지금 제품 (비교의 오른쪽) */
export interface CompareNow {
  readonly name: string
  readonly price: number
  readonly units: 1 | 2
  readonly sheet: MeasuredSheet
  readonly overall: number
  readonly scene: SpeakerScene
  readonly costTotal: number
}

interface Delta {
  /** perf = 측정 성능 · price = 판매가 · cost = 원가 · other = 무게 */
  readonly kind: 'perf' | 'price' | 'cost' | 'other'
  /** 문턱 대비 크기 (≥ 1 이면 의미 있음) */
  readonly size: number
  readonly better: boolean | null
  readonly text: string
}

const designKey = (s: SpeakerScene) => JSON.stringify({ ...s, name: '' })
export const sameDesign = (a: SpeakerScene, b: SpeakerScene): boolean => designKey(a) === designKey(b)

/** 측정·가격 차이 (의미 있는 것만, 큰 순) */
export function metricDeltas(p: PastRelease, x: CompareNow): Delta[] {
  const a = p.measured
  const b = x.sheet
  const out: Delta[] = []
  const add = (kind: Delta['kind'], size: number, better: boolean | null, text: string) => {
    if (Number.isFinite(size) && size >= 1) out.push({ kind, size, better, text })
  }
  const sd = [a.listeningWindowSd, b.listeningWindowSd]
  add('perf', Math.abs(sd[1] - sd[0]) / 0.15, sd[1] < sd[0], `청취창 σ ${num(sd[0], 2)} → ${num(sd[1], 2)} dB`)
  add('perf', Math.abs(Math.log2(b.f6 / a.f6)) / 0.15, b.f6 < a.f6, `저음 −6 dB ${hz(a.f6)} → ${hz(b.f6)}`)
  add('perf', Math.abs(b.maxSpl - a.maxSpl) / 1.5, b.maxSpl > a.maxSpl, `최대 음압 ${num(a.maxSpl)} → ${num(b.maxSpl)} dB`)
  if (Math.max(a.thdAt90, b.thdAt90) >= 0.2)
    add('perf', Math.abs(Math.log(b.thdAt90 / a.thdAt90)) / Math.log(1.4), b.thdAt90 < a.thdAt90, `90 dB 왜곡 ${num(a.thdAt90, 2)} → ${num(b.thdAt90, 2)} %`)
  add('perf', Math.abs(b.sensitivity2V83 - a.sensitivity2V83), b.sensitivity2V83 > a.sensitivity2V83, `감도 ${num(a.sensitivity2V83)} → ${num(b.sensitivity2V83)} dB`)
  add('other', Math.abs(Math.log(b.weightKg / a.weightKg)) / Math.log(1.15), null, `무게 ${num(a.weightKg)} → ${num(b.weightKg)} kg`)
  if (p.costTotal !== undefined && p.costTotal > 0)
    add('cost', Math.abs(Math.log(x.costTotal / p.costTotal)) / Math.log(1.1), x.costTotal < p.costTotal, `원가 (한 짝) ${won(p.costTotal)} → ${won(x.costTotal)}`)
  const unit = (u: 1 | 2) => (u === 2 ? '한 쌍' : '한 짝')
  if (p.units !== x.units) add('price', 1, null, `판매가 ${won(p.price)} (${unit(p.units)}) → ${won(x.price)} (${unit(x.units)})`)
  else add('price', Math.abs(Math.log(x.price / p.price)) / Math.log(1.1), x.price < p.price, `판매가 ${won(p.price)} → ${won(x.price)}`)
  return out.sort((u, v) => v.size - u.size)
}

const drivers = (s: SpeakerScene) => s.connectors.filter((c) => c.kind === 'driver')
const modelName = (s: SpeakerScene, id: string | undefined) => s.driverModels.find((m) => m.id === id)?.name ?? id ?? '?'
const names = (xs: readonly string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join('·')} 외 ${xs.length - 3}개` : xs.join('·'))

/** 설계 변화 (사람 말로, 중요한 순) */
export function designChanges(a: SpeakerScene, b: SpeakerScene): string[] {
  const out: string[] = []
  const vents = (s: SpeakerScene, k: 'port' | 'pr') => s.connectors.filter((c) => c.kind === k)
  for (const [k, label] of [
    ['port', '포트'],
    ['pr', '패시브 라디에이터'],
  ] as const) {
    const va = vents(a, k)
    const vb = vents(b, k)
    const gone = va.filter((c) => !vb.some((d) => d.id === c.id))
    const added = vb.filter((c) => !va.some((d) => d.id === c.id))
    const sealedNow = b.connectors.every((c) => c.kind === 'driver')
    if (gone.length) out.push(`${label} ${josa(`「${names(gone.map((c) => c.name ?? c.id))}」`, '을', '를')} 없앰${sealedNow ? ' (밀폐형으로)' : ''}`)
    if (added.length) out.push(`${label} ${added.length}개를 새로 뚫음`)
  }
  const Va = netVolume(a)
  const Vb = netVolume(b)
  if (Va > 0 && Vb > 0 && Math.abs(Math.log(Vb / Va)) >= Math.log(1.05)) out.push(`상자 ${num(Va * 1000, 1)} → ${num(Vb * 1000, 1)} L`)
  if (isActive(a) !== isActive(b)) out.push(isActive(b) ? '패시브 → 앰프 내장 (액티브)' : '액티브 → 패시브')
  const da = drivers(a)
  const db = drivers(b)
  const swapped: string[] = []
  const moved: string[] = []
  for (const c of db) {
    const o = da.find((d) => d.id === c.id)
    if (!o || o.kind !== 'driver' || c.kind !== 'driver') continue
    const ma = modelName(a, o.modelId)
    const mb = modelName(b, c.modelId)
    if (ma !== mb) swapped.push(`${c.name ?? c.id} ${ma} → ${mb}`)
    else if (JSON.stringify(o.mount) !== JSON.stringify(c.mount) || JSON.stringify([o.sideA, o.sideB]) !== JSON.stringify([c.sideA, c.sideB]))
      moved.push(c.name ?? c.id)
  }
  if (swapped.length) out.push(`유닛 교체 (${swapped.slice(0, 2).join(', ')}${swapped.length > 2 ? ` 외 ${swapped.length - 2}개` : ''})`)
  if (moved.length) out.push(`${names(moved)} 자리를 옮김`)
  const added = db.filter((c) => !da.some((d) => d.id === c.id))
  const removed = da.filter((c) => !db.some((d) => d.id === c.id))
  if (added.length) out.push(`유닛 ${added.length}개 추가 (${names(added.map((c) => c.name ?? c.id))})`)
  if (removed.length) out.push(`유닛 ${removed.length}개 뺌 (${names(removed.map((c) => c.name ?? c.id))})`)
  if (JSON.stringify(a.network) !== JSON.stringify(b.network)) out.push(isActive(b) && isActive(a) ? 'DSP 를 다시 맞춤' : '크로스오버를 손봄')
  return out
}

const pick = <T>(arr: readonly T[], seed: number, salt: number): T => arr[((seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0) % arr.length]

/** 두 제품 비교 (who = "지난번 제품 「이름」") */
function compareWith(p: PastRelease, x: CompareNow, seed: number, who: string): string {
  const design = p.scene ? designChanges(p.scene, x.scene) : []
  const ds = metricDeltas(p, x)
  const perf = ds.filter((d) => d.kind === 'perf')
  const s: string[] = []
  if (design.length) s.push(`${who} 에서 설계를 바꿨습니다: ${design.slice(0, 4).join(', ')}.`)
  if (!perf.length) {
    const money = ds.map((d) => d.text).slice(0, 2)
    const same = design.length ? '그런데 측정 숫자는 거의 그대로입니다' : `${josa(who, '과', '와')} 측정 숫자가 거의 같습니다`
    s.push(`${same} (σ·저음·최대 음압·왜곡·감도 모두 문턱 안${money.length ? `, ${money.join(', ')}` : ''}).`)
    return s.join(' ')
  }
  const better = perf.filter((d) => d.better === true).slice(0, 4)
  const worse = perf.filter((d) => d.better === false).slice(0, 3)
  const rest = ds.filter((d) => d.kind !== 'perf').slice(0, 3)
  const lists: string[] = []
  if (better.length) lists.push(`좋아진 것 — ${better.map((d) => d.text).join(', ')}`)
  if (worse.length) lists.push(`나빠진 것 — ${worse.map((d) => d.text).join(', ')}`)
  s.push(`${design.length ? '그 결과' : `${josa(who, '과', '와')} 견주면`} ${lists.join('; ')}.`)
  if (rest.length) s.push(`그 밖에 ${rest.map((d) => d.text).join(', ')}.`)
  const d = x.overall - p.overall
  if (d >= 5)
    s.push(pick([`종합 ${num(p.overall, 0)} → ${num(x.overall, 0)}점, 한 걸음 나아갔습니다.`, `종합이 ${num(d, 0)}점 올랐습니다.`], seed, 1))
  else if (d <= -5)
    s.push(pick([`종합 ${num(p.overall, 0)} → ${num(x.overall, 0)}점, 뒷걸음질입니다.`, `종합이 ${num(-d, 0)}점 내려갔습니다.`], seed, 2))
  return s.join(' ')
}

/** 지난 출시와 비교 한 문단 몫 (기록이 없으면 null) */
export function compareLine(history: readonly PastRelease[] | undefined, x: CompareNow, seed: number): string | null {
  if (!history?.length) return null
  const p = history[history.length - 1]
  const who = (r: PastRelease, prefix = '지난번 제품') => (r.name === x.name ? `같은 이름의 전작 「${r.name}」` : `${prefix} 「${r.name}」`)
  if (p.scene && sameDesign(p.scene, x.scene)) {
    const prev = [...history].reverse().find((r) => r.scene && !sameDesign(r.scene, x.scene))
    const price = metricDeltas(p, x).find((d) => d.kind === 'price')
    const re = `${josa(who(p), '과', '와')} 설계가 똑같습니다 — ${p.name === x.name ? '스펙표' : '이름·스펙표'}${price ? '·가격' : ''}만 바꿔 다시 냈군요${price ? ` (${price.text})` : ''}.`
    return prev ? `${re} ${compareWith(prev, x, seed, who(prev, '설계가 다른 그 전 제품'))}` : re
  }
  return compareWith(p, x, seed, who(p))
}
