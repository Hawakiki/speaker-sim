import { describe, expect, it } from 'vitest'
import { splitFull } from '../../ui/help/helpText'
import { LIBRARY } from '../library'
import { ACTION_KEYS, EDITOR_HELP, type EditorHelpKey } from './editorHelpText'

// 설명 버튼을 붙이는 에디터 화면 소스: topic="…" / help="…" 를 긁는다
const SOURCES = import.meta.glob<string>(['../**/*.tsx'], { query: '?raw', import: 'default', eager: true })

function usedTopics(): Set<string> {
  const used = new Set<string>()
  for (const src of Object.values(SOURCES)) for (const m of src.matchAll(/\b(?:topic|help)="(\w+)"/g)) used.add(m[1])
  for (const item of LIBRARY) used.add(item.help)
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

  it('ACTION_KEYS 는 EDITOR_HELP 의 키', () => {
    for (const k of ACTION_KEYS) expect(EDITOR_HELP).toHaveProperty(k)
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
})
