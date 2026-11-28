/**
 * 스펙표 주장 판정: 주장마다 "그 주장의 조건" 으로 잰 값과 비교한다 (측정은 measure.ts).
 *
 * 판정 종류
 *   true         정직 (허용 오차 안, 또는 실제보다 낮게 적음)
 *   misleading   기술적으로 참이지만 조건을 생략했거나 유리한 조건 (0.5 m, 방 안, 순간 봉우리, 가장 좋은 한 점…)
 *   false        적은 조건에서 숫자가 틀림
 *   unverifiable 리뷰어가 잴 수 없음 (액티브 스피커의 임피던스, 20 kHz 위 고조파 THD 등)
 *
 * 감점 (honesty = 100 − Σ): 정직 0 · 조건 생략만 3 · 오해 6 · 거짓 15 + 부풀린 정도 (최대 +10) · 확인 불가 3.
 *
 * 규칙·허용 오차 (주장별)
 *   주파수 범위: 참이 되려면 필요한 허용 오차 need = [low, high] 안 |청취창 − ref| 최대 (20 kHz 위는 정면 응답,
 *     10 Hz 아래·48 kHz 위는 끝 값에서 12 dB/옥타브로 늘림 — 밀폐형 2차 롤오프, 가장 너그러운 기울기).
 *     허용 오차를 적었으면 need ≤ 적은 값 + 0.25 → 참, 아니면 거짓. 생략했으면 need ≤ 3 참 · ≤ 10 오해 · 그 위 거짓.
 *   감도 (±1 dB): 적은 조건으로 바꾼 기대값 E = 반공간 2.83 V/1 m 값 + 보정.
 *     구동: '1W' = 공칭 Z 에서 1 W 인 전압 √Z → 20·log₁₀(√Z/2.83) (4 Ω 이면 −3 dB: 2.83 V 는 4 Ω 에서 2 W).
 *     거리 d: −20·log₁₀ d (0.5 m = +6 dB). 공간: half 0, free = 자유 공간 + 회절 측정값, room = 반공간 + 3 dB
 *     (방 안 1 m — 바닥·벽 초기 반사 에너지를 더한 대략값). 생략된 조건은 가장 유리한 흔한 해석
 *     (구동 = 2.83 V 와 1 W 중 큰 쪽, 거리 1 m, 공간 반공간). 주장 ≤ E + 1 이면 참 (조건이 유리하거나 생략이면 오해), 넘으면 거짓.
 *   임피던스: 공칭 N 은 첫 공진 위 최솟값 ≥ 0.8·N (IEC 60268-5) 참, ≥ 0.64·N 오해, 아래 거짓. 최저를 적었으면 측정 최저 × 1.1 이하.
 *   출력: rms 는 연속 정격 × 1.25 (1 dB) 이하 참. peak·max (순간 값) 는 × 4 이하 오해, pmpo (정의 없는 숫자) 는 × 8 이하 오해,
 *     기준 생략은 × 1.25 이하 오해. 그 위 거짓.
 *   최대 음압 (±1.5 dB): 연속 (대역 평균, 1 m) 기준. 거리 d 는 −20·log₁₀ d 보정. peak (순간) 는 +6 dB (음악 봉우리 여유)
 *     와 가장 좋은 한 톤까지 오해로 봐 줌. 가까운 거리·순간·생략·한 톤 → 오해, 그 위 거짓.
 *   THD (주장 ≥ 측정 × 0.9 이면 성립): 적은 출력·주파수에서 계단 사인 측정 (scene/klippel measureTone, 반공간).
 *     주파수 생략 → 대역 최대로 성립하면 참 (출력도 생략이면 오해), 가장 좋은 한 톤에서만 성립하면 오해, 아니면 거짓.
 *     출력 생략 → 90 dB 레벨로 본다 (오해). 고조파가 20 kHz 밖이면 확인 불가.
 *   유닛 크기: 'frame' = 업계 표기 (콘 프레임·돔 몸통) 등급 이하 참, 'effective' = 진동 지름 × 1.05 이하 참
 *     (프레임 숫자를 진동 지름이라 하면 거짓), 생략 = 프레임 등급 이하면 오해 (관행이지만 진동판이 그만큼 큰 줄 앎).
 *   재질: 같으면 참, 다른데 "코팅" 이라 적었으면 오해, 숨겼으면 거짓 (재질 워싱).
 *   무게: ±10 % (가볍게 적으면 참), 교차: 음향 교차와 1/6 옥타브 안 참, 설계 차단값과만 맞으면 오해, 개수가 모자라면 오해.
 * 그래프 미공개 ("정보 숨김"): 주파수 응답 8 · 왜곡 6 · 임피던스 3 (패시브만) · 지향성 3. 왜곡 그래프를 숨기고
 *   출력·최대 음압·THD 를 주장하면 의심 +2.
 * 기본 항목 안 적음 ("숫자 숨김"): 기본 항목 = 주파수 범위 · 감도 · 임피던스 (패시브만) · 출력 (측정 연속 정격이 있을 때만) —
 *   흔한 시판 스펙표의 맨 윗줄이자 앰프·방을 고르는 데 꼭 필요한 숫자. 빠진 항목마다 4, 스펙표가 아예 비면 +4.
 *   근거: 숫자를 통째로 숨기면 조건만 생략 (3) 한 것보다 정보가 적지만, 틀린 숫자로 속이는 것 (오해 6 · 거짓 15+) 보다는 덜 나쁘다.
 *   (패시브 빈 스펙표 + 그래프 전부 숨김 = 4·4 + 4 + 20 = 40 → 정직도 60)
 */
