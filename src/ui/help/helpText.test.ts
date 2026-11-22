import { describe, expect, it } from 'vitest'
import { evaluate, type DesignParams } from '../design'
import { DEFAULT_DESIGN } from '../presets'
import { GRADE_LIMITS, PENALTY } from '../../realism/rules'
import { RULE_HELP } from '../realism'
import { GRAPH_KEYS, HELP_TEXT, REALISM_META_KEYS, REALISM_RULE_KEYS, splitFull, type HelpEntry, type HelpKey } from './helpText'

// 설명 버튼을 붙이는 화면 소스 (topic="..." / helpTopic="..." / topics={[...]} 를 긁는다)
const SOURCES = import.meta.glob<string>('../*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})

function usedTopics(): Set<string> {
  const used = new Set<string>()
  for (const src of Object.values(SOURCES)) {
    for (const m of src.matchAll(/\b(?:topic|helpTopic)="(\w+)"/g)) used.add(m[1])
    for (const m of src.matchAll(/\btopics=\{\[([^\]]*)\]\}/g)) {
      for (const k of m[1].matchAll(/'(\w+)'/g)) used.add(k[1])
    }
  }
  return used
}

// 작업 지시서의 대상 목록 (빠짐없이)
const REQUIRED: readonly HelpKey[] = [
  'preset', 'Fs', 'Qms', 'Qes', 'Vas', 'Re', 'Le', 'Sd', 'Xmax',
  'sealed', 'vented', 'pr', 'ib', 'Vb',
  'portShape', 'portDiameter', 'portWidth', 'portHeight', 'portCount', 'portLength', 'portInnerEnd', 'QL', 'targetFb',
  'prPreset', 'prSd', 'prMmd', 'prCms', 'prQms', 'prAddedMass', 'prCount', 'prXmax',
  'fillMaterial', 'fillDensity', 'fillFraction',
  'Vg', 'dampingFactor', 'cableMaterial', 'cablePurity', 'cableCryo', 'cableArea', 'cableLength', 'cableStranding',
  'cableStrands', 'cableSpacing',
  'Qts', 'eta0', 'sensitivity', 'Bl', 'Mms', 'alpha', 'fc', 'Qtc', 'fb', 'fsPr', 'fp', 'ampRout', 'cableRdc',
  'cableVsIdeal', 'cableVsCopper',
  'spl', 'impedance', 'excursion', 'excursionPr', 'portVelocity',
  'readoutFreq', 'readoutSpl', 'readoutImpedance', 'readoutExcursion', 'readoutPrExcursion', 'readoutPortVelocity',
  ...REALISM_META_KEYS,
  ...REALISM_RULE_KEYS,
]

const FIELDS = ['term', 'full', 'plain', 'effect', 'typical'] as const
const entries = Object.entries(HELP_TEXT) as [HelpKey, HelpEntry][]
const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter((x) => x.length > 0)

describe('helpText 범위', () => {
  it('화면 소스에서 찾은 설명 키가 있음', () => {
    // 정규식이 아무것도 못 찾으면 검사가 헛돌므로 개수도 확인
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(6)
    const used = usedTopics()
    expect(used.size).toBeGreaterThanOrEqual(REQUIRED.length)
    for (const k of used) expect(HELP_TEXT, `없는 키: ${k}`).toHaveProperty(k)
  })

  it('지시서 대상이 모두 화면에 붙어 있고, 안 쓰는 항목이 없음', () => {
    const used = usedTopics()
    for (const k of REQUIRED) expect(used.has(k), `화면에 없음: ${k}`).toBe(true)
    for (const k of Object.keys(HELP_TEXT)) expect(used.has(k), `안 쓰는 항목: ${k}`).toBe(true)
  })

  it('GRAPH_KEYS 는 HELP_TEXT 의 키', () => {
    for (const k of GRAPH_KEYS) expect(HELP_TEXT).toHaveProperty(k)
  })

  it('현실성 규칙 종류마다 설명이 하나씩 (RealismPanel 의 규칙 목록 순서와 같음)', () => {
    expect([...REALISM_RULE_KEYS]).toEqual(Object.values(RULE_HELP))
  })

  it('현실성 설명: 현실성 ≠ 좋은 소리, 존재하지만 효과 없는 것은 감점 아님', () => {
    expect(HELP_TEXT.realismScore.plain).toContain('좋은 소리와는 다른')
    expect(HELP_TEXT.realismScore.typical).toMatch(/실제로 팔지만 효과 없는 것은 감점하지 않습니다/)
    expect(HELP_TEXT.realismCableExotic.plain).toContain('감점하지 않습니다')
    // 점수 설명의 감점 숫자 = 규칙 표
    expect(HELP_TEXT.realismScore.effect).toContain(`${PENALTY.minor}점`)
    expect(HELP_TEXT.realismScore.effect).toContain(`${PENALTY.major}점`)
    expect(HELP_TEXT.realismScore.effect).toContain(`${PENALTY.impossible}점`)
    expect(HELP_TEXT.realismGrade.plain).toContain(`${GRADE_LIMITS.realistic} 이상 현실적`)
    expect(HELP_TEXT.realismGrade.plain).toContain(`${GRADE_LIMITS.doubtful} 이상 조금 의심`)
    expect(HELP_TEXT.realismGrade.plain).toContain(`${GRADE_LIMITS.unrealistic} 이상 비현실적`)
  })
})

