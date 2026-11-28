/**
 * 점수 (0–100, 높을수록 좋음). 모든 식은 끝에서 [0, 100] 로 자르고, NaN 이 들어오면 중립값 50 으로 본다.
 *
 * spec (물리 성능) = 약점 문 ( 윗부분 펴기 ( M ) ),  M = 0.35·평탄 + 0.20·저음 + 0.20·최대 음압 + 0.15·왜곡 + 0.10·감도
 *   윗부분 펴기 (stretchTop): M ≤ 55 그대로, 55 < M 에서 M + 22·s(u), u = clamp((M − 55)/22), s = 3u² − 2u³ (smoothstep —
 *     55 와 77 에서 기울기 1 로 이어지고 가운데 66 에서 최대 2.5). 왜: 항목마다 끝점을 "모음 상위 10 % ≈ 90" 으로 맞췄지만
 *     다섯 항목의 가중 평균은 서로 상쇄돼 가운데로 몰린다 — 모음의 M 은 중간값 54 · 상위 10 % ≈ 72 · 최고 77 이었다
 *     (어느 설계도 모든 항목에서 상위권이 아니다). 평균의 위쪽 퍼짐을 항목 눈금 (상위 ≈ 90) 으로 되돌리되, 중간값과 그 아래
 *     (엉망은 이미 항목 0 점으로 충분히 퍼져 있다) 는 건드리지 않는다. 결과 M 57 → 57.5 · 63 → 69.6 · 70 → 86.7 · 72 → 91.1 · 77 → 99.
 *     lift·top 은 "상위권 다섯 (M 69.6–77) 이 85 이상, 중간 무리 (M ≤ 65) 는 75 아래" 가 되는 가장 작은 값.
 *   약점 문 (WEAK_GATE): 펴진 값이 90 을 넘으면 넘은 몫 × clamp((가장 약한 항목 − 50)/30) 만 인정 (가중치 0 인 항목 빼고).
 *     가장 약한 항목이 50 이하면 90 이 끝, 80 이상이면 그대로 — "모든 항목이 좋아야 90 위" (예: 웨이브가이드 M 77 → 펴기 99
 *     이지만 저음 44 라 90, 혼 M 72 → 91 이지만 저음 31 이라 90, SIGMA 2세대 사용자 값은 최대 음압 49 라 90).
 *   코일 사망 상한 (아래) 은 펴기 전 M 에 건다.
 *   서브우퍼 (measure.ts 판별, m.sub) 는 서브 기준 — 풀레인지 기준 (청취창 300 Hz–10 kHz σ, 100 Hz–10 kHz 대역 최대 음압·THD)
 *     은 서브가 맡지 않는 대역이라 뺀다 (예전엔 사용자 다운파이어링 서브가 300 Hz–1 kHz 청취창 σ 로 85점 — 전체 최고였다):
 *     M = 0.20·통과대역 평탄 + 0.30·저음 끝 + 0.25·저역 최대 음압 + 0.15·저역 왜곡 + 0.10·감도 (액티브는 감도 빼고 다시 합 1)
 *     통과대역 평탄 = 통과대역 σ 0.3 dB → 100, 2.0 dB → 0 (좁은 1–2 옥타브라 풀레인지보다 빡빡하게. 모음 0.37 · 0.71 · 0.92 ·
 *       0.96 · 4.47 dB → 96 · 76 · 64 · 61 · 0)
 *     저음 끝 = ½·절대 + ½·상자 대비 (상자 대비는 풀레인지와 같은 철의 법칙 식), 절대 = log(80/f6)/log(80/20) — 서브는 20 Hz → 100,
 *       80 Hz (서브 크로스오버 자리) → 0. 모음 f6 24 · 27 · 34 · 35 · 56 Hz → 87 · 78 · 62 · 60 · 26
 *     저역 최대 음압 = ½·절대 + ½·상자 대비: 절대 = 95 dB → 0, 115 dB → 100, 상자 대비 = 60 + 6·(L − L_서브기대),
 *       L_서브기대 = 106 + 8·log₁₀(V_b / 30 L) (풀레인지 회귀선과 같은 기울기, 30 L 의 106 dB = 모음 서브 5개를 30 L 로 옮긴 중간값)
 *     저역 왜곡 = 풀레인지와 같은 log 눈금 (0.1 % → 100, 10 % → 0) 을 저역 THD 에. 감도는 같은 식 (서브는 기준 대역이 저음).
 *     펴기·약점 문도 같다.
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
 * 보정 표 (성능 spec. "M" = 가중 평균 = 지난 보정의 spec, "→" = 펴기·약점 문·서브 기준 뒤. 등급은 SPEC_GRADE 80/45.
 *   ★ = 정직 자동 스펙표·적정가일 때 별 (예제는 release.test 실측, 사용자 작품은 현실성 100 가정의 어림 ≈).
 *   사용자 작품은 저장소 밖 개인 파일 — 표에만 적는다):
 *   설계                          부피 L  정렬     σ dB  f6 Hz  최대 dB  THD %  감도 dB  철법칙   M → spec       ★
 *   [예제] 웨이브가이드 2웨이       15.5  밀폐     0.70   100   104.8   0.22   87.5     56   77 → 90 좋음   4.5 (저음 44 가 문, 막은 건 효율)
 *   [예제] 15" 혼 모니터 (액티브)  138.5  벤트     1.26    67   121.4   0.08   96.0     73   72 → 90 좋음   4.5 (저음 31 이 문)
 *   [예제] 베릴륨 3웨이 = NS-1000M  59.8  밀폐     0.82    47   106.4   0.28   72.6      0   71 → 89 좋음   4   (효율 한계의 1/16)
 *   [예제] PR 2웨이 = A6B           17.2  PR       0.75    45   102.2   0.47   78.1     11   70 → 86 좋음   4
 *   [예제] 가성비 5인치 PR           6.7  PR       1.18    71   101.6   0.34   84.3     49   64 → 73 보통   4
 *   [예제] 2웨이 밀폐형              9.5  밀폐     1.21   126   103.1   0.59   88.2     71   63 → 70 보통   4.5
 *   [예제] 알루미늄 뒤 포트 = 엘락  24.5  벤트     1.00    27    96.7   0.65   74.1     50   60 → 63 보통   4
 *   [예제] 숨은 우퍼 동축 (액티브)  16.8  벤트     1.14   112    97.3   0.79   86.8     92   57 → 58 보통   4.5
 *   [시험] SIGMA 2세대 근사 (액티브) 18.6  밀폐     —      42     —       —      —      100   65 → 75 보통
 *   [사용자] ULTRA SIGMA 2세대      17.8  밀폐     0.75    40    99.9   0.8    79.2    100   77 → 90 좋음   5   (화면 값으로 계산 —
 *                                    평탄 97 · 저음 87 · 최대 음압 49 · 왜곡 55, 펴기 99 → 약점 문 90, 종합 97 — release.test)
 *   [사용자] 포트 동물원 톨보이     65.2  벤트     1.00    50   106.5   0.75   87.0     10   64 → 72 보통   ≈4
 *   [사용자] L100                   81.3  벤트     1.70    32   104.3   0.17   86.9     80   60 → 62 보통   ≈4.5
 *   [사용자] A7X                    11.0  벤트     2.02    63   107.1   0.08   86.5     75   58 → 60 보통   ≈4
 *   [사용자] LS50 오마주            10.2  벤트     1.47    56   101.3   0.49   83.7     56   57 → 58 보통   ≈4
 *   [사용자] ATC SCM300            303.1  벤트     1.56    60   112.3   0.69   83.0      0   51 → 51 보통
 *   [사용자] MTM 3웨이              57.9  벤트     2.00    84   105.8   0.72   92.9    100   49 → 49 보통
 *   [사용자] 4웨이 괴물 톨보이     114.6  밀폐     2.96    34   109.0   0.14   80.3      0   42 → 42 낮음
 *   [사용자] 보스 MusicMonitor       0.7  벤트     1.78   212    91.6   0.51   85.1      6   41 → 41 낮음
 *   [사용자] NS-10M                  9.4  밀폐     3.01   119   103.1   1.38   87.8     84   37 → 37 낮음
 *   [사용자] 동축 3웨이 (옆집게인)  21.9  벤트     2.17    71    97.2   0.80   85.4      9   33 → 33 낮음
 *   [사용자] 흑화 아방가르드       352.0  밀폐     3.22   266   108.5   0.55  105.3      0   31 → 31 낮음
 *   [사용자] 드비알레 짭 (액티브)   42.8  밀폐     5.57    21    97.8   1.62†  83.5     29   31 → 20 낮음 († 90 dB 코일 사망 → 상한 20)
 *   [사용자] 8330A 클론 (액티브)     4.8  벤트     3.89    94    93.8  41.6†   88.2     50   18 → 18 낮음
 *   서브 (서브 기준 — σ 는 통과대역, 최대는 20–63 Hz Pa 평균, THD 는 저역):
 *   설계                          부피 L  정렬  통과대역 σ  f6 Hz  저역 최대  저역 THD  감도  철법칙   예전 → spec
 *   [예제] 터널형 아이소배릭 서브   36.8  밀폐   50–120 0.71   35    104.6     0.41    88.4    53     75 → 72 보통 ★4
 *   [예제] 다운파이어링 서브        31.8  밀폐   45–120 0.96   34    104.9     0.26    88.6    79     78 → 72 보통 ★4.5
 *   [예제] 4차 밴드패스 서브        54.3  벤트   24–120 4.47   24    105.3     1.40    88.7   100     42 → 51 보통 ★4.5 (평탄 0 — 깊지만 원노트)
 *   [사용자] 다운파이어링 서브      37.4  벤트   30–120 0.37   27    108.4     0.64    89.2   100     85 → 93 좋음 ★≈5 (왜곡 60 이 문)
 *   [사용자] 다중 챔버 서브        138.7  밀폐   75–150 0.92   56    109.8     0.14    95.0     0     71 → 57 보통 ★≈3.5 (139 L 에 f6 56 Hz)
 *   사용자 작품 20개 중간값 54 → 54 (그대로), 풀레인지 상위권 70–77 → 86–90 "좋음", 중간 무리 57–64 → 58–73 "보통".
 *   별: 5개 = 종합 95 = (정직·가격·현실성 만점일 때) 0.30·spec + 0.15·철법칙 ≥ 40 — 효율까지 좋아야 한다. 저장소 풀레인지 예제는
 *   철의 법칙 0–73 이라 최고 4.5 (리뷰가 무엇이 별 하나를 막았는지 숫자로 말한다 — review.ts fifthStar).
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
 * 성능은 머리 주석 표의 분포에 맞춘 따로 경계: 좋음 80 (다른 점수와 같은 값) = 상위권 무리 (86↑) 와 중간 무리 (75↓ — SIGMA
 *   시험 근사 75) 사이 빈틈,
 *   보통 45 = 중간 무리 (49↑) 와 아래 무리 (42↓) 사이 빈틈. 나머지 점수 (정직·가격·평판…) 는 그대로 80·50.
 */