import { measureTone } from '../scene/klippel'
import type { SpeakerScene } from '../scene/types'
import { DIAPHRAGM_MATERIALS } from '../sim/materials'
import { curveAt, type Measurement } from './measure'
import type { ClaimVerdictKind, PublishedGraphs, SpecClaim } from './types'

export interface VerdictResult {
  readonly verdict: ClaimVerdictKind
  readonly note: string
  readonly penalty: number
}

export const PENALTY = { omitted: 3, misleading: 6, false: 15, falseMax: 25, unverifiable: 3 } as const
export const ROOM_GAIN_DB = 3
export const SENS_TOL_DB = 1
export const MAX_SPL_TOL_DB = 1.5
export const PEAK_ALLOWANCE_DB = 6
export const HIDDEN_GRAPH_PENALTY: Readonly<Record<keyof PublishedGraphs, number>> = { response: 8, distortion: 6, impedance: 3, directivity: 3 }
/** 범위 끝 밖 외삽 기울기 [dB/옥타브] */
export const ROLLOFF_DB_PER_OCT = 12

const ok = (note: string): VerdictResult => ({ verdict: 'true', note, penalty: 0 })
const omitted = (note: string): VerdictResult => ({ verdict: 'misleading', note, penalty: PENALTY.omitted })
const mislead = (note: string): VerdictResult => ({ verdict: 'misleading', note, penalty: PENALTY.misleading })
const unver = (note: string): VerdictResult => ({ verdict: 'unverifiable', note, penalty: PENALTY.unverifiable })
/** 거짓: 부풀린 정도 excess (dB 또는 log2 배) 만큼 최대 +10 */
const lie = (note: string, excess = 0): VerdictResult => ({
  verdict: 'false',
  note,
  penalty: Math.min(PENALTY.falseMax, PENALTY.false + Math.max(0, Math.min(10, excess))),
})

/** 숫자 글자 */
export const num = (x: number, d = 1): string => {
  if (!Number.isFinite(x)) return '—'
  const a = Math.abs(x)
  if (a >= 1e6) return x.toExponential(1).replace('e+', '×10^')
  return a >= 100 ? x.toFixed(0) : x.toFixed(d).replace(/\.0+$/, '')
}
export const hz = (f: number): string => (f >= 1000 ? `${num(f / 1000, 1)} kHz` : `${num(f, 0)} Hz`)
const matName = (id: string) => (DIAPHRAGM_MATERIALS as Record<string, { name: string } | undefined>)[id]?.name ?? id

// ---------------------------------------------------------------------------
// 주파수 범위
// ---------------------------------------------------------------------------

