import { beforeAll, describe, expect, it } from 'vitest'
import { ALUMINUM_REAR_PORT, DOWNFIRING_SUB, EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, HORN_MONITOR, ISOBARIC_TUNNEL_SUB, TWO_WAY_SEALED } from '../scene/examples'
import type { SpeakerScene } from '../scene/types'
import {
  AD_CATALOG,
  AD_JUDGES,
  addRelease,
  autoSheet,
  designSimilarity,
  estimateCost,
  LINEAGE_SIMILARITY,
  exportCompany,
  importCompany,
  JUDGE_STEPS,
  judgeAd,
  judgeClaim,
  judgeRelease,
  loadCompany,
  measureScene,
  newCompany,
  overallScore,
  reputationWeight,
  saveCompany,
  EMPTY_SHEET_PENALTY,
  HIDDEN_GRAPH_PENALTY,
  MISSING_CLAIM_PENALTY,
  pastReleases,
  PENALTY,
  type KeyValueStore,
  type PastRelease,
  type Measurement,
  type ProductDraft,
  type ReleaseReport,
  type Review,
  type SpecClaim,
  type SpecSheet,
} from '.'
import { isSubwoofer, SUB_MID_DEFICIT_DB } from './measure'
import {
  bassRelOctaves,
  expectedMaxSpl,
  gradeOf,
  ironLawScore,
  K_ETA_SEALED,
  priceScore,
  realismScore,
  SPEC_GRADE,
  specMean,
  specParts,
  specScore,
  starsOf,
  stretchTop,
  SUB_SPEC_WEIGHTS,
  TOP_STRETCH,
  WEAK_GATE,
  weakestPart,
} from './scores'

const draftOf = (sheet: SpecSheet, price = 600_000): ProductDraft => ({ name: '테스트 북쉘프', price, units: 2, sheet })
/**
 * 사용자 "ULTRA SIGMA" 2세대 근사: 숨은 우퍼 동축에서 슬롯 포트·칸막이를 없애 밀폐 (순부피 ≈ 17.8 L → 18.6 L),
 * 우퍼 둘을 옆면으로 옮기고 우퍼 채널 이득 −5 → +1 dB (f6 ≈ 42 Hz).
 */
const SIGMA_SEALED: SpeakerScene = {
  ...HIDDEN_WOOFER_COAX,
  name: 'SIGMA 2세대 (밀폐)',
  enclosures: HIDDEN_WOOFER_COAX.enclosures.map((e) => ({ ...e, dividers: [] })),
  chambers: HIDDEN_WOOFER_COAX.chambers.filter((c) => c.id === 'main').map((c) => ({ ...c, cell: 0 })),
  connectors: HIDDEN_WOOFER_COAX.connectors
    .filter((c) => c.kind !== 'port')
    .map((c) =>
      c.kind === 'driver' && c.id.startsWith('woofer')
        ? {
            ...c,
            mount: { kind: 'face' as const, enclosureId: 'box', face: c.id === 'woofer1' ? ('-x' as const) : ('+x' as const), uv: [0, 0] as const },
            sideA: { kind: 'outside' as const },
            sideB: { kind: 'chamber' as const, chamberId: 'main' },
          }
        : c,
    ),
  network: {
    ...HIDDEN_WOOFER_COAX.network,
    channels: HIDDEN_WOOFER_COAX.network.channels?.map((ch) => (ch.id === 'chW' ? { ...ch, gainDb: 1 } : ch)),
  },
}
/** 측정 기억 (같은 장면을 여러 시험이 다시 재지 않게) */
const measureCache = new Map<SpeakerScene, Measurement>()
const measured = (s: SpeakerScene): Measurement => {
  let m = measureCache.get(s)
  if (!m) {
    m = measureScene(s)
    measureCache.set(s, m)
  }
  return m
}
const honestRelease = (s: SpeakerScene, history?: readonly PastRelease[]): ReleaseReport => {
  const m = measured(s)
  return judgeRelease(s, draftOf(autoSheet(s, m.sheet), Math.round(estimateCost(s).total * 2 * 4)), { measurement: m, history })
}
/** 리뷰 글 전체 (헤드라인·요약·본문·하이라이트·장단점) */
const allText = (r: Review): string =>
  [r.headline, r.summary, ...r.paragraphs, ...(r.highlights ?? []), ...(r.pros ?? []), ...(r.cons ?? []), ...(r.caughtLies ?? []), r.verdictLine].join(' ')
/** "다 맞다" 류 문장 */
const ALL_TRUE = /전부 맞|모두 맞|모두 참|전부 측정 안|바늘이 안 움직/
const NO_GRAPHS = { response: false, impedance: false, distortion: false, directivity: false }
const memStore = (): KeyValueStore & { mem: Map<string, string> } => {
  const mem = new Map<string, string>()
  return { mem, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }
}

