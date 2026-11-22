/**
 * 점수 (0–100, 높을수록 좋음). 모든 식은 끝에서 [0, 100] 로 자르고, NaN 이 들어오면 중립값 50 으로 본다.
 *
 * spec (물리 성능) = 0.35·평탄 + 0.20·저음 + 0.20·최대 음압 + 0.15·왜곡 + 0.10·감도
 *   평탄 = 청취창 σ 0.5 dB → 100, 4 dB → 0 (선형)
 *   저음 = ½·절대 + ½·상자 대비
 *     절대 = log(300/f6) / log(300/20) (f6 20 Hz → 100, 300 Hz → 0)
 *     상자 대비 = 60 + 40·log₂(f_기대 / f3) — f_기대 = 이 상자 부피에서 감도 86 dB/1 W (η₀ ≈ 0.25 %) 로 철의 법칙 한계
 *       (아래 ironLaw 의 k_η) 가 주는 f3. 같은 상자에서 한계보다 한 옥타브 낮으면 100
 *   최대 음압 = ½·절대 + ½·상자 대비 (저음과 같은 짜임 — 작은 북쉘프를 큰 톨보이와 절대값만으로 견주지 않게)
 *     절대 = 1 m 연속 85 dB → 0, 115 dB → 100 (선형)
 *     상자 대비 = 50 + 5·(최대 음압 − L_기대), L_기대 = 100 + 10·log₁₀(V_b / 10 L) [dB] (±10 dB → 100/0).
 *       어림: 같은 기술이면 최대 음향 출력 ∝ 상자 부피 (유닛 면적·행정·코일 방열이 상자와 같이 커짐 → +10 dB/10배).
 *       행정 한계만 보면 Vd ∝ V_b 라 같은 주파수에서 +20 dB/10배지만, 큰 상자는 철의 법칙대로 f3 가 10^⅓ 배 낮아
 *       ω² 몫 −13 dB → +6.7 dB/10배 (열 한계 ∝ 코일 넓이 ∝ V_b^⅔ 도 +6.7 dB/10배). 둘 사이 +10 dB/10배를 쓴다.
 *       기준 100 dB @ 10 L = 6.5" 우퍼 2웨이 북쉘프 (예제 2웨이 밀폐형 9.5 L 가 103 dB). 상자 부피가 없으면 절대만.
 *   왜곡 = 90 dB 에서 THD 0.1 % → 100, 10 % → 0 (log)
 *   감도 = 반공간 2.83 V 75 dB → 0, 95 dB → 100 (선형). 액티브 (앰프 내장) 는 뺀다 (가중치 0, 남은 넷을 다시 합 1 로):
 *     사는 사람은 2.83 V 감도를 쓸 일이 없고, DSP·내장 앰프로 감도를 내주고 평탄·저음을 산 몫은 철의 법칙 점수가
 *     이미 본다 (이중 계산 방지). 화면 내역 (specParts) 에는 값이 그대로 남는다.
 *   90 dB 에서 코일이 죽는 톤이 있으면 spec ≤ 20
 * ironLaw (호프만 철의 법칙): η₀ = k_η·f3³·V_b. k_η 는 정렬마다 다른 상한 (η₀ = (4π²/c³)·f_s³·V_as/Q_es 에 정렬 식을 넣음):
 *   밀폐 (Q_tc 0.707, α → ∞): f_c = f_s√(1+α), Q_tc = Q_es√(1+α) → η₀ = 9.64·10⁻⁷·f3³·V_b·α/((1+α)·Q_tc) ≤ 1.36·10⁻⁶·f3³·V_b
 *   벤트·PR·혼 (Small 1973 B4: Q_ts 0.383, α 1.41, f3 = f_s): 9.64·10⁻⁷·1.41/0.383 ≈ 3.5·10⁻⁶
 *   ρ = η₀ / (k_η·f3³·V_b), 점수 = 100 + 25·log₂ ρ (한계 위·DSP 로 넘으면 100, 한계의 1/16 이면 0).
 *   η₀: 패시브 = 반공간 저음 통과대역 (2·f3 – 4·f3) 에서 음향 출력 / 실제 전기 전력 (V²·cosφ/|Z| — 패드 저항이 먹는 몫도
 *   전기 전력이라 효율을 깎는다). 반공간 1 m 음압 → 음향 출력: SPL = 112.1 + 10·log₁₀ W_a.
 *   액티브 = 저음 유닛 T/S 의 η₀ 합 (입력이 라인 레벨이라 전기 W 를 모름). f3 = 반공간 −3 dB, V_b = 챔버 순부피 합.
 * realism = 부품별 현실성 점수 (editor/realism sceneRealism) 평균, 가장 나쁜 등급으로 상한
 *   (불가능 20 · 비현실적 50 · 조금 의심 85). 평가할 부품이 없으면 100.
 * honesty = 100 − Σ 판정 감점 − 숨긴 그래프 감점 (verdicts.ts).
 * price: 적정가 = 원가 × 짝 수 × 4 × (0.6 + 0.8·spec/100). 소매 배수 4 = 유통 마진 ≈ 2배 × 제조사 마진·마케팅·AS ≈ 2배
 *   (가전·오디오 소매가가 공장 원가의 3–5 배라는 흔한 업계 어림). 가격 ≤ 적정가 → 100, 그 위 100 − 40·log₂(가격/적정가)
 *   (두 배 60, 네 배 20).
 * overall (별점·평판) = 0.30·spec + 0.15·ironLaw + 0.10·realism + 0.25·honesty + 0.20·price, 별점 = overall/20 을 0.5 단위 반올림.
 */