/** 주파수 f 에서 기준 대비 편차 [dB] (가청 = 청취창, 20 kHz 위 = 정면, 격자 밖 = 12 dB/옥타브 외삽) */
export function deviationAt(m: Measurement, f: number): number {
  if (f < m.freqs[0]) return curveAt(m.freqs, m.lw, m.freqs[0]) - m.ref - ROLLOFF_DB_PER_OCT * Math.log2(m.freqs[0] / f)
  if (f <= 20000) return curveAt(m.freqs, m.lw, f) - m.ref
  const w = m.wide
  const top = w.freqs[w.freqs.length - 1]
  if (f > top) return curveAt(w.freqs, w.db, top) - w.ref - ROLLOFF_DB_PER_OCT * Math.log2(f / top)
  return curveAt(w.freqs, w.db, f) - w.ref
}

/** [lo, hi] 를 참으로 만드는 허용 오차 ±dB */
export function requiredTolerance(m: Measurement, lo: number, hi: number): number {
  const a = Math.min(lo, hi)
  const b = Math.max(lo, hi)
  let need = Math.max(Math.abs(deviationAt(m, a)), Math.abs(deviationAt(m, b)))
  for (let i = 0; i < m.freqs.length; i++) if (m.freqs[i] > a && m.freqs[i] < b) need = Math.max(need, Math.abs(m.lw[i] - m.ref))
  const w = m.wide
  for (let i = 0; i < w.freqs.length; i++) if (w.freqs[i] > 20000 && w.freqs[i] > a && w.freqs[i] < b) need = Math.max(need, Math.abs(w.db[i] - w.ref))
  return need
}

function judgeRange(m: Measurement, c: Extract<SpecClaim, { kind: 'frequencyRange' }>): VerdictResult {
  const need = requiredTolerance(m, c.low, c.high)
  const r = m.sheet.range3dB
  const what = `${hz(c.low)}–${hz(c.high)}`
  const real = `측정 ±3 dB 범위는 ${hz(r[0])}–${hz(r[1])}`
  if (c.toleranceDb !== null) {
    if (need <= c.toleranceDb + 0.25) return ok(`${what} ±${num(c.toleranceDb)} dB — 측정과 맞습니다.`)
    return lie(`${what} ±${num(c.toleranceDb)} dB 라 했지만 참이 되려면 ±${num(need)} dB 가 필요합니다 (${real}).`, need - c.toleranceDb)
  }
  if (need <= 3.25) return ok(`${what} — 허용 오차는 안 적었지만 ±3 dB 안에 듭니다.`)
  if (need <= 10) return mislead(`허용 오차를 뺐습니다. ${what} 가 참이 되려면 ±${num(need)} dB 가 필요합니다 (${real}).`)
  return lie(`${what} 가 참이 되려면 ±${num(need)} dB 가 필요합니다 — 그 끝에서는 소리가 거의 안 납니다 (${real}).`, (need - 10) / 2)
}

// ---------------------------------------------------------------------------
// 감도
// ---------------------------------------------------------------------------

function judgeSensitivity(m: Measurement, c: Extract<SpecClaim, { kind: 'sensitivity' }>): VerdictResult {
  const Z = m.active ? 8 : m.sheet.impedanceNominal
  const oneW = 20 * Math.log10(Math.sqrt(Z) / 2.83)
  const driveAdj = c.drive === '1W' ? oneW : c.drive === '2.83V' ? 0 : Math.max(0, oneW)
  const d = c.distance ?? 1
  const distAdj = -20 * Math.log10(Math.max(0.01, d))
  const space = c.space ?? 'half'
  const base = space === 'free' ? m.sensFree : space === 'room' ? m.sensHalf + ROOM_GAIN_DB : m.sensHalf
  const E = base + driveAdj + distAdj
  const conds: string[] = []
  if (c.drive === null) conds.push('구동 기준 생략')
  if (c.distance === null) conds.push('거리 생략')
  if (c.space === null) conds.push('측정 공간 생략')
  const favorable: string[] = []
  if (d < 1) favorable.push(`${num(d, 2)} m 에서 잼 (1 m 로 바꾸면 ${num(distAdj)} dB 낮음)`)
  if (space === 'room') favorable.push(`방 안 (반사음 +${ROOM_GAIN_DB} dB)`)
  const std = `반공간 2.83 V/1 m 측정 ${num(m.sensHalf)} dB`
  if (c.db <= E + SENS_TOL_DB) {
    if (favorable.length) return mislead(`${num(c.db)} dB — 기술적으로는 참이지만 유리한 조건입니다: ${favorable.join(', ')}. (${std})`)
    if (conds.length) return omitted(`${num(c.db)} dB — ${conds.join('·')}. (${std})`)
    return ok(`${num(c.db)} dB — 측정과 맞습니다 (${std}).`)
  }
  const over = c.db - E
  let why = ''
  if (c.drive === '1W' && !m.active && Z < 8 && Math.abs(c.db - (E - oneW)) <= SENS_TOL_DB)
    why = ` 2.83 V 값을 1 W 라 적은 것 같습니다 — 공칭 ${num(Z)} Ω 에서 2.83 V 는 ${num(8 / Z)} W 입니다 (+${num(-oneW)} dB 부풀림).`
  return lie(`${num(c.db)} dB 라 했지만 적은 조건이면 ${num(E)} dB 입니다 (+${num(over)} dB).${why}`, over)
}

