/**
 * 유닛 설계 창의 순수 부분: persist 검증·왕복, 장면 연산 (추가·모델 바꾸기·되돌리기), 내 유닛 저장소, 단면 배치, 표시 계산.
 * designDriver 는 임시 구현이라 (D1 이 물리를 바꿈) 특정 숫자를 박지 않고 성질만 본다.
 */
import { describe, expect, it } from 'vitest'
import { DESIGN_PRESETS, designDriver, type DesignPresetId } from '../../design'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { geometryIssues } from '../../scene/geometry'
import type { DriverDesign, SpeakerScene } from '../../scene/types'
import { validateSceneRefs } from '../../scene/validate'
import { KLIPPEL_BL_AT_XMAX, KLIPPEL_CMS_AT_XMAX } from '../../sim/nonlinear/curves'
import { EDITOR_HELP } from '../help/editorHelpText'
import { commit, createHistory, undo } from '../history'
import type { MountTarget } from '../model'
import { exportScene, importSceneJson, type KeyValueStore } from '../persist'
import { addDesignedDriver, freshModelId, modelUsers, replaceDriverModel } from './designOps'
import { DESIGN_VERSION, parseDriverDesign } from './designPersist'
import { deltaOf, designResponse, issuesByField, nonlinearSamples, sampleAt, TS_ROWS } from './designView'
import { motionState, niceScaleLength, sectionLayout } from './sectionLayout'
import {
  cleanUnitName,
  deleteUserUnit,
  loadUserUnits,
  MAX_UNIT_NAME,
  MAX_USER_UNITS,
  parseUserUnits,
  renameUserUnit,
  saveUserUnits,
  serializeUserUnits,
  upsertUserUnit,
  USER_UNITS_KEY,
  userUnitModel,
  type UserUnit,
} from './userUnits'

const PRESETS = Object.keys(DESIGN_PRESETS) as DesignPresetId[]
const back: MountTarget = { kind: 'face', enclosureId: 'box', face: '-z' }
const modelOf = (id: DesignPresetId, modelId = `my-${id}`, name = `내 ${id}`) => designDriver(DESIGN_PRESETS[id], { id: modelId, name }).model

function memStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init }
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) }
}

const clean = (s: SpeakerScene) => [...validateSceneRefs(s), ...geometryIssues(s)]