describe('예제마다 정직한 자동 스펙표로 출시', () => {
  const reviews = new Map<string, Review>()
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s: 정직 100, 판정 전부 참, 점수 0–100, 몇 초 안', (_n, scene) => {
    const t0 = performance.now()
    const r = honestRelease(scene)
    reviews.set(scene.name, r.review)
    const ms = performance.now() - t0
    const bad = r.verdicts.filter((v) => v.verdict !== 'true')
    expect(bad.map((v) => `${JSON.stringify(v.claim)} → ${v.verdict}: ${v.note}`)).toEqual([])
    expect(r.scores.honesty).toBe(100)
    for (const v of Object.values(r.scores)) expect(v >= 0 && v <= 100).toBe(true)
    expect(r.review.stars >= 0 && r.review.stars <= 5).toBe(true)
    expect(r.cost.total).toBeGreaterThan(0)
    expect(ms).toBeLessThan(15_000)
    const s = r.scores
    console.log(
      `[출시] ${scene.name}: 원가 ${Math.round(r.cost.total).toLocaleString()}원 · 성능 ${s.spec.toFixed(0)} 철법칙 ${s.ironLaw.toFixed(0)} 현실성 ${s.realism.toFixed(0)} 정직 ${s.honesty} 가격 ${s.price.toFixed(0)} → 종합 ${r.overall?.toFixed(0)} ★${r.review.stars} (${(ms / 1000).toFixed(1)} s) — ${r.review.headline}`,
    )
  })

  it('제품마다 다른 글: 이름이 같아도 헤드라인 전부·첫 문단 전부 다름, 리뷰어 2명 이상, 새 항목이 채워짐', () => {
    // 기준: 예제 전부 (11개) 를 같은 제품 이름으로 정직하게 냈을 때 헤드라인 11/11, 첫 문단 11/11 이 서로 다름
    // (글감의 숫자가 제품마다 달라서). 같은 이름이라 이름으로 달라지는 몫은 없다.
    for (const s of EXAMPLE_SCENES) if (!reviews.has(s.name)) reviews.set(s.name, honestRelease(s).review)
    const rs = [...reviews.values()]
    expect(rs.length).toBe(EXAMPLE_SCENES.length)
    expect(new Set(rs.map((r) => r.headline)).size).toBe(rs.length)
    expect(new Set(rs.map((r) => r.paragraphs[0])).size).toBe(rs.length)
    // 첫 문단의 리뷰어 인사 뒤 본문 (글감) 도 서로 다름
    expect(new Set(rs.map((r) => r.paragraphs[0].split('. ').slice(1).join('. '))).size).toBe(rs.length)
    expect(new Set(rs.map((r) => r.reviewer?.name)).size).toBeGreaterThanOrEqual(2)
    for (const r of rs) {
      expect(r.summary?.length).toBeGreaterThan(10)
      expect(r.highlights?.length).toBeGreaterThanOrEqual(3)
      expect(r.pros?.length).toBeGreaterThanOrEqual(1)
      expect(r.cons?.length).toBeGreaterThanOrEqual(1)
      expect(r.forWhom?.length).toBeGreaterThanOrEqual(1)
      expect(r.avoidIf?.length).toBeGreaterThanOrEqual(1)
      expect(r.verdictLine?.length).toBeGreaterThan(5)
      expect(r.caughtLies).toEqual([])
    }
    // 같은 입력 → 같은 글
    const again = honestRelease(EXAMPLE_SCENES[0]).review
    expect(JSON.stringify(again)).toBe(JSON.stringify(reviews.get(EXAMPLE_SCENES[0].name)))
  })

  it('반복 줄이기: 본문 문장이 3개 제품 이상에서 똑같이 나오지 않음, 정직 문단은 맞춰 본 주장을 숫자로', () => {
    // 기준: 예제·템플릿 전부를 같은 이름으로 정직 출시 → 본문 문단을 문장 (. ! ? 뒤 공백) 으로 나눠, 공백 뺀 12자 이상인 문장이
    // 서로 다른 제품 3개 이상에서 똑같이 나오면 실패 (짧은 맞장구 "추천합니다." 류는 셈에서 뺀다).
    for (const s of EXAMPLE_SCENES) if (!reviews.has(s.name)) reviews.set(s.name, honestRelease(s).review)
    const where = new Map<string, Set<string>>()
    for (const [n, r] of reviews)
      for (const p of r.paragraphs)
        for (const s of p.split(/(?<=[.!?])\s+/))
          if (s.replace(/\s/g, '').length >= 12) where.set(s, (where.get(s) ?? new Set()).add(n))
    const repeated = [...where].filter(([, ns]) => ns.size >= 3).map(([s, ns]) => `${ns.size}× ${s}`)
    expect(repeated).toEqual([])
    for (const r of reviews.values()) {
      const t = r.paragraphs.join(' ')
      expect(t).not.toMatch(/서운할 정도/)
      // 정직 문단: 맞춰 본 주장의 숫자 (측정값) 를 말함
      expect(t).toMatch(/(감도|최저 임피던스|주파수 범위|왜곡|연속 정격|최대 음압|프레임 기준|진동판 재질|무게|크로스오버|그래프 4장)[^.]*\d/)
    }
  })

  it('한 줄 평이 성능 등급과 모순되지 않음 (별이 높아도 성능 "좋음" 이 아니면 이유를 말함)', () => {
    for (const s of EXAMPLE_SCENES) if (!reviews.has(s.name)) reviews.set(s.name, honestRelease(s).review)
    for (const s of EXAMPLE_SCENES) {
      const r = honestRelease(s)
      const line = r.review.verdictLine ?? ''
      if (gradeOf(r.scores.spec, SPEC_GRADE) !== 'good') {
        expect(line, s.name).not.toMatch(/교과서|사십시오\. 그리고|이런 날은 드뭅니다|30년 동안|30년 만에|수업 교재/)
        if (r.review.stars >= 3.5) expect(line, s.name).toMatch(/성능은 (보통|낮지만)/)
        expect(r.review.paragraphs.join(' '), s.name).toMatch(new RegExp(`성능 ${r.scores.spec.toFixed(0)}점은 "(보통|낮음)"`))
      }
    }
  })
})