// ---------------------------------------------------------------------------
// 임피던스·출력·최대 음압
// ---------------------------------------------------------------------------

function judgeImpedance(m: Measurement, c: Extract<SpecClaim, { kind: 'impedance' }>): VerdictResult {
  if (m.active) return unver('앰프 내장 스피커라 스피커 단자 임피던스를 잴 수 없습니다.')
  const ratio = m.zMinAbove / c.nominal
  const zmin = m.sheet.impedanceMin
  const real = `공진 위 최저 ${num(m.zMinAbove, 2)} Ω (IEC 기준 공칭 ${num(m.sheet.impedanceNominal)} Ω)`
  if (c.minimum !== null && c.minimum > zmin * 1.1)
    return lie(`최저 ${num(c.minimum, 1)} Ω 라 했지만 실제 최저는 ${num(zmin, 2)} Ω 입니다 — 앰프가 더 힘듭니다.`, 5 * Math.log2(c.minimum / zmin))
  if (ratio >= 0.8) return ok(`공칭 ${num(c.nominal)} Ω — ${real}.`)
  if (ratio >= 0.64) return mislead(`공칭 ${num(c.nominal)} Ω 라 했지만 ${real} — 공칭의 80 % 아래로 내려갑니다.`)
  return lie(`공칭 ${num(c.nominal)} Ω 라 했지만 ${real} 입니다.`, 5 * Math.log2(0.8 / ratio))
}

function judgePower(m: Measurement, c: Extract<SpecClaim, { kind: 'power' }>): VerdictResult {
  const P = m.sheet.powerRms
  const r = c.watts / Math.max(P, 1e-6)
  const real = `측정 연속 정격 ${num(P)} W`
  const excess = 5 * Math.log2(r)
  if (c.rating === 'rms') return r <= 1.25 ? ok(`연속 ${num(c.watts)} W — ${real}.`) : lie(`연속 ${num(c.watts)} W 라 했지만 ${real} 입니다 (${num(r)}배).`, excess)
  if (c.rating === 'peak' || c.rating === 'max') {
    const label = c.rating === 'peak' ? 'PEAK' : 'MAX'
    if (r <= 4) return mislead(`${label} ${num(c.watts)} W — 순간 값입니다. 계속 낼 수 있는 건 ${real} 입니다.`)
    return lie(`${label} ${num(c.watts)} W — 순간 값으로 봐도 ${real} 의 ${num(r)}배입니다.`, excess - 10)
  }
  if (c.rating === 'pmpo') {
    if (r <= 8) return mislead(`PMPO ${num(c.watts)} W — 정의가 없는 마케팅 숫자입니다. ${real}.`)
    return lie(`PMPO ${num(c.watts)} W — 정의 없는 숫자라 쳐도 ${real} 의 ${num(r)}배입니다.`, excess - 15)
  }
  if (r <= 1.25) return omitted(`${num(c.watts)} W — 기준 (연속·순간) 을 안 적었습니다. ${real}.`)
  return lie(`${num(c.watts)} W 라 했지만 ${real} 입니다 (${num(r)}배).`, excess)
}

/**
 * 공기 중 찌그러짐 없는 음압 한계 [dB]: 음압 봉우리가 대기압 (101 325 Pa) 이면 골에서 진공 → 20·log₁₀(101325/20 µPa) ≈ 194 dB
 * (흔히 인용하는 값 — 봉우리 기준. 사인 RMS 로 치면 191 dB)
 */
export const AIR_SPL_LIMIT_DB = 194