export interface GradeCut {
  readonly good: number
  readonly fair: number
}
export const SCORE_GRADE: GradeCut = { good: 80, fair: 50 }
export const SPEC_GRADE: GradeCut = { good: 80, fair: 45 }
export type Grade = 'good' | 'fair' | 'low'
export const gradeOf = (v: number, cut: GradeCut = SCORE_GRADE): Grade => {
  const r = Math.round(v)
  return r >= cut.good ? 'good' : r >= cut.fair ? 'fair' : 'low'
}
export const GRADE_TEXT: Readonly<Record<Grade, string>> = { good: '좋음', fair: '보통', low: '낮음' }
export const RETAIL_MULTIPLE = 4
export const SPEC_WEIGHTS = { flatness: 0.35, bass: 0.2, maxSpl: 0.2, thd: 0.15, sensitivity: 0.1 } as const
/** 서브우퍼 가중치 (머리 주석) — 서브의 일은 깊고 크게 */
export const SUB_SPEC_WEIGHTS = { flatness: 0.2, bass: 0.3, maxSpl: 0.25, thd: 0.15, sensitivity: 0.1 } as const
/** 윗부분 펴기: 가중 평균 knee 아래는 그대로, knee–top 에서 lift 만큼 S 자로 올림 (머리 주석) */
export const TOP_STRETCH = { knee: 55, top: 77, lift: 22 } as const
/** 약점 문: 펴진 점수가 cap 을 넘으면 넘은 몫 × clamp((가장 약한 항목 − floor) / span) 만 인정 */
export const WEAK_GATE = { cap: 90, floor: 50, span: 30 } as const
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