describe('리뷰 글감·정보 숨김', () => {
  it('빈 스펙표 + 그래프 전부 숨김: "다 맞다" 없음, 숨김 감점, 리뷰어가 다 재서 공개', () => {
    const m = measured(TWO_WAY_SEALED)
    const r = judgeRelease(TWO_WAY_SEALED, draftOf({ claims: [], graphs: NO_GRAPHS, ads: [] }), { measurement: m })
    const t = allText(r.review)
    expect(t).not.toMatch(ALL_TRUE)
    expect(t).toMatch(/숨겼|비밀|빈 종이/)
    expect(r.missingClaims).toEqual(['frequencyRange', 'sensitivity', 'impedance', 'power'])
    const graphs = Object.values(HIDDEN_GRAPH_PENALTY).reduce((a, b) => a + b, 0)
    expect(r.scores.honesty).toBe(100 - (4 * MISSING_CLAIM_PENALTY + EMPTY_SHEET_PENALTY + graphs))
    expect(r.scores.honesty).toBeLessThan(100)
    // 거짓 하나 (15 이상) 보다 기본 항목 하나 숨김이 덜 나쁨
    expect(MISSING_CLAIM_PENALTY).toBeLessThan(PENALTY.false)
    // 측정 스펙표 전체를 하이라이트로 공개
    expect(r.review.highlights?.length).toBeGreaterThanOrEqual(7)
    expect(r.review.highlights?.join(' ')).toMatch(new RegExp(`감도 ${m.sheet.sensitivity2V83.toFixed(1)} dB`))
  })

  it('빈 스펙표 (그래프는 공개) · 기본 항목 하나 빠짐: 정직도 < 100, 숨김을 말함', () => {
    const m = measured(TWO_WAY_SEALED)
    const empty = judgeRelease(TWO_WAY_SEALED, draftOf({ claims: [], graphs: { ...NO_GRAPHS, response: true, impedance: true, distortion: true, directivity: true }, ads: [] }), {
      measurement: m,
    })
    expect(allText(empty.review)).not.toMatch(ALL_TRUE)
    expect(empty.review.paragraphs.join(' ')).toMatch(/백지|하나도 안 적/)
    expect(empty.scores.honesty).toBe(100 - 4 * MISSING_CLAIM_PENALTY - EMPTY_SHEET_PENALTY)
    const sheet = autoSheet(TWO_WAY_SEALED, m.sheet)
    const noSens = judgeRelease(TWO_WAY_SEALED, draftOf({ ...sheet, claims: sheet.claims.filter((c) => c.kind !== 'sensitivity') }), { measurement: m })
    expect(noSens.missingClaims).toEqual(['sensitivity'])
    expect(noSens.scores.honesty).toBe(100 - MISSING_CLAIM_PENALTY)
    expect(noSens.review.paragraphs.join(' ')).toMatch(/감도/)
    expect(noSens.review.paragraphs.join(' ')).not.toMatch(ALL_TRUE)
  })

  it('특징 감지: 동축은 위아래 대칭, 혼은 빔·감도, 코일 사망 설계는 사망', () => {
    const coax = allText(honestRelease(HIDDEN_WOOFER_COAX).review)
    expect(coax).toMatch(/위아래/)
    expect(coax).toMatch(/대칭/)
    const horn = allText(honestRelease(HORN_MONITOR).review)
    expect(horn).toMatch(/빔/)
    expect(horn).toMatch(/감도 \d+(\.\d)? dB/)
    const fragile: SpeakerScene = {
      ...TWO_WAY_SEALED,
      driverModels: TWO_WAY_SEALED.driverModels.map((d) => (d.id === 'tw25' ? { ...d, nonlinear: { ...d.nonlinear, coilFailC: 40 } } : d)),
    }
    const r = honestRelease(fragile)
    expect(measured(fragile).dist.deathAt90).toBe(true)
    expect(r.review.paragraphs[0]).toMatch(/코일/)
    expect(allText(r.review)).toMatch(/탑니다|죽습니다/)
    expect(r.review.highlights?.[0]).toMatch(/코일 사망/)
  })

  it('회사 기록이 있으면 지난 제품과 숫자로 비교', () => {
    const first = honestRelease(TWO_WAY_SEALED)
    const m = measured(TWO_WAY_SEALED)
    const draft = draftOf(autoSheet(TWO_WAY_SEALED, m.sheet))
    let company = newCompany('비교 음향')
    company = addRelease(company, { id: 'a', releasedAt: '2026-11-22T00:00:00Z', draft: { ...draft, name: '1호기' }, scene: TWO_WAY_SEALED, report: first })
    const r = honestRelease(HIDDEN_WOOFER_COAX, pastReleases(company))
    // 유닛이 다 다른 제품이라 후속작처럼 말하지 않고 (설계를 바꿨다 X), 계열이 다른 직전 출시작과 숫자만 견준다
    const t = r.review.paragraphs.join(' ')
    expect(t).toMatch(/계열이 다른 직전 출시작 「1호기」.*(좋아진 것|나빠진 것) — .*→/)
    expect(t).not.toMatch(/설계를 바꿨습니다/)
    expect(pastReleases(null)).toEqual([])
  })

  it('SIGMA 시나리오: 슬롯 버전 → 밀폐 2세대 비교는 출시 이름·설계 변화·바뀐 수치, 같은 설계 재출시만 "다시 냈군요"', () => {
    const slot = HIDDEN_WOOFER_COAX
    const sigma2 = SIGMA_SEALED
    const ms = measured(slot)
    const first = judgeRelease(slot, { ...draftOf(autoSheet(slot, ms.sheet), 500_000), name: 'HAWAKIKI 6767676 SIGMA SIGMA SIGMA' }, { measurement: ms })
    let company = newCompany('HAWAKIKI')
    const d1 = { ...draftOf(autoSheet(slot, ms.sheet), 500_000), name: 'HAWAKIKI 6767676 SIGMA SIGMA SIGMA' }
    company = addRelease(company, { id: 'a', releasedAt: '2026-11-22T00:00:00Z', draft: d1, scene: slot, report: first })
    const m2 = measured(sigma2)
    const d2 = { ...draftOf(autoSheet(sigma2, m2.sheet), 990_000), name: 'HAWAKIKI ULTRA SIGMA 6767 AURA FARMING' }
    const r = judgeRelease(sigma2, d2, { measurement: m2, history: pastReleases(company) })
    const t = r.review.paragraphs.join(' ')
    console.log(`[SIGMA 2세대] ${r.review.headline} / ${r.review.verdictLine}\n${r.review.paragraphs.join('\n')}`)
    expect(t).toMatch(/같은 계열 전작 「HAWAKIKI 6767676 SIGMA SIGMA SIGMA」 에서 설계를 바꿨습니다/)
    expect(t).not.toMatch(/숨은 우퍼 동축 모니터/)
    expect(t).toMatch(/포트 「슬롯」을 없앰 \(밀폐형으로\)/)
    expect(t).toMatch(/숨은 우퍼 1·숨은 우퍼 2 자리를 옮김/)
    expect(t).toMatch(/저음 −6 dB \d+ Hz → \d+ Hz/)
    expect(t).toMatch(/판매가 50만 원 → 99만 원/)
    expect(t).not.toMatch(/다시 냈군요|거의 같습니다/)
    // 사용자 슬롯 버전처럼 90 dB 왜곡이 컸다면 (6.09 %) 그 변화도 숫자로
    const loud = pastReleases(company).map((p) => ({ ...p, measured: { ...p.measured, thdAt90: 6.09 } }))
    const tl = judgeRelease(sigma2, d2, { measurement: m2, history: loud }).review.paragraphs.join(' ')
    expect(tl).toMatch(/좋아진 것 — [^.;]*90 dB 왜곡 6\.09 → \d+(\.\d+)? %/)
    // 같은 설계를 이름·가격만 바꿔 다시 내면: 그때만 "다시 냈군요" + 설계가 다른 그 전 제품과 비교
    company = addRelease(company, { id: 'b', releasedAt: '2026-11-22T01:00:00Z', draft: d2, scene: sigma2, report: r })
    const again = judgeRelease(sigma2, { ...d2, name: 'ULTRA SIGMA 리마스터', price: 1_290_000 }, { measurement: m2, history: pastReleases(company) })
    const t2 = again.review.paragraphs.join(' ')
    expect(t2).toMatch(/「HAWAKIKI ULTRA SIGMA 6767 AURA FARMING」(과|와) 설계가 똑같습니다 — 이름·스펙표·가격만 바꿔 다시 냈군요 \(판매가 99만 원 → 129만 원\)/)
    expect(t2).toMatch(/설계가 다른 같은 계열 전작 「HAWAKIKI 6767676 SIGMA SIGMA SIGMA」 에서 설계를 바꿨습니다/)
    // 장면 없는 예전 기록 + 숫자가 같으면 "거의 같다" 만 (비난 없음)
    const old = pastReleases(company).map((p) => ({ ...p, scene: undefined, costTotal: undefined }))
    const t3 = judgeRelease(sigma2, d2, { measurement: m2, history: old }).review.paragraphs.join(' ')
    expect(t3).toMatch(/측정 숫자가 거의 같습니다/)
    expect(t3).not.toMatch(/다시 냈군요/)
  })
})

