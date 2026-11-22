/**
 * 리뷰 글: 측정파 리뷰어 (패러디 인물 셋 중 하나) 가 이 제품만의 특징 (reviewFacts.ts) 으로 쓰는 한국어 글.
 * 재미있되 물리 숫자로 말한다. 같은 입력이면 같은 글 — 난수·시각 없음. 씨앗 = 장면·초안 JSON 의 FNV-1a 해시
 *   (리뷰어·문장 변형 고르기). 다른 제품이면 글감 (숫자 포함) 이 달라 글이 달라진다.
 *
 * 구성: 헤드라인 · 한 줄 요약 · 본문 (① 리뷰어 인사 + 가장 눈에 띄는 글감 둘 ② 나머지 글감 + 성능 점수 내역 + 지난 제품과 비교
 *   ③ 정직 (빈 스펙표·안 적은 기본 항목·거짓·오해) ④ 숨긴 그래프 ⑤ 가격) · 측정 하이라이트 · 장점/단점 · 이런 분께/피하세요 ·
 *   들통난 거짓 · 별점 한 줄 평.
 * 정보 숨김: 스펙표가 비었거나 기본 항목 (verdicts.ts coreClaimKinds) 이 빠지면 "전부 맞습니다" 대신 숨김을 말하고 측정값으로
 *   빈칸을 채운다. 스펙표가 비고 그래프도 전부 숨기면 "리뷰어가 다 재서 공개" — 하이라이트가 측정 스펙표 전체가 된다.
 * 성능 점수가 80 아래 (화면 "보통"·"낮음") 면 어느 항목이 끌어내렸는지 숫자로 말한다.
 */
import { adText } from './ads'
import type { Measurement } from './measure'
import { collectFacts, hasHorn, pickSkeleton, won, type Fact } from './reviewFacts'
import { starsOf, type SpecParts } from './scores'
import { hz, num } from './verdicts'
import type {
  AdClaim,
  ClaimVerdict,
  CostBreakdown,
  MeasuredSheet,
  ProductDraft,
  PublishedGraphs,
  Review,
  Scores,
  SpecClaim,
  SpecClaimKind,
} from './types'
import type { SpeakerScene } from '../scene/types'

/** 회사의 지난 출시 (비교용 — 가벼운 요약) */
export interface PastRelease {
  readonly name: string
  readonly price: number
  readonly units: 1 | 2
  readonly measured: MeasuredSheet
  readonly overall: number
}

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
  // 이하 선택 (없으면 글감이 조금 줄어든다)
  /** 출시한 장면 (씨앗) — 없으면 측정 장면 */
  readonly scene?: SpeakerScene
  readonly ironEta0?: number
  /** 안 적은 기본 항목 */
  readonly missing?: readonly SpecClaimKind[]
  /** 회사의 지난 출시 (오래된 것 → 최근) */
  readonly history?: readonly PastRelease[]
}

/** FNV-1a 32비트 */
export function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}
const pick = <T>(arr: readonly T[], seed: number, salt: number): T => arr[(hash(`${seed}:${salt}`) >>> 0) % arr.length]

const GRAPH_LABEL: Readonly<Record<keyof PublishedGraphs, string>> = {
  response: '주파수 응답',
  distortion: '왜곡·최대 음압',
  impedance: '임피던스',
  directivity: '지향성',
}