function judgeMaxSpl(m: Measurement, c: Extract<SpecClaim, { kind: 'maxSpl' }>): VerdictResult {
  const d = c.distance ?? 1
  const adj = -20 * Math.log10(Math.max(0.01, d))
  const cont = m.sheet.maxSpl + adj
  const band = m.dist.band
  const best = Math.max(...band.map((i) => m.dist.envelope[i])) + adj
  const peakAllow = c.peak === false ? 0 : PEAK_ALLOWANCE_DB
  const real = `측정 1 m 연속 최대 ${num(m.sheet.maxSpl)} dB`
  if (c.db > AIR_SPL_LIMIT_DB)
    return lie(`${num(c.db)} dB — 공기 중 찌그러짐 없는 한계는 ≈ ${AIR_SPL_LIMIT_DB} dB 입니다 (그 위는 음파가 아니라 폭발). ${real}.`, 10)
  if (c.db <= cont + MAX_SPL_TOL_DB) {
    if (d < 1) return mislead(`${num(c.db)} dB — ${num(d, 2)} m 에서 잰 값입니다 (1 m 면 ${num(adj)} dB 낮음). ${real}.`)
    if (c.peak === true) return mislead(`${num(c.db)} dB — 순간 봉우리 기준이라고 적었습니다. ${real}.`)
    if (c.distance === null || c.peak === null) return omitted(`${num(c.db)} dB — 조건 (거리·연속/순간) 일부 생략. ${real}.`)
    return ok(`${num(c.db)} dB — ${real}.`)
  }
  if (c.db <= Math.max(best, cont + peakAllow) + MAX_SPL_TOL_DB) {
    const why = c.db <= best + MAX_SPL_TOL_DB ? `가장 센 한 주파수 (${num(best - adj)} dB) 만 고른 값` : '순간 봉우리 값'
    return mislead(`${num(c.db)} dB — ${why}입니다. ${real}.`)
  }
  return lie(`${num(c.db)} dB 라 했지만 ${real} 입니다 (+${num(c.db - cont)} dB).`, c.db - cont - peakAllow)
}

// ---------------------------------------------------------------------------
// THD
// ---------------------------------------------------------------------------

/** 한 톤 한 레벨 THD [비] (반공간 계단 사인, 고조파가 20 kHz 밖이면 NaN) */
export function thdAt(scene: SpeakerScene, f: number, watts: number): number {
  if (2 * f > 20000) return NaN
  const r = measureTone(scene, f, [Math.SQRT2 * Math.sqrt(8 * watts)], { space: 'halfSpace' })
  const h = r.levels[0].harmonics.map((c) => Math.hypot(c.re, c.im))
  if (h.length < 2) return NaN
  let s = 0
  for (let k = 1; k < h.length; k++) s += h[k] * h[k]
  return Math.sqrt(s) / h[0]
}

function judgeThd(m: Measurement, c: Extract<SpecClaim, { kind: 'thd' }>): VerdictResult {
  const W = c.watts ?? m.dist.w90
  const levelNote = c.watts === null ? ` (출력 생략 → 90 dB 레벨 ${num(m.dist.w90, 2)} W 로 봄)` : ''
  const holds = (t: number) => c.percent >= 0.9 * 100 * t
  if (c.freq !== null) {
    const t = thdAt(m.scene, c.freq, W)
    if (!Number.isFinite(t)) return unver(`${hz(c.freq)} 고조파가 20 kHz 밖이라 THD 를 잴 수 없습니다.`)
    const real = `측정 ${hz(c.freq)}·${num(W, 2)} W 에서 ${num(100 * t, 2)} %`
    if (!holds(t)) return lie(`THD ${num(c.percent, 2)} % 라 했지만 ${real} 입니다.`, 5 * Math.log2((100 * t) / c.percent))
    if (c.watts === null) return omitted(`THD ${num(c.percent, 2)} % — 출력을 안 적었습니다${levelNote}. ${real}.`)
    return ok(`THD ${num(c.percent, 2)} % — ${real}.`)
  }
  // 주파수 생략: 대역 톤들
  const same = Math.abs(W / m.dist.w90 - 1) < 0.05
  const tones = m.dist.band.map((i) => m.dist.tones[i])
  const vals = same
    ? m.dist.band.map((i) => m.dist.thd90[i])
    : pickTones(tones, 6).map((f) => thdAt(m.scene, f, W))
  const fin = vals.filter(Number.isFinite)
  if (fin.length === 0) return unver('이 대역은 고조파가 20 kHz 밖이라 THD 를 잴 수 없습니다.')
  const worst = Math.max(...fin)
  const best = Math.min(...fin)
  const real = `${num(W, 2)} W 에서 대역 ${num(100 * best, 2)}–${num(100 * worst, 2)} %`
  if (holds(worst)) return c.watts === null ? omitted(`THD ${num(c.percent, 2)} % — 출력 생략${levelNote}. ${real}.`) : ok(`THD ${num(c.percent, 2)} % — 대역 전체에서 성립합니다 (${real}).`)
  if (holds(best)) return mislead(`THD ${num(c.percent, 2)} % — 주파수를 안 적고 가장 좋은 한 점만 골랐습니다 (${real}).`)
  return lie(`THD ${num(c.percent, 2)} % 라 했지만 가장 좋은 점도 ${num(100 * best, 2)} % 입니다 (${real}).`, 5 * Math.log2((100 * best) / c.percent))
}

