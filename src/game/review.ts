/**
 * 리뷰 글: "클리페 장비를 든 측정 리뷰어" 말투의 한국어 템플릿 (클리페 = 사용자가 클리펠 측정 장비를 장난으로 부르는 이름).
 * 재미있되 물리 숫자로 말한다. 같은 입력이면 같은 글 (난수·시각 없음 — 문구 고르기는 이름·점수로 만든 해시).
 * 구성: 헤드라인 · 측정 개요 · 장점 · 들통난 거짓 Top 3 · 숨긴 그래프 의심 · 가격 평 · 한 줄 결론, 별점.
 */
import { adText } from './ads'
import type { Measurement } from './measure'
import { starsOf, type SpecParts } from './scores'
import { hz, num } from './verdicts'
import type { AdClaim, ClaimVerdict, CostBreakdown, ProductDraft, PublishedGraphs, Review, Scores, SpecClaim } from './types'

export interface ReviewInput {
  readonly draft: ProductDraft
  readonly m: Measurement
  readonly cost: CostBreakdown
  readonly verdicts: readonly ClaimVerdict[]
  readonly scores: Scores
  readonly overall: number
  readonly parts: SpecParts
  readonly hidden: readonly (keyof PublishedGraphs)[]
  readonly fair: number
  readonly ironRatio: number
}

/** FNV-1a 32비트 */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}
const pick = <T>(arr: readonly T[], seed: number, salt: number): T => arr[(seed + salt * 2654435761) % arr.length >>> 0]

const won = (x: number) => (x >= 1e8 ? `${num(x / 1e8, 1)}억 원` : x >= 1e4 ? `${Math.round(x / 1e4).toLocaleString('ko-KR')}만 원` : `${Math.round(x).toLocaleString('ko-KR')}원`)

const GRAPH_LABEL: Readonly<Record<keyof PublishedGraphs, string>> = {
  response: '주파수 응답',
  distortion: '왜곡·최대 음압',
  impedance: '임피던스',
  directivity: '지향성',
}

const isAd = (c: SpecClaim | AdClaim): c is AdClaim => !('kind' in c)
const claimLabel = (c: SpecClaim | AdClaim): string => {
  if (isAd(c)) return `광고 "${adText(c.id, c.value)}"`
  const L: Record<SpecClaim['kind'], string> = {
    frequencyRange: '주파수 범위',
    sensitivity: '감도',
    impedance: '임피던스',
    power: '출력',
    maxSpl: '최대 음압',
    thd: '왜곡 (THD)',
    driverSize: '유닛 크기',
    material: '진동판 재질',
    weight: '무게',
    crossover: '크로스오버',
  }
  return L[c.kind]
}

const STRENGTH_TEXT: Readonly<Record<keyof SpecParts, (m: Measurement) => string>> = {
  flatness: (m) => `청취창 표준편차 ${num(m.sheet.listeningWindowSd, 2)} dB — 마이크를 ±30° 흔들어도 곡선이 자를 대고 그은 듯합니다`,
  bass: (m) => `상자 ${num(m.volume * 1000, 1)} L 에서 f6 ${hz(m.sheet.f6)} — 이 크기에서 이만큼 내려가는 건 성실한 설계입니다`,
  maxSpl: (m) => `1 m 연속 최대 ${num(m.sheet.maxSpl)} dB — 이웃이 먼저 항복합니다`,
  thd: (m) => `90 dB 에서 THD 최대 ${num(m.sheet.thdAt90, 2)} % — 클리페 화면의 고조파 막대가 바닥에 붙어 있습니다`,
  sensitivity: (m) => `감도 ${num(m.sheet.sensitivity2V83)} dB (2.83 V/1 m) — 작은 앰프로도 충분합니다`,
}

const WEAK_TEXT: Readonly<Record<keyof SpecParts, (m: Measurement) => string>> = {
  flatness: (m) => `청취창 표준편차 ${num(m.sheet.listeningWindowSd, 2)} dB 로 굴곡이 큽니다`,
  bass: (m) => `저음은 f6 ${hz(m.sheet.f6)} 에서 끝납니다`,
  maxSpl: (m) => `1 m 연속 최대 음압이 ${num(m.sheet.maxSpl)} dB 에 그칩니다`,
  thd: (m) => `90 dB 에서 THD 가 ${num(m.sheet.thdAt90, 2)} % 까지 오릅니다`,
  sensitivity: (m) => `감도 ${num(m.sheet.sensitivity2V83)} dB 로 앰프를 많이 먹습니다`,
}

