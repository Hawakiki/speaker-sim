import { describe, expect, it } from 'vitest'
import { DRIVER_LIBRARY, EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../scene/examples'
import type { SpeakerScene } from '../scene/types'
import { moveConnector, setRoom, updateChamber } from './ops'
import { ROOM_PRESETS } from './room/presets'
import { applyRoomPreset } from './room/roomOps'
import {
  AUTOSAVE_KEY,
  exportScene,
  importSceneJson,
  loadAutosave,
  MAX_IMPORT_BYTES,
  saveAutosave,
  type KeyValueStore,
} from './persist'

/** 방을 스피커에서 멀리 (스피커가 방 밖) */
const placeRoomFar = (s: SpeakerScene) => setRoom(s, { ...s.room!, origin: [10, 0, 10] })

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

  it('리본 개구 (geometry.ribbon): 왕복 동일, 0 이하·리본 아닌 진동판·프레임보다 큰 개구는 거부', () => {
    const rb = DRIVER_LIBRARY.find((m) => m.id === 'rb60')!
    const amt = DRIVER_LIBRARY.find((m) => m.id === 'amt25')!
    const s: SpeakerScene = {
      ...TWO_WAY_SEALED,
      connectors: TWO_WAY_SEALED.connectors.map((c) => (c.id === 'tweeter' ? { ...c, modelId: 'rb60' } : c)),
      driverModels: [...TWO_WAY_SEALED.driverModels, rb, amt],
    }
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
    const at = (mutate: (g: { ribbon: { width: number; height: number }; diaphragm: string; frameDiameter: number }) => void) => {
      const j = JSON.parse(exportScene(s))
      mutate(j.driverModels[2].geometry)
      return fail(JSON.stringify(j))[0]
    }
    expect(at((g) => (g.ribbon.width = 0))).toMatch(/driverModels\[2\]\.geometry\.ribbon\.width/)
    expect(at((g) => (g.ribbon.height = -0.01))).toMatch(/driverModels\[2\]\.geometry\.ribbon\.height/)
    expect(at((g) => (g.diaphragm = 'dome'))).toMatch(/driverModels\[2\]\.geometry\.ribbon/)
    // 대각선 √(0.01² + 0.12²) = 0.1204 > 프레임 0.104
    expect(at((g) => (g.ribbon.height = 0.12))).toMatch(/driverModels\[2\]\.geometry\.ribbon: 개구 대각선/)
  })

  it('큰 신호 파라미터 (nonlinear): 모델·동축 HF 왕복 동일, 첫 계수 1 아님·항 수 초과·음수 열저항은 거부', () => {
    const nl = {
      bl: [1, 0.05, -0.3],
      kms: [1, 0, 0.4],
      le: [1, -0.2],
      xmech: 0.02,
      powerRating: 150,
      thermal: { rthVc: 3, cthVc: 20, rthMag: 1.2, cthMag: 800 },
    }
    const [m0, ...rest] = HIDDEN_WOOFER_COAX.driverModels
    const coax = HIDDEN_WOOFER_COAX.driverModels.find((m) => m.coaxial)!
    const s: SpeakerScene = {
      ...HIDDEN_WOOFER_COAX,
      driverModels: [
        { ...m0, nonlinear: nl },
        ...rest.map((m) => (m.id === coax.id && m.coaxial ? { ...m, coaxial: { ...m.coaxial, nonlinear: { le: [1] } } } : m)),
      ],
    }
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
    const at = (mutate: (n: Record<string, unknown>) => void) => {
      const j = JSON.parse(exportScene(s))
      mutate(j.driverModels[0].nonlinear)
      return fail(JSON.stringify(j))[0]
    }
    expect(at((n) => (n.bl = [0.9, 0.1]))).toMatch(/driverModels\[0\]\.nonlinear\.bl\[0\]: 첫 계수는 1/)
    expect(at((n) => (n.kms = Array.from({ length: 10 }, (_, i) => (i === 0 ? 1 : 0))))).toMatch(/nonlinear\.kms: 계수는 1~9개/)
    expect(at((n) => ((n.thermal as { rthVc: number }).rthVc = -1))).toMatch(/nonlinear\.thermal\.rthVc/)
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

  it('방: 왕복 동일, 크기 1.5–30 m 밖·모르는 재질·면 빠짐은 거부, 없으면 room 키 없음', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, ROOM_PRESETS[0])
    expect(s.room).toBeDefined()
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
    const r0 = importSceneJson(exportScene(TWO_WAY_SEALED))
    expect(r0.ok && 'room' in r0.scene).toBe(false)
    const at = (mutate: (j: { room: { size: number[]; origin: number[]; surfaces: Record<string, unknown> } }) => void) => {
      const j = JSON.parse(exportScene(s))
      mutate(j)
      return fail(JSON.stringify(j))[0]
    }
    expect(at((j) => (j.room.size[0] = 1.4))).toMatch(/room\.size\[0\]: 1\.5 ~ 30/)
    expect(at((j) => (j.room.size[2] = 31))).toMatch(/room\.size\[2\]/)
    expect(at((j) => (j.room.surfaces['-y'] = 'lava'))).toMatch(/room\.surfaces\.-y/)
    expect(at((j) => delete j.room.surfaces['+z'])).toMatch(/room\.surfaces\.\+z/)
    expect(at((j) => (j.room.origin = [0, 0]))).toMatch(/room\.origin/)
    // 방 밖 상자는 모양 문제가 아니라 (정보줄의) 배치 문제 → 가져오기는 됨
    const out = placeRoomFar(s)
    expect(importSceneJson(exportScene(out)).ok).toBe(true)
  })

  it('방 가구: 왕복 동일, 모르는 item·정수 아님·0–50 밖·같은 item 중복 거부, 가구 없는 이전 파일도 그대로', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, ROOM_PRESETS[0])
    expect(s.room!.furniture!.length).toBeGreaterThan(0)
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
    // 이전 파일 (furniture 키 없음) → 키 없이 그대로
    const old = JSON.parse(exportScene(s))
    delete old.room.furniture
    const r0 = importSceneJson(JSON.stringify(old))
    expect(r0.ok && 'furniture' in r0.scene.room!).toBe(false)
    expect(r0.ok && r0.scene.room!.size).toEqual(s.room!.size)
    // 0 개 항목·빈 목록도 그대로 읽음
    const zero = JSON.parse(exportScene(s))
    zero.room.furniture = [{ item: 'sofa', count: 0 }]
    const r1 = importSceneJson(JSON.stringify(zero))
    expect(r1.ok && r1.scene.room!.furniture).toEqual([{ item: 'sofa', count: 0 }])
    const at = (f: unknown) => {
      const j = JSON.parse(exportScene(s))
      j.room.furniture = f
      return fail(JSON.stringify(j))[0]
    }
    expect(at([{ item: 'piano', count: 1 }])).toMatch(/room\.furniture\[0\]\.item/)
    expect(at([{ item: 'sofa', count: 1.5 }])).toMatch(/room\.furniture\[0\]\.count: 정수/)
    expect(at([{ item: 'sofa', count: -1 }])).toMatch(/room\.furniture\[0\]\.count: 0 ~ 50/)
    expect(at([{ item: 'sofa', count: 51 }])).toMatch(/room\.furniture\[0\]\.count: 0 ~ 50/)
    expect(at([{ item: 'sofa', count: 1 }, { item: 'sofa', count: 2 }])).toMatch(/room\.furniture\[1\]\.item: "sofa" 가 두 번/)
    expect(at({ item: 'sofa', count: 1 })).toMatch(/room\.furniture: 배열/)
    expect(at([{ item: 'sofa', count: '2' }])).toMatch(/room\.furniture\[0\]\.count: 숫자/)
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
