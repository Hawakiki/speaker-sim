/**
 * 리뷰 글: 측정파 리뷰어 (패러디 인물 셋 중 하나) 가 이 제품만의 특징 (reviewFacts.ts) 으로 쓰는 한국어 글.
 * 재미있되 물리 숫자로 말한다. 같은 입력이면 같은 글 — 난수·시각 없음. 씨앗 = 장면·초안 JSON 의 FNV-1a 해시
 *   (리뷰어·문장 변형 고르기). 다른 제품이면 글감 (숫자 포함) 이 달라 글이 달라진다.
 *
 * 구성: 헤드라인 · 한 줄 요약 · 본문 (① 리뷰어 인사 + 가장 눈에 띄는 글감 둘 ② 나머지 글감 + 성능 점수 내역 + 지난 제품과 비교
 *   ③ 정직 (빈 스펙표·안 적은 기본 항목·거짓·오해) ④ 숨긴 그래프 ⑤ 가격) · 측정 하이라이트 · 장점/단점 · 이런 분께/피하세요 ·
 *   들통난 거짓 · 별점 한 줄 평.
 * 정보 숨김: 스펙표가 비었거나 기본 항목 (verdicts.ts coreClaimKinds) 이 빠지면 "다 맞다" 대신 숨김을 말하고 측정값으로
 *   빈칸을 채운다. 스펙표가 비고 그래프도 전부 숨기면 "리뷰어가 다 재서 공개" — 하이라이트가 측정 스펙표 전체가 된다.
 * 정직한 스펙표는 고정 문장 대신 실제로 맞춰 본 주장 2–3개를 숫자로 (honestSheetText).
 * 성능이 "좋음" (scores.ts SPEC_GRADE) 아래면 어느 항목이 끌어내렸는지 숫자로 말하고, 한 줄 평은 성능 등급과 모순되지 않게
 *   무엇이 별을 받쳤는지 / 깎았는지 먼저 말한다 (verdictWhy). 지난 제품 비교는 reviewCompare.ts.
 * 별 4.5 에서 멈추면 별 다섯 개 (종합 95) 까지 모자란 점수와 가장 크게 막은 점수 (종합에서 잃은 몫 최대) 를 숫자로 (fifthStar).
 *   액티브가 내장 앰프로 철의 법칙 한계를 넘었으면 "앰프 힘으로 산 저음" 이라고 말한다 (글감 뼈대에 철의 법칙이 없을 때도).
 * 서브우퍼 (m.sub) 는 항목 이름·값을 서브 기준 (통과대역 평탄·저음 끝·20–63 Hz 최대 음압·저역 왜곡) 으로 말하고, 청취창은 뺀다.
 * 반복 줄이기: 고정 문장은 변형을 두고, 인사·가격 문장에는 제품 숫자 (부피·무게·적정가 대비) 를 넣는다
 *   (release.test 가 예제 전부를 정직 출시해 같은 문장이 3개 제품 이상에서 나오지 않는지 본다).
 */
import { adText } from './ads'
import type { Measurement } from './measure'
import { compareLine, type PastRelease } from './reviewCompare'
import { collectFacts, hasHorn, ironLostVertex, josa, matName, pickSkeleton, won, type Fact } from './reviewFacts'
import { GRADE_TEXT, gradeOf, OVERALL_WEIGHTS, SPEC_GRADE, starsOf, weakestPart, type SpecParts } from './scores'
import { hz, num } from './verdicts'
import type {
  AdClaim,
  ClaimVerdict,
  CostBreakdown,
  ProductDraft,
  PublishedGraphs,
  Review,
  Scores,
  SpecClaim,
  SpecClaimKind,
} from './types'
import type { SpeakerScene } from '../scene/types'