describe('persist: DriverModel.design', () => {
  it.each(PRESETS)('%s 설계 유닛을 넣은 장면이 왕복 동일', (id) => {
    const s = addDesignedDriver(TWO_WAY_SEALED, modelOf(id), back).scene
    expect(s.driverModels.find((m) => m.id === `my-${id}`)?.design).toBe(DESIGN_PRESETS[id])
    // 형상 검사 (겹침) 는 이 시험의 관심이 아니라 끔
    expect(importSceneJson(exportScene(s), false)).toEqual({ ok: true, scene: s })
  })

  it('설계 형식 버전이 다르면 설계만 버리고 모델은 유지, 경고', () => {
    const s = addDesignedDriver(TWO_WAY_SEALED, modelOf('tweeter'), back).scene
    const json = JSON.parse(exportScene(s)) as { driverModels: { id: string; design?: { version: number } }[] }
    json.driverModels.find((m) => m.id === 'my-tweeter')!.design!.version = DESIGN_VERSION + 1
    const r = importSceneJson(JSON.stringify(json))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const m = r.scene.driverModels.find((x) => x.id === 'my-tweeter')!
    expect(m.design).toBeUndefined()
    expect(m.ts).toEqual(s.driverModels.find((x) => x.id === 'my-tweeter')!.ts)
    expect(r.warnings?.length).toBe(1)
    expect(r.warnings?.[0]).toContain('설계')
  })

  it('경고 없는 가져오기는 warnings 가 없음', () => {
    const r = importSceneJson(exportScene(TWO_WAY_SEALED))
    expect(r.ok && r.warnings).toBeFalsy()
  })

  const bad: [string, (d: Record<string, any>) => void][] = [
    ['없는 재질', (d) => (d.diaphragm.material = 'unobtainium')],
    ['없는 모양', (d) => (d.diaphragm.shape = 'ribbon')],
    ['없는 서라운드 모양', (d) => (d.suspension.surroundProfile = 'zigzag')],
    ['없는 선재', (d) => (d.coil.wire = 'gold')],
    ['없는 보빈', (d) => (d.coil.former = 'wood')],
    ['없는 자석', (d) => (d.motor.magnet = 'unicorn')],
    ['없는 역할', (d) => (d.role = 'bass')],
    ['범위 밖 지름', (d) => (d.diaphragm.effectiveDiameter = 5)],
    ['음수 강성', (d) => (d.suspension.stiffness = -1)],
    ['범위 밖 서라운드 폭', (d) => (d.suspension.surroundWidth = 1)],
    ['정수가 아닌 층', (d) => (d.coil.layers = 2.5)],
    ['숫자 아닌 틈', (d) => (d.motor.gapHeight = '6')],
    ['true/false 아닌 쇼팅 링', (d) => (d.motor.shortingRing = 1)],
    ['범위 밖 뒤 공간', (d) => (d.rearChamber = 1)],
    ['코일 없음', (d) => delete d.coil],
  ]
  it.each(bad)('%s → 가져오기 실패', (_n, f) => {
    const s = addDesignedDriver(TWO_WAY_SEALED, modelOf('tweeter'), back).scene
    const json = JSON.parse(exportScene(s)) as { driverModels: { id: string; design: Record<string, any> }[] }
    f(json.driverModels.find((m) => m.id === 'my-tweeter')!.design)
    const r = importSceneJson(JSON.stringify(json))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]).toContain('design')
  })

  it('parseDriverDesign: 알려진 필드만 다시 만든다', () => {
    const r = parseDriverDesign({ ...DESIGN_PRESETS.woofer, extra: 1 })
    expect(r).toEqual({ ok: true, design: DESIGN_PRESETS.woofer })
    expect(parseDriverDesign(null)).toMatchObject({ ok: false, versionMismatch: false })
    expect(parseDriverDesign({ version: 7 })).toMatchObject({ ok: false, versionMismatch: true })
  })
})

