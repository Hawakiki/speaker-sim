/**
 * 점수 (0–100, 높을수록 좋음). 모든 식은 끝에서 [0, 100] 로 자르고, NaN 이 들어오면 중립값 50 으로 본다.
 *
 * spec (물리 성능) = 0.35·평탄 + 0.20·저음 + 0.20·최대 음압 + 0.15·왜곡 + 0.10·감도
 *   끝점은 설계 모음 (예제·템플릿 11 + 사용자 작품 20, 사본 빼고 26 + 사용자 SIGMA 2세대 값) 을 재서 정했다:
 *   각 항목에서 모음의 중간값 ≈ 55–65, 상위 10 % ≈ 90 이 되게 (아래 분포 → 끝점).
 *   평탄 = 청취창 σ 0.7 dB → 100, 2.4 dB → 0 (선형). σ 분포 p10 0.81 · p50 1.31 · p90 3.05 dB → 94 · 64 · 0
 *     (예전 0.5 → 100, 4 → 0 은 중간값 77, σ 3 dB 엉망도 29 라 변별이 약했다)
 *   저음 = ½·절대 + ½·상자 대비
 *     절대 = log(300/f6) / log(300/20) (f6 20 Hz → 100, 300 Hz → 0). f6 p10 27 · p50 56 Hz → 89 · 62 (그대로)
 *     상자 대비 = 85 + 60·log₂(f_기대 / f3) — f_기대 = 이 상자 부피·정렬에서 감도 86 dB/1 W (η₀ ≈ 0.25 %) 로 철의 법칙
 *       한계 (아래 ironLaw 의 k_η: 밀폐는 밀폐 상한, 포트·PR·혼은 벤트 상한) 가 주는 f3 (bassRelOctaves).
 *       한계에 닿으면 85, ¼ 옥타브 넘으면 100, 1.4 옥타브 모자라면 0. 모음 log₂ 비 p10 −1.30 · p50 −0.46 · p90 −0.21
 *       → 7 · 57 · 72. (예전엔 모든 상자에 벤트 상한을 써서 밀폐 17.8 L 에 34 Hz 를 기대 — 밀폐 기준은 47 Hz)
 *   최대 음압 = ½·절대 + ½·상자 대비 (저음과 같은 짜임 — 작은 북쉘프를 큰 톨보이와 절대값만으로 견주지 않게)
 *     절대 = 1 m 연속 85 dB → 0, 115 dB → 100 (선형). 분포 p10 97.2 · p50 104.3 · p90 109 dB → 41 · 64 · 80
 *     상자 대비 = 60 + 6·(최대 음압 − L_기대), L_기대 = 100 + 8·log₁₀(V_b / 10 L) [dB] (+6.7 dB → 100, −10 dB → 0).
 *       L_기대 = 모음의 회귀선 (최소제곱: 10 L 에서 100.4 dB, +8.1 dB/10배). 이론 어림과도 맞다: 행정 한계는
 *       Vd ∝ V_b 라 +20 dB/10배지만 큰 상자는 철의 법칙대로 f3 가 10^⅓ 배 낮아 ω² 몫 −13 dB → +6.7 dB/10배,
 *       열 한계 ∝ 코일 넓이 ∝ V_b^⅔ 도 +6.7 dB/10배. 회귀선 위아래 차 p10 −4.5 · p50 +0.4 · p90 +3.8 dB → 33 · 63 · 83.
 *       상자 부피가 없으면 절대만.
 *   왜곡 = 90 dB 에서 THD 0.1 % → 100, 10 % → 0 (log). 분포 p10 0.14 · p50 0.51 · p90 1.38 % → 93 · 65 · 43 (그대로)
 *   감도 = 반공간 2.83 V 75 dB → 0, 95 dB → 100 (선형). 분포 p10 79.2 · p50 86.9 · p90 92.9 dB → 21 · 59 · 89 (그대로).
 *     액티브 (앰프 내장) 는 뺀다 (가중치 0, 남은 넷을 다시 합 1 로):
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
 *
 * 보정 표 (성능 spec, 보정 전 → 후 · 등급은 SPEC_GRADE 67/45. 사용자 작품은 저장소 밖 개인 파일 — 표에만 적는다):
 *   설계                          부피 L  정렬     σ dB  f6 Hz  최대 dB  THD %  감도 dB   spec 전 → 후
 *   [예제] 웨이브가이드 2웨이       15.5  밀폐     0.70   100   104.8   0.22   87.5     70 → 77 좋음
 *   [예제] 다운파이어링 서브        31.8  밀폐     1.02    34   106.8   0.25   88.6     73 → 78 좋음
 *   [예제] 터널형 아이소배릭 서브   36.8  밀폐     1.12    35   107.9   0.34   88.4     71 → 75 좋음
 *   [예제] 15" 혼 모니터 (액티브)  138.5  벤트     1.26    67   121.4   0.08   96.0     76 → 72 좋음
 *   [예제] 베릴륨 3웨이 = NS-1000M  59.8  밀폐     0.82    47   106.4   0.28   72.6     65 → 71 좋음
 *   [예제] PR 2웨이 = A6B           17.2  PR       0.75    45   102.2   0.47   78.1     65 → 70 좋음
 *   [예제] 가성비 5인치 PR           6.7  PR       1.18    71   101.6   0.34   84.3     65 → 64 보통
 *   [예제] 2웨이 밀폐형              9.5  밀폐     1.21   126   103.1   0.59   88.2     62 → 63 보통
 *   [예제] 알루미늄 뒤 포트 = 엘락  24.5  벤트     1.00    27    96.7   0.65   74.1     58 → 60 보통
 *   [예제] 숨은 우퍼 동축 (액티브)  16.8  벤트     1.14   112    97.3   0.79   86.8     57 → 57 보통
 *   [예제] 4차 밴드패스 서브        54.3  벤트     3.05    24   104.1   1.72   88.7     47 → 42 낮음
 *   [사용자] 다운파이어링 서브      37.4  벤트     0.81    27   108.3   0.27   89.2     79 → 85 좋음
 *   [사용자] ULTRA SIGMA 2세대      17.8  밀폐     0.75    40    99.9   ≈1.0   79.2     66 → 74 좋음 (화면 값으로 계산)
 *   [사용자] 다중 챔버 서브        138.7  밀폐     1.31    56   113.8   0.14   95.0     73 → 71 좋음
 *   [사용자] 포트 동물원 톨보이     65.2  벤트     1.00    50   106.5   0.75   87.0     63 → 64 보통
 *   [사용자] L100                   81.3  벤트     1.70    32   104.3   0.17   86.9     65 → 60 보통 (σ 가 중간값보다 나쁨)
 *   [사용자] A7X                    11.0  벤트     2.02    63   107.1   0.08   86.5     67 → 58 보통
 *   [사용자] LS50 오마주            10.2  벤트     1.47    56   101.3   0.49   83.7     61 → 57 보통
 *   [사용자] ATC SCM300            303.1  벤트     1.56    60   112.3   0.69   83.0     56 → 51 보통
 *   [사용자] MTM 3웨이              57.9  벤트     2.00    84   105.8   0.72   92.9     58 → 49 보통
 *   [사용자] 4웨이 괴물 톨보이     114.6  밀폐     2.96    34   109.0   0.14   80.3     48 → 42 낮음
 *   [사용자] 보스 MusicMonitor       0.7  벤트     1.78   212    91.6   0.51   85.1     49 → 41 낮음
 *   [사용자] NS-10M                  9.4  밀폐     3.01   119   103.1   1.38   87.8     42 → 37 낮음
 *   [사용자] 동축 3웨이 (옆집게인)  21.9  벤트     2.17    71    97.2   0.80   85.4     45 → 33 낮음
 *   [사용자] 흑화 아방가르드       352.0  밀폐     3.22   266   108.5   0.55  105.3     37 → 31 낮음
 *   [사용자] 드비알레 짭 (액티브)   42.8  밀폐     5.57    21    97.8   1.62†  83.5     20 → 20 낮음 († 90 dB 코일 사망 → 상한 20)
 *   [사용자] 8330A 클론 (액티브)     4.8  벤트     3.89    94    93.8  41.6†   88.2     17 → 18 낮음
 *   사용자 작품 20개 중간값 58 → 54 (보통), 상위권 (A6B·NS-1000M·SIGMA 2세대) 65–66 "보통" → 70–74 "좋음", 엉망 ≤ 42 "낮음".
 *   예전 등급 (좋음 80) 으로는 31개 중 "좋음" 이 하나도 없었다 (최고 79).
 */