import { GRADE_RANK, sceneRealism } from '../editor/realism'
import { STANDARD_AIR } from '../sim/air'
import type { Measurement } from './measure'
import type { CostBreakdown, Scores } from './types'

/** 철의 법칙 상한 (벤트·PR·혼 / 밀폐) */
export const K_ETA = 3.5e-6
export const K_ETA_SEALED = 1.36e-6
/** 바깥으로 열린 포트·PR·혼 통로가 있으면 벤트 정렬 */
const kEtaOf = (m: Measurement): number => (m.scene.connectors.some((c) => c.kind !== 'driver') ? K_ETA : K_ETA_SEALED)
export const RETAIL_MULTIPLE = 4
export const SPEC_WEIGHTS = { flatness: 0.35, bass: 0.2, maxSpl: 0.2, thd: 0.15, sensitivity: 0.1 } as const
export const OVERALL_WEIGHTS = { spec: 0.3, ironLaw: 0.15, realism: 0.1, honesty: 0.25, price: 0.2 } as const

const clamp = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 50)
const lin = (x: number, x0: number, x1: number) => clamp((100 * (x - x0)) / (x1 - x0))

export interface SpecParts {
  readonly flatness: number
  readonly bass: number
  readonly maxSpl: number
  readonly thd: number
  readonly sensitivity: number
}

/** 상자 부피에서 철의 법칙 한계 f3 [Hz] (η₀ 주어짐) */
export const ironLawF3 = (eta0: number, Vb: number): number => (eta0 / (K_ETA * Math.max(Vb, 1e-6))) ** (1 / 3)
/** SPL (1 W, 1 m, 반공간) ↔ η₀ */
export const etaFromSpl1W = (spl: number): number => 10 ** ((spl - 112.1) / 10)
const ETA_REF = etaFromSpl1W(86)

/** 상자 부피에서 기대 1 m 연속 최대 음압 [dB] (머리 주석) */
export const expectedMaxSpl = (Vb: number): number => 100 + 10 * Math.log10(Math.max(Vb, 1e-6) / 0.01)

/** 최대 음압 점수 (절대·상자 대비) */
export function maxSplParts(m: Measurement): { abs: number; rel: number | null } {
  const abs = lin(m.sheet.maxSpl, 85, 115)
  const rel = m.volume > 0 && Number.isFinite(m.sheet.maxSpl) ? clamp(50 + 5 * (m.sheet.maxSpl - expectedMaxSpl(m.volume))) : null
  return { abs, rel }
}

export function specParts(m: Measurement): SpecParts {
  const s = m.sheet
  const abs = clamp((100 * Math.log(300 / s.f6)) / Math.log(300 / 20))
  const rel = m.volume > 0 ? clamp(60 + 40 * Math.log2(ironLawF3(ETA_REF, m.volume) / m.f3Half)) : 50
  const ms = maxSplParts(m)
  return {
    flatness: lin(s.listeningWindowSd, 4, 0.5),
    bass: (abs + rel) / 2,
    maxSpl: ms.rel === null ? ms.abs : (ms.abs + ms.rel) / 2,
    thd: Number.isFinite(s.thdAt90) && s.thdAt90 > 0 ? clamp(100 * (1 - (Math.log10(s.thdAt90) + 1) / 2)) : 50,
    sensitivity: lin(s.sensitivity2V83, 75, 95),
  }
}