describe('거짓 종류별 판정 (2웨이 밀폐형)', () => {
  let m: Measurement
  beforeAll(() => {
    m = measureScene(TWO_WAY_SEALED)
  })
  const v = (c: SpecClaim) => judgeClaim(m, c).verdict

  it('주파수 범위: 허용 오차 생략 → 필요한 dB 로 참/오해/거짓', () => {
    const [lo, hi] = m.sheet.range3dB
    expect(v({ kind: 'frequencyRange', low: Math.ceil(lo), high: Math.floor(hi), toleranceDb: null })).toBe('true')
    // f6 까지 늘리면 ≈ 6 dB 필요 → 오해
    expect(v({ kind: 'frequencyRange', low: m.sheet.f6, high: Math.floor(hi), toleranceDb: null })).toBe('misleading')
    expect(v({ kind: 'frequencyRange', low: 20, high: 20000, toleranceDb: null })).toBe('false')
    // 허용 오차를 적었는데 틀림 → 거짓
    expect(v({ kind: 'frequencyRange', low: m.sheet.f6, high: Math.floor(hi), toleranceDb: 3 })).toBe('false')
  })

  it('감도: 1W@4Ω (+3 dB), 0.5 m (+6 dB), 방 안, 조건 생략, 숫자 부풀림', () => {
    const S = Math.floor(m.sheet.sensitivity2V83 * 2) / 2
    expect(m.sheet.impedanceNominal).toBe(4)
    const oneW = judgeClaim(m, { kind: 'sensitivity', db: S, drive: '1W', distance: 1, space: 'half' })
    expect(oneW.verdict).toBe('false')
    expect(oneW.note).toMatch(/2 W/)
    expect(v({ kind: 'sensitivity', db: S - 3, drive: '1W', distance: 1, space: 'half' })).toBe('true')
    expect(v({ kind: 'sensitivity', db: S + 6, drive: '2.83V', distance: 0.5, space: 'half' })).toBe('misleading')
    expect(v({ kind: 'sensitivity', db: S + 3, drive: '2.83V', distance: 1, space: 'room' })).toBe('misleading')
    expect(v({ kind: 'sensitivity', db: S, drive: null, distance: null, space: null })).toBe('misleading')
    expect(v({ kind: 'sensitivity', db: S + 5, drive: '2.83V', distance: 1, space: 'half' })).toBe('false')
  })

  it('출력: pmpo·peak 는 오해, 너무 크면 거짓, rms 부풀림은 거짓', () => {
    const P = m.sheet.powerRms
    expect(v({ kind: 'power', watts: Math.floor(P), rating: 'rms' })).toBe('true')
    expect(v({ kind: 'power', watts: 2 * P, rating: 'rms' })).toBe('false')
    expect(v({ kind: 'power', watts: 3 * P, rating: 'peak' })).toBe('misleading')
    expect(v({ kind: 'power', watts: 5 * P, rating: 'pmpo' })).toBe('misleading')
    expect(v({ kind: 'power', watts: 100 * P, rating: 'pmpo' })).toBe('false')
    expect(v({ kind: 'power', watts: Math.floor(P), rating: null })).toBe('misleading')
  })

  it('유닛 크기: 프레임 인치를 진동 지름이라 하면 거짓, basis 생략은 오해', () => {
    expect(v({ kind: 'driverSize', connectorId: 'woofer', inches: 6.5, basis: 'frame' })).toBe('true')
    expect(v({ kind: 'driverSize', connectorId: 'woofer', inches: 6.5, basis: 'effective' })).toBe('false')
    expect(v({ kind: 'driverSize', connectorId: 'woofer', inches: 6.5, basis: null })).toBe('misleading')
    expect(v({ kind: 'driverSize', connectorId: 'woofer', inches: 8, basis: 'frame' })).toBe('false')
    expect(v({ kind: 'driverSize', connectorId: 'woofer', inches: 5, basis: 'effective' })).toBe('true')
  })

  it('재질 워싱: 숨기면 거짓, "코팅" 이라 적으면 오해', () => {
    expect(v({ kind: 'material', connectorId: 'tweeter', material: 'aluminum', coatingOnly: false })).toBe('true')
    expect(v({ kind: 'material', connectorId: 'tweeter', material: 'beryllium', coatingOnly: false })).toBe('false')
    expect(v({ kind: 'material', connectorId: 'tweeter', material: 'beryllium', coatingOnly: true })).toBe('misleading')
  })

  it('숫자 부풀림: 무게·최대 음압·임피던스·THD, 유리한 조건은 오해', () => {
    expect(v({ kind: 'weight', kg: m.sheet.weightKg * 2 })).toBe('false')
    expect(v({ kind: 'maxSpl', db: Math.floor(m.sheet.maxSpl) + 12, distance: 1, peak: false })).toBe('false')
    expect(v({ kind: 'maxSpl', db: Math.floor(m.sheet.maxSpl) + 6, distance: 0.5, peak: false })).toBe('misleading')
    expect(v({ kind: 'maxSpl', db: 1000, distance: 1, peak: false })).toBe('false')
    expect(v({ kind: 'impedance', nominal: 8, minimum: null })).toBe('false')
    expect(v({ kind: 'impedance', nominal: 4, minimum: 6 })).toBe('false')
    expect(v({ kind: 'thd', percent: m.sheet.thdAt90 / 20, watts: m.sheet.thdLevelWatts ?? 1, freq: null })).toBe('false')
    expect(v({ kind: 'thd', percent: 0.05, watts: 1, freq: 15000 })).toBe('unverifiable')
  })

  it('교차: 설계 차단값만 적으면 오해, 엉뚱하면 거짓', () => {
    expect(v({ kind: 'crossover', hz: [Math.round(m.sheet.crossoverHz[0])] })).toBe('true')
    expect(v({ kind: 'crossover', hz: [2300] })).toBe('misleading')
    expect(v({ kind: 'crossover', hz: [600] })).toBe('false')
  })

  it('그래프 숨기기는 정직 점수를 깎는다', () => {
    const sheet = autoSheet(TWO_WAY_SEALED, m.sheet)
    const hid = judgeRelease(TWO_WAY_SEALED, draftOf({ ...sheet, graphs: { response: false, impedance: true, distortion: false, directivity: true } }), { measurement: m })
    expect(hid.scores.honesty).toBeLessThan(90)
    expect(hid.hiddenGraphs).toEqual(['response', 'distortion'])
    expect(hid.review.paragraphs.join(' ')).toMatch(/공개하지 않았습니다/)
  })
})