import { GRADE_RANK, sceneRealism } from '../editor/realism'
import { STANDARD_AIR } from '../sim/air'
import type { Measurement } from './measure'
import type { CostBreakdown, Scores } from './types'

/** 철의 법칙 상한 (벤트·PR·혼 / 밀폐) */
export const K_ETA = 3.5e-6
export const K_ETA_SEALED = 1.36e-6
/** 바깥으로 열린 포트·PR·혼 통로가 있으면 벤트 정렬 */
export const kEtaOf = (m: Pick<Measurement, 'scene'>): number => (m.scene.connectors.some((c) => c.kind !== 'driver') ? K_ETA : K_ETA_SEALED)

/**
 * 점수 등급 (화면 막대·리뷰 글이 같이 쓴다). 화면에 보이는 정수 (반올림) 로 매긴다 — "70점 보통" 같은 모순 방지.
 * 성능은 머리 주석 표의 분포에 맞춘 따로 경계: 좋음 67 = 상위권 무리 (70↑) 와 중간 무리 (64↓) 사이 빈틈,
 *   보통 45 = 중간 무리 (49↑) 와 아래 무리 (42↓) 사이 빈틈. 나머지 점수 (정직·가격·평판…) 는 그대로 80·50.
 */
export interface GradeCut {
  readonly good: number
  readonly fair: number
}
export const SCORE_GRADE: GradeCut = { good: 80, fair: 50 }
export const SPEC_GRADE: GradeCut = { good: 67, fair: 45 }
export type Grade = 'good' | 'fair' | 'low'
export const gradeOf = (v: number, cut: GradeCut = SCORE_GRADE): Grade => {
  const r = Math.round(v)
  return r >= cut.good ? 'good' : r >= cut.fair ? 'fair' : 'low'
}
export const GRADE_TEXT: Readonly<Record<Grade, string>> = { good: '좋음', fair: '보통', low: '낮음' }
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

