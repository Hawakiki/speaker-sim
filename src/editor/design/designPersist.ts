/**
 * 유닛 설계 (DriverModel.design) JSON 검증 — 장면 가져오기 (persist.ts) 와 내 유닛 저장소가 같이 쓴다.
 * 범위는 src/design DESIGN_RANGES, 열거값은 ./options. 알려진 필드만 골라 새 객체로 다시 만든다.
 * (persist.ts 의 모델 검증과 따로 둔 파일: 모델 쪽 필드가 늘어도 이 파일은 그대로)
 */
import { DESIGN_RANGES, type DesignField } from '../../design'
import type { DiaphragmMaterialId, DriverDesign, DriverRole } from '../../scene/types'
import { DIAPHRAGM_MATERIALS } from '../../sim/materials'
import { FORMER_IDS, MAGNET_IDS, ROLE_IDS, SHAPE_IDS, SURROUND_IDS, SURROUND_PROFILE_IDS, WIRE_IDS } from './options'

/** 지금 읽을 수 있는 설계 형식 버전 */
export const DESIGN_VERSION = 1

const DIAPHRAGM_MATERIAL_IDS = Object.keys(DIAPHRAGM_MATERIALS) as DiaphragmMaterialId[]

class BadDesign extends Error {}

type Obj = Record<string, unknown>

function obj(v: unknown, p: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new BadDesign(`${p}: 객체여야 합니다`)
  return v as Obj
}

function inRange(v: unknown, p: string, field: DesignField): number {
  const [lo, hi] = DESIGN_RANGES[field]
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadDesign(`${p}: 숫자여야 합니다`)
  if (v < lo || v > hi) throw new BadDesign(`${p}: ${lo} ~ ${hi} 범위여야 합니다 (값 ${v})`)
  return v
}

function bool(v: unknown, p: string): boolean {
  if (typeof v !== 'boolean') throw new BadDesign(`${p}: true/false 여야 합니다`)
  return v
}

function oneOf<T extends string>(v: unknown, p: string, options: readonly T[]): T {
  if (typeof v !== 'string' || !(options as readonly string[]).includes(v)) throw new BadDesign(`${p}: ${options.join(' / ')} 중 하나여야 합니다`)
  return v as T
}

function driverDesign(v: unknown, p: string): DriverDesign {
  const o = obj(v, p)
  const d = obj(o.diaphragm, `${p}.diaphragm`)
  const s = obj(o.suspension, `${p}.suspension`)
  const c = obj(o.coil, `${p}.coil`)
  const m = obj(o.motor, `${p}.motor`)
  const layers = inRange(c.layers, `${p}.coil.layers`, 'coil.layers')
  if (!Number.isInteger(layers)) throw new BadDesign(`${p}.coil.layers: 정수여야 합니다`)
  return {
    version: DESIGN_VERSION,
    role: oneOf<DriverRole>(o.role, `${p}.role`, ROLE_IDS),
    diaphragm: {
      shape: oneOf(d.shape, `${p}.diaphragm.shape`, SHAPE_IDS),
      effectiveDiameter: inRange(d.effectiveDiameter, `${p}.diaphragm.effectiveDiameter`, 'diaphragm.effectiveDiameter'),
      material: oneOf(d.material, `${p}.diaphragm.material`, DIAPHRAGM_MATERIAL_IDS),
      thickness: inRange(d.thickness, `${p}.diaphragm.thickness`, 'diaphragm.thickness'),
    },
    suspension: {
      surround: oneOf(s.surround, `${p}.suspension.surround`, SURROUND_IDS),
      surroundProfile: oneOf(s.surroundProfile, `${p}.suspension.surroundProfile`, SURROUND_PROFILE_IDS),
      surroundWidth: inRange(s.surroundWidth, `${p}.suspension.surroundWidth`, 'suspension.surroundWidth'),
      surroundThickness: inRange(s.surroundThickness, `${p}.suspension.surroundThickness`, 'suspension.surroundThickness'),
      stiffness: inRange(s.stiffness, `${p}.suspension.stiffness`, 'suspension.stiffness'),
      travel: inRange(s.travel, `${p}.suspension.travel`, 'suspension.travel'),
    },
    coil: {
      diameter: inRange(c.diameter, `${p}.coil.diameter`, 'coil.diameter'),
      windingHeight: inRange(c.windingHeight, `${p}.coil.windingHeight`, 'coil.windingHeight'),
      layers,
      wire: oneOf(c.wire, `${p}.coil.wire`, WIRE_IDS),
      wireDiameter: inRange(c.wireDiameter, `${p}.coil.wireDiameter`, 'coil.wireDiameter'),
      former: oneOf(c.former, `${p}.coil.former`, FORMER_IDS),
    },
    motor: {
      magnet: oneOf(m.magnet, `${p}.motor.magnet`, MAGNET_IDS),
      magnetMass: inRange(m.magnetMass, `${p}.motor.magnetMass`, 'motor.magnetMass'),
      gapHeight: inRange(m.gapHeight, `${p}.motor.gapHeight`, 'motor.gapHeight'),
      shortingRing: bool(m.shortingRing, `${p}.motor.shortingRing`),
      ferrofluid: bool(m.ferrofluid, `${p}.motor.ferrofluid`),
    },
    ...(o.rearChamber !== undefined ? { rearChamber: inRange(o.rearChamber, `${p}.rearChamber`, 'rearChamber') } : {}),
  }
}

export type DesignParseResult =
  | { readonly ok: true; readonly design: DriverDesign }
  /** versionMismatch = 형식 버전이 달라 읽지 않음 (모델은 살리고 설계만 버릴 수 있음) */
  | { readonly ok: false; readonly error: string; readonly versionMismatch: boolean }

/** 알 수 없는 값 → 설계 */
export function parseDriverDesign(v: unknown, path = '설계'): DesignParseResult {
  try {
    const version = obj(v, path).version
    if (version !== DESIGN_VERSION) return { ok: false, error: `${path}: 설계 형식 버전 ${String(version)} 은 읽을 수 없습니다`, versionMismatch: true }
    return { ok: true, design: driverDesign(v, path) }
  } catch (e) {
    if (e instanceof BadDesign) return { ok: false, error: e.message, versionMismatch: false }
    throw e
  }
}