/** 서브 저역 최대 음압 기대값 [dB] (머리 주석 — 30 L 에서 106 dB, 풀레인지 회귀선과 같은 +8 dB/10배) */
export const expectedSubLfSpl = (Vb: number): number => 106 + 8 * Math.log10(Math.max(Vb, 1e-6) / 0.03)

/** THD [%] → 점수 (0.1 % → 100, 10 % → 0, log) */
const thdPart = (v: number) => (Number.isFinite(v) && v > 0 ? clamp(100 * (1 - (Math.log10(v) + 1) / 2)) : 50)

/** 저음 상자 대비 점수 */
const bassRel = (m: Measurement) => {
  const oct = bassRelOctaves(m)
  return Number.isFinite(oct) ? clamp(85 + 60 * oct) : 50
}

export function specParts(m: Measurement): SpecParts {
  const s = m.sheet
  if (m.sub) {
    const u = m.sub
    const lf = u.lfMaxSpl
    return {
      flatness: lin(u.sd, 2.0, 0.3),
      bass: (clamp((100 * Math.log(80 / s.f6)) / Math.log(80 / 20)) + bassRel(m)) / 2,
      maxSpl: m.volume > 0 && Number.isFinite(lf) ? (lin(lf, 95, 115) + clamp(60 + 6 * (lf - expectedSubLfSpl(m.volume)))) / 2 : lin(lf, 95, 115),
      thd: thdPart(u.lfThd),
      sensitivity: lin(s.sensitivity2V83, 75, 95),
    }
  }
  const abs = clamp((100 * Math.log(300 / s.f6)) / Math.log(300 / 20))
  const ms = maxSplParts(m)
  return {
    flatness: lin(s.listeningWindowSd, 2.4, 0.7),
    bass: (abs + bassRel(m)) / 2,
    maxSpl: ms.rel === null ? ms.abs : (ms.abs + ms.rel) / 2,
    thd: thdPart(s.thdAt90),
    sensitivity: lin(s.sensitivity2V83, 75, 95),
  }
}