/** 상자 부피에서 철의 법칙 한계 f3 [Hz] (η₀ 주어짐, k = 정렬 상한 — 기본 벤트) */
export const ironLawF3 = (eta0: number, Vb: number, k: number = K_ETA): number => (eta0 / (k * Math.max(Vb, 1e-6))) ** (1 / 3)
/** SPL (1 W, 1 m, 반공간) ↔ η₀ */
export const etaFromSpl1W = (spl: number): number => 10 ** ((spl - 112.1) / 10)
const ETA_REF = etaFromSpl1W(86)

/** 저음 "상자 대비": 이 상자·정렬에서 86 dB 효율 철의 법칙 한계 f3 보다 몇 옥타브 낮은가 (+ 면 한계 너머) */
export const bassRelOctaves = (m: Pick<Measurement, 'scene' | 'volume' | 'f3Half'>): number =>
  m.volume > 0 && m.f3Half > 0 ? Math.log2(ironLawF3(ETA_REF, m.volume, kEtaOf(m)) / m.f3Half) : NaN

/** 상자 부피에서 기대 1 m 연속 최대 음압 [dB] (머리 주석 — 설계 모음의 회귀선) */
export const expectedMaxSpl = (Vb: number): number => 100 + 8 * Math.log10(Math.max(Vb, 1e-6) / 0.01)

/** 최대 음압 점수 (절대·상자 대비) */
export function maxSplParts(m: Measurement): { abs: number; rel: number | null } {
  const abs = lin(m.sheet.maxSpl, 85, 115)
  const rel = m.volume > 0 && Number.isFinite(m.sheet.maxSpl) ? clamp(60 + 6 * (m.sheet.maxSpl - expectedMaxSpl(m.volume))) : null
  return { abs, rel }
}

export function specParts(m: Measurement): SpecParts {
  const s = m.sheet
  const abs = clamp((100 * Math.log(300 / s.f6)) / Math.log(300 / 20))
  const oct = bassRelOctaves(m)
  const rel = Number.isFinite(oct) ? clamp(85 + 60 * oct) : 50
  const ms = maxSplParts(m)
  return {
    flatness: lin(s.listeningWindowSd, 2.4, 0.7),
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