const CLAIM_LABEL: Readonly<Record<SpecClaimKind, string>> = {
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
const isAd = (c: SpecClaim | AdClaim): c is AdClaim => !('kind' in c)
const claimLabel = (c: SpecClaim | AdClaim): string => (isAd(c) ? `광고 "${adText(c.id, c.value)}"` : CLAIM_LABEL[c.kind])

/** 리뷰어가 잰 값 (빈칸 채우기·측정 스펙표) */
function measuredLine(m: Measurement, k: SpecClaimKind | 'maxSpl' | 'thd'): string | null {
  const s = m.sheet
  switch (k) {
    case 'frequencyRange':
      return `주파수 범위 ${hz(s.range3dB[0])}–${hz(s.range3dB[1])} (±${num(s.rangeToleranceDb ?? 3)} dB, −6 dB ${hz(s.f6)})`
    case 'sensitivity':
      return `감도 ${num(s.sensitivity2V83)} dB (2.83 V/1 m 반공간)`
    case 'impedance':
      return m.active ? null : `임피던스 공칭 ${num(s.impedanceNominal)} Ω (최저 ${num(s.impedanceMin, 2)} Ω)`
    case 'power':
      return s.powerRms > 0 ? `연속 정격 ${num(s.powerRms)} W` : null
    case 'maxSpl':
      return Number.isFinite(s.maxSpl) ? `1 m 연속 최대 ${num(s.maxSpl)} dB` : null
    case 'thd':
      return Number.isFinite(s.thdAt90) ? `90 dB 에서 THD 최대 ${num(s.thdAt90, 2)} %` : null
    case 'weight':
      return `무게 한 짝 ${num(s.weightKg)} kg`
    case 'crossover':
      return s.crossoverHz.length ? `크로스오버 ${s.crossoverHz.map(hz).join(', ')}` : null
    default:
      return null
  }
}
const FULL_SHEET: readonly (SpecClaimKind | 'maxSpl' | 'thd')[] = ['frequencyRange', 'sensitivity', 'impedance', 'power', 'maxSpl', 'thd', 'weight', 'crossover']

// ---------------------------------------------------------------------------
// 리뷰어 (패러디 인물 — 실존 인물 아님)
// ---------------------------------------------------------------------------

interface Reviewer {
  readonly name: string
  readonly title: string
  readonly intros: readonly ((m: Measurement) => string)[]
  /** 별점 구간 (4.5↑, 3.5↑, 2.5↑, 1.5↑, 그 아래) 별 한 줄 평 */
  readonly outros: readonly [string, string, string, string, string]
}

const REVIEWERS: readonly Reviewer[] = [
  {
    name: '클리페 박사',
    title: '측정실 원리주의자',
    intros: [
      (m) => `클리페 장비를 켰습니다. 마이크 70 방향, 계단 사인 ${m.dist.tones.length}개.`,
      () => '측정부터 하겠습니다. 의견은 숫자가 다 말한 뒤에.',
      () => '늘 하던 대로: 무향 조건, 마이크 1 m, 70 방향.',
    ],
    outros: [
      '사십시오. 그리고 스펙표를 액자에 넣으십시오.',
      '추천합니다. 클리페도 고개를 끄덕였습니다.',
      '나쁘지 않습니다. 다만 광고는 반만 믿으십시오.',
      '사기 전에 측정 그래프를 한 번 더 보십시오.',
      '클리페가 꺼졌습니다. 저도 끄겠습니다.',
    ],
  },
  {
    name: '무향실 김 반장',
    title: '30년 차 무향실 지킴이',
    intros: [
      () => '무향실 문을 닫았습니다. 쐐기 흡음재 사이에 매달고 마이크를 70 번 옮겼습니다.',
      () => '자, 매달아 봅시다. 무향실에서는 거짓말도 메아리치지 않습니다.',
      () => '택배 상자를 뜯고 30분 만에 무향실로 들어갔습니다.',
    ],
    outros: [
      '30년 동안 이런 곡선은 손에 꼽습니다. 삽니다.',
      '무향실 밖에서도 잘 울 겁니다. 추천합니다.',
      '쓸 만합니다. 무향실 문은 다시 열어 두겠습니다.',
      '흡음재가 아까웠습니다.',
      '무향실 불을 껐습니다. 다음 제품 들어오세요.',
    ],
  },
  {
    name: '스윕 선생',
    title: '초보자 담당 측정 강사',
    intros: [
      () => '처음 보시는 분도 따라올 수 있게 천천히 재 보겠습니다. 마이크는 1 m, 방향은 70 곳입니다.',
      () => '오늘의 수업 재료입니다. 숫자 하나마다 무슨 뜻인지 같이 보겠습니다.',
      () => '낮은 음부터 높은 음까지 사인파로 쓸어 올리며 (스윕) 쟀습니다.',
    ],
    outros: [
      '교과서에 실어도 되는 제품입니다. 강력 추천.',
      '처음 사는 분께 권해도 되겠습니다.',
      '장단점이 분명합니다. 내 방과 앰프부터 보세요.',
      '숙제가 많은 제품입니다. 다음 학기에 다시 봅시다.',
      '오늘 수업은 "이렇게 하면 안 된다" 였습니다.',
    ],
  },
]

const starBucket = (s: number) => (s >= 4.5 ? 0 : s >= 3.5 ? 1 : s >= 2.5 ? 2 : s >= 1.5 ? 3 : 4)

// ---------------------------------------------------------------------------
// 부분 글
// ---------------------------------------------------------------------------

/** 제품 종류 한 마디 ("포트형 2웨이 북쉘프 (24.5 L, 한 짝 12 kg)") */
function typeLine(m: Measurement): string {
  const c = m.scene.connectors
  const ports = c.filter((x) => x.kind === 'port').length
  const prs = c.filter((x) => x.kind === 'pr').length
  const horn = hasHorn(m)
  const coax = m.drivers.some((d) => d.model.coaxial)
  const ways = m.sheet.crossoverHz.length + 1
  const sub = m.drivers.length > 0 && m.drivers.every((d) => d.model.role === 'subwoofer')
  const V = m.volume * 1000
  const box = horn ? '혼' : prs ? '패시브 라디에이터형' : ports ? '포트형' : '밀폐형'
  const kind = sub ? '서브우퍼' : V >= 40 ? '대형 스피커' : V >= 20 ? '중형 스피커' : '북쉘프'
  const wayText = sub ? '' : `${coax ? '동축 ' : ''}${Math.max(1, ways)}웨이 `
  return `${m.active ? '앰프 내장 ' : ''}${box} ${wayText}${kind} (${num(V, 1)} L, 한 짝 ${num(m.sheet.weightKg)} kg)`
}

const PART_LABEL: Readonly<Record<keyof SpecParts, string>> = { flatness: '평탄', bass: '저음', maxSpl: '최대 음압', thd: '왜곡', sensitivity: '감도' }
function partValue(m: Measurement, k: keyof SpecParts): string {
  const s = m.sheet
  switch (k) {
    case 'flatness':
      return `청취창 σ ${num(s.listeningWindowSd, 2)} dB`
    case 'bass':
      return `f6 ${hz(s.f6)}`
    case 'maxSpl':
      return `${num(s.maxSpl)} dB`
    case 'thd':
      return `THD ${num(s.thdAt90, 2)} %`
    case 'sensitivity':
      return `${num(s.sensitivity2V83)} dB`
  }
}

/** 성능 점수가 80 아래면 왜 그런지 (화면 등급: 80↑ 좋음 · 50↑ 보통 · 그 아래 낮음) */
function specWhy(x: ReviewInput): string | null {
  const s = x.scores.spec
  if (s >= 80) return null
  const grade = s >= 50 ? '보통' : '낮음'
  const keys = (Object.keys(x.parts) as (keyof SpecParts)[]).filter((k) => !(k === 'sensitivity' && x.m.active))
  const list = keys.map((k) => `${PART_LABEL[k]} ${num(x.parts[k], 0)}`).join(' · ')
  const weak = keys.reduce((a, b) => (x.parts[b] < x.parts[a] ? b : a))
  const death = x.m.dist.deathAt90 ? ' 90 dB 에서 코일이 죽어 성능은 20점이 상한입니다.' : ''
  return `성능 ${num(s, 0)}점은 "${grade}" 입니다 (${list}). 끌어내린 건 ${PART_LABEL[weak]} ${num(x.parts[weak], 0)}점 (${partValue(x.m, weak)}) 입니다.${death}${x.m.active ? ' 앰프 내장이라 감도는 셈에서 뺐습니다.' : ''}`
}

/** 지난 출시와 비교 (가장 최근 하나) */
function compareLine(x: ReviewInput, name: string): string | null {
  const h = x.history
  if (!h?.length) return null
  const p = h[h.length - 1]
  const a = p.measured
  const b = x.m.sheet
  const items: { score: number; text: string }[] = [
    { score: Math.abs(Math.log2(a.f6 / b.f6)) * 6, text: `저음 −6 dB ${hz(a.f6)} → ${hz(b.f6)}` },
    { score: Math.abs(b.sensitivity2V83 - a.sensitivity2V83), text: `감도 ${num(a.sensitivity2V83)} → ${num(b.sensitivity2V83)} dB` },
    { score: Math.abs(b.maxSpl - a.maxSpl), text: `최대 음압 ${num(a.maxSpl)} → ${num(b.maxSpl)} dB` },
    { score: Math.abs(b.listeningWindowSd - a.listeningWindowSd) * 4, text: `청취창 σ ${num(a.listeningWindowSd, 2)} → ${num(b.listeningWindowSd, 2)} dB` },
    { score: Math.abs(x.overall - p.overall) / 5, text: `종합 ${num(p.overall, 0)} → ${num(x.overall, 0)}점` },
  ].filter((i) => Number.isFinite(i.score))
  const top = items.filter((i) => i.score >= 0.5).sort((u, v) => v.score - u.score).slice(0, 2)
  const who = p.name === name ? `같은 이름의 전작 「${p.name}」` : `지난번 제품 「${p.name}」`
  if (!top.length) return `${who} 에 비해 측정이 거의 같습니다 — 스펙표와 가격만 바꿔 다시 냈군요.`
  const d = x.overall - p.overall
  const tail = d >= 5 ? ' 한 걸음 나아갔습니다.' : d <= -5 ? ' 뒷걸음질입니다.' : ''
  return `${who} 에 비해: ${top.map((i) => i.text).join(', ')}.${tail}`
}

export function writeReview(x: ReviewInput): Review {
  const { draft, m, cost, verdicts, scores, overall } = x
  const name = draft.name.trim() || '이름 없는 스피커'
  const q = `「${name}」`
  const seed = hash(`${JSON.stringify(x.scene ?? m.scene)}|${JSON.stringify(draft)}`)
  const rv = REVIEWERS[seed % REVIEWERS.length]
  const stars = starsOf(overall)
  const claims = draft.sheet.claims
  const missing = x.missing ?? []
  const empty = claims.length === 0
  const allHidden = Object.values(draft.sheet.graphs).every((v) => !v)
  const blackout = empty && allHidden
  const lies = verdicts.filter((v) => v.verdict === 'false')
  const worst = [...verdicts].filter((v) => v.penalty > 0).sort((a, b) => b.penalty - a.penalty || verdicts.indexOf(a) - verdicts.indexOf(b))

  const facts = collectFacts({ q, draft, m, cost, scores, ironRatio: x.ironRatio, ironEta0: x.ironEta0 ?? NaN })
  const skel = pickSkeleton(facts)
  const line = (f: Fact, salt: number) => pick(f.lines, seed, salt)

  // --- 헤드라인 -----------------------------------------------------------------
  let headline: string
  if (blackout)
    headline = pick(
      [`${q} 아무것도 안 알려 줘서 리뷰어가 다 재서 공개했다`, `${q} 백지 스펙표, 꽉 찬 측정표`, `${q} 비밀주의 스피커의 비밀을 전부 풀었다`],
      seed,
      1,
    )
  else if (empty)
    headline = pick([`${q} 적은 게 없어서 틀린 것도 없다`, `${q} 스펙표가 백지다 — 그래서 직접 채웠다`, `${q} 침묵은 정직이 아니다`], seed, 1)
  else if (lies.length >= 3)
    headline = pick([`${q} 클리페 앞에서 거짓말 ${lies.length}개가 들통났다`, `${q} 스펙표는 소설, 측정은 다큐`, `${q} 마이크는 광고를 읽지 않는다 (거짓 ${lies.length}건)`], seed, 1)
  else if (lies.length > 0 && seed % 2 === 0)
    headline = pick([`${q} 좋은 스피커, 나쁜 스펙표`, `${q} 숫자 ${lies.length}개만 빼면 정직하다`, `${q} 측정은 통과, 스펙표는 재시험`], seed, 1)
  else headline = skel.length ? pick(skel[0].headlines, seed, 1) : `${q} 측정해 보니`

  // --- 한 줄 요약 · 장단점 ---------------------------------------------------------
  const uniq = (a: readonly (string | undefined)[], n: number) => [...new Set(a.filter((s): s is string => !!s))].slice(0, n)
  const honestFull = worst.length === 0 && missing.length === 0 && !empty
  const pros = uniq(
    [
      ...facts.filter((f) => f.tone !== 'bad').map((f) => f.pro),
      honestFull ? `정직한 스펙표 (주장 ${verdicts.length}건 모두 참)` : undefined,
      ...facts.filter((f) => f.tone === 'bad').map((f) => f.pro),
    ],
    3,
  )
  const keys = (Object.keys(x.parts) as (keyof SpecParts)[]).filter((k) => !(k === 'sensitivity' && m.active))
  const weakest = keys.reduce((a, b) => (x.parts[b] < x.parts[a] ? b : a))
  const cons = uniq(
    [
      empty ? '스펙표가 비어 있음' : missing.length ? `기본 항목 안 적음 (${missing.map((k) => CLAIM_LABEL[k]).join(', ')})` : undefined,
      lies.length ? `스펙표 거짓 ${lies.length}건` : undefined,
      x.hidden.length ? `그래프 비공개 (${x.hidden.map((k) => GRAPH_LABEL[k]).join(', ')})` : undefined,
      ...facts.filter((f) => f.tone !== 'good').map((f) => f.con),
    ],
    3,
  )
  if (cons.length === 0) cons.push(`가장 약한 항목: ${PART_LABEL[weakest]} (${partValue(m, weakest)})`)
  if (pros.length === 0) {
    const best = keys.reduce((a, b) => (x.parts[b] > x.parts[a] ? b : a))
    pros.push(`그나마 나은 항목: ${PART_LABEL[best]} (${partValue(m, best)})`)
  }
  const summary = `${typeLine(m)}. 강점: ${pros[0]}. 약점: ${cons[0]}.`

  const forWhom = uniq(facts.map((f) => f.forWhom), 2)
  const avoidIf = uniq([...(lies.length >= 3 ? ['스펙표를 믿고 사는 분'] : []), ...facts.map((f) => f.avoidIf)], 2)
  if (forWhom.length === 0) forWhom.push(stars >= 3 ? '측정 그래프를 읽고 고르는 분' : '스피커 수리를 배우고 싶은 분')
  if (avoidIf.length === 0) avoidIf.push(stars >= 4 ? '흠잡을 곳을 찾는 리뷰어' : '오래 고민하지 않고 사는 분')

  // --- 본문 -----------------------------------------------------------------------
  const paragraphs: string[] = []
  const intro = pick(rv.intros, seed, 2)(m)
  paragraphs.push([intro, ...skel.slice(0, 2).map((f, i) => line(f, 10 + i))].join(' '))
  const p2 = [...skel.slice(2).map((f, i) => line(f, 20 + i)), specWhy(x), compareLine(x, name)].filter((s): s is string => !!s)
  if (p2.length) paragraphs.push(p2.join(' '))

  // 정직
  const coreFill = (ks: readonly SpecClaimKind[]) =>
    ks
      .map((k) => measuredLine(m, k))
      .filter((s): s is string => !!s)
      .join(', ')
  const missText = missing.map((k) => CLAIM_LABEL[k]).join('·')
  const caught = worst.slice(0, 4).map((v) => `${claimLabel(v.claim)} [${v.verdict === 'false' ? '거짓' : v.verdict === 'misleading' ? '오해' : '확인 불가'}]: ${v.note}`)
  if (blackout)
    paragraphs.push(
      pick(
        [
          `스펙표도 비었고 그래프 ${Object.keys(draft.sheet.graphs).length}장도 전부 숨겼습니다. 적은 게 없으니 틀린 것도 없습니다 — 하지만 "아무 말 안 하기" 는 정직이 아닙니다. 그래서 제가 다 재서 공개합니다. 아래 측정 하이라이트가 이 제품의 첫 공식 스펙표입니다.`,
          `이 제품은 비밀이 많습니다: 숫자 0개, 그래프 0장. 리뷰어가 할 일은 정해졌습니다 — 전부 재서 전부 공개하기. 주파수 범위부터 무게까지 아래 하이라이트에 다 적었습니다.`,
          `상자 안에는 스피커와 빈 종이 한 장이 있었습니다. 거짓말을 안 하는 가장 쉬운 방법은 아무 말도 안 하는 것이지만, 사는 사람은 숫자가 필요합니다. 숨긴 숫자는 제가 대신 적었습니다 (아래 하이라이트).`,
        ],
        seed,
        3,
      ) + ` 숨긴 값만큼 정직도가 깎였습니다 (${num(scores.honesty, 0)}점).`,
    )
  else if (empty)
    paragraphs.push(
      pick(
        [
          `스펙표가 백지입니다. 적은 게 없어서 틀린 것도 없습니다 — 맞는 것도 없고요. 빈칸은 측정으로 채웁니다: ${coreFill(missing)}.`,
          `숫자를 하나도 안 적었습니다. 숨긴 정보는 거짓보다는 낫지만 정직도는 숨긴 만큼 깎입니다 (${num(scores.honesty, 0)}점). 제가 잰 기본 항목: ${coreFill(missing)}.`,
        ],
        seed,
        3,
      ),
    )
  else {
    const parts: string[] = []
    if (missing.length)
      parts.push(
        pick(
          [
            `기본 항목 (${missText}) 을 안 적었습니다. 안 적은 숫자는 틀릴 수도 없지만, 사는 사람은 그 숫자로 앰프와 방을 고릅니다. 측정값: ${coreFill(missing)}.`,
            `${missText} 칸이 비었습니다 — 숨긴 숫자도 감점입니다. 대신 적어 둡니다: ${coreFill(missing)}.`,
          ],
          seed,
          4,
        ),
      )
    if (lies.length)
      parts.push(
        `${pick(['스펙표를 측정과 맞춰 봤습니다. 들통난 것들:', '광고와 마이크가 의견이 달랐습니다:', '숫자를 하나씩 클리페에 넣었습니다:'], seed, 5)} ${caught.slice(0, 2).join(' ')}${worst.length > 2 ? ` (그 밖에 ${worst.length - 2}건 — 아래 목록)` : ''}`,
      )
    else if (worst.length) parts.push(`거짓말은 없지만 말을 아낀 곳이 ${worst.length}군데 있습니다: ${caught[0]}`)
    else if (!missing.length)
      parts.push(
        pick(
          [
            '스펙표의 숫자를 전부 측정과 맞춰 봤습니다. 전부 맞습니다. 리뷰어로서 할 일이 줄어 서운할 정도입니다.',
            `주장 ${verdicts.length}건을 하나씩 측정에 대 봤습니다. ${verdicts.length}건 모두 참입니다.`,
            `스펙표가 측정과 같은 말을 합니다 (주장 ${verdicts.length}건 모두 참). 액자에 넣어도 되겠습니다.`,
            `거짓말 탐지기를 켰는데 바늘이 안 움직였습니다. 주장 ${verdicts.length}건 전부 측정 안입니다.`,
          ],
          seed,
          5,
        ),
      )
    else parts.push(`적은 주장 ${verdicts.length}건은 측정과 맞습니다. 다만 적은 게 적을수록 맞추기도 쉽습니다.`)
    paragraphs.push(parts.join(' '))
  }

  // 숨긴 그래프 (빈 스펙표 + 전부 숨김은 위에서 다룸)
  if (x.hidden.length && !blackout) {
    const what = x.hidden.map((k) => GRAPH_LABEL[k]).join('·')
    let qh = pick(
      [
        `${what} 그래프는 공개하지 않았습니다. 보여 줄 수 없는 그래프는 대개 보여 주면 안 되는 그래프입니다 — 그래서 직접 쟀습니다.`,
        `${what} 그래프는 공개하지 않았습니다. 리뷰어 앞에서는 숨김이 통하지 않습니다.`,
      ],
      seed,
      6,
    )
    if (x.hidden.includes('distortion')) qh += ` 왜곡 그래프 자리에: 1 m 연속 최대 ${num(m.sheet.maxSpl)} dB, 90 dB 에서 THD ${num(m.sheet.thdAt90, 2)} %.`
    if (x.hidden.includes('response')) qh += ` 응답 그래프 대신: ±3 dB ${hz(m.sheet.range3dB[0])}–${hz(m.sheet.range3dB[1])}, 청취창 σ ${num(m.sheet.listeningWindowSd, 2)} dB.`
    paragraphs.push(qh)
  }

  // 가격
  const unitCost = cost.total * draft.units
  const mult = draft.price / Math.max(unitCost, 1)
  let pr = `원가 (BOM) 는 한 짝 ≈ ${won(cost.total)}${draft.units === 2 ? ` (한 쌍 ${won(unitCost)})` : ''}, 판매가 ${won(draft.price)} — 원가의 ${num(mult)}배. 성능을 반영한 적정가는 ≈ ${won(x.fair)} 입니다.`
  if (draft.price < unitCost) pr += ' 원가보다 싸게 팝니다.'
  else if (scores.price >= 90) pr += pick([' 가격은 정직합니다.', ' 가성비라는 말이 아깝지 않습니다.', ' 값은 숫자만큼 합니다.'], seed, 7)
  else if (scores.price >= 50) pr += ' 조금 비싸지만 납득은 됩니다.'
  else pr += pick([' 이 값의 대부분은 광고 문구 인쇄비로 보입니다.', ' 브랜드 스티커 값이 꽤 비쌉니다.', ` 같은 돈이면 이 원가로 ${num(mult)}${draft.units === 2 ? '쌍' : '짝'}을 만들겠습니다.`], seed, 8)
  const big = [...cost.lines].sort((a, b) => b.cost - a.cost)[0]
  if (big && big.cost > 0.5 * cost.total && cost.total > 0) pr += ` 원가의 ${num((100 * big.cost) / cost.total, 0)} % 가 "${big.label}" 입니다.`
  paragraphs.push(pr)

  // --- 하이라이트 ------------------------------------------------------------------
  let highlights: string[]
  if (empty || blackout) highlights = FULL_SHEET.map((k) => measuredLine(m, k)).filter((s): s is string => !!s)
  else {
    highlights = skel.map((f) => f.highlight)
    const topics = new Set(skel.map((f) => f.topic))
    const extra: [string, SpecClaimKind | 'maxSpl' | 'thd'][] = [
      ['range', 'frequencyRange'],
      ['sens', 'sensitivity'],
      ['limit', 'maxSpl'],
      ['thd', 'thd'],
      ['weight', 'weight'],
    ]
    for (const [t, k] of extra) {
      if (highlights.length >= 6) break
      const s = measuredLine(m, k)
      if (s && !topics.has(t)) highlights.push(s)
    }
  }

  const verdictLine = `${rv.outros[starBucket(stars)]} (종합 ${num(overall, 0)}점)`
  return {
    headline,
    paragraphs,
    stars,
    summary,
    highlights,
    pros,
    cons,
    forWhom,
    avoidIf,
    caughtLies: caught,
    verdictLine,
    reviewer: { name: rv.name, title: rv.title },
  }
}