describe('과장광고 판정', () => {
  let m: Measurement
  beforeAll(() => {
    m = measureScene(TWO_WAY_SEALED)
  })
  const sheet = (mm: Measurement, scene: SpeakerScene) => autoSheet(scene, mm.sheet)

  it('목록의 모든 문구에 판정 함수가 있고 결과가 올바른 모양', () => {
    for (const id of Object.keys(AD_CATALOG)) {
      expect(AD_JUDGES[id], id).toBeTypeOf('function')
      const r = judgeAd({ m, sheet: sheet(m, TWO_WAY_SEALED) }, id, undefined)
      expect(['true', 'misleading', 'false', 'unverifiable']).toContain(r.verdict)
      expect(r.note.length).toBeGreaterThan(10)
      expect(r.penalty).toBeGreaterThanOrEqual(0)
    }
  })

  it('팬텀 위상 정렬 네트워크: 유령 가지가 있을 때만 "있긴 있음"', () => {
    const ghost: SpeakerScene = {
      ...TWO_WAY_SEALED,
      network: {
        ...TWO_WAY_SEALED.network,
        parts: [
          ...TWO_WAY_SEALED.network.parts,
          { id: 'ghost-C', kind: 'C', a: 'amp', b: 'ghost', farads: 10e-6, esr: 0.1 },
          { id: 'ghost-L', kind: 'L', a: 'ghost', b: 'gnd', henries: 0.5e-3, dcr: 0.2 },
        ],
      },
    }
    const mg = measureScene(ghost)
    expect(judgeAd({ m, sheet: sheet(m, TWO_WAY_SEALED) }, 'phantomPhaseNetwork', undefined).verdict).toBe('false')
    const r = judgeAd({ m: mg, sheet: sheet(mg, ghost) }, 'phantomPhaseNetwork', undefined)
    expect(r.verdict).toBe('misleading')
    expect(r.note).toMatch(/ghost-C, ghost-L/)
    expect(r.note).toMatch(/Ω/)
  })

  it('DSP 20 Hz: 패시브는 거짓, 액티브는 판정이 나온다', () => {
    expect(judgeAd({ m, sheet: sheet(m, TWO_WAY_SEALED) }, 'dspFlat20Hz', undefined).verdict).toBe('false')
    const ma = measureScene(HIDDEN_WOOFER_COAX)
    const r = judgeAd({ m: ma, sheet: sheet(ma, HIDDEN_WOOFER_COAX) }, 'dspFlat20Hz', undefined)
    expect(['true', 'misleading', 'false']).toContain(r.verdict)
  })

  it('케이블 방향성·카오디오·GOAT·Gotld 는 거짓, 동결 처리는 확인 불가', () => {
    const ctx = { m, sheet: sheet(m, TWO_WAY_SEALED) }
    expect(judgeAd(ctx, 'cableDirection', undefined).note).toMatch(/0\.000 dB/)
    const car = judgeAd(ctx, 'carAudio', 20000)
    expect(car.verdict).toBe('false')
    expect(car.note).toMatch(/A/)
    const goat = judgeAd(ctx, 'goatSpeaker', undefined)
    expect(goat.verdict).toBe('false')
    expect(goat.note).toMatch(/10\^62/)
    expect(goat.note).toMatch(/194 dB/)
    expect(judgeAd(ctx, 'gotldPlated', undefined).verdict).toBe('false')
    expect(judgeAd(ctx, 'cryoTreated', undefined).verdict).toBe('unverifiable')
    expect(judgeAd(ctx, 'berylliumCoat', undefined).verdict).toBe('misleading')
    expect(judgeAd(ctx, 'peakPower', 3 * m.sheet.powerRms).verdict).toBe('misleading')
  })
})

describe('원가', () => {
  it('자석 키우기·상자 키우기·소자 추가 → 원가 ↑', () => {
    const base = estimateCost(ALUMINUM_REAR_PORT).total
    const bigMagnet: SpeakerScene = {
      ...ALUMINUM_REAR_PORT,
      driverModels: ALUMINUM_REAR_PORT.driverModels.map((d) => (d.design ? { ...d, design: { ...d.design, motor: { ...d.design.motor, magnetMass: d.design.motor.magnetMass * 2 } } } : d)),
    }
    expect(ALUMINUM_REAR_PORT.driverModels.some((d) => d.design)).toBe(true)
    expect(estimateCost(bigMagnet).total).toBeGreaterThan(base)
    const bigBox: SpeakerScene = { ...ALUMINUM_REAR_PORT, enclosures: ALUMINUM_REAR_PORT.enclosures.map((e) => ({ ...e, size: [e.size[0] * 1.3, e.size[1] * 1.3, e.size[2] * 1.3] as const })) }
    expect(estimateCost(bigBox).total).toBeGreaterThan(base)
    const t = estimateCost(TWO_WAY_SEALED).total
    const more: SpeakerScene = {
      ...TWO_WAY_SEALED,
      network: { ...TWO_WAY_SEALED.network, parts: [...TWO_WAY_SEALED.network.parts, { id: 'Cx', kind: 'C', a: 'amp', b: 'w+', farads: 4.7e-6, esr: 0.02 }] },
    }
    expect(estimateCost(more).total).toBeGreaterThan(t)
    const beTweeter: SpeakerScene = {
      ...TWO_WAY_SEALED,
      driverModels: TWO_WAY_SEALED.driverModels.map((d) => (d.material?.material === 'aluminum' ? { ...d, material: { ...d.material, material: 'beryllium' } } : d)),
    }
    expect(estimateCost(beTweeter).total).toBeGreaterThan(t + 50_000)
  })

  it('내역 합 = 합계, 액티브는 전자부 원가가 있다', () => {
    const c = estimateCost(HIDDEN_WOOFER_COAX)
    expect(c.electronics).toBeGreaterThan(0)
    expect(c.lines.reduce((a, l) => a + l.cost, 0)).toBeCloseTo(c.total, 0)
    expect(c.drivers + c.crossover + c.cabinet + c.electronics + c.labor).toBe(c.total)
  })
})