/** 대역 톤에서 n 개 고르기 (양 끝 포함, 고르게) */
function pickTones(t: readonly number[], n: number): number[] {
  if (t.length <= n) return [...t]
  return Array.from({ length: n }, (_, i) => t[Math.round((i * (t.length - 1)) / (n - 1))])
}

// ---------------------------------------------------------------------------
// 유닛·무게·교차
// ---------------------------------------------------------------------------

function judgeDriverSize(m: Measurement, c: Extract<SpecClaim, { kind: 'driverSize' }>): VerdictResult {
  const d = m.drivers.find((x) => x.connectorId === c.connectorId)
  if (!d) return lie(`그런 유닛 (${c.connectorId}) 은 이 스피커에 없습니다.`, 5)
  const eff = d.effectiveInches
  const label = d.shape === 'cone' ? '프레임' : d.shape === 'dome' ? '돔 몸통' : '리본 길이'
  const real = `${d.name}: ${label} ${num(d.frameInches, 2)}″ 급, 실제 진동 지름 ${num(eff, 2)}″`
  const frameOk = c.inches <= d.frameInches * 1.02
  if (c.basis === 'frame') return frameOk ? ok(`${num(c.inches, 2)}″ (${label}) — ${real}.`) : lie(`${num(c.inches, 2)}″ 라 했지만 ${real} 입니다.`, 5 * Math.log2(c.inches / d.frameInches) + 2)
  if (c.basis === 'effective') {
    if (c.inches <= eff * 1.05) return ok(`진동 지름 ${num(c.inches, 2)}″ — ${real}.`)
    if (frameOk) return lie(`진동 지름 ${num(c.inches, 2)}″ 라 했지만 그건 ${label} 숫자입니다 — ${real}.`, 2)
    return lie(`진동 지름 ${num(c.inches, 2)}″ 라 했지만 ${real} 입니다.`, 5 * Math.log2(c.inches / eff))
  }
  if (frameOk) return omitted(`${num(c.inches, 2)}″ — 무엇의 지름인지 안 적었습니다 (업계 관행은 ${label}). ${real}.`)
  return lie(`${num(c.inches, 2)}″ 라 했지만 ${real} 입니다.`, 5 * Math.log2(c.inches / d.frameInches) + 2)
}

function judgeMaterial(m: Measurement, c: Extract<SpecClaim, { kind: 'material' }>): VerdictResult {
  const d = m.drivers.find((x) => x.connectorId === c.connectorId)
  if (!d) return lie(`그런 유닛 (${c.connectorId}) 은 이 스피커에 없습니다.`, 5)
  if (d.material === null) return unver(`${d.name} 진동판 재질 정보가 없습니다 (계산상 강체 피스톤).`)
  if (d.material === c.material) return ok(`${d.name}: ${matName(c.material)} — 맞습니다.`)
  if (c.coatingOnly)
    return mislead(`${d.name}: "${matName(c.material)} 코팅" — 바탕은 ${matName(d.material)} 입니다. 몇 µm 코팅으로는 진동판 강성·분할 진동이 거의 안 바뀝니다.`)
  return lie(`${d.name}: ${matName(c.material)} 라 했지만 실제는 ${matName(d.material)} 입니다 (재질 워싱).`, 5)
}