export type { PastRelease } from './reviewCompare'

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
      if (m.sub && Number.isFinite(m.sub.lfMaxSpl)) return `1 m 연속 최대 20–63 Hz 평균 ${num(m.sub.lfMaxSpl)} dB`
      return Number.isFinite(s.maxSpl) ? `1 m 연속 최대 ${num(s.maxSpl)} dB` : null
    case 'thd':
      if (m.sub && Number.isFinite(m.sub.lfThd)) return `90 dB 에서 저역 THD 최대 ${num(m.sub.lfThd, 2)} % (${hz(m.dist.tones[m.sub.lfThdTone])})`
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
  /** 인사 (제품 숫자를 넣어 제품마다 다르게) */
  readonly intros: readonly ((m: Measurement) => string)[]
  /** 별점 구간 (4.5↑, 3.5↑, 2.5↑, 1.5↑, 그 아래) 별 한 줄 평 변형. 맨 위 구간은 성능도 "좋음" 일 때만 (writeReview) */
  readonly outros: readonly [readonly string[], readonly string[], readonly string[], readonly string[], readonly string[]]
}

const litres = (m: Measurement) => `${num(m.volume * 1000, 1)} L`
const kg = (m: Measurement) => `${num(m.sheet.weightKg)} kg`

const REVIEWERS: readonly Reviewer[] = [
  {
    name: '클리페 박사',
    title: '측정실 원리주의자',
    intros: [
      (m) => `클리페 장비를 켰습니다 — 마이크 70 방향, 계단 사인 ${m.dist.tones.length}개, 측정대 위에는 ${kg(m)} 짜리 한 짝.`,
      (m) => `측정부터 하겠습니다 (상자 ${litres(m)}, 유닛 ${m.drivers.length}개). 의견은 숫자가 다 말한 뒤에.`,
      (m) => `늘 하던 대로 무향 조건, 마이크 1 m, 70 방향으로 ${typeLine(m)} 를 쟀습니다.`,
    ],
    outros: [
      ['사십시오. 그리고 스펙표를 액자에 넣으십시오.', '측정실에서 이런 날은 드뭅니다. 사십시오.'],
      ['추천합니다. 클리페도 고개를 끄덕였습니다.', '추천합니다. 숫자가 광고보다 낫습니다.', '살 만합니다. 그래프가 보증합니다.'],
      ['나쁘지 않습니다. 다만 광고는 반만 믿으십시오.', '쓸 만하지만 그래프부터 보고 사십시오.', '무난합니다. 약점은 위 숫자에 다 있습니다.'],
      ['사기 전에 측정 그래프를 한 번 더 보십시오.', '권하기 어렵습니다. 숫자가 말렸습니다.'],
      ['클리페가 꺼졌습니다. 저도 끄겠습니다.', '측정을 마쳤습니다. 할 말은 숫자가 다 했습니다.'],
    ],
  },
  {
    name: '무향실 김 반장',
    title: '30년 차 무향실 지킴이',
    intros: [
      (m) => `무향실 문을 닫고 한 짝 ${kg(m)} 을 쐐기 흡음재 사이에 매달았습니다. 마이크는 70 번 옮겼습니다.`,
      (m) => `자, 매달아 봅시다 — ${litres(m)} 상자, 한 짝 ${kg(m)}. 무향실에서는 거짓말도 메아리치지 않습니다.`,
      (m) => `택배 상자를 뜯고 30분 만에 ${typeLine(m)} 를 무향실로 들고 들어갔습니다.`,
    ],
    outros: [
      ['30년 동안 이런 곡선은 손에 꼽습니다. 삽니다.', '제 돈 주고 삽니다. 30년 만에 처음 하는 말입니다.'],
      ['무향실 밖에서도 잘 울 겁니다. 추천합니다.', '추천합니다. 흡음재가 아깝지 않았습니다.', '거실에 두셔도 됩니다. 추천합니다.'],
      ['쓸 만합니다. 무향실 문은 다시 열어 두겠습니다.', '그럭저럭입니다. 방이 좋으면 더 낫게 들립니다.', '고를 만합니다. 단점은 위에 적은 대로입니다.'],
      ['흡음재가 아까웠습니다.', '다시 매달고 싶지는 않습니다.'],
      ['무향실 불을 껐습니다. 다음 제품 들어오세요.', '무향실을 환기하겠습니다.'],
    ],
  },
  {
    name: '스윕 선생',
    title: '초보자 담당 측정 강사',
    intros: [
      (m) => `처음 보시는 분도 따라올 수 있게 천천히 재 보겠습니다 — 오늘 재료는 ${typeLine(m)}.`,
      (m) => `오늘의 수업 재료는 ${litres(m)} 상자에 유닛 ${m.drivers.length}개입니다. 숫자 하나마다 무슨 뜻인지 같이 보겠습니다.`,
      (m) => `낮은 음부터 높은 음까지 사인파로 쓸어 올리며 (스윕) ${kg(m)} 짜리 한 짝을 쟀습니다.`,
    ],
    outros: [
      ['교과서에 실어도 되는 제품입니다. 강력 추천.', '수업 교재로 쓰겠습니다. 강력 추천.'],
      ['처음 사는 분께 권해도 되겠습니다.', '추천합니다. 숙제 검사도 통과했습니다.', '권할 만합니다. 위의 약점만 알고 사세요.'],
      ['장단점이 분명합니다. 내 방과 앰프부터 보세요.', '보통 성적입니다. 잘한 과목과 못한 과목이 갈립니다.', '중간은 갑니다. 약한 과목은 위에 적었습니다.'],
      ['숙제가 많은 제품입니다. 다음 학기에 다시 봅시다.', '재시험이 필요합니다.'],
      ['오늘 수업은 "이렇게 하면 안 된다" 였습니다.', '오답 노트에 넣겠습니다.'],
    ],
  },
]