describe('점수·리뷰·진행률', () => {
  it('극단값에서도 점수 0–100, 같은 입력이면 같은 리뷰', () => {
    const m = measureScene(TWO_WAY_SEALED)
    const lies: SpecSheet = {
      claims: [
        { kind: 'frequencyRange', low: 5, high: 50000, toleranceDb: 1 },
        { kind: 'power', watts: 1e9, rating: 'rms' },
        { kind: 'maxSpl', db: 1000, distance: 0.01, peak: true },
        { kind: 'weight', kg: 1e6 },
      ],
      graphs: { response: false, impedance: false, distortion: false, directivity: false },
      ads: Object.keys(AD_CATALOG).map((id) => ({ id })),
    }
    const a = judgeRelease(TWO_WAY_SEALED, draftOf(lies, 1e15), { measurement: m })
    const b = judgeRelease(TWO_WAY_SEALED, draftOf(lies, 1e15), { measurement: m })
    for (const v of Object.values(a.scores)) expect(v >= 0 && v <= 100).toBe(true)
    expect(a.scores.honesty).toBe(0)
    expect(a.scores.price).toBe(0)
    expect(JSON.stringify(a.review)).toBe(JSON.stringify(b.review))
    expect(a.review.stars).toBeLessThanOrEqual(2.5)
    const cheap = judgeRelease(TWO_WAY_SEALED, draftOf(autoSheet(TWO_WAY_SEALED, m.sheet), 1), { measurement: m })
    expect(cheap.scores.price).toBe(100)
    expect(cheap.review.paragraphs.join(' ')).toMatch(/원가보다 싸게/)
    expect(priceScore(0, 0)).toBe(100)
    expect(overallScore({ spec: NaN, ironLaw: 100, realism: 100, honesty: 100, price: 100 })).toBeLessThanOrEqual(100)
  })

  it('성능 점수: 액티브는 감도를 빼고, 최대 음압은 상자 대비를 반반', () => {
    const ma = measured(HIDDEN_WOOFER_COAX)
    const pa = specParts(ma)
    expect(specScore(ma, { ...pa, sensitivity: 0 })).toBeCloseTo(specScore(ma, { ...pa, sensitivity: 100 }), 9)
    const mp = measured(TWO_WAY_SEALED)
    const pp = specParts(mp)
    expect(specMean(mp, { ...pp, sensitivity: 100 }) - specMean(mp, { ...pp, sensitivity: 0 })).toBeCloseTo(10, 6)
    expect(expectedMaxSpl(0.01)).toBeCloseTo(100, 9)
    expect(expectedMaxSpl(0.1)).toBeCloseTo(108, 9)
    const abs = Math.max(0, Math.min(100, (100 * (mp.sheet.maxSpl - 85)) / 30))
    const rel = Math.max(0, Math.min(100, 60 + 6 * (mp.sheet.maxSpl - expectedMaxSpl(mp.volume))))
    expect(pp.maxSpl).toBeCloseTo((abs + rel) / 2, 9)
  })

  it('저음 "크기 대비" 는 정렬 기준 (밀폐는 밀폐 상한), 등급 경계', () => {
    const mp = measured(TWO_WAY_SEALED)
    const fExp = (10 ** ((86 - 112.1) / 10) / (K_ETA_SEALED * mp.volume)) ** (1 / 3)
    expect(bassRelOctaves(mp)).toBeCloseTo(Math.log2(fExp / mp.f3Half), 9)
    // 같은 측정을 벤트로 보면 기대 f3 가 (3.5/1.36)^⅓ ≈ 1.37 배 낮아져 0.45 옥타브 손해
    const vented = { ...mp, scene: { ...mp.scene, connectors: [...mp.scene.connectors, { ...HIDDEN_WOOFER_COAX.connectors.find((c) => c.kind === 'port')! }] } }
    expect(bassRelOctaves(mp) - bassRelOctaves(vented)).toBeCloseTo(Math.log2((3.5e-6 / 1.36e-6) ** (1 / 3)), 6)
    // 화면 정수와 같은 등급 (반올림 뒤)
    expect(gradeOf(79.5, SPEC_GRADE)).toBe('good')
    expect(gradeOf(79.4, SPEC_GRADE)).toBe('fair')
    expect(gradeOf(44.4, SPEC_GRADE)).toBe('low')
    expect(gradeOf(79.4)).toBe('fair')
    expect(gradeOf(79.6)).toBe('good')
  })

  const example = (prefix: string) => {
    const s = EXAMPLE_SCENES.find((x) => x.name.startsWith(prefix))
    if (!s) throw new Error(prefix)
    return s
  }
  const specOf = (prefix: string) => specScore(measured(example(prefix)))

  it('보정 고정: 최상위 풀레인지 ≥ 85 "좋음", 중간 무리 "보통" (75 아래), 약점 있으면 90 이 끝', () => {
    // scores.ts 머리 주석 표 — 펴기·약점 문·끝점을 바꾸면 이 시험과 표를 같이 고친다
    for (const p of ['웨이브가이드 2웨이', '15" 혼', '베릴륨 3웨이', '패시브 라디에이터 2웨이']) {
      expect(specOf(p), p).toBeGreaterThanOrEqual(85)
      expect(gradeOf(specOf(p), SPEC_GRADE), p).toBe('good')
    }
    for (const p of ['2웨이 밀폐형', '가성비 5인치', '깊은 저음 알루미늄', '숨은 우퍼 동축']) {
      expect(specOf(p), p).toBeLessThan(75)
      expect(gradeOf(specOf(p), SPEC_GRADE), p).toBe('fair')
    }
    // 웨이브가이드: 가중 평균 77 → 펴면 99 이지만 저음 44 (f6 100 Hz) 가 약점이라 90 에서 멈춤
    const wg = measured(example('웨이브가이드 2웨이'))
    const pw = specParts(wg)
    expect(stretchTop(specMean(wg, pw))).toBeGreaterThan(95)
    expect(pw[weakestPart(wg, pw)]).toBeLessThan(WEAK_GATE.floor)
    expect(specScore(wg, pw)).toBeCloseTo(WEAK_GATE.cap, 6)
    // 약점이 없으면 (모든 항목 ≥ 80) 90 위로 그대로, 가장 약한 항목 65 면 넘은 몫의 절반
    expect(specScore(wg, { flatness: 85, bass: 80, maxSpl: 80, thd: 80, sensitivity: 80 })).toBe(100)
    const half = { flatness: 95, bass: 65, maxSpl: 75, thd: 80, sensitivity: 70 }
    const t = stretchTop(specMean(wg, half))
    expect(specScore(wg, half)).toBeCloseTo(WEAK_GATE.cap + (t - WEAK_GATE.cap) * 0.5, 9)
    // 중간값 아래는 그대로, 펴기는 단조
    expect(stretchTop(50)).toBe(50)
    expect(stretchTop(TOP_STRETCH.knee)).toBe(TOP_STRETCH.knee)
    for (let M = 40; M < 100; M += 0.5) expect(stretchTop(M + 0.5)).toBeGreaterThan(stretchTop(M))
  })

  it('서브우퍼 판별: 서브 예제 셋은 서브, 풀레인지 예제는 아님, 중역을 못 내는 우퍼도 서브', () => {
    for (const p of ['터널형 아이소배릭', '4차 밴드패스', '다운파이어링']) expect(measured(example(p)).sub, p).not.toBeNull()
    for (const s of EXAMPLE_SCENES.filter((x) => !/서브/.test(x.name))) expect(measured(s).sub, s.name).toBeNull()
    expect(measured(DOWNFIRING_SUB).sheet.subwoofer).toBe(true)
    expect(measured(TWO_WAY_SEALED).sheet.subwoofer).toBeUndefined()
    // 규칙 ②: 우퍼·트위터 역할이어도 청취창이 150 Hz 위로 24 dB/옥타브 떨어지면 (500 Hz–2 kHz 가 −30 dB 아래) 서브
    const m = measured(TWO_WAY_SEALED)
    const lowpassed = m.freqs.map((f) => 90 - (f > 150 ? 24 * Math.log2(f / 150) : 0))
    expect(isSubwoofer(m.drivers, m.freqs, lowpassed)).toBe(true)
    expect(isSubwoofer(m.drivers, m.freqs, m.lw)).toBe(false)
    // 경계: 중역이 저음보다 문턱만큼 작으면 서브, 그보다 덜 작으면 아님
    const step = (d: number) => m.freqs.map((f) => (f < 400 ? 90 : 90 - d))
    expect(isSubwoofer(m.drivers, m.freqs, step(SUB_MID_DEFICIT_DB + 0.5))).toBe(true)
    expect(isSubwoofer(m.drivers, m.freqs, step(SUB_MID_DEFICIT_DB - 0.5))).toBe(false)
  })

  it('서브우퍼는 서브 기준으로 채점 (통과대역·저음 끝·20–63 Hz 최대 음압·저역 왜곡), 청취창은 빼고', () => {
    const m = measured(DOWNFIRING_SUB)
    const u = m.sub!
    expect(u.band[0]).toBeGreaterThanOrEqual(20)
    expect(u.band[1]).toBeGreaterThanOrEqual(120)
    expect(u.lfTones.map((i) => m.dist.tones[i])).toEqual([20, 31.5, 40, 50, 63])
    const p = specParts(m)
    expect(p.flatness).toBeCloseTo(Math.max(0, Math.min(100, (100 * (u.sd - 2)) / (0.3 - 2))), 9)
    // 청취창 σ 를 바꿔도 서브 점수는 그대로
    const lwChanged = { ...m, sheet: { ...m.sheet, listeningWindowSd: 5 } }
    expect(specScore(lwChanged)).toBeCloseTo(specScore(m), 9)
    // 가중치는 서브용
    expect(specMean(m, p)).toBeCloseTo(
      SUB_SPEC_WEIGHTS.flatness * p.flatness +
        SUB_SPEC_WEIGHTS.bass * p.bass +
        SUB_SPEC_WEIGHTS.maxSpl * p.maxSpl +
        SUB_SPEC_WEIGHTS.thd * p.thd +
        SUB_SPEC_WEIGHTS.sensitivity * p.sensitivity,
      9,
    )
    // 서브 예제 셋 다 "보통" 무리 (4차 밴드패스는 깊지만 통과대역 σ 4.5 dB — 평탄 0)
    for (const pre of ['터널형 아이소배릭', '4차 밴드패스', '다운파이어링']) expect(gradeOf(specOf(pre), SPEC_GRADE), pre).toBe('fair')
    expect(specParts(measured(example('4차 밴드패스'))).flatness).toBe(0)
    // 리뷰: 서브 기준 문장·저역 숫자, 청취창 없음
    for (const s of [DOWNFIRING_SUB, ISOBARIC_TUNNEL_SUB, example('4차 밴드패스')]) {
      const r = honestRelease(s)
      const t = allText(r.review)
      expect(t, s.name).not.toMatch(/청취창/)
      expect(t, s.name).toMatch(/20–63 Hz[^.]*\d+(\.\d)? dB/)
      expect(r.review.paragraphs.join(' '), s.name).toMatch(/서브(우퍼라 서브 기준으로 채점|우퍼는 서브의 숫자로)/)
      expect(r.measured.passbandSd).toBeCloseTo(measured(s).sub!.sd, 9)
    }
  })

  it('별 다섯 개: 효율까지 좋은 SIGMA 2세대 (사용자 값으로 덮은 측정) 는 5, 저장소 예제는 4.5 가 끝이고 막은 이유를 숫자로', () => {
    // 사용자 ULTRA SIGMA 2세대 화면 값: 청취창 σ 0.75 dB · f6 40 Hz · 최대 음압 99.9 dB · 90 dB THD 0.8 % (액티브, 밀폐 17.8 L)
    const base = measured(SIGMA_SEALED)
    const user: Measurement = { ...base, sheet: { ...base.sheet, listeningWindowSd: 0.75, f6: 40, maxSpl: 99.9, thdAt90: 0.8 }, volume: 0.0178 }
    const p = specParts(user)
    const spec = specScore(user, p)
    expect(spec).toBeGreaterThanOrEqual(89.5)
    // 최대 음압 (≈ 49점) 이 약점이라 90 에서 멈춤 — 모든 항목이 좋아야 90 위
    expect(weakestPart(user, p)).toBe('maxSpl')
    expect(spec).toBeLessThanOrEqual(WEAK_GATE.cap + 1e-9)
    const iron = ironLawScore(user).score
    const scores = { spec, ironLaw: iron, realism: realismScore(user.scene), honesty: 100, price: 100 }
    console.log(`[SIGMA 사용자 값] 성능 ${spec.toFixed(1)} (${Object.entries(p).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(' · ')}) 철법칙 ${iron.toFixed(0)} 현실성 ${scores.realism.toFixed(0)} → 종합 ${overallScore(scores).toFixed(1)} ★${starsOf(overallScore(scores))}`)
    expect(starsOf(overallScore(scores))).toBe(5)
    // 저장소 예제 (정직·적정가) 는 철의 법칙 0–73 이라 별 4.5 가 끝 — 4.5 면 무엇이 막았는지 숫자로
    let fours = 0
    for (const s of EXAMPLE_SCENES) {
      const r = honestRelease(s)
      expect(r.scores.price, s.name).toBe(100)
      expect(r.review.stars, s.name).toBeLessThanOrEqual(4.5)
      if (r.review.stars === 4.5) {
        fours++
        expect(r.review.paragraphs.join(' '), s.name).toMatch(/별 다섯 개 \(종합 95\) 까지 \d+(\.\d)?점이 모자랍니다 — 별 하나를 막은 건 [^.]*\d/)
      } else expect(r.review.paragraphs.join(' '), s.name).not.toMatch(/별 다섯 개 \(종합 95\)/)
    }
    expect(fours).toBeGreaterThanOrEqual(2)
    // 최상위 웨이브가이드: 철의 법칙 (한계의 몇 분의 1, 내준 꼭짓점) 이 막았다고 말함
    const wg = honestRelease(example('웨이브가이드 2웨이'))
    expect(wg.review.stars).toBe(4.5)
    expect(wg.review.paragraphs.join(' ')).toMatch(/별 하나를 막은 건 철의 법칙 \(크기·저음·효율\) 한계의 1\/\d+ \(\d+ %\) — 상자 [\d.]+ L · f3 \d+ Hz · η₀ [\d.]+ %, 가장 크게 내준 꼭짓점은 (크기|저음|효율)/)
  })

  it('진행률 콜백: 0 → JUDGE_STEPS 까지 단계 이름과 함께', () => {
    const seen: [number, number, string][] = []
    judgeRelease(TWO_WAY_SEALED, draftOf(autoSheet(TWO_WAY_SEALED)), { onProgress: (d, t, s) => seen.push([d, t, s]) })
    expect(seen[0][0]).toBe(0)
    expect(seen.every(([, t]) => t === JUDGE_STEPS)).toBe(true)
    expect(seen[seen.length - 1][0]).toBe(JUDGE_STEPS)
    for (let i = 1; i < seen.length; i++) expect(seen[i][0]).toBe(seen[i - 1][0] + 1)
  })
})

