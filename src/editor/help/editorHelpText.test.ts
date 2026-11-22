import { describe, expect, it } from 'vitest'
import { splitFull } from '../../ui/help/helpText'
import { LIBRARY } from '../library'
import { EDITOR_RULE_HELP } from '../realismHelp'
import { ACTION_KEYS, EDITOR_HELP, GRAPH_KEYS, type EditorHelpKey } from './editorHelpText'

// 설명 버튼을 붙이는 에디터 화면 소스: topic="…" / help="…" 를 긁는다
const SOURCES = import.meta.glob<string>(['../**/*.tsx'], { query: '?raw', import: 'default', eager: true })

function usedTopics(): Set<string> {
  const used = new Set<string>()
  for (const src of Object.values(SOURCES)) for (const m of src.matchAll(/\b(?:topic|help)="(\w+)"/g)) used.add(m[1])
  for (const item of LIBRARY) used.add(item.help)
  // 현실성 발견마다 규칙 설명 (화면은 RULE_HELP 로 고름)
  for (const k of Object.values(EDITOR_RULE_HELP)) used.add(k)
  return used
}

/** 지시서의 옵션 목록 — 인스펙터·라이브러리·도구 막대 */
const REQUIRED: readonly EditorHelpKey[] = [
  'sceneName', 'examples', 'history', 'sectionView', 'gizmoMode', 'fileExport', 'fileImport',
  'libDriver', 'libPortRound', 'libPortRect', 'libPR', 'libBox', 'libDivider', 'addToFace',
  'encName', 'encSize', 'encPosition', 'encYaw', 'encWall', 'targetFace',
  'divAxis', 'divAt', 'divThickness',
  'conName', 'mountTarget', 'mountUv', 'sides', 'driverModel', 'reversed', 'terminals',
  'portShape', 'portDiameter', 'portRectSize', 'portLength',
  'prSd', 'prMmd', 'prAddedMass', 'prCms', 'prQms', 'prXmax', 'prFrame',
  'chamberVolume', 'fillMaterial', 'fillDensity', 'fillFraction', 'QL', 'extraVolume',
  'issues', 'objectList',
  // 응답 패널 · 청취 · 앰프 · 크로스오버 · 카메라
  'cameraView',
  'chartSpl', 'chartImpedance', 'chartExcursion', 'chartPort',
  'readFreq', 'readSpl', 'readImpedance', 'readExcursion', 'readPort', 'respTable', 'respStatus',
  'listenPosition', 'listenXyz', 'spaceMode',
  'driveVoltage', 'driveDf', 'driveCable',
  'cableMaterial', 'cablePurity', 'cableCryo', 'cableArea', 'cableLength', 'cableStranding', 'cableStrands', 'cableSpacing',
  'xoParts', 'xoAdd', 'partNodes', 'partR', 'partL', 'partDcr', 'partC', 'partEsr', 'terminalsEdit', 'polarity',
  // 웨이 카드 · 액티브 · 크로스오버 그래프 · 동축 · 현실성 · 자세히 창
  'networkMode', 'wayCards', 'cardStatus', 'cardFilter', 'cardFc', 'cardFcHigh', 'cardOrder', 'cardAlignment', 'cardLevel', 'cardPolarity', 'cardDelay',
  'circuitDiagram', 'xoAdvanced', 'channels', 'channelName', 'channelNode', 'channelGain', 'channelDelay', 'channelInvert',
  'dspBlocks', 'dspKind', 'dspFreq', 'dspGain', 'dspQ', 'activeDesign', 'activeWays', 'activeCrossovers',
  'xoChartAcoustic', 'xoChartElectric', 'respDetail', 'splMode', 'splLegend', 'chartSplWays', 'chartChannelImpedance', 'chartChannelGain', 'readChannelGain',
  'driverSealedRear', 'coaxInfo', 'hfTerminals', 'realismEditor', 'realismScore', 'realismGrade', 'realismSummary', 'loadImpedance', 'libCoax',
  'listenAlignRef', 'listenAlignTweeter', 'listenAlignArray', 'listenFollow',
  // 진동판 재질 · 초음파 범위
  'diaphragmMaterial', 'diaphragmThickness', 'diaphragmMass', 'breakupFreq', 'breakupPeak', 'diaphragmReset', 'freqRange',
  'realismDiaphragmMass', 'realismDiaphragmThickness', 'realismBreakup',
  // 게임: 출시 창 · 리뷰 · 회사 창
  'releaseOpen', 'companyOpen', 'companyName', 'companyCreate', 'productName', 'productPrice', 'productUnits',
  'specSheet', 'honestMark', 'sheetResetHonest', 'sheetRemeasure', 'claimAdd', 'claimRemove', 'claimResetOne',
  'claimFreqLow', 'claimFreqHigh', 'claimTolerance', 'claimSensitivity', 'claimDrive', 'claimDistance', 'claimSpace',
  'claimImpedance', 'claimImpedanceMin', 'claimPower', 'claimPowerRating', 'claimMaxSpl', 'claimMaxSplPeak',
  'claimThd', 'claimThdWatts', 'claimThdFreq', 'claimDriverSize', 'claimSizeBasis', 'claimMaterial', 'claimCoatingOnly',
  'claimWeight', 'claimCrossover', 'publishGraphs', 'graphResponse', 'graphImpedance', 'graphDistortion', 'graphDirectivity',
  'adCopy', 'adValue', 'releaseSubmit', 'releaseCancel', 'releaseProgress', 'releaseBackToEdit',
  'reviewHeadline', 'reviewHighlights', 'reviewProsCons', 'reviewAudience', 'reviewLies', 'reviewScores', 'scoreSpec', 'scoreIronLaw', 'scoreRealism', 'scoreHonesty', 'scorePrice',
  'verdictTable', 'measuredCompare', 'costTable', 'priceVsCost', 'companyReputation', 'releaseHistory', 'reviewReopen', 'releaseLoadScene',
]