const starBucket = (s: number) => (s >= 4.5 ? 0 : s >= 3.5 ? 1 : s >= 2.5 ? 2 : s >= 1.5 ? 3 : 4)

/**
 * 별점 옆 한 줄 평 — 성능 등급과 모순되지 않게.
 *   맨 위 구간 ("교과서"·"사십시오") 은 성능도 "좋음" 일 때만, 아니면 한 칸 아래 문구.
 *   추천 구간인데 성능이 "좋음" 이 아니면 무엇이 별을 받쳤는지 (정직·가격·철의 법칙·현실성 중 높은 것) 먼저 말한다.
 *   별이 낮은데 성능이 "좋음" 이면 무엇이 깎았는지 먼저 말한다.
 */
function verdictWhy(x: ReviewInput, stars: number, seed: number, rv: Reviewer): string {
  const s = x.scores
  const g = gradeOf(s.spec, SPEC_GRADE)
  let b = starBucket(stars)
  if (b === 0 && g !== 'good') b = 1
  const outro = pick(rv.outros[b], seed, 9)
  const spec = num(s.spec, 0)
  if (b <= 1 && g !== 'good') {
    const carried = [
      s.honesty >= 95 ? '정직한 스펙표' : null,
      s.price >= 90 ? '원가에 맞는 가격' : null,
      s.ironLaw >= 85 ? '크기 대비 저음·효율 (철의 법칙)' : null,
      s.realism >= 95 && s.honesty < 95 ? '만들 수 있는 설계' : null,
    ].filter((t): t is string => !!t)
    const by = carried.length >= 2 ? `${josa(carried[0], '과', '와')} ${carried[1]} 덕에` : carried.length ? `${carried[0]} 덕에` : '다른 점수가 받쳐 줘서'
    return `${g === 'fair' ? `성능은 보통 (${spec}점) 이지만` : `성능은 낮지만 (${spec}점)`} ${by} 별을 땄습니다. ${outro}`
  }
  if (b >= 3 && g === 'good') {
    const cut = [s.honesty < 60 ? '스펙표 거짓' : null, s.price < 50 ? '비싼 가격' : null, s.realism < 50 ? '현실성' : null].filter((t): t is string => !!t)
    return `성능은 좋습니다 (${spec}점) — 별을 깎은 건 ${cut.length ? cut.join('·') : '성능 밖의 점수'} 입니다. ${outro}`
  }
  return outro
}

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
  const sub = m.sub !== null
  const V = m.volume * 1000
  const box = horn ? '혼' : prs ? '패시브 라디에이터형' : ports ? '포트형' : '밀폐형'
  const kind = sub ? '서브우퍼' : V >= 40 ? '대형 스피커' : V >= 20 ? '중형 스피커' : '북쉘프'
  const wayText = sub ? '' : `${coax ? '동축 ' : ''}${Math.max(1, ways)}웨이 `
  return `${m.active ? '앰프 내장 ' : ''}${box} ${wayText}${kind} (${num(V, 1)} L, 한 짝 ${num(m.sheet.weightKg)} kg)`
}