describe('helpText 형식 (3.1.4 약어 풀이, 3.1.5 읽기 수준)', () => {
  it.each(entries)('%s: 필드가 비어 있지 않고 120자 이하', (_k, e) => {
    for (const f of FIELDS) {
      expect(e[f].trim().length, f).toBeGreaterThan(0)
      expect(e[f].length, `${f}: ${e[f]}`).toBeLessThanOrEqual(120)
    }
  })

  it.each(entries)('%s: plain 은 1~2문장, 모든 문장 60자 이하', (_k, e) => {
    expect(sentences(e.plain).length).toBeLessThanOrEqual(2)
    for (const f of ['plain', 'effect', 'typical'] as const) {
      for (const s of sentences(e[f])) expect(s.length, `${f}: ${s}`).toBeLessThanOrEqual(60)
    }
  })

  it.each(entries)('%s: full 끝에 영어 원어가 괄호로 있음', (_k, e) => {
    const { ko, en } = splitFull(e.full)
    expect(ko.length).toBeGreaterThan(0)
    expect(en).toMatch(/^[A-Za-z][\x20-\x7e]*$/)
  })

  it('존댓말 평서문으로 끝남', () => {
    for (const [k, e] of entries) {
      for (const f of ['plain', 'effect', 'typical'] as const) expect(e[f], `${k}.${f}`).toMatch(/니다\.$/)
    }
  })
})