const FIELDS = ['term', 'full', 'plain', 'effect', 'typical'] as const
const entries = Object.entries(EDITOR_HELP) as [EditorHelpKey, (typeof EDITOR_HELP)[EditorHelpKey]][]
const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter((x) => x.length > 0)

describe('에디터 설명 범위', () => {
  it('화면 소스에서 찾은 키가 모두 있음 (누락 없음)', () => {
    // 정규식이 헛돌지 않는지 소스 개수·찾은 개수도 확인
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(6)
    const used = usedTopics()
    expect(used.size).toBeGreaterThanOrEqual(REQUIRED.length)
    for (const k of used) expect(EDITOR_HELP, `없는 키: ${k}`).toHaveProperty(k)
  })

  it('지시서 대상이 모두 화면에 붙어 있고, 안 쓰는 항목이 없음', () => {
    const used = usedTopics()
    for (const k of REQUIRED) expect(used.has(k), `화면에 없음: ${k}`).toBe(true)
    for (const k of Object.keys(EDITOR_HELP)) expect(used.has(k), `안 쓰는 항목: ${k}`).toBe(true)
  })

  it('ACTION_KEYS · GRAPH_KEYS 는 EDITOR_HELP 의 키, 서로 겹치지 않음', () => {
    for (const k of [...ACTION_KEYS, ...GRAPH_KEYS]) expect(EDITOR_HELP).toHaveProperty(k)
    for (const k of GRAPH_KEYS) expect(ACTION_KEYS as readonly string[]).not.toContain(k)
  })
})

describe('에디터 설명 형식 (3.1.4 약어 풀이, 3.1.5 읽기 수준)', () => {
  it.each(entries)('%s: 필드가 비어 있지 않고 120자 이하', (_k, e) => {
    for (const f of FIELDS) {
      expect(e[f].trim().length, f).toBeGreaterThan(0)
      expect(e[f].length, `${f}: ${e[f]}`).toBeLessThanOrEqual(120)
    }
  })

  it.each(entries)('%s: plain 은 1~2문장, 모든 문장 60자 이하', (_k, e) => {
    expect(sentences(e.plain).length).toBeLessThanOrEqual(2)
    for (const f of ['plain', 'effect', 'typical'] as const)
      for (const s of sentences(e[f])) expect(s.length, `${f}: ${s}`).toBeLessThanOrEqual(60)
  })

  it.each(entries)('%s: full 끝에 영어 원어가 괄호로 있음', (_k, e) => {
    const { ko, en } = splitFull(e.full)
    expect(ko.length).toBeGreaterThan(0)
    expect(en).toMatch(/^[A-Za-z][\x20-\x7e]*$/)
  })

  it('존댓말 평서문으로 끝남', () => {
    for (const [k, e] of entries)
      for (const f of ['plain', 'effect', 'typical'] as const) expect(e[f], `${k}.${f}`).toMatch(/니다\.$/)
  })
})