describe('장면 연산: 설계 유닛 추가·모델 바꾸기', () => {
  it('추가: 모델 사본 + 드라이버 하나, 문제 없음, 이름은 유닛 이름', () => {
    const m = modelOf('tweeter')
    const r = addDesignedDriver(TWO_WAY_SEALED, m, back)
    expect(r.modelId).toBe('my-tweeter')
    expect(r.scene.driverModels).toContain(m)
    const c = r.scene.connectors.find((x) => r.selection?.kind === 'connector' && x.id === r.selection.id)
    expect(c?.kind === 'driver' && c.modelId).toBe('my-tweeter')
    expect(c?.name).toBe(m.name)
    expect(clean(r.scene)).toEqual([])
  })

  it('같은 모델을 두 번 추가하면 모델 사본은 하나, 이름은 번호', () => {
    const m = modelOf('tweeter')
    const a = addDesignedDriver(TWO_WAY_SEALED, m, back)
    const b = addDesignedDriver(a.scene, m, back)
    expect(b.modelId).toBe('my-tweeter')
    expect(b.scene.driverModels.filter((x) => x.id === 'my-tweeter')).toHaveLength(1)
    expect(modelUsers(b.scene, 'my-tweeter')).toBe(2)
    expect(new Set(b.scene.connectors.map((c) => c.name)).size).toBe(b.scene.connectors.length)
  })

  it('같은 id 인데 설계가 다르면 새 id 로 넣고 기존 드라이버는 그대로', () => {
    const a = addDesignedDriver(TWO_WAY_SEALED, modelOf('tweeter'), back)
    const changed = designDriver({ ...DESIGN_PRESETS.tweeter, motor: { ...DESIGN_PRESETS.tweeter.motor, magnetMass: 0.05 } }, { id: 'my-tweeter', name: '내 트위터' }).model
    const b = addDesignedDriver(a.scene, changed, back)
    expect(b.modelId).not.toBe('my-tweeter')
    expect(b.scene.driverModels.find((x) => x.id === 'my-tweeter')).toBe(a.scene.driverModels.find((x) => x.id === 'my-tweeter'))
    expect(modelUsers(b.scene, b.modelId)).toBe(1)
  })

  it('기본 라이브러리 id 로는 추가할 수 없음', () => {
    const m = { ...modelOf('tweeter'), id: 'tw25' }
    expect(() => addDesignedDriver(TWO_WAY_SEALED, m, back)).toThrow()
  })

  it('모델 바꾸기: 같은 id 드라이버 전부, 되돌리기 한 번에 원래대로', () => {
    const a = addDesignedDriver(TWO_WAY_SEALED, modelOf('tweeter'), back)
    const b = addDesignedDriver(a.scene, modelOf('tweeter'), { kind: 'face', enclosureId: 'box', face: '+x' })
    const changed = designDriver({ ...DESIGN_PRESETS.tweeter, coil: { ...DESIGN_PRESETS.tweeter.coil, layers: 4 } }, { id: 'my-tweeter', name: '내 트위터' }).model
    let h = createHistory(b.scene)
    const next = replaceDriverModel(h.present, changed)
    h = commit(h, next)
    expect(h.present.driverModels.find((x) => x.id === 'my-tweeter')).toBe(changed)
    expect(modelUsers(h.present, 'my-tweeter')).toBe(2)
    expect(h.past).toHaveLength(1)
    h = undo(h)
    expect(h.present).toBe(b.scene)
  })

  it('모델 바꾸기: 같은 값이면 장면 그대로, 없는 모델은 Error', () => {
    const a = addDesignedDriver(TWO_WAY_SEALED, modelOf('tweeter'), back)
    expect(replaceDriverModel(a.scene, modelOf('tweeter'))).toBe(a.scene)
    expect(() => replaceDriverModel(TWO_WAY_SEALED, modelOf('tweeter'))).toThrow()
  })

  it('freshModelId: 장면·라이브러리·주어진 id 를 피함', () => {
    expect(freshModelId(TWO_WAY_SEALED, 'my-woofer')).toBe('my-woofer')
    expect(freshModelId(TWO_WAY_SEALED, 'my-woofer', ['my-woofer'])).toBe('my-woofer-2')
    expect(freshModelId(TWO_WAY_SEALED, 'tw25')).toBe('tw25-2')
  })
})