describe('helpText 의 식이 sim 계산과 일치', () => {
  it('식 문자열', () => {
    expect(HELP_TEXT.Qts.plain).toContain('Qts = Qms·Qes / (Qms + Qes)')
    expect(HELP_TEXT.fc.plain).toContain('fc = Fs·√(1+α)')
    expect(HELP_TEXT.alpha.plain).toContain('α = Vas / Vb')
    expect(HELP_TEXT.Qtc.plain).toContain('Qtc = Qts·√(1+α)')
    expect(HELP_TEXT.eta0.effect).toContain('η₀ = 4π²·Fs³·Vas / (c³·Qes)')
    expect(HELP_TEXT.sensitivity.plain).toMatch(/2\.83 V.*1 m.*반공간/)
    expect(HELP_TEXT.fb.plain).toContain('fb = 1 / (2π·√(Map·Cab))')
    expect(HELP_TEXT.fsPr.plain).toContain('fs,pr = 1 / (2π·√(Mmp·Cms))')
    expect(HELP_TEXT.fp.plain).toContain('fp = fs,pr·√(1 + n·Vap/Vb)')
    expect(HELP_TEXT.cableRdc.plain).toContain('R = 2·l·ρ / A')
    expect(HELP_TEXT.dampingFactor.effect).toContain('8 Ω ÷ DF')
    expect(HELP_TEXT.ampRout.plain).toContain('8 Ω ÷ DF')
    expect(HELP_TEXT.portVelocity.typical).toContain('경험칙')
  })

  it('지시서 금지 문구: 임피던스 최소점을 튜닝이라 부르지 않음', () => {
    for (const [k, e] of entries) {
      for (const f of FIELDS) expect(e[f], `${k}.${f}`).not.toMatch(/임피던스 (최소|골)[^.]*(=|이 곧|가 곧)/)
    }
  })

  // 이상 소스(DF 매우 큼 + 거의 0 길이 선) → 예전 Rg = 0 과 같은 조건
  const base: DesignParams = {
    ...DEFAULT_DESIGN,
    box: 'ib',
    LeMH: 0,
    Vg: 2.83,
    dampingFactor: 1e12,
    cableLengthM: 1e-9,
  }

  it('계산값 표시 식 = sim 결과 (Qts, α, fc, Qtc)', () => {
    const e = evaluate({ ...base, box: 'sealed' })
    const { Qms, Qes, Fs } = DEFAULT_DESIGN
    // driverFromTS → thieleSmall 왕복의 부동소수 오차만 허용
    expect(e.ts.Qts).toBeCloseTo((Qms * Qes) / (Qms + Qes), 9)
    const alpha = DEFAULT_DESIGN.VasL / DEFAULT_DESIGN.VbL
    expect(e.closed?.alpha).toBeCloseTo(alpha, 9)
    expect(e.closed?.fc).toBeCloseTo(Fs * Math.sqrt(1 + alpha), 6)
    expect(e.closed?.Qtc).toBeCloseTo(e.ts.Qts * Math.sqrt(1 + alpha), 9)
  })

  it('입력 전압 2배 → SPL +6.02 dB, 편심 2배 (Vg 설명)', () => {
    const a = evaluate(base).response
    const b = evaluate({ ...base, Vg: base.Vg * 2 }).response
    // 선형 회로 → 정확히 20·log10(2), 부동소수 오차만
    for (let i = 0; i < a.freqs.length; i += 7) {
      expect(b.splDb[i] - a.splDb[i]).toBeCloseTo(20 * Math.log10(2), 9)
      expect(b.excursionPeak[i] / a.excursionPeak[i]).toBeCloseTo(2, 9)
    }
  })

  it('다른 T/S 가 같으면 Sd 2배 → 감도 그대로, 질량 영역 편심 ≈ 1/2 (Sd 설명)', () => {
    const a = evaluate(base)
    const b = evaluate({ ...base, SdCm2: base.SdCm2 * 2 })
    // 감도는 η₀(Fs, Vas, Qes) 와 Re 만으로 정해짐 → 정확히 같음
    expect(b.ts.sensitivity2V83).toBeCloseTo(a.ts.sensitivity2V83, 9)
    // 300 Hz (Fs 의 ~8배, 질량 제어 영역): x ≈ Bl·V/(Re·ω²·Mms), Bl ∝ Sd, Mms ∝ Sd² → x ∝ 1/Sd.
    // 공진 잔여항 (Fs/f)² ≈ 1.6 % 와 방사 질량(ka) 차이 때문에 3 % 허용
    const i = a.response.freqs.findIndex((f) => f >= 300)
    expect(b.response.excursionPeak[i] / a.response.excursionPeak[i]).toBeGreaterThan(0.5 * 0.97)
    expect(b.response.excursionPeak[i] / a.response.excursionPeak[i]).toBeLessThan(0.5 * 1.03)
  })

  it('무한 배플 임피던스 봉우리 ≈ Re·(1 + Qms/Qes) (Qms 설명)', () => {
    const r = evaluate(base).response
    const { Re, Qms, Qes } = DEFAULT_DESIGN
    // 48점/옥타브 스윕이라 꼭짓점을 정확히 못 밟음: Q=Qms 공진의 반 칸(±0.7 %) 어긋남 → 크기 ~0.1 % 이하 차이.
    // 방사 저항을 Fs 한 점에서만 보정하므로 여유 있게 1 % 허용
    const zMax = Math.max(...r.impedanceMag)
    expect(zMax / (Re * (1 + Qms / Qes))).toBeGreaterThan(0.99)
    expect(zMax / (Re * (1 + Qms / Qes))).toBeLessThan(1.01)
  })
})