describe('설명의 숫자가 코드와 일치', () => {
  it('기본값·격자·범위', async () => {
    const model = await import('../model')
    const ops = await import('../ops')
    const hist = await import('../history')
    expect(model.SNAP).toBe(0.005)
    expect(model.FINE_SNAP).toBe(0.001)
    expect(EDITOR_HELP.gizmoMode.effect).toContain('5 mm')
    expect(EDITOR_HELP.gizmoMode.effect).toContain('1 mm')
    expect(EDITOR_HELP.mountUv.effect).toContain('5 mm')
    expect(EDITOR_HELP.mountUv.effect).toContain('50 mm')
    expect(ops.WALL_RANGE).toEqual([0.003, 0.05])
    expect(EDITOR_HELP.encWall.effect).toContain('3~50 mm')
    expect(hist.HISTORY_LIMIT).toBe(200)
    expect(EDITOR_HELP.history.typical).toContain('200단계')
    const port = model.DEFAULT_ROUND_PORT
    expect(port.kind === 'port' && port.crossSection.shape === 'round' && port.crossSection.diameter).toBe(0.05)
    expect(port.kind === 'port' && port.length).toBe(0.12)
    expect(EDITOR_HELP.libPortRound.typical).toContain('지름 5 cm, 길이 12 cm')
    const pr = model.DEFAULT_PR
    expect(pr.kind === 'pr' && pr.Sd).toBe(0.0214)
    expect(EDITOR_HELP.libPR.typical).toContain('214 cm²')
  })

  it('흡음재 최대 겉보기 부피 = γ = 1.4 배 (sim/boxFill: C = V/(γP0)·[1 + (γ−1)φ])', async () => {
    const { STANDARD_AIR } = await import('../../sim/air')
    expect(STANDARD_AIR.gamma).toBeCloseTo(1.4, 2)
    expect(EDITOR_HELP.fillFraction.effect).toContain('1 + 0.4 × 비율')
  })

  it('크로스오버·청취·포트 설명의 숫자 (기본값·근사·한계)', async () => {
    const ops = await import('../ops')
    const ex = await import('../../scene/examples')
    const design = await import('../../ui/design')
    expect(ops.DEFAULT_PART).toEqual({ R: { ohms: 4 }, L: { henries: 1e-3, dcr: 0.4 }, C: { farads: 10e-6, esr: 0.02 } })
    expect(EDITOR_HELP.xoAdd.typical).toContain('R 4 Ω, L 1 mH, C 10 µF')
    expect(ex.XO_DCR_PER_HENRY).toBe(400)
    expect(EDITOR_HELP.partDcr.typical).toContain('0.4 Ω/mH')
    expect(ex.XO_CAP_ESR).toBe(0.02)
    expect(EDITOR_HELP.partEsr.typical).toContain('0.02 Ω')
    expect(ops.LISTENER_LIMIT).toBe(20)
    expect(EDITOR_HELP.listenXyz.typical).toContain('20 m')
    expect(design.PORT_NOISE_VELOCITY).toBe(17)
    expect(EDITOR_HELP.chartPort.effect).toContain('17 m/s')
    // L-pad 6 dB = 전압 절반 (20·log10(0.5) = −6.02)
    expect(20 * Math.log10(0.5)).toBeCloseTo(-6.02, 2)
    expect(EDITOR_HELP.cardLevel.effect).toContain('−6 dB 면 전압이 절반')
    // Zobel 식 = sim/crossover zobel(Re, Le, 1)
    const { zobel } = await import('../../sim/crossover')
    expect(zobel(6, 0.5e-3, 1)).toEqual({ R: 6, C: 0.5e-3 / 36 })
    expect(EDITOR_HELP.circuitDiagram.typical).toContain('Cz = Le ÷ Re²')
    // 차수 n → 6n dB/옥타브 (1차 HP/LP 의 점근 기울기 20·log10(2) = 6.02)
    expect(20 * Math.log10(2)).toBeCloseTo(6.02, 2)
    expect(EDITOR_HELP.cardOrder.plain).toContain('6 dB')
  })

  it('앰프·케이블 설명은 계산기 화면 설명과 같은 글', async () => {
    const { HELP_TEXT } = await import('../../ui/help/helpText')
    expect(EDITOR_HELP.driveVoltage).toBe(HELP_TEXT.Vg)
    expect(EDITOR_HELP.cableSpacing).toBe(HELP_TEXT.cableSpacing)
  })
  it('액티브·동축·부하 설명의 숫자 (dspOps·realism 상수)', async () => {
    const d = await import('../dspOps')
    const r = await import('../realism')
    expect(d.CHANNEL_GAIN_RANGE).toEqual([-60, 24])
    expect(EDITOR_HELP.channelGain.typical).toContain('−60~24 dB')
    expect(d.DELAY_MAX).toBe(0.02)
    expect(EDITOR_HELP.channelDelay.typical).toContain('20 ms')
    expect(EDITOR_HELP.cardDelay.typical).toContain('20 ms')
    // 0.1 ms × 343 m/s = 3.43 cm
    expect(0.1e-3 * 343 * 100).toBeCloseTo(3.43, 2)
    expect(EDITOR_HELP.cardDelay.effect).toContain('3.4 cm')
    expect(d.Q_RANGE).toEqual([0.1, 20])
    expect(EDITOR_HELP.dspQ.typical).toContain('0.1~20')
    expect(d.DSP_FREQ_RANGE).toEqual([10, 40000])
    expect(EDITOR_HELP.dspFreq.typical).toContain('10~40000 Hz')
    expect(d.EQ_GAIN_RANGE).toEqual([-24, 24])
    expect(EDITOR_HELP.dspGain.typical).toContain('±24 dB')
    expect(d.MAX_DSP_BLOCKS).toBe(12)
    expect(EDITOR_HELP.dspBlocks.typical).toContain('12개')
    expect(d.MAX_CHANNELS).toBe(8)
    expect(EDITOR_HELP.channels.typical).toContain('최대 8개')
    expect(r.LOAD_LIMITS).toEqual({ minor: 2, major: 1 })
    expect(EDITOR_HELP.loadImpedance.effect).toContain('2 Ω 아래면 흔치 않음, 1 Ω 아래면 비현실적')
  })

  it('진동판·주파수 범위 설명의 숫자 (compute·realism 상수)', async () => {
    const c = await import('../response/compute')
    const r = await import('../../realism/rules')
    expect(c.RESPONSE_F_MAX).toBe(20000)
    expect(c.RESPONSE_F_MAX_ULTRA).toBe(48000)
    expect(EDITOR_HELP.freqRange.plain).toContain('20 kHz')
    expect(EDITOR_HELP.freqRange.plain).toContain('48 kHz')
    expect(EDITOR_HELP.breakupFreq.typical).toContain('48 kHz')
    expect(r.RULES.breakup.audibleLimit).toBe(20000)
    expect(EDITOR_HELP.breakupFreq.effect).toContain('20 kHz')
    expect(r.RULES.diaphragmMass.minorShare).toBe(0.8)
    expect(EDITOR_HELP.realismDiaphragmMass.effect).toContain('80 %')
    // 설명의 대표 두께가 표의 흔한 범위 안
    expect(r.DIAPHRAGM_THICKNESS.beryllium.dome.common[0]).toBeLessThanOrEqual(25e-6)
    expect(r.DIAPHRAGM_THICKNESS.aluminum.cone.common).toEqual([0.1e-3, 0.3e-3])
    expect(EDITOR_HELP.realismDiaphragmThickness.typical).toContain('0.1~0.3 mm')
  })
})
