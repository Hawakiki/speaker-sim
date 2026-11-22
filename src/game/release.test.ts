import { beforeAll, describe, expect, it } from 'vitest'
import { ALUMINUM_REAR_PORT, EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../scene/examples'
import type { SpeakerScene } from '../scene/types'
import {
  AD_CATALOG,
  AD_JUDGES,
  addRelease,
  autoSheet,
  estimateCost,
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
  type KeyValueStore,
  type Measurement,
  type ProductDraft,
  type SpecClaim,
  type SpecSheet,
} from '.'
import { priceScore } from './scores'

const draftOf = (sheet: SpecSheet, price = 600_000): ProductDraft => ({ name: '테스트 북쉘프', price, units: 2, sheet })
const memStore = (): KeyValueStore & { mem: Map<string, string> } => {
  const mem = new Map<string, string>()
  return { mem, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }
}

describe('예제마다 정직한 자동 스펙표로 출시', () => {
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s: 정직 100, 판정 전부 참, 점수 0–100, 몇 초 안', (_n, scene) => {
    const t0 = performance.now()
    const m = measureScene(scene)
    const sheet = autoSheet(scene, m.sheet)
    const r = judgeRelease(scene, draftOf(sheet, Math.round(estimateCost(scene).total * 2 * 4)), { measurement: m })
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