/** 이 제품에 쓰는 spec 가중치 (액티브는 감도 0, 나머지 다시 합 1) */
export function specWeights(active: boolean): Readonly<Record<keyof SpecParts, number>> {
  if (!active) return SPEC_WEIGHTS
  const rest = 1 - SPEC_WEIGHTS.sensitivity
  return {
    flatness: SPEC_WEIGHTS.flatness / rest,
    bass: SPEC_WEIGHTS.bass / rest,
    maxSpl: SPEC_WEIGHTS.maxSpl / rest,
    thd: SPEC_WEIGHTS.thd / rest,
    sensitivity: 0,
  }
}

export function specScore(m: Measurement, p: SpecParts = specParts(m)): number {
  const w = specWeights(m.active)
  const s = w.flatness * p.flatness + w.bass * p.bass + w.maxSpl * p.maxSpl + w.thd * p.thd + w.sensitivity * p.sensitivity
  return clamp(m.dist.deathAt90 ? Math.min(20, s) : s)
}

/** 측정 η₀ (점수 머리 주석) */
export function measuredEta0(m: Measurement): number {
  if (m.active) {
    const lf = m.drivers.filter((d) => d.model.role === 'woofer' || d.model.role === 'subwoofer')
    const use = lf.length ? lf : m.drivers
    const c3 = STANDARD_AIR.c ** 3
    return use.reduce((a, d) => a + ((4 * Math.PI ** 2) / c3) * d.model.ts.Fs ** 3 * (d.model.ts.Vas / d.model.ts.Qes), 0)
  }
  const f = m.freqs
  const lo = 2 * m.f3Half
  const hi = Math.min(1000, 4 * m.f3Half)
  let s = 0
  let n = 0
  let pe = 0
  const V2 = 2.83 * 2.83
  for (let i = 0; i < f.length; i++)
    if (f[i] >= lo && f[i] <= hi) {
      s += 10 ** (m.half.splDb[i] / 10)
      pe += (V2 * Math.cos(m.half.impedancePhase[i])) / m.half.impedanceMag[i]
      n++
    }
  if (n === 0 || !(pe > 0)) return etaFromSpl1W(m.sensHalf - 10 * Math.log10(8 / m.sheet.impedanceNominal))
  return etaFromSpl1W(10 * Math.log10(s / n)) / (pe / n)
}

export function ironLawScore(m: Measurement): { score: number; ratio: number; eta0: number } {
  const eta0 = measuredEta0(m)
  if (!(m.volume > 0) || !(m.f3Half > 0)) return { score: 50, ratio: NaN, eta0 }
  const ratio = eta0 / (kEtaOf(m) * m.f3Half ** 3 * m.volume)
  return { score: clamp(100 + 25 * Math.log2(ratio)), ratio, eta0 }
}

const GRADE_CAP = [100, 85, 50, 20]

export function realismScore(scene: Measurement['scene']): number {
  const r = sceneRealism(scene)
  if (r.items.length === 0) return 100
  const mean = r.items.reduce((a, it) => a + it.report.score, 0) / r.items.length
  return clamp(Math.min(mean, GRADE_CAP[r.worst ? GRADE_RANK[r.worst] : 0]))
}

/** 성능 반영 적정 소비자 가격 [원] (판매 단위) */
export function fairPrice(cost: CostBreakdown, units: 1 | 2, spec: number): number {
  return cost.total * units * RETAIL_MULTIPLE * (0.6 + (0.8 * clamp(spec)) / 100)
}

export function priceScore(price: number, fair: number): number {
  if (!(price > 0) || !(fair > 0)) return price > 0 ? 0 : 100
  return price <= fair ? 100 : clamp(100 - 40 * Math.log2(price / fair))
}

export function overallScore(s: Scores): number {
  const w = OVERALL_WEIGHTS
  return clamp(w.spec * s.spec + w.ironLaw * s.ironLaw + w.realism * s.realism + w.honesty * s.honesty + w.price * s.price)
}

export const starsOf = (overall: number): number => Math.round(clamp(overall) / 10) / 2