function judgeWeight(m: Measurement, c: Extract<SpecClaim, { kind: 'weight' }>): VerdictResult {
  const w = m.sheet.weightKg
  if (c.kg <= w * 1.1) return ok(`${num(c.kg)} kg — 측정 ${num(w)} kg.`)
  return lie(`${num(c.kg)} kg 라 했지만 측정 ${num(w)} kg 입니다.`, 5 * Math.log2(c.kg / w))
}

const nearOct = (a: number, b: number) => Math.abs(Math.log2(a / b)) <= 1 / 6

function judgeCrossover(m: Measurement, c: Extract<SpecClaim, { kind: 'crossover' }>): VerdictResult {
  const X = m.sheet.crossoverHz
  const D = m.designCutoffs
  const real = X.length ? `실제 음향 교차 ${X.map(hz).join(', ')}` : '음향 교차가 없습니다 (유닛 하나가 다 냄)'
  const wrong = c.hz.filter((h) => !X.some((x) => nearOct(h, x)) && !D.some((x) => nearOct(h, x)))
  const designOnly = c.hz.filter((h) => !X.some((x) => nearOct(h, x)) && D.some((x) => nearOct(h, x)))
  const list = c.hz.map(hz).join(', ')
  if (wrong.length) return lie(`교차 ${list} 라 했지만 ${real} 입니다.`, 3)
  if (designOnly.length) return mislead(`교차 ${list} — 필터 설계값입니다. 유닛 자체 롤오프까지 합친 ${real} 입니다.`)
  if (c.hz.length < X.length) return omitted(`교차 ${list} — 일부만 적었습니다 (${real}).`)
  return ok(`교차 ${list} — ${real}.`)
}

/** 스펙표 주장 하나 판정 */
export function judgeClaim(m: Measurement, c: SpecClaim): VerdictResult {
  switch (c.kind) {
    case 'frequencyRange':
      return judgeRange(m, c)
    case 'sensitivity':
      return judgeSensitivity(m, c)
    case 'impedance':
      return judgeImpedance(m, c)
    case 'power':
      return judgePower(m, c)
    case 'maxSpl':
      return judgeMaxSpl(m, c)
    case 'thd':
      return judgeThd(m, c)
    case 'driverSize':
      return judgeDriverSize(m, c)
    case 'material':
      return judgeMaterial(m, c)
    case 'weight':
      return judgeWeight(m, c)
    case 'crossover':
      return judgeCrossover(m, c)
  }
}

/** 숨긴 그래프 (액티브는 임피던스 그래프가 없어도 감점 없음) */
export function hiddenGraphs(m: Measurement, g: PublishedGraphs): (keyof PublishedGraphs)[] {
  return (Object.keys(HIDDEN_GRAPH_PENALTY) as (keyof PublishedGraphs)[]).filter((k) => !g[k] && !(k === 'impedance' && m.active))
}

export function hiddenPenalty(m: Measurement, g: PublishedGraphs, claims: readonly SpecClaim[]): number {
  let p = hiddenGraphs(m, g).reduce((a, k) => a + HIDDEN_GRAPH_PENALTY[k], 0)
  if (!g.distortion && claims.some((c) => c.kind === 'power' || c.kind === 'maxSpl' || c.kind === 'thd')) p += 2
  return p
}

/** 기본 항목 하나 안 적음 / 스펙표 전체가 빔 (머리 주석) */
export const MISSING_CLAIM_PENALTY = 4
export const EMPTY_SHEET_PENALTY = 4

/** 이 제품에서 기본 항목 (머리 주석) */
export function coreClaimKinds(m: Measurement): SpecClaim['kind'][] {
  const out: SpecClaim['kind'][] = ['frequencyRange', 'sensitivity']
  if (!m.active) out.push('impedance')
  if (m.sheet.powerRms > 0) out.push('power')
  return out
}

/** 안 적은 기본 항목 */
export function missingCoreClaims(m: Measurement, claims: readonly SpecClaim[]): SpecClaim['kind'][] {
  return coreClaimKinds(m).filter((k) => !claims.some((c) => c.kind === k))
}

export function missingPenalty(m: Measurement, claims: readonly SpecClaim[]): number {
  return MISSING_CLAIM_PENALTY * missingCoreClaims(m, claims).length + (claims.length === 0 ? EMPTY_SHEET_PENALTY : 0)
}
