import { describe, expect, it } from 'vitest'
import { EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../scene/examples'
import { moveConnector, updateChamber } from './ops'
import {
  AUTOSAVE_KEY,
  exportScene,
  importSceneJson,
  loadAutosave,
  MAX_IMPORT_BYTES,
  saveAutosave,
  type KeyValueStore,
} from './persist'

const fail = (text: string, strict = true) => {
  const r = importSceneJson(text, strict)
  expect(r.ok).toBe(false)
  return r.ok ? [] : r.errors
}

describe('내보내기/가져오기', () => {
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s: 왕복 동일', (_, s) => {
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
  })

  it('QL = Infinity 는 "Infinity" 로 적고 되살림', () => {
    const s = updateChamber(TWO_WAY_SEALED, 'main', { QL: Infinity })
    const text = exportScene(s)
    expect(text).toContain('"QL": "Infinity"')
    const r = importSceneJson(text)
    expect(r.ok && r.scene.chambers[0].QL).toBe(Infinity)
  })

  it('케이블 설정도 모양 검사 후 왕복', () => {
    const s = {
      ...TWO_WAY_SEALED,
      drive: {
        ...TWO_WAY_SEALED.drive,
        cable: { material: 'ofc', purity: '6N', length: 3, area: 2.5e-6, spacing: 0.006, stranding: { kind: 'stranded', strands: 50 } },
      },
    } as const
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
    const bad = JSON.parse(exportScene(s))
    bad.drive.cable.material = 'unobtainium'
    expect(fail(JSON.stringify(bad))[0]).toMatch(/drive\.cable\.material/)
  })

  it('진동판 재질: 표에 없는 id·0 이하·1 cm 넘는 두께는 거부 (모델·동축 HF 모두)', () => {
    const s = HIDDEN_WOOFER_COAX
    const at = (mutate: (j: { driverModels: { material: { material: string; thickness: number }; coaxial?: { material: { thickness: number } } }[] }) => void) => {
      const j = JSON.parse(exportScene(s))
      mutate(j)
      return fail(JSON.stringify(j))[0]
    }
    expect(at((j) => (j.driverModels[0].material.material = 'unobtanium'))).toMatch(/driverModels\[0\]\.material\.material/)
    expect(at((j) => (j.driverModels[0].material.thickness = 0))).toMatch(/material\.thickness/)
    expect(at((j) => (j.driverModels[0].coaxial!.material.thickness = 0.02))).toMatch(/coaxial\.material\.thickness/)
  })

  it('JSON 아님 / 너무 큼 / 모양 틀림 → 이유와 함께 거부', () => {
    expect(fail('{')[0]).toMatch(/JSON 형식/)
    expect(fail(' '.repeat(MAX_IMPORT_BYTES + 1))[0]).toMatch(/너무 큽니다/)
    expect(fail('[]')[0]).toMatch(/객체/)
    const bad = JSON.parse(exportScene(TWO_WAY_SEALED))
    bad.enclosures[0].size = [0.2, 'x', 0.3]
    expect(fail(JSON.stringify(bad))[0]).toMatch(/enclosures\[0\]\.size\[1\]: 숫자/)
    const bad2 = JSON.parse(exportScene(TWO_WAY_SEALED))
    bad2.connectors[0].mount.face = '+w'
    expect(fail(JSON.stringify(bad2))[0]).toMatch(/connectors\[0\]\.mount\.face/)
    const bad3 = JSON.parse(exportScene(TWO_WAY_SEALED))
    bad3.version = 2
    expect(fail(JSON.stringify(bad3))[0]).toMatch(/version/)
    const bad4 = JSON.parse(exportScene(TWO_WAY_SEALED))
    bad4.enclosures[0].size[0] = 1e308 * 10 // JSON 에서 null 이 됨
    expect(fail(JSON.stringify(bad4))[0]).toMatch(/숫자/)
  })

  it('참조 문제 → 거부', () => {
    const bad = JSON.parse(exportScene(TWO_WAY_SEALED))
    bad.connectors[0].sideB.chamberId = 'nope'
    expect(fail(JSON.stringify(bad)).some((m) => m.includes('없는 챔버 nope'))).toBe(true)
  })

  it('형상 문제: 가져오기는 거부, 자동 저장 복구(strict=false)는 허용', () => {
    const s = moveConnector(TWO_WAY_SEALED, 'tweeter', [0, -0.05]) // 우퍼와 겹침
    const text = exportScene(s)
    expect(fail(text).some((m) => m.includes('겹침'))).toBe(true)
    expect(importSceneJson(text, false).ok).toBe(true)
  })

  it('알 수 없는 필드는 버리고, __proto__ 키로 프로토타입을 바꾸지 못함', () => {
    const raw = JSON.parse(exportScene(TWO_WAY_SEALED))
    raw.evil = 1
    raw.enclosures[0].extra = { a: 1 }
    const text = JSON.stringify(raw).replace('"evil":1', '"evil":1,"__proto__":{"polluted":true}')
    const r = importSceneJson(text)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect('evil' in r.scene).toBe(false)
    expect('extra' in r.scene.enclosures[0]).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(r.scene)).toBe(Object.prototype)
  })
})

describe('자동 저장', () => {
  const memory = (): KeyValueStore & { data: Map<string, string> } => {
    const data = new Map<string, string>()
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v)
      },
    }
  }

  it('저장 → 복구, 없거나 깨졌으면 null, 저장소 오류는 삼킴', () => {
    const st = memory()
    expect(loadAutosave(st)).toBeNull()
    expect(saveAutosave(st, TWO_WAY_SEALED)).toBe(true)
    expect(loadAutosave(st)).toEqual(TWO_WAY_SEALED)
    st.data.set(AUTOSAVE_KEY, '{"version":1')
    expect(loadAutosave(st)).toBeNull()
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(saveAutosave(broken, TWO_WAY_SEALED)).toBe(false)
    expect(loadAutosave(broken)).toBeNull()
  })
})