describe('내 유닛 저장소', () => {
  const unit = (id: string, design: DriverDesign = DESIGN_PRESETS.woofer, name = id): UserUnit => ({ id, name, design, savedAt: 1 })

  it('저장 → 읽기 왕복 (가짜 저장소)', () => {
    const st = memStore()
    const units = [unit('a'), unit('b', DESIGN_PRESETS.tweeter)]
    expect(saveUserUnits(st, units)).toBe(true)
    expect(JSON.parse(st.data[USER_UNITS_KEY]).version).toBe(1)
    expect(loadUserUnits(st)).toEqual({ units, warnings: [] })
  })

  it('없으면 빈 목록, 깨진 JSON·다른 버전은 경고', () => {
    expect(loadUserUnits(memStore())).toEqual({ units: [], warnings: [] })
    expect(parseUserUnits('{').warnings).toHaveLength(1)
    expect(parseUserUnits(JSON.stringify({ version: 9, units: [] })).warnings).toHaveLength(1)
    expect(parseUserUnits(JSON.stringify({ version: 1 })).warnings).toHaveLength(1)
  })

  it('깨진 항목·설계 버전이 다른 항목·겹친 id 는 건너뛰고 나머지는 읽음', () => {
    const text = JSON.stringify({
      version: 1,
      units: [unit('ok'), { id: 'x' }, { ...unit('old'), design: { ...DESIGN_PRESETS.woofer, version: 2 } }, unit('ok')],
    })
    const r = parseUserUnits(text)
    expect(r.units.map((u) => u.id)).toEqual(['ok'])
    expect(r.warnings).toHaveLength(3)
  })

  it('저장소 오류 (용량 초과) 는 false', () => {
    const st: KeyValueStore = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(saveUserUnits(st, [unit('a')])).toBe(false)
  })

  it('덮어쓰기·이름 바꾸기·지우기', () => {
    let u = upsertUserUnit([], unit('a'))
    u = upsertUserUnit(u, unit('b'))
    u = upsertUserUnit(u, unit('a', DESIGN_PRESETS.tweeter, '새 이름'))
    expect(u.map((x) => x.id)).toEqual(['a', 'b'])
    expect(u[0].design).toBe(DESIGN_PRESETS.tweeter)
    u = renameUserUnit(u, 'b', '  거실 우퍼  ')
    expect(u[1].name).toBe('거실 우퍼')
    expect(() => renameUserUnit(u, 'b', '   ')).toThrow()
    expect(() => renameUserUnit(u, 'zz', 'x')).toThrow()
    expect(deleteUserUnit(u, 'a').map((x) => x.id)).toEqual(['b'])
  })

  it('개수·이름 길이 상한', () => {
    const many = Array.from({ length: MAX_USER_UNITS }, (_, i) => unit(`u${i}`))
    expect(() => upsertUserUnit(many, unit('extra'))).toThrow()
    expect(upsertUserUnit(many, unit('u0', DESIGN_PRESETS.tweeter))).toHaveLength(MAX_USER_UNITS)
    expect(cleanUnitName('x'.repeat(200))).toHaveLength(MAX_UNIT_NAME)
    expect(parseUserUnits(serializeUserUnits(many)).units).toHaveLength(MAX_USER_UNITS)
  })

  it('저장한 유닛 → 모델: id·이름·설계가 붙음', () => {
    const m = userUnitModel(unit('my-x', DESIGN_PRESETS.midrange, '중역'))
    expect(m.id).toBe('my-x')
    expect(m.name).toBe('중역')
    expect(m.design).toBe(DESIGN_PRESETS.midrange)
  })
})