/** 이 제품에 쓰는 spec 가중치 (서브는 서브 가중치, 액티브는 감도 0 · 나머지 다시 합 1) */
export function specWeights(active: boolean, sub = false): Readonly<Record<keyof SpecParts, number>> {
  const base = sub ? SUB_SPEC_WEIGHTS : SPEC_WEIGHTS
  if (!active) return base
  const rest = 1 - base.sensitivity
  return {
    flatness: base.flatness / rest,
    bass: base.bass / rest,
    maxSpl: base.maxSpl / rest,
    thd: base.thd / rest,
    sensitivity: 0,
  }
}

const weightsOf = (m: Pick<Measurement, 'active' | 'sub'>) => specWeights(m.active, m.sub !== null)

/** 항목 가중 평균 (펴기 전) */
export function specMean(m: Measurement, p: SpecParts = specParts(m)): number {
  const w = weightsOf(m)
  return w.flatness * p.flatness + w.bass * p.bass + w.maxSpl * p.maxSpl + w.thd * p.thd + w.sensitivity * p.sensitivity
}

/** 윗부분 펴기 (머리 주석): M ≤ knee 그대로, knee–top 에서 lift·smoothstep 만큼 올림, top 위는 +lift */
export function stretchTop(M: number): number {
  const { knee, top, lift } = TOP_STRETCH
  if (!Number.isFinite(M)) return M
  const u = Math.max(0, Math.min(1, (M - knee) / (top - knee)))
  return M + lift * u * u * (3 - 2 * u)
}

/** 점수에 들어가는 항목 중 가장 약한 것 (가중치 0 인 항목은 뺀다) */
export function weakestPart(m: Pick<Measurement, 'active' | 'sub'>, p: SpecParts): keyof SpecParts {
  const w = weightsOf(m)
  const keys = (Object.keys(w) as (keyof SpecParts)[]).filter((k) => w[k] > 0)
  return keys.reduce((a, b) => (p[b] < p[a] ? b : a))
}

export function specScore(m: Measurement, p: SpecParts = specParts(m)): number {
  const M = specMean(m, p)
  if (m.dist.deathAt90) return clamp(Math.min(20, M))
  const t = stretchTop(M)
  const { cap, floor, span } = WEAK_GATE
  if (!(t > cap)) return clamp(t)
  const g = Math.max(0, Math.min(1, (p[weakestPart(m, p)] - floor) / span))
  return clamp(cap + (t - cap) * g)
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
