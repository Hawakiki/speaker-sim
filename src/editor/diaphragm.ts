/**
 * 진동판 재질 편집 (인스펙터·라이브러리 카드) — 순수 함수.
 *
 * 설계 선택: 재질·두께를 바꿔도 T/S 는 그대로 두고 브레이크업만 바뀐다.
 *   sim/materials.withBreakup 과 scene/types DiaphragmSpec 의 약속이 "T/S 는 이 재질로 만든 상태의 측정값" 이라서,
 *   진동판 질량 m_d 는 T/S 의 Mmd 안에 들어 있어야 하는 몫으로만 쓴다 (m_d ≥ Mmd 면 불가능 → 입력 단계에서 막음).
 *   "같은 모터에 진동판만 교체" (Mmd' = Mmd − m_d + m_d', Fs·Q 재계산) 는 라이브러리 변형 모델(BE-25·DM-25·TI-25)이 맡는다.
 * 편집 대상은 장면 안 driverModels 사본 — 라이브러리 원본(DRIVER_LIBRARY)은 불변. 같은 모델을 쓰는 드라이버는 함께 바뀐다.
 */
import { DRIVER_LIBRARY } from '../scene/examples'
import type { DiaphragmMaterialId, DiaphragmSpec, DriverModel, SpeakerScene } from '../scene/types'
import { DIAPHRAGM_THICKNESS, RULES, typicalThickness } from '../realism/rules'
import { STANDARD_AIR, type Air } from '../sim/air'
import { driverFromTS, movingMassWithoutAir } from '../sim/driver'
import { breakupPeak, DIAPHRAGM_MATERIALS, diaphragmMass, twoMassFor, type DiaphragmShape } from '../sim/materials'

export type DiaphragmWay = 'lf' | 'hf'

/** 두께 입력 범위 [m] (persist.ts 상한 1 cm 와 같음, 하한 1 µm) */
export const THICKNESS_RANGE = [1e-6, 0.01] as const

/** 재질 짧은 이름 (카드·선택 목록) */
export const MATERIAL_SHORT: Readonly<Record<DiaphragmMaterialId, string>> = {
  paper: '종이',
  polypropylene: 'PP',
  kevlar: '케블라',
  carbon: '카본',
  aluminum: '알루미늄',
  magnesium: '마그네슘',
  titanium: '티타늄',
  beryllium: '베릴륨',
  ceramic: '세라믹',
  diamond: '다이아몬드',
  silk: '실크',
}

export const SHAPE_NAME: Readonly<Record<DiaphragmShape, string>> = { cone: '콘', dome: '돔', ribbon: '리본' }

export const MATERIAL_IDS = Object.keys(DIAPHRAGM_MATERIALS) as DiaphragmMaterialId[]

/** "베릴륨 돔" (재질 없으면 "돔 (재질 미지정)") */
export function diaphragmLabel(shape: DiaphragmShape, spec: DiaphragmSpec | undefined): string {
  return spec ? `${MATERIAL_SHORT[spec.material]} ${SHAPE_NAME[shape]}` : `${SHAPE_NAME[shape]} (재질 미지정)`
}

/** 모델의 한 웨이: T/S·형태·재질 (동축 아닌 모델에 hf 면 null) */
export function wayOf(m: DriverModel, way: DiaphragmWay): { ts: DriverModel['ts']; shape: DiaphragmShape; spec: DiaphragmSpec | undefined } | null {
  if (way === 'lf') return { ts: m.ts, shape: m.geometry.diaphragm, spec: m.material }
  return m.coaxial ? { ts: m.coaxial.ts, shape: m.coaxial.diaphragm, spec: m.coaxial.material } : null
}

/** 인스펙터 계산값 */
export interface DiaphragmInfo {
  /** 진동판 질량 m_d [kg] */
  readonly md: number
  /** 공기 제외 진동 질량 Mmd [kg] (T/S 에서) */
  readonly Mmd: number
  /** 첫 브레이크업 봉우리 [Hz] (리본이면 null = 강체) */
  readonly fBu: number | null
  /** 봉우리 높이 [dB] (자유 2질량계 max |U/U_강체|) */
  readonly peakDb: number | null
  /** 만들 수 없는 조합이면 이유 */
  readonly error: string | null
}

const g = (kg: number) => `${Number((kg * 1e3).toPrecision(3))} g`

/**
 * 계산값: m_d = ρ·h·(면적 계수)·Sd, Mmd = Mms − 양면 공기 부하, f_bu·봉우리 = materials.breakupPeak (physics 와 같은 2질량계).
 * 던지지 않는다 — 불가능 조합은 error 로.
 */
export function diaphragmInfo(ts: DriverModel['ts'], shape: DiaphragmShape, spec: DiaphragmSpec, air: Air = STANDARD_AIR): DiaphragmInfo {
  const design = { material: spec.material, thickness: spec.thickness, shape }
  const md = diaphragmMass(design, ts.Sd)
  let Mmd: number
  try {
    Mmd = movingMassWithoutAir(driverFromTS(ts, air), air)
  } catch (e) {
    return { md, Mmd: NaN, fBu: null, peakDb: null, error: (e as Error).message }
  }
  if (!(md < Mmd)) {
    return {
      md,
      Mmd,
      fBu: null,
      peakDb: null,
      error: `진동판만 ${g(md)} 으로 T/S 의 진동 질량 ${g(Mmd)} 이상입니다. 코일·보빈 몫이 남지 않아 만들 수 없습니다. 더 얇게 하거나 가벼운 재질을 고르세요`,
    }
  }
  const t = twoMassFor(design, ts.Sd, Mmd)
  if (!t) return { md, Mmd, fBu: null, peakDb: null, error: null }
  const pk = breakupPeak(t)
  return { md, Mmd, fBu: pk.f, peakDb: pk.db, error: null }
}