describe('단면 배치', () => {
  it.each(PRESETS)('%s: 유한한 치수, 쉼 위치에서 코일이 틈을 채움, 큰 변위에서 줄어듦', (id) => {
    const r = designDriver(DESIGN_PRESETS[id], { id, name: id })
    const l = sectionLayout(DESIGN_PRESETS[id], r.derived)
    for (const b of [l.flange, l.former, l.coil, l.gap, l.topPlate, l.pole, l.magnet, l.backPlate])
      for (const v of [b.z0, b.z1, b.r0, b.r1]) expect(Number.isFinite(v)).toBe(true)
    expect(l.zMin).toBeLessThan(0)
    expect(l.zMax).toBeGreaterThan(0)
    // 목이 윗판보다 앞, 코일 감은 부분은 보빈 안
    expect(l.neck.z).toBeLessThan(l.topPlate.z0)
    expect(l.former.z0).toBeLessThanOrEqual(l.coil.z0)
    // 극 < 틈 < 윗판 (반지름 순서)
    expect(l.pole.r1).toBeLessThanOrEqual(l.gap.r0 + 1e-12)
    expect(l.gap.r1).toBeLessThanOrEqual(l.topPlate.r0 + 1e-12)
    expect(motionState(l, 0).coilInGap).toBeCloseTo(1, 9)
    const far = 3 * Math.max(l.coil.z1 - l.coil.z0, l.gap.z1 - l.gap.z0)
    expect(motionState(l, far).coilInGap).toBeLessThan(0.5)
    expect(motionState(l, l.xmech).stretch).toBeCloseTo(1, 9)
    // 네오디뮴은 극 안쪽 (컵 벽이 있음), 페라이트는 링
    expect(l.magnetInside).toBe(r.derived.drawing.magnet.inside)
    expect(l.cupWall !== null).toBe(l.magnetInside)
  })

  it('뒤 밀폐면 뒤 공간 상자, 쇼팅 링이면 링', () => {
    const d: DriverDesign = { ...DESIGN_PRESETS.woofer, rearChamber: 1e-4, motor: { ...DESIGN_PRESETS.woofer.motor, shortingRing: true } }
    const l = sectionLayout(d, designDriver(d, { id: 'x', name: 'x' }).derived)
    expect(l.rearChamber).not.toBeNull()
    expect(l.shortingRing).not.toBeNull()
    expect(l.depth).toBeGreaterThan(l.backPlate.z1)
  })

  it('축척 막대 길이는 1·2·5 × 10ⁿ', () => {
    expect(niceScaleLength(0.037)).toBeCloseTo(0.02, 12)
    expect(niceScaleLength(0.0099)).toBeCloseTo(0.005, 12)
    expect(niceScaleLength(0.1)).toBeCloseTo(0.1, 12)
  })
})

describe('표시 계산', () => {
  it('이전 값 대비 방향', () => {
    expect(deltaOf(undefined, 1)).toBeNull()
    expect(deltaOf(1, 1.001)).toBe('same')
    expect(deltaOf(1, 1.1)).toBe('up')
    expect(deltaOf(1, 0.9)).toBe('down')
    expect(deltaOf(Number.NaN, 1)).toBeNull()
  })

  it('문제를 칸별로 묶음', () => {
    const r = issuesByField([
      { severity: 'major', text: 'a', field: 'coil.diameter' },
      { severity: 'minor', text: 'b' },
      { severity: 'impossible', text: 'c', field: 'coil.diameter' },
    ])
    expect(r.byField.get('coil.diameter')?.map((i) => i.text)).toEqual(['a', 'c'])
    expect(r.general.map((i) => i.text)).toEqual(['b'])
  })

  it.each(PRESETS)('%s: T/S 표 값은 숫자 (서라운드 공진은 NaN 허용), 그래프·큰 신호 곡선이 계산됨', (id) => {
    const r = designDriver(DESIGN_PRESETS[id], { id, name: id })
    for (const row of TS_ROWS) if (row.key !== 'fsur') expect(Number.isFinite(row.value(r.derived)), row.key).toBe(true)
    const resp = designResponse(r.model, 0.01)
    expect(resp).not.toBeNull()
    expect(resp!.spl.every(Number.isFinite)).toBe(true)
    expect(resp!.impedance.every((z) => z > 0)).toBe(true)
    const nl = nonlinearSamples(r.model)
    expect(nl).not.toBeNull()
    expect(sampleAt(nl!.x, nl!.bl, 0)).toBeCloseTo(1, 2)
    expect(sampleAt(nl!.x, nl!.kms, 0)).toBeCloseTo(1, 2)
  })
})

describe('설명의 숫자가 코드와 일치', () => {
  it('이름 길이, 큰 신호 Xmax 정의', () => {
    expect(EDITOR_HELP.designName.typical).toContain(`${MAX_UNIT_NAME}자`)
    expect(EDITOR_HELP.designNonlinear.typical).toContain(`Bl ${Math.round(KLIPPEL_BL_AT_XMAX * 100)} %`)
    expect(EDITOR_HELP.designNonlinear.typical).toContain(`Kms ${Math.round(100 / KLIPPEL_CMS_AT_XMAX)} %`)
  })
})