export function writeReview(x: ReviewInput): Review {
  const { draft, m, cost, verdicts, scores, overall } = x
  const name = draft.name.trim() || '이름 없는 스피커'
  const seed = hash(`${name}|${Math.round(overall)}|${Math.round(scores.honesty)}|${draft.price}`)
  const lies = verdicts.filter((v) => v.verdict === 'false')
  const stars = starsOf(overall)
  const s = m.sheet

  // --- 헤드라인 -----------------------------------------------------------------
  let headline: string
  if (lies.length >= 3)
    headline = pick([`「${name}」 클리페 앞에서 거짓말 ${lies.length}개가 들통났다`, `「${name}」 스펙표는 소설, 측정은 다큐`, `「${name}」 마이크는 광고를 읽지 않는다`], seed, 1)
  else if (lies.length > 0)
    headline = pick([`「${name}」 좋은 스피커, 나쁜 스펙표`, `「${name}」 숫자 ${lies.length}개만 빼면 정직하다`, `「${name}」 측정은 통과, 스펙표는 재시험`], seed, 2)
  else if (scores.honesty >= 100 && overall >= 75)
    headline = pick([`「${name}」 광고와 측정이 같은 말을 한다`, `「${name}」 정직한 스펙표, 정직한 소리`, `「${name}」 클리페가 할 말이 없다`], seed, 3)
  else if (scores.spec < 40)
    headline = pick([`「${name}」 솔직하긴 한데…`, `「${name}」 정직하게 평범하다`, `「${name}」 스펙표가 정직해서 더 아프다`], seed, 4)
  else headline = pick([`「${name}」 측정해 보니`, `「${name}」 숫자로 말하는 리뷰`, `「${name}」 클리페 장비를 켰다`], seed, 5)

  const paragraphs: string[] = []

  // --- 측정 개요 ---------------------------------------------------------------
  paragraphs.push(
    `클리페 장비를 켰습니다. 무향 조건 (자유 공간 + 배플 회절) 에서 마이크 70 방향을 돌고, 계단 사인 ${m.dist.tones.length}개로 왜곡을 긁었습니다. ` +
      `±3 dB 범위 ${hz(s.range3dB[0])}–${hz(s.range3dB[1])}, f6 ${hz(s.f6)}, 청취창 σ ${num(s.listeningWindowSd, 2)} dB, ` +
      `감도 ${num(s.sensitivity2V83)} dB (2.83 V/1 m 반공간), ${m.active ? '앰프 내장' : `공칭 ${num(s.impedanceNominal)} Ω (최저 ${num(s.impedanceMin, 2)} Ω)`}, ` +
      `1 m 연속 최대 ${num(s.maxSpl)} dB, 90 dB 에서 THD 최대 ${num(s.thdAt90, 2)} %, 한 짝 ${num(s.weightKg)} kg.`,
  )

  // --- 장점·약점 ---------------------------------------------------------------
  const keys = (Object.keys(x.parts) as (keyof SpecParts)[]).sort((a, b) => x.parts[b] - x.parts[a] || a.localeCompare(b))
  const strong = keys.filter((k) => x.parts[k] >= 60).slice(0, 2)
  const weak = keys.filter((k) => x.parts[k] < 40).slice(-1)
  const goods = strong.map((k) => STRENGTH_TEXT[k](m))
  if (Number.isFinite(x.ironRatio) && x.ironRatio >= 0.7)
    goods.push(`철의 법칙 (η₀ ∝ f3³·V) 한계의 ${num(Math.min(x.ironRatio, 9.9) * 100, 0)} % 까지 붙었습니다`)
  let p = goods.length ? `좋은 점부터. ${goods.join('. ')}.` : `좋은 점을 찾느라 클리페가 오래 돌았습니다. 적어도 소리는 납니다.`
  if (weak.length) p += ` 아쉬운 점: ${WEAK_TEXT[weak[0]](m)}.`
  if (m.dist.deathAt90) p += ' 그리고 90 dB 를 계속 틀면 보이스 코일이 탑니다 — 측정 중 연기 냄새가 났습니다.'
  paragraphs.push(p)

  // --- 거짓 Top 3 --------------------------------------------------------------
  const worst = [...verdicts].filter((v) => v.penalty > 0).sort((a, b) => b.penalty - a.penalty || verdicts.indexOf(a) - verdicts.indexOf(b))
  if (worst.length) {
    const top = worst.slice(0, 3).map((v, i) => `${i + 1}) ${claimLabel(v.claim)} [${v.verdict === 'false' ? '거짓' : v.verdict === 'misleading' ? '오해' : '확인 불가'}]: ${v.note}`)
    const intro =
      lies.length > 0
        ? pick(['스펙표를 측정과 맞춰 봤습니다. 들통난 것들:', '광고와 마이크가 의견이 달랐습니다:', '숫자를 하나씩 클리페에 넣었습니다:'], seed, 6)
        : '거짓말은 없지만 말을 아낀 곳은 있습니다:'
    paragraphs.push(`${intro} ${top.join(' ')}${worst.length > 3 ? ` (그 밖에 ${worst.length - 3}건)` : ''}`)
  } else paragraphs.push('스펙표의 숫자를 전부 측정과 맞춰 봤습니다. 전부 맞습니다. 리뷰어로서 할 일이 줄어 서운할 정도입니다.')

  // --- 숨긴 그래프 -------------------------------------------------------------
  if (x.hidden.length) {
    const what = x.hidden.map((k) => GRAPH_LABEL[k]).join('·')
    let q = `${what} 그래프는 공개하지 않았습니다. 보여 줄 수 없는 그래프는 보통 보여 주면 안 되는 그래프입니다 — 그래서 직접 쟀습니다.`
    if (x.hidden.includes('distortion')) {
      const xr = Math.max(0, ...Object.values(m.excursionRatio).map((r) => r[nearestIndex(m.freqs, 30)]))
      q += ` 왜곡 그래프 자리에는 이 숫자를 두겠습니다: 1 m 연속 최대 ${num(s.maxSpl)} dB, 2.83 V 에서 30 Hz 편심 Xmax 의 ${num(xr * 100, 0)} %.`
    }
    if (x.hidden.includes('response')) q += ` 응답 그래프 대신: 청취창 σ ${num(s.listeningWindowSd, 2)} dB.`
    paragraphs.push(q)
  }

  // --- 가격 --------------------------------------------------------------------
  const unitCost = cost.total * draft.units
  const mult = draft.price / Math.max(unitCost, 1)
  let pr = `원가 (BOM) 는 한 짝 ≈ ${won(cost.total)}${draft.units === 2 ? ` (한 쌍 ${won(unitCost)})` : ''}, 판매가 ${won(draft.price)} — 원가의 ${num(mult)}배입니다. 성능을 반영한 적정가는 ≈ ${won(x.fair)}으로 봅니다.`
  if (draft.price < unitCost) pr += ' 원가보다 싸게 팝니다. 소비자는 고맙지만 회계팀은 웁니다.'
  else if (scores.price >= 90) pr += pick([' 이 값이면 지갑이 먼저 웃습니다.', ' 가격은 정직합니다.', ' 가성비라는 말이 아깝지 않습니다.'], seed, 7)
  else if (scores.price >= 50) pr += ' 조금 비싸지만 납득은 됩니다.'
  else pr += pick([' 이 값의 대부분은 광고 문구 인쇄비로 보입니다.', ' 브랜드 스티커 값이 꽤 비쌉니다.', ` 같은 돈이면 이 원가로 ${num(mult)}${draft.units === 2 ? '쌍' : '짝'}을 만들겠습니다.`], seed, 8)
  const big = [...cost.lines].sort((a, b) => b.cost - a.cost)[0]
  if (big && big.cost > 0.5 * cost.total && cost.total > 0) pr += ` 원가의 ${num((100 * big.cost) / cost.total, 0)} % 가 "${big.label}" 입니다.`
  paragraphs.push(pr)

  // --- 결론 --------------------------------------------------------------------
  const verdictLine =
    stars >= 4.5
      ? '사십시오. 그리고 스펙표를 액자에 넣으십시오.'
      : stars >= 3.5
        ? '추천합니다. 클리페도 고개를 끄덕였습니다.'
        : stars >= 2.5
          ? '나쁘지 않습니다. 다만 광고는 반만 믿으십시오.'
          : stars >= 1.5
            ? '사기 전에 측정 그래프를 한 번 더 보십시오.'
            : '클리페가 꺼졌습니다. 저도 끄겠습니다.'
  paragraphs.push(`별 ${num(stars, 1)}개 (종합 ${num(overall, 0)}점: 성능 ${num(scores.spec, 0)} · 철의 법칙 ${num(scores.ironLaw, 0)} · 현실성 ${num(scores.realism, 0)} · 정직 ${num(scores.honesty, 0)} · 가격 ${num(scores.price, 0)}). ${verdictLine}`)

  return { headline, paragraphs, stars }
}

function nearestIndex(f: Float64Array, x: number): number {
  let best = 0
  for (let i = 1; i < f.length; i++) if (Math.abs(Math.log(f[i] / x)) < Math.abs(Math.log(f[best] / x))) best = i
  return best
}