const PART_LABEL: Readonly<Record<keyof SpecParts, string>> = { flatness: '평탄', bass: '저음', maxSpl: '최대 음압', thd: '왜곡', sensitivity: '감도' }
const SUB_PART_LABEL: Readonly<Record<keyof SpecParts, string>> = {
  flatness: '통과대역 평탄',
  bass: '저음 끝',
  maxSpl: '저역 최대 음압',
  thd: '저역 왜곡',
  sensitivity: '감도',
}
const partLabel = (m: Measurement, k: keyof SpecParts) => (m.sub ? SUB_PART_LABEL : PART_LABEL)[k]
const bandText = (b: readonly [number, number]) => `${hz(b[0])}–${hz(b[1])}`
function partValue(m: Measurement, k: keyof SpecParts): string {
  const s = m.sheet
  const u = m.sub
  if (u)
    switch (k) {
      case 'flatness':
        return `${bandText(u.band)} σ ${num(u.sd, 2)} dB`
      case 'bass':
        return `f6 ${hz(s.f6)}`
      case 'maxSpl':
        return `20–63 Hz ${num(u.lfMaxSpl)} dB`
      case 'thd':
        return `저역 THD ${num(u.lfThd, 2)} %`
      case 'sensitivity':
        return `${num(s.sensitivity2V83)} dB`
    }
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

/** 성능이 "좋음" (SPEC_GRADE) 아래면 왜 그런지 */
function specWhy(x: ReviewInput): string | null {
  const s = x.scores.spec
  const g = gradeOf(s, SPEC_GRADE)
  if (g === 'good') return null
  const grade = GRADE_TEXT[g]
  const keys = (Object.keys(x.parts) as (keyof SpecParts)[]).filter((k) => !(k === 'sensitivity' && x.m.active))
  const list = keys.map((k) => `${partLabel(x.m, k)} ${num(x.parts[k], 0)}`).join(' · ')
  const weak = weakestPart(x.m, x.parts)
  const death = x.m.dist.deathAt90 ? ' 90 dB 에서 코일이 죽어 성능은 20점이 상한입니다.' : ''
  return `성능 ${num(s, 0)}점은 "${grade}" 입니다 (${list}). 끌어내린 건 ${partLabel(x.m, weak)} ${num(x.parts[weak], 0)}점 (${partValue(x.m, weak)}) 입니다.${death}${x.m.active ? ' 앰프 내장이라 감도는 셈에서 뺐습니다.' : ''}`
}

/** 서브우퍼: 서브 기준으로 쟀다는 한 마디 (숫자 포함 — 제품마다 다름) */
function subNote(m: Measurement, seed: number): string | null {
  const u = m.sub
  if (!u) return null
  const nums = `통과대역 ${bandText(u.band)} σ ${num(u.sd, 2)} dB, 20–63 Hz 연속 최대 ${num(u.lfMaxSpl)} dB, 저역 THD ${num(u.lfThd, 2)} %`
  return pick(
    [
      `서브우퍼라 서브 기준으로 채점했습니다 (${nums}) — 청취창·중고역 왜곡은 서브가 맡는 대역이 아니라 셈에서 뺐습니다.`,
      `서브우퍼는 서브의 숫자로 봅니다 (${nums}) — 300 Hz 위 평탄도는 이 제품의 일이 아닙니다.`,
    ],
    seed,
    41,
  )
}

/** 1/n 꼴 (한계 비) */
const fraction = (r: number) => (r >= 0.5 ? `${num(r * 100, 0)} %` : `1/${num(1 / r, 0)} (${num(r * 100, r < 0.1 ? 1 : 0)} %)`)

/**
 * 별 4.5 에서 멈춘 제품: 별 다섯 개 (종합 95) 까지 몇 점 모자라고, 무엇이 가장 크게 막았는지 숫자로.
 * 막은 것 = 종합에서 잃은 몫 w·(100 − 점수) 가 가장 큰 점수 (scores.ts OVERALL_WEIGHTS).
 */
function fifthStar(x: ReviewInput, stars: number): string | null {
  if (stars !== 4.5) return null
  const s = x.scores
  const w = OVERALL_WEIGHTS
  const lost = (Object.keys(w) as (keyof Scores)[]).map((k) => ({ k, v: w[k] * (100 - s[k]) })).sort((a, b) => b.v - a.v)
  const top = lost[0]
  const need = 95 - x.overall
  if (!top || !(top.v > 0) || !(need > 0)) return null
  const { m } = x
  let what: string
  switch (top.k) {
    case 'spec': {
      const weak = weakestPart(m, x.parts)
      what = `성능 ${num(s.spec, 0)}점 (가장 약한 항목: ${partLabel(m, weak)} ${num(x.parts[weak], 0)}점, ${partValue(m, weak)})`
      break
    }
    case 'ironLaw': {
      const r = x.ironRatio
      const eta = x.ironEta0
      if (!Number.isFinite(r) || eta === undefined) {
        what = `철의 법칙 ${num(s.ironLaw, 0)}점`
        break
      }
      const lostV = ironLostVertex(m, eta)
      const pads = m.active ? 0 : m.scene.network.parts.filter((p) => p.kind === 'R').length
      const cause = lostV === '효율' && pads ? `, 크로스오버 저항 ${pads}개도 앰프 전력 일부를 열로 바꿉니다` : ''
      what = `철의 법칙 (크기·저음·효율) 한계의 ${fraction(r)} — 상자 ${num(m.volume * 1000, 1)} L · f3 ${hz(m.f3Half)} · η₀ ${num(eta * 100, 2)} %, 가장 크게 내준 꼭짓점은 ${lostV}${cause}`
      break
    }
    case 'honesty':
      what = `정직도 ${num(s.honesty, 0)}점 (스펙표 감점 ${num(100 - s.honesty, 0)})`
      break
    case 'price':
      what = `가격 (적정가 ${won(x.fair)} 의 ${num(x.draft.price / Math.max(x.fair, 1), 2)}배)`
      break
    case 'realism':
      what = `현실성 ${num(s.realism, 0)}점`
      break
  }
  return `별 다섯 개 (종합 95) 까지 ${num(need, 1)}점이 모자랍니다 — 별 하나를 막은 건 ${what} 입니다 (종합에서 ${num(top.v, 1)}점 손해).`
}

/** 액티브가 DSP·앰프로 철의 법칙 한계를 넘었으면 그 값이 어디서 왔는지 (글감 뼈대에 철의 법칙이 없을 때) */
function amplifiedBass(x: ReviewInput, skelTopics: ReadonlySet<string>): string | null {
  if (!x.m.active || !(x.ironRatio >= 1) || skelTopics.has('iron')) return null
  return `철의 법칙 ${num(x.scores.ironLaw, 0)}점 (한계의 ${num(x.ironRatio * 100, 0)} %) 은 앰프 힘으로 산 저음입니다 — 내장 앰프가 f3 ${hz(x.m.f3Half)} 를 만들었습니다.`
}

/**
 * 정직한 스펙표 (거짓·오해·빠진 항목 없음) 문단: 고정 문장 대신 실제로 맞춰 본 주장 중 눈에 띄는 것을 숫자로.
 * 후보 = 조건까지 적은 감도 · 최저 임피던스 공개 · 허용 오차 붙인 주파수 범위 · 조건 붙인 THD · 연속 정격 · 1 m 연속 최대 음압 ·
 *   프레임 기준 유닛 크기 · 진동판 재질 · 무게 · 교차 · 그래프 전부 공개. 씨앗으로 섞어 앞의 2–3개 (제품마다 다른 조합·숫자).
 */
function honestSheetText(x: ReviewInput, seed: number): string {
  const { m, draft, verdicts } = x
  const s = m.sheet
  const n = verdicts.length
  const checks: { key: string; text: string; weight: number }[] = []
  const pad = (claimed: number, real: number, unit: string) => {
    const d = real - claimed
    return Math.abs(d) < 0.05 ? '딱 맞습니다' : d > 0 ? `${num(d, 1)} ${unit} 아껴 적었습니다` : `${num(-d, 1)} ${unit} 안쪽입니다`
  }
  for (const c of draft.sheet.claims) {
    switch (c.kind) {
      case 'sensitivity':
        if (c.drive && c.distance !== null && c.space)
          checks.push({
            key: 'sens',
            weight: 3,
            text: pick(
              [
                `감도 ${num(c.db)} dB 에 "${c.drive === '2.83V' ? '2.83 V' : '1 W'} · ${num(c.distance)} m · ${c.space === 'half' ? '반공간' : c.space === 'free' ? '자유 공간' : '방 안'}" 조건까지 붙였습니다 — 제 측정 ${num(s.sensitivity2V83)} dB, ${pad(c.db, s.sensitivity2V83, 'dB')}`,
                `감도를 조건 (${c.drive === '2.83V' ? '2.83 V' : '1 W'}, ${num(c.distance)} m, ${c.space === 'half' ? '반공간' : c.space === 'free' ? '자유 공간' : '방 안'}) 과 함께 ${num(c.db)} dB 로 적었고, 마이크는 ${num(s.sensitivity2V83)} dB 를 찍었습니다`,
              ],
              seed,
              31,
            ),
          })
        break
      case 'impedance':
        if (c.minimum !== null)
          checks.push({
            key: 'zmin',
            weight: 3,
            text: pick(
              [
                `공칭 ${num(c.nominal)} Ω 만 적고 끝내는 회사가 많은데, 최저 ${num(c.minimum)} Ω 까지 공개했습니다 (측정 최저 ${num(s.impedanceMin, 2)} Ω)`,
                `앰프 고를 때 정말 필요한 최저 임피던스 (${num(c.minimum)} Ω) 를 적었습니다 — 측정 ${num(s.impedanceMin, 2)} Ω`,
              ],
              seed,
              32,
            ),
          })
        break
      case 'frequencyRange':
        if (c.toleranceDb !== null)
          checks.push({
            key: 'range',
            weight: 2,
            text: `주파수 범위 ${hz(c.low)}–${hz(c.high)} 에 ±${num(c.toleranceDb)} dB 를 붙였습니다 (측정 −3 dB 점 ${hz(s.range3dB[0])}) — 허용 오차 없는 범위는 아무 말이나 되지만 이건 잴 수 있는 약속입니다`,
          })
        break
      case 'thd':
        if (c.watts !== null)
          checks.push({ key: 'thd', weight: 2, text: `왜곡 ${num(c.percent, 2)} % 에 "${num(c.watts, 2)} W 에서" 라는 조건을 달았습니다 (측정 대역 최대 ${num(s.thdAt90, 2)} %)` })
        break
      case 'power':
        if (c.rating === 'rms') checks.push({ key: 'power', weight: 1, text: `출력은 연속 정격 ${num(c.watts)} W 그대로 — 순간 최대나 PMPO 로 부풀리지 않았습니다 (측정 ${num(s.powerRms)} W)` })
        break
      case 'maxSpl':
        if (c.distance === 1 && c.peak === false) checks.push({ key: 'maxSpl', weight: 1, text: `최대 음압 ${num(c.db)} dB 도 1 m·연속 기준입니다 (측정 ${num(s.maxSpl)} dB)` })
        break
      case 'driverSize':
        if (c.basis === 'frame' && !checks.some((k) => k.key === 'size'))
          checks.push({ key: 'size', weight: 1, text: `유닛 크기 ${num(c.inches)}" 를 프레임 기준이라고 밝혔습니다 — 진동 지름인 척하지 않았습니다` })
        break
      case 'material':
        if (!checks.some((k) => k.key === 'mat')) checks.push({ key: 'mat', weight: 1, text: `진동판 재질 (${matName(c.material)}) 도 겉 코팅이 아니라 실제 그대로입니다` })
        break
      case 'weight':
        checks.push({ key: 'weight', weight: 1, text: `무게 ${num(c.kg)} kg — 제 저울은 ${num(s.weightKg, 2)} kg` })
        break
      case 'crossover':
        if (c.hz.length) checks.push({ key: 'xo', weight: 1, text: `크로스오버 ${c.hz.map(hz).join(', ')} 도 음향 교차 (${s.crossoverHz.map(hz).join(', ')}) 와 맞습니다` })
        break
    }
  }
  const g = draft.sheet.graphs
  if (g.response && g.impedance && g.distortion && g.directivity)
    checks.push({ key: 'graphs', weight: 2, text: `그래프 4장 (응답·임피던스·왜곡·지향성) 도 전부 공개했습니다 — 숨길 게 없다는 뜻입니다` })
  // 가중 섞기: 무게 큰 것이 앞에 오기 쉽게 (씨앗 고정)
  const order = checks
    .map((c) => ({ c, r: (hash(`${seed}:hc:${c.key}`) % 1000) / 1000 / c.weight }))
    .sort((a, b) => a.r - b.r)
    .map((o) => o.c.text)
  const take = order.slice(0, 2 + (seed % 2))
  const open = pick(
    [
      (t: string) => `주장 ${n}건을 하나씩 측정에 대 봤는데 고칠 곳이 없고, 특히 ${t}.`,
      (t: string) => `빨간 펜을 들었다가 내려놓았습니다 — 주장 ${n}건 모두 측정 안이고, ${t}.`,
      (t: string) => `스펙표 ${n}줄이 측정과 같은 말을 합니다: ${t}.`,
      (t: string) => `거짓말 탐지기 바늘이 ${n}번 모두 가만히 있었고, 무엇보다 ${t}.`,
    ],
    seed,
    30,
  )
  if (!take.length) return `주장 ${n}건 모두 측정과 맞습니다.`
  return `${open(take[0])}${take.slice(1).map((t, i) => ` ${pick(['또', '그리고', '게다가'], seed, 34 + i)} ${t}.`).join('')}`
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
  const weakest = weakestPart(m, x.parts)
  const cons = uniq(
    [
      empty ? '스펙표가 비어 있음' : missing.length ? `기본 항목 안 적음 (${missing.map((k) => CLAIM_LABEL[k]).join(', ')})` : undefined,
      lies.length ? `스펙표 거짓 ${lies.length}건` : undefined,
      x.hidden.length ? `그래프 비공개 (${x.hidden.map((k) => GRAPH_LABEL[k]).join(', ')})` : undefined,
      ...facts.filter((f) => f.tone !== 'good').map((f) => f.con),
    ],
    3,
  )
  if (cons.length === 0) cons.push(`가장 약한 항목: ${partLabel(m, weakest)} (${partValue(m, weakest)})`)
  if (pros.length === 0) {
    const best = keys.reduce((a, b) => (x.parts[b] > x.parts[a] ? b : a))
    pros.push(`그나마 나은 항목: ${partLabel(m, best)} (${partValue(m, best)})`)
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
  const cmp = compareLine(
    x.history,
    { name, price: draft.price, units: draft.units, sheet: m.sheet, overall, scene: x.scene ?? m.scene, costTotal: cost.total },
    seed,
  )
  const skelTopics = new Set(skel.map((f) => f.topic))
  const p2 = [...skel.slice(2).map((f, i) => line(f, 20 + i)), subNote(m, seed), specWhy(x), amplifiedBass(x, skelTopics), fifthStar(x, stars), cmp].filter(
    (s): s is string => !!s,
  )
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
    else if (!missing.length) parts.push(honestSheetText(x, seed))
    else parts.push(`적은 주장 ${verdicts.length}건은 측정과 맞습니다 — 다만 적은 게 적을수록 맞추기도 쉽습니다.`)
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
    if (x.hidden.includes('distortion'))
      qh += m.sub
        ? ` 왜곡 그래프 자리에: 20–63 Hz 연속 최대 ${num(m.sub.lfMaxSpl)} dB, 90 dB 에서 저역 THD ${num(m.sub.lfThd, 2)} %.`
        : ` 왜곡 그래프 자리에: 1 m 연속 최대 ${num(m.sheet.maxSpl)} dB, 90 dB 에서 THD ${num(m.sheet.thdAt90, 2)} %.`
    if (x.hidden.includes('response'))
      qh += ` 응답 그래프 대신: ±3 dB ${hz(m.sheet.range3dB[0])}–${hz(m.sheet.range3dB[1])}, ${m.sub ? `통과대역 ${bandText(m.sub.band)} σ ${num(m.sub.sd, 2)} dB` : `청취창 σ ${num(m.sheet.listeningWindowSd, 2)} dB`}.`
    paragraphs.push(qh)
  }

  // 가격
  const unitCost = cost.total * draft.units
  const mult = draft.price / Math.max(unitCost, 1)
  let pr = `원가 (BOM) 는 한 짝 ≈ ${won(cost.total)}${draft.units === 2 ? ` (한 쌍 ${won(unitCost)})` : ''}, 판매가 ${won(draft.price)} — 원가의 ${num(mult)}배. 성능을 반영한 적정가는 ≈ ${won(x.fair)} 입니다.`
  if (draft.price < unitCost) pr += ' 원가보다 싸게 팝니다.'
  else if (scores.price >= 90) {
    const under = x.fair - draft.price
    pr += pick(
      [
        under > 0 ? ` 적정가보다 ${won(under)} 아래라 가격은 정직합니다.` : ` 적정가와 같은 값 — 가격은 정직합니다.`,
        ` 성능 ${num(scores.spec, 0)}점에 원가의 ${num(mult)}배면 가성비라는 말이 아깝지 않습니다.`,
        ` 값은 숫자만큼 합니다 (적정가 대비 ${num((100 * draft.price) / Math.max(x.fair, 1), 0)} %).`,
      ],
      seed,
      7,
    )
  } else if (scores.price >= 50) pr += ` 적정가보다 ${num((100 * draft.price) / Math.max(x.fair, 1) - 100, 0)} % 비싸지만 납득은 됩니다.`
  else
    pr += pick(
      [
        ` 적정가의 ${num(draft.price / Math.max(x.fair, 1))}배 — 이 값의 대부분은 광고 문구 인쇄비로 보입니다.`,
        ` 브랜드 스티커 값이 ${won(draft.price - x.fair)} 입니다.`,
        ` 같은 돈이면 이 원가로 ${num(mult)}${draft.units === 2 ? '쌍' : '짝'}을 만들겠습니다.`,
      ],
      seed,
      8,
    )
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

  const verdictLine = `${verdictWhy(x, stars, seed, rv)} (종합 ${num(overall, 0)}점)`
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