function findModel(scene: SpeakerScene, modelId: string): DriverModel {
  const m = scene.driverModels.find((x) => x.id === modelId)
  if (!m) throw new Error(`장면에 드라이버 모델 ${modelId} 가 없습니다`)
  return m
}

const sameSpec = (a: DiaphragmSpec | undefined, b: DiaphragmSpec | undefined) =>
  a === b || (!!a && !!b && a.material === b.material && a.thickness === b.thickness)

/**
 * 장면 모델 사본의 진동판 바꾸기. null = 재질 지우기 (강체 피스톤).
 * 잘못된 두께·없는 재질·m_d ≥ Mmd 는 한국어 Error (장면은 그대로).
 */
export function setDiaphragm(scene: SpeakerScene, modelId: string, way: DiaphragmWay, spec: DiaphragmSpec | null): SpeakerScene {
  const m = findModel(scene, modelId)
  const w = wayOf(m, way)
  if (!w) throw new Error(`${m.name}: 동축 유닛이 아니라 HF 진동판이 없습니다`)
  if (spec) {
    if (!(spec.material in DIAPHRAGM_MATERIALS)) throw new Error(`알 수 없는 진동판 재질: ${spec.material}`)
    const h = spec.thickness
    if (!(Number.isFinite(h) && h >= THICKNESS_RANGE[0] && h <= THICKNESS_RANGE[1]))
      throw new Error(`진동판 두께는 ${THICKNESS_RANGE[0] * 1e6} µm ~ ${THICKNESS_RANGE[1] * 1e3} mm 입니다`)
    const info = diaphragmInfo(w.ts, w.shape, spec)
    if (info.error) throw new Error(info.error)
  }
  if (sameSpec(w.spec, spec ?? undefined)) return scene
  let next: DriverModel
  if (way === 'lf') {
    if (spec) next = { ...m, material: { material: spec.material, thickness: spec.thickness } }
    else {
      const rest: { -readonly [K in keyof DriverModel]: DriverModel[K] } = { ...m }
      delete rest.material
      next = rest
    }
  } else {
    const x = m.coaxial!
    if (spec) next = { ...m, coaxial: { ...x, material: { material: spec.material, thickness: spec.thickness } } }
    else {
      const rest: { -readonly [K in keyof typeof x]: (typeof x)[K] } = { ...x }
      delete rest.material
      next = { ...m, coaxial: rest }
    }
  }
  return { ...scene, driverModels: scene.driverModels.map((x) => (x.id === modelId ? next : x)) }
}

/**
 * 재질만 고를 때의 두께: 그 재질·형태의 대표 두께 → 흔한 범위 하한 → 지금 두께 → 만들 수 있는 범위 하한 중
 * 처음으로 m_d < Mmd 인 값 (모두 안 되면 대표 두께 — setDiaphragm 이 이유를 알림). 리본은 지금 두께 (없으면 돔 값).
 */
export function thicknessForMaterial(ts: DriverModel['ts'], shape: DiaphragmShape, material: DiaphragmMaterialId, current?: number): number {
  const s = shape === 'ribbon' ? 'dome' : shape
  const r = DIAPHRAGM_THICKNESS[material][s]
  const typ = typicalThickness(material, s)
  const cands = shape === 'ribbon' && current ? [current] : [typ, r.common[0], ...(current ? [current] : []), r.plausible[0]]
  for (const h of cands) if (!diaphragmInfo(ts, shape, { material, thickness: h }).error) return h
  return typ
}

/** 재질 고르기 (두께는 thicknessForMaterial). 'none' = 지우기 */
export function chooseMaterial(scene: SpeakerScene, modelId: string, way: DiaphragmWay, material: DiaphragmMaterialId | 'none'): SpeakerScene {
  const m = findModel(scene, modelId)
  const w = wayOf(m, way)
  if (!w) throw new Error(`${m.name}: 동축 유닛이 아니라 HF 진동판이 없습니다`)
  if (material === 'none') return setDiaphragm(scene, modelId, way, null)
  if (w.spec?.material === material) return scene
  return setDiaphragm(scene, modelId, way, { material, thickness: thicknessForMaterial(w.ts, w.shape, material, w.spec?.thickness) })
}

/** 라이브러리 원본의 진동판 (원본이 없으면 undefined, 원본에 재질이 없어도 undefined) */
export function libraryDiaphragm(modelId: string, way: DiaphragmWay): DiaphragmSpec | undefined {
  const m = DRIVER_LIBRARY.find((x) => x.id === modelId)
  return m ? wayOf(m, way)?.spec : undefined
}

/** 장면 사본이 라이브러리 원본과 진동판이 다른지 (원본이 없는 모델은 false) */
export function diaphragmEdited(scene: SpeakerScene, modelId: string, way: DiaphragmWay): boolean {
  const lib = DRIVER_LIBRARY.find((x) => x.id === modelId)
  const m = scene.driverModels.find((x) => x.id === modelId)
  if (!lib || !m) return false
  return !sameSpec(wayOf(lib, way)?.spec, wayOf(m, way)?.spec)
}

/** 라이브러리 원본 진동판으로 되돌리기 */
export function resetDiaphragm(scene: SpeakerScene, modelId: string, way: DiaphragmWay): SpeakerScene {
  if (!DRIVER_LIBRARY.some((x) => x.id === modelId)) throw new Error(`${modelId} 는 라이브러리 모델이 아닙니다`)
  return setDiaphragm(scene, modelId, way, libraryDiaphragm(modelId, way) ?? null)
}

/** 브레이크업이 가청대역 (20 kHz) 밖인지 */
export const isUltrasonic = (f: number) => f > RULES.breakup.audibleLimit