describe('회사', () => {
  it('평판 갱신·저장 왕복 (QL = Infinity 장면 포함)·깨진 저장은 null', () => {
    const scene: SpeakerScene = { ...TWO_WAY_SEALED, chambers: TWO_WAY_SEALED.chambers.map((c) => ({ ...c, QL: Infinity })) }
    const m = measureScene(scene)
    const draft = draftOf(autoSheet(scene, m.sheet))
    const report = judgeRelease(scene, draft, { measurement: m })
    const c0 = newCompany('테스트 음향')
    const c1 = addRelease(c0, { id: 'r1', releasedAt: '2026-11-22T00:00:00Z', draft, scene, report })
    const o = overallScore(report.scores)
    expect(c1.reputation).toBeCloseTo(50 + reputationWeight(0) * (o - 50), 6)
    expect(reputationWeight(0)).toBe(0.5)
    expect(reputationWeight(5)).toBe(0.25)
    const store = memStore()
    saveCompany(store, c1)
    const back = loadCompany(store)
    expect(back?.releases.length).toBe(1)
    expect(back?.releases[0].scene.chambers.every((c) => c.QL === Infinity)).toBe(true)
    expect(back?.releases[0].report.scores).toEqual(report.scores)
    expect(back?.reputation).toBe(c1.reputation)
    // 깨진 저장
    expect(importCompany('{')).toBeNull()
    expect(importCompany(JSON.stringify({ ...c1, version: 2 }))).toBeNull()
    const raw = JSON.parse(exportCompany(c1))
    raw.releases[0].report.scores.honesty = 'a lot'
    expect(importCompany(JSON.stringify(raw))).toBeNull()
    const raw2 = JSON.parse(exportCompany(c1))
    delete raw2.releases[0].scene.connectors
    expect(importCompany(JSON.stringify(raw2))).toBeNull()
    expect(loadCompany(memStore())).toBeNull()
  })
})

describe('지난 제품 비교: 가장 닮은 같은 계열 전작', () => {
  it('닮음: 같은 유닛으로 슬롯만 없앤 2세대는 같은 계열, 유닛이 다 다른 제품은 아님', () => {
    expect(designSimilarity(HIDDEN_WOOFER_COAX, SIGMA_SEALED)).toBeGreaterThanOrEqual(LINEAGE_SIMILARITY)
    expect(designSimilarity(TWO_WAY_SEALED, SIGMA_SEALED)).toBeLessThan(LINEAGE_SIMILARITY)
    expect(designSimilarity(SIGMA_SEALED, SIGMA_SEALED)).toBeCloseTo(1, 12)
  })

  it('사용자 상황: 1세대 (슬롯) → 다른 계열 제품 → 2세대 출시면 바로 앞 제품이 아니라 1세대와 비교', () => {
    const slot = HIDDEN_WOOFER_COAX
    const other = TWO_WAY_SEALED // 사이에 낸 다른 계열 (사용자: 드비알레 개짭)
    const m1 = measured(slot)
    const mo = measured(other)
    let company = newCompany('HAWAKIKI')
    const d1 = { ...draftOf(autoSheet(slot, m1.sheet), 300_000), name: 'SIGMA 1세대' }
    company = addRelease(company, { id: 'a', releasedAt: '2026-11-22T00:00:00Z', draft: d1, scene: slot, report: judgeRelease(slot, d1, { measurement: m1 }) })
    const d2 = { ...draftOf(autoSheet(other, mo.sheet), 3_000_000), name: '잼미니알레알레' }
    company = addRelease(company, { id: 'b', releasedAt: '2026-11-22T01:00:00Z', draft: d2, scene: other, report: judgeRelease(other, d2, { measurement: mo }) })
    const m3 = measured(SIGMA_SEALED)
    const d3 = { ...draftOf(autoSheet(SIGMA_SEALED, m3.sheet), 300_000), name: 'SIGMA 2세대' }
    const t = judgeRelease(SIGMA_SEALED, d3, { measurement: m3, history: pastReleases(company) }).review.paragraphs.join(' ')
    expect(t).toMatch(/같은 계열 전작 「SIGMA 1세대」 에서 설계를 바꿨습니다/)
    expect(t).not.toMatch(/잼미니알레알레/)
  })
})
