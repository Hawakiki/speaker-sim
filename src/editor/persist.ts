/**
 * 장면 JSON 내보내기/가져오기 + 자동 저장.
 * 외부 JSON 은 믿지 않는다: 모양을 하나하나 검사하고, 알려진 필드만 골라 새 객체로 다시 만든다.
 * JSON 에 Infinity 가 없으므로 QL = Infinity 는 문자열 "Infinity" 로 적는다.
 */
import { geometryIssues } from '../scene/geometry'
import { GRILLE_MATERIAL_IDS } from '../scene/grille'
import type {
  AmpChannel,
  Chamber,
  CoaxialSection,
  CompressionSection,
  Connector,
  CrossoverPart,
  DiaphragmMaterialId,
  DiaphragmSpec,
  Divider,
  DriverHorn,
  DriverModel,
  DriverRole,
  DspBlock,
  Enclosure,
  FaceId,
  Grille,
  GrilleMaterialSpec,
  GrilleShape,
  HornSection,
  HornSpec,
  Mount,
  NonlinearSpec,
  RoomFurniture,
  RoomSpec,
  Side,
  SpeakerScene,
  Vec3,
} from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { FURNITURE_IDS, FURNITURE_MAX_COUNT } from '../room/furniture'
import { ROOM_MATERIAL_IDS } from '../room/materials'
import { ROOM_ORIGIN_LIMIT, ROOM_SIZE_RANGE } from './ops'
import { grilleIssues } from './grille/ops'
import { COVERAGE_RANGE, HORN_PROFILES, MAX_SECTIONS, SECTION_PROFILES } from './horn/section'
import { normalizeSections } from './horn/sections'
import { hornProblems } from './problems'
import type { BoxFill, FillMaterial } from '../sim/boxFill'
import { DIAPHRAGM_MATERIALS } from '../sim/materials'
import { AMBIENT_C, COPPER_MELT_C } from '../sim/nonlinear/failure'
import type { CableSpec, Stranding } from '../sim/cable'
import type { PortCrossSection } from '../sim/systems/vented'
import type { DriverDesign } from '../scene/types'
import { parseDriverDesign } from './design/designPersist'

/** 가져오기 파일 최대 크기 [바이트] */
export const MAX_IMPORT_BYTES = 1_000_000
/** 목록 최대 길이 (상자·연결체 등 각각) */
const MAX_ITEMS = 500
const MAX_STR = 200

/** ok 의 warnings = 읽기는 했지만 일부를 버린 것 (예: 읽을 수 없는 설계 형식 버전) */
export type ParseResult =
  | { readonly ok: true; readonly scene: SpeakerScene; readonly warnings?: readonly string[] }
  | { readonly ok: false; readonly errors: string[] }

/** 장면 → JSON 문자열 (2칸 들여쓰기) */
export function exportScene(scene: SpeakerScene): string {
  return JSON.stringify(scene, (_k, v: unknown) => (v === Infinity ? 'Infinity' : v), 2)
}

// ---------------------------------------------------------------------------
// 구조 검사기
// ---------------------------------------------------------------------------

class Bad extends Error {}

type Obj = Record<string, unknown>

function obj(v: unknown, path: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Bad(`${path}: 객체여야 합니다`)
  return v as Obj
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) throw new Bad(`${path}: 배열이어야 합니다`)
  if (v.length > MAX_ITEMS) throw new Bad(`${path}: 항목이 너무 많습니다 (${MAX_ITEMS}개 이하)`)
  return v
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string') throw new Bad(`${path}: 문자열이어야 합니다`)
  if (v.length > MAX_STR) throw new Bad(`${path}: 너무 깁니다 (${MAX_STR}자 이하)`)
  return v
}

function id(v: unknown, path: string): string {
  const s = str(v, path)
  if (s.length === 0) throw new Bad(`${path}: 비어 있습니다`)
  return s
}

/** 유한한 숫자. lo/hi 포함 범위 */
function num(v: unknown, path: string, lo = -Infinity, hi = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Bad(`${path}: 숫자여야 합니다`)
  if (v < lo || v > hi) throw new Bad(`${path}: ${lo} ~ ${hi} 범위여야 합니다 (값 ${v})`)
  return v
}

const pos = (v: unknown, path: string, hi = Infinity) => {
  const x = num(v, path, 0, hi)
  if (!(x > 0)) throw new Bad(`${path}: 0 보다 커야 합니다`)
  return x
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') throw new Bad(`${path}: true/false 여야 합니다`)
  return v
}

function oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
  if (typeof v !== 'string' || !(options as readonly string[]).includes(v))
    throw new Bad(`${path}: ${options.join(' / ')} 중 하나여야 합니다`)
  return v as T
}

function vec3(v: unknown, path: string, lo = -100, hi = 100): Vec3 {
  const a = arr(v, path)
  if (a.length !== 3) throw new Bad(`${path}: 숫자 3개여야 합니다`)
  return [num(a[0], `${path}[0]`, lo, hi), num(a[1], `${path}[1]`, lo, hi), num(a[2], `${path}[2]`, lo, hi)]
}

function uv(v: unknown, path: string): [number, number] {
  const a = arr(v, path)
  if (a.length !== 2) throw new Bad(`${path}: 숫자 2개여야 합니다`)
  return [num(a[0], `${path}[0]`, -10, 10), num(a[1], `${path}[1]`, -10, 10)]
}

const FACE_IDS: readonly FaceId[] = ['+x', '-x', '+y', '-y', '+z', '-z']
const AXES = ['x', 'y', 'z'] as const
const ROLES: readonly DriverRole[] = ['woofer', 'midrange', 'tweeter', 'fullrange', 'subwoofer']
const MATERIALS: readonly FillMaterial[] = ['polyester', 'wool', 'fiberglass']

function divider(v: unknown, p: string): Divider {
  const o = obj(v, p)
  return {
    id: id(o.id, `${p}.id`),
    axis: oneOf(o.axis, `${p}.axis`, AXES),
    at: num(o.at, `${p}.at`, 0, 1),
    thickness: pos(o.thickness, `${p}.thickness`, 1),
  }
}

function enclosure(v: unknown, p: string): Enclosure {
  const o = obj(v, p)
  return {
    id: id(o.id, `${p}.id`),
    name: str(o.name, `${p}.name`),
    size: vec3(o.size, `${p}.size`, 0, 10),
    position: vec3(o.position, `${p}.position`),
    yawDeg: num(o.yawDeg, `${p}.yawDeg`, -360, 360),
    wall: pos(o.wall, `${p}.wall`, 1),
    dividers: arr(o.dividers, `${p}.dividers`).map((d, i) => divider(d, `${p}.dividers[${i}]`)),
  }
}

function fill(v: unknown, p: string): BoxFill {
  const o = obj(v, p)
  return {
    material: oneOf(o.material, `${p}.material`, MATERIALS),
    packingDensity: pos(o.packingDensity, `${p}.packingDensity`, 200),
    fraction: num(o.fraction, `${p}.fraction`, 0, 1),
  }
}

function chamber(v: unknown, p: string): Chamber {
  const o = obj(v, p)
  const ch: { -readonly [K in keyof Chamber]: Chamber[K] } = {
    id: id(o.id, `${p}.id`),
    enclosureId: id(o.enclosureId, `${p}.enclosureId`),
    cell: num(o.cell, `${p}.cell`, 0, MAX_ITEMS),
  }
  if (o.fill !== undefined && o.fill !== null) ch.fill = fill(o.fill, `${p}.fill`)
  if (o.QL !== undefined && o.QL !== null) ch.QL = o.QL === 'Infinity' ? Infinity : pos(o.QL, `${p}.QL`)
  if (o.extraVolume !== undefined && o.extraVolume !== null) ch.extraVolume = num(o.extraVolume, `${p}.extraVolume`, -10, 10)
  return ch
}

function side(v: unknown, p: string): Side {
  const o = obj(v, p)
  const kind = oneOf(o.kind, `${p}.kind`, ['chamber', 'outside'] as const)
  return kind === 'outside' ? { kind } : { kind, chamberId: id(o.chamberId, `${p}.chamberId`) }
}

function mount(v: unknown, p: string): Mount {
  const o = obj(v, p)
  const kind = oneOf(o.kind, `${p}.kind`, ['face', 'divider'] as const)
  const enclosureId = id(o.enclosureId, `${p}.enclosureId`)
  const at = uv(o.uv, `${p}.uv`)
  return kind === 'face'
    ? { kind, enclosureId, face: oneOf(o.face, `${p}.face`, FACE_IDS), uv: at }
    : { kind, enclosureId, dividerId: id(o.dividerId, `${p}.dividerId`), uv: at }
}

function crossSection(v: unknown, p: string): PortCrossSection {
  const o = obj(v, p)
  const shape = oneOf(o.shape, `${p}.shape`, ['round', 'rect'] as const)
  const base =
    shape === 'round'
      ? { shape, diameter: pos(o.diameter, `${p}.diameter`, 2) }
      : { shape, width: pos(o.width, `${p}.width`, 2), height: pos(o.height, `${p}.height`, 2) }
  return {
    ...base,
    ...(o.innerEnd !== undefined ? { innerEnd: oneOf(o.innerEnd, `${p}.innerEnd`, ['free', 'flanged'] as const) } : {}),
  }
}

/**
 * 혼 값: 지름·길이 > 0 (지름 3 m, 길이 10 m 이하), 입 ≥ 목, hyperbolicT 0–1, 덮는 각 10–180°.
 * 선택 필드는 있을 때만 넣는다 (왕복해도 같은 모양).
 */
function hornSpec(v: unknown, p: string): HornSpec {
  const o = obj(v, p)
  const s: { -readonly [K in keyof HornSpec]: HornSpec[K] } = {
    profile: oneOf(o.profile, `${p}.profile`, HORN_PROFILES),
    throatDiameter: pos(o.throatDiameter, `${p}.throatDiameter`, 3),
    mouthWidth: pos(o.mouthWidth, `${p}.mouthWidth`, 3),
    mouthHeight: pos(o.mouthHeight, `${p}.mouthHeight`, 3),
    length: pos(o.length, `${p}.length`, 10),
  }
  if (o.sections === undefined && (s.mouthWidth < s.throatDiameter || s.mouthHeight < s.throatDiameter)) throw new Bad(`${p}: 입은 목보다 작을 수 없습니다`)
  if (o.hyperbolicT !== undefined) s.hyperbolicT = num(o.hyperbolicT, `${p}.hyperbolicT`, 0, 1)
  if (o.coverage !== undefined) {
    const a = arr(o.coverage, `${p}.coverage`)
    if (a.length !== 2) throw new Bad(`${p}.coverage: 숫자 2개여야 합니다`)
    const [lo, hi] = COVERAGE_RANGE
    s.coverage = [num(a[0], `${p}.coverage[0]`, lo, hi), num(a[1], `${p}.coverage[1]`, lo, hi)]
  }
  if (o.folded !== undefined) s.folded = bool(o.folded, `${p}.folded`)
  if (o.sections !== undefined) {
    const a = arr(o.sections, `${p}.sections`)
    if (a.length < 1 || a.length > MAX_SECTIONS) throw new Bad(`${p}.sections: 구간 1~${MAX_SECTIONS}개여야 합니다`)
    s.sections = a.map((x, i) => hornSection(x, `${p}.sections[${i}]`))
    // 일관성 (length = Σ, 입 = 마지막 끝, 첫 시작 = 목) 은 맞춰 준다 — 그다음 입 ≥ 목 다시 확인
    const n = normalizeSections(s)
    if (n.mouthWidth < n.throatDiameter || n.mouthHeight < n.throatDiameter)
      throw new Bad(`${p}: 마지막 구간 끝 (입) 은 목보다 작을 수 없습니다`)
    if (n.length > 10) throw new Bad(`${p}: 구간 길이 합은 10 m 이하여야 합니다`)
    return n
  }
  return s
}

/** 혼 구간 하나 */
function hornSection(v: unknown, p: string): HornSection {
  const o = obj(v, p)
  const s: { -readonly [K in keyof HornSection]: HornSection[K] } = {
    profile: oneOf(o.profile, `${p}.profile`, SECTION_PROFILES),
    length: pos(o.length, `${p}.length`, 10),
    endWidth: pos(o.endWidth, `${p}.endWidth`, 3),
    endHeight: pos(o.endHeight, `${p}.endHeight`, 3),
  }
  if (o.startWidth !== undefined) s.startWidth = pos(o.startWidth, `${p}.startWidth`, 3)
  if (o.startHeight !== undefined) s.startHeight = pos(o.startHeight, `${p}.startHeight`, 3)
  if (o.hyperbolicT !== undefined) s.hyperbolicT = num(o.hyperbolicT, `${p}.hyperbolicT`, 0, 1)
  return s
}

/** 드라이버 앞 혼: 0 ≤ protrusion ≤ length */
function driverHorn(v: unknown, p: string): DriverHorn {
  const o = obj(v, p)
  const spec = hornSpec(o.spec, `${p}.spec`)
  const protrusion = num(o.protrusion, `${p}.protrusion`, 0, spec.length)
  return { spec, protrusion }
}

/** 압축 드라이버 앞부분 */
function compression(v: unknown, p: string): CompressionSection {
  const o = obj(v, p)
  return {
    exitDiameter: pos(o.exitDiameter, `${p}.exitDiameter`, 1),
    chamberVolume: pos(o.chamberVolume, `${p}.chamberVolume`, 0.01),
    phasePlugLength: pos(o.phasePlugLength, `${p}.phasePlugLength`, 1),
  }
}

function connector(v: unknown, p: string): Connector {
  const o = obj(v, p)
  const base = {
    id: id(o.id, `${p}.id`),
    name: str(o.name, `${p}.name`),
    mount: mount(o.mount, `${p}.mount`),
    sideA: side(o.sideA, `${p}.sideA`),
    sideB: side(o.sideB, `${p}.sideB`),
  }
  const kind = oneOf(o.kind, `${p}.kind`, ['driver', 'port', 'pr', 'horn'] as const)
  if (kind === 'driver') {
    const t = obj(o.terminals, `${p}.terminals`)
    const pair = (v: unknown, q: string) => {
      const x = obj(v, q)
      return { plus: id(x.plus, `${q}.plus`), minus: id(x.minus, `${q}.minus`) }
    }
    return {
      ...base,
      kind,
      modelId: id(o.modelId, `${p}.modelId`),
      reversed: bool(o.reversed, `${p}.reversed`),
      terminals: { plus: id(t.plus, `${p}.terminals.plus`), minus: id(t.minus, `${p}.terminals.minus`) },
      ...(o.hfTerminals !== undefined ? { hfTerminals: pair(o.hfTerminals, `${p}.hfTerminals`) } : {}),
      ...(o.horn !== undefined ? { horn: driverHorn(o.horn, `${p}.horn`) } : {}),
    }
  }
  if (kind === 'port')
    return { ...base, kind, crossSection: crossSection(o.crossSection, `${p}.crossSection`), length: pos(o.length, `${p}.length`, 5) }
  if (kind === 'horn') return { ...base, kind, spec: hornSpec(o.spec, `${p}.spec`) }
  return {
    ...base,
    kind,
    Sd: pos(o.Sd, `${p}.Sd`, 2),
    Mmd: pos(o.Mmd, `${p}.Mmd`, 100),
    Cms: pos(o.Cms, `${p}.Cms`, 1),
    Qms: pos(o.Qms, `${p}.Qms`, 1e4),
    addedMass: num(o.addedMass, `${p}.addedMass`, 0, 100),
    Xmax: pos(o.Xmax, `${p}.Xmax`, 1),
    frameDiameter: pos(o.frameDiameter, `${p}.frameDiameter`, 3),
  }
}

function part(v: unknown, p: string): CrossoverPart {
  const o = obj(v, p)
  const base = { id: id(o.id, `${p}.id`), a: id(o.a, `${p}.a`), b: id(o.b, `${p}.b`) }
  const kind = oneOf(o.kind, `${p}.kind`, ['R', 'L', 'C'] as const)
  if (kind === 'R') return { ...base, kind, ohms: pos(o.ohms, `${p}.ohms`) }
  if (kind === 'L') return { ...base, kind, henries: pos(o.henries, `${p}.henries`), dcr: num(o.dcr, `${p}.dcr`, 0) }
  return { ...base, kind, farads: pos(o.farads, `${p}.farads`), esr: num(o.esr, `${p}.esr`, 0) }
}

const DIAPHRAGMS = ['cone', 'dome', 'ribbon'] as const
/** 진동판 재질 id (sim/materials.ts 표의 키) */
const DIAPHRAGM_MATERIAL_IDS = Object.keys(DIAPHRAGM_MATERIALS) as DiaphragmMaterialId[]

/** 진동판 재질·두께. 두께 상한 1 cm (실제 진동판은 수십 µm ~ 1 mm) */
function diaphragmSpec(v: unknown, p: string): DiaphragmSpec {
  const o = obj(v, p)
  return {
    material: oneOf(o.material, `${p}.material`, DIAPHRAGM_MATERIAL_IDS),
    thickness: pos(o.thickness, `${p}.thickness`, 0.01),
  }
}

/** 큰 신호 다항식 최대 항 수 (u⁰ … u⁸) */
const NL_MAX_TERMS = 9

/** 정규화 다항식 계수 [c₀, c₁, …]: c₀ = 1 (작은 신호 값으로 정규화 — types.ts NonlinearSpec), 유한, 항 수 1–9 */
function nlPoly(v: unknown, p: string): readonly number[] {
  const a = arr(v, p)
  if (a.length < 1 || a.length > NL_MAX_TERMS) throw new Bad(`${p}: 계수는 1~${NL_MAX_TERMS}개여야 합니다`)
  const c = a.map((x, i) => num(x, `${p}[${i}]`, -1e3, 1e3))
  if (c[0] !== 1) throw new Bad(`${p}[0]: 첫 계수는 1 이어야 합니다 (작은 신호 값으로 정규화)`)
  return c
}

/** 큰 신호 파라미터 (types.ts NonlinearSpec). 비운 항목은 기본 곡선 (sim/nonlinear) */
function nonlinearSpec(v: unknown, p: string): NonlinearSpec {
  const o = obj(v, p)
  const t = o.thermal !== undefined ? obj(o.thermal, `${p}.thermal`) : null
  return {
    ...(o.bl !== undefined ? { bl: nlPoly(o.bl, `${p}.bl`) } : {}),
    ...(o.kms !== undefined ? { kms: nlPoly(o.kms, `${p}.kms`) } : {}),
    ...(o.le !== undefined ? { le: nlPoly(o.le, `${p}.le`) } : {}),
    ...(o.xmech !== undefined ? { xmech: pos(o.xmech, `${p}.xmech`, 0.2) } : {}),
    ...(o.powerRating !== undefined ? { powerRating: pos(o.powerRating, `${p}.powerRating`, 1e5) } : {}),
    ...(t
      ? {
          thermal: {
            rthVc: pos(t.rthVc, `${p}.thermal.rthVc`, 1e3),
            cthVc: pos(t.cthVc, `${p}.thermal.cthVc`, 1e5),
            rthMag: pos(t.rthMag, `${p}.thermal.rthMag`, 1e3),
            cthMag: pos(t.cthMag, `${p}.thermal.cthMag`, 1e6),
          },
        }
      : {}),
    // 주위보다 높고 구리 녹는점 (절대 상한) 이하
    ...(o.coilFailC !== undefined ? { coilFailC: num(o.coilFailC, `${p}.coilFailC`, AMBIENT_C + 1, COPPER_MELT_C) } : {}),
  }
}

function tsParams(v: unknown, p: string): DriverModel['ts'] {
  const ts = obj(v, p)
  return {
    Re: pos(ts.Re, `${p}.Re`),
    Le: num(ts.Le, `${p}.Le`, 0),
    Fs: pos(ts.Fs, `${p}.Fs`),
    Qms: pos(ts.Qms, `${p}.Qms`),
    Qes: pos(ts.Qes, `${p}.Qes`),
    Vas: pos(ts.Vas, `${p}.Vas`),
    Sd: pos(ts.Sd, `${p}.Sd`),
    Xmax: pos(ts.Xmax, `${p}.Xmax`),
  }
}

function coaxial(v: unknown, p: string): CoaxialSection {
  const o = obj(v, p)
  return {
    name: str(o.name, `${p}.name`),
    role: oneOf(o.role, `${p}.role`, ROLES),
    ts: tsParams(o.ts, `${p}.ts`),
    diaphragm: oneOf(o.diaphragm, `${p}.diaphragm`, DIAPHRAGMS),
    acousticCenterDepth: num(o.acousticCenterDepth, `${p}.acousticCenterDepth`, 0, 1),
    ...(o.material !== undefined ? { material: diaphragmSpec(o.material, `${p}.material`) } : {}),
    ...(o.nonlinear !== undefined ? { nonlinear: nonlinearSpec(o.nonlinear, `${p}.nonlinear`) } : {}),
  }
}

/**
 * 리본·AMT 직사각형 개구 [m]: 양수, 진동판이 리본, 프레임 원 안 (대각선 √(w² + h²) ≤ 프레임 지름).
 * 앞판은 프레임 원에 내접하는 사각형으로 그린다 (viewport/ribbonBody) — 개구가 그 안에 들어가야 함.
 */
function ribbonAperture(v: unknown, p: string, diaphragm: DriverModel['geometry']['diaphragm'], frame: number) {
  const o = obj(v, p)
  const width = pos(o.width, `${p}.width`, 1)
  const height = pos(o.height, `${p}.height`, 1)
  if (diaphragm !== 'ribbon') throw new Bad(`${p}: 진동판이 리본 (diaphragm = 'ribbon') 일 때만 씁니다`)
  if (Math.hypot(width, height) > frame) throw new Bad(`${p}: 개구 대각선이 프레임 지름보다 큽니다`)
  return { width, height }
}

/**
 * 서라운드 마디 (types.ts SurroundSim): 질량·면적·강성 양수, 손실 0–5, 면적 < Sd (진동판 링이 나머지를 가짐).
 * 질량 ≤ 1 kg, 강성 ≤ 1e9 N/m 는 자릿수 상한 (큰 서브 서라운드 수십 g, 트위터 굽힘 강성 수 MN/m).
 */
function surroundSim(v: unknown, p: string, ts: unknown): NonNullable<DriverModel['surround']> {
  const o = obj(v, p)
  const area = pos(o.area, `${p}.area`, 1)
  const Sd = obj(ts, `${p}(ts)`).Sd
  if (typeof Sd === 'number' && !(area < Sd)) throw new Bad(`${p}.area: Sd (${Sd}) 보다 작아야 합니다`)
  return {
    mass: pos(o.mass, `${p}.mass`, 1),
    area,
    stiffness: pos(o.stiffness, `${p}.stiffness`, 1e9),
    loss: num(o.loss, `${p}.loss`, 0, 5),
  }
}

/** 버려도 되는 문제 (설계만 버리고 모델은 유지 등) 를 모으는 곳 — parseScene 이 연다 */
let warnSink: string[] | null = null

/** 모델 안 유닛 설계 (검증은 design/designPersist): 버전이 다르면 설계만 버리고 경고, 다른 문제는 실패 */
function modelDesign(v: unknown, p: string): { design: DriverDesign } | Record<string, never> {
  const r = parseDriverDesign(v, p)
  if (r.ok) return { design: r.design }
  if (!r.versionMismatch) throw new Bad(r.error)
  warnSink?.push(`${r.error}. 설계 정보만 버렸고 유닛 값은 그대로입니다`)
  return {}
}

function driverModel(v: unknown, p: string): DriverModel {
  const o = obj(v, p)
  const g = obj(o.geometry, `${p}.geometry`)
  const frameDiameter = pos(g.frameDiameter, `${p}.geometry.frameDiameter`, 3)
  const diaphragm = oneOf(g.diaphragm, `${p}.geometry.diaphragm`, DIAPHRAGMS)
  return {
    id: id(o.id, `${p}.id`),
    name: str(o.name, `${p}.name`),
    role: oneOf(o.role, `${p}.role`, ROLES),
    ts: tsParams(o.ts, `${p}.ts`),
    ...(o.sealedRear !== undefined ? { sealedRear: bool(o.sealedRear, `${p}.sealedRear`) } : {}),
    ...(o.coaxial !== undefined ? { coaxial: coaxial(o.coaxial, `${p}.coaxial`) } : {}),
    ...(o.material !== undefined ? { material: diaphragmSpec(o.material, `${p}.material`) } : {}),
    ...(o.surround !== undefined ? { surround: surroundSim(o.surround, `${p}.surround`, o.ts) } : {}),
    ...(o.compression !== undefined ? { compression: compression(o.compression, `${p}.compression`) } : {}),
    ...(o.nonlinear !== undefined ? { nonlinear: nonlinearSpec(o.nonlinear, `${p}.nonlinear`) } : {}),
    geometry: {
      frameDiameter,
      cutoutDiameter: pos(g.cutoutDiameter, `${p}.geometry.cutoutDiameter`, 3),
      depth: pos(g.depth, `${p}.geometry.depth`, 3),
      displacement: num(g.displacement, `${p}.geometry.displacement`, 0, 1),
      acousticCenterDepth: num(g.acousticCenterDepth, `${p}.geometry.acousticCenterDepth`, 0, 1),
      diaphragm,
      ...(g.ribbon !== undefined ? { ribbon: ribbonAperture(g.ribbon, `${p}.geometry.ribbon`, diaphragm, frameDiameter) } : {}),
    },
    ...(o.design !== undefined ? modelDesign(o.design, `${p}.design`) : {}),
  }
}

function dspBlock(v: unknown, p: string): DspBlock {
  const o = obj(v, p)
  const kind = oneOf(o.kind, `${p}.kind`, ['highpass', 'lowpass', 'peak', 'lowshelf', 'highshelf', 'allpass', 'linkwitz'] as const)
  const freq = pos(o.freq, `${p}.freq`, 1e5)
  if (kind === 'highpass' || kind === 'lowpass') {
    const order = num(o.order, `${p}.order`, 1, 8)
    if (!Number.isInteger(order)) throw new Bad(`${p}.order: 정수여야 합니다`)
    return { kind, alignment: oneOf(o.alignment, `${p}.alignment`, ['butterworth', 'linkwitz-riley', 'bessel'] as const), order, freq }
  }
  const q = pos(o.q, `${p}.q`, 100)
  if (kind === 'allpass') return { kind, freq, q }
  if (kind === 'linkwitz') return { kind, freq, q, targetFreq: pos(o.targetFreq, `${p}.targetFreq`, 1e5), targetQ: pos(o.targetQ, `${p}.targetQ`, 100) }
  return { kind, freq, gainDb: num(o.gainDb, `${p}.gainDb`, -60, 60), q }
}

function channel(v: unknown, p: string): AmpChannel {
  const o = obj(v, p)
  return {
    id: id(o.id, `${p}.id`),
    name: str(o.name, `${p}.name`),
    node: id(o.node, `${p}.node`),
    dsp: arr(o.dsp, `${p}.dsp`).map((x, i) => dspBlock(x, `${p}.dsp[${i}]`)),
    gainDb: num(o.gainDb, `${p}.gainDb`, -100, 60),
    delay: num(o.delay, `${p}.delay`, 0, 1),
    invert: bool(o.invert, `${p}.invert`),
  }
}

function cable(v: unknown, p: string): CableSpec | null {
  if (v === null) return null
  const o = obj(v, p)
  const st = obj(o.stranding, `${p}.stranding`)
  const kind = oneOf(st.kind, `${p}.stranding.kind`, ['solid', 'stranded', 'litz'] as const)
  const stranding: Stranding =
    kind === 'solid' ? { kind } : { kind, strands: num(st.strands, `${p}.stranding.strands`, 1, 1e5) }
  const spec: { -readonly [K in keyof CableSpec]: CableSpec[K] } = {
    material: oneOf(o.material, `${p}.material`, ['copper', 'ofc', 'silver', 'gold', 'aluminum'] as const),
    length: pos(o.length, `${p}.length`, 1000),
    area: pos(o.area, `${p}.area`, 1e-3),
    spacing: pos(o.spacing, `${p}.spacing`, 1),
    stranding,
  }
  if (o.purity !== undefined) spec.purity = oneOf(o.purity, `${p}.purity`, ['4N', '5N', '6N', '7N'] as const)
  if (o.cryoTreated !== undefined) spec.cryoTreated = bool(o.cryoTreated, `${p}.cryoTreated`)
  if (o.dielectricConstant !== undefined) spec.dielectricConstant = num(o.dielectricConstant, `${p}.dielectricConstant`, 1, 20)
  if (o.tempC !== undefined) spec.tempC = num(o.tempC, `${p}.tempC`, -273, 500)
  return spec
}

/** 가구 목록: item 은 흡음표의 id, 개수 0–50 정수, 같은 item 은 한 번만 */
function furniture(v: unknown, p: string): RoomFurniture[] {
  const seen = new Set<string>()
  return arr(v, p).map((x, i) => {
    const q = `${p}[${i}]`
    const o = obj(x, q)
    const item = oneOf(o.item, `${q}.item`, FURNITURE_IDS)
    if (seen.has(item)) throw new Bad(`${q}.item: "${item}" 가 두 번 나옵니다`)
    seen.add(item)
    const count = num(o.count, `${q}.count`, 0, FURNITURE_MAX_COUNT)
    if (!Number.isInteger(count)) throw new Bad(`${q}.count: 정수여야 합니다`)
    return { item, count }
  })
}

/** 방: 안쪽 치수 1.5–30 m (ops.ROOM_SIZE_RANGE), 원점 ±100 m, 면 6개 재질은 흡음률 표의 id, 가구는 없어도 됨 (이전 파일) */
function room(v: unknown, p: string): RoomSpec {
  const o = obj(v, p)
  const s = obj(o.surfaces, `${p}.surfaces`)
  const m = (f: FaceId) => oneOf(s[f], `${p}.surfaces.${f}`, ROOM_MATERIAL_IDS)
  return {
    size: vec3(o.size, `${p}.size`, ROOM_SIZE_RANGE[0], ROOM_SIZE_RANGE[1]),
    origin: vec3(o.origin, `${p}.origin`, -ROOM_ORIGIN_LIMIT, ROOM_ORIGIN_LIMIT),
    surfaces: { '-x': m('-x'), '+x': m('+x'), '-y': m('-y'), '+y': m('+y'), '-z': m('-z'), '+z': m('+z') },
    ...(o.furniture !== undefined ? { furniture: furniture(o.furniture, `${p}.furniture`) } : {}),
  }
}

/** 모양 검사 + 다시 만들기. 실패하면 첫 문제를 던진다 */
function sceneShape(v: unknown): SpeakerScene {
  const o = obj(v, '장면')
  if (o.version !== 1) throw new Bad('version: 1 이어야 합니다')
  const net = obj(o.network, 'network')
  const drive = obj(o.drive, 'drive')
  const amp = obj(drive.amplifier, 'drive.amplifier')
  const listening = obj(o.listening, 'listening')
  return {
    version: 1,
    name: str(o.name, 'name'),
    enclosures: arr(o.enclosures, 'enclosures').map((x, i) => enclosure(x, `enclosures[${i}]`)),
    chambers: arr(o.chambers, 'chambers').map((x, i) => chamber(x, `chambers[${i}]`)),
    connectors: arr(o.connectors, 'connectors').map((x, i) => connector(x, `connectors[${i}]`)),
    network: {
      ampNode: id(net.ampNode, 'network.ampNode'),
      parts: arr(net.parts, 'network.parts').map((x, i) => part(x, `network.parts[${i}]`)),
      ...(net.channels !== undefined
        ? { channels: arr(net.channels, 'network.channels').map((x, i) => channel(x, `network.channels[${i}]`)) }
        : {}),
    },
    drive: {
      voltage: num(drive.voltage, 'drive.voltage', 0, 1000),
      amplifier: { dampingFactor: pos(amp.dampingFactor, 'drive.amplifier.dampingFactor') },
      cable: cable(drive.cable ?? null, 'drive.cable'),
    },
    listening: { position: vec3(listening.position, 'listening.position') },
    driverModels: arr(o.driverModels, 'driverModels').map((x, i) => driverModel(x, `driverModels[${i}]`)),
    ...(o.room !== undefined && o.room !== null ? { room: room(o.room, 'room') } : {}),
    ...(o.grilles !== undefined && o.grilles !== null
      ? { grilles: arr(o.grilles, 'grilles').map((x, i) => grille(x, `grilles[${i}]`)) }
      : {}),
  }
}

// ---------------------------------------------------------------------------
// 그릴 (없으면 이전 파일 — 맨 배플). 형상 (면 밖·꼬임) 은 problems / grilleIssues 가 따로 본다
// ---------------------------------------------------------------------------

/** 다각형 점 상한 (editor/grille/ops.MAX_POLYGON_POINTS 와 같음) */
const MAX_GRILLE_POINTS = 200

function grilleShape(v: unknown, p: string): GrilleShape {
  const o = obj(v, p)
  const kind = oneOf(o.kind, `${p}.kind`, ['rect', 'ellipse', 'polygon'] as const)
  if (kind === 'rect')
    return {
      kind,
      width: pos(o.width, `${p}.width`, 10),
      height: pos(o.height, `${p}.height`, 10),
      cornerRadius: num(o.cornerRadius, `${p}.cornerRadius`, 0, 5),
    }
  if (kind === 'ellipse') return { kind, width: pos(o.width, `${p}.width`, 10), height: pos(o.height, `${p}.height`, 10) }
  const pts = arr(o.points, `${p}.points`)
  if (pts.length < 3 || pts.length > MAX_GRILLE_POINTS) throw new Bad(`${p}.points: 점 3~${MAX_GRILLE_POINTS}개여야 합니다`)
  return { kind, points: pts.map((q, i) => uv(q, `${p}.points[${i}]`)) }
}

function grilleMaterial(v: unknown, p: string): GrilleMaterialSpec {
  const o = obj(v, p)
  const spec: { -readonly [K in keyof GrilleMaterialSpec]: GrilleMaterialSpec[K] } = {
    material: oneOf(o.material, `${p}.material`, GRILLE_MATERIAL_IDS),
  }
  if (o.thickness !== undefined) spec.thickness = pos(o.thickness, `${p}.thickness`, 1)
  if (o.openArea !== undefined) spec.openArea = pos(o.openArea, `${p}.openArea`, 1)
  if (o.holeSize !== undefined) spec.holeSize = pos(o.holeSize, `${p}.holeSize`, 1)
  return spec
}

function grille(v: unknown, p: string): Grille {
  const o = obj(v, p)
  return {
    id: id(o.id, `${p}.id`),
    name: str(o.name, `${p}.name`),
    enclosureId: id(o.enclosureId, `${p}.enclosureId`),
    face: oneOf(o.face, `${p}.face`, FACE_IDS),
    center: uv(o.center, `${p}.center`),
    shape: grilleShape(o.shape, `${p}.shape`),
    material: grilleMaterial(o.material, `${p}.material`),
    standoff: num(o.standoff, `${p}.standoff`, 0, 1),
    frameWidth: num(o.frameWidth, `${p}.frameWidth`, 0, 1),
    frameEdgeRadius: num(o.frameEdgeRadius, `${p}.frameEdgeRadius`, 0, 1),
    attached: bool(o.attached, `${p}.attached`),
  }
}

/**
 * 알 수 없는 값을 장면으로. 모양 → 참조 → (strict 이면) 형상 순서로 검사.
 * strict=false (자동 저장 복구) 는 형상 문제를 허용한다 — 작업 중인 장면도 되살릴 수 있게.
 */
export function parseScene(v: unknown, strict = true): ParseResult {
  let scene: SpeakerScene
  const warnings: string[] = []
  warnSink = warnings
  try {
    scene = sceneShape(v)
  } catch (e) {
    if (e instanceof Bad) return { ok: false, errors: [`모양이 맞지 않습니다 — ${e.message}`] }
    throw e
  } finally {
    warnSink = null
  }
  const ok = (s: SpeakerScene): ParseResult => (warnings.length > 0 ? { ok: true, scene: s, warnings } : { ok: true, scene: s })
  const refs = validateSceneRefs(scene)
  if (refs.length > 0) return { ok: false, errors: refs.map((m) => `참조 문제 — ${m}`) }
  if (!strict) return ok(scene)
  let geo: string[]
  try {
    geo = [...geometryIssues(scene), ...(scene.grilles ?? []).flatMap((g) => grilleIssues(scene, g)), ...hornProblems(scene)]
  } catch (e) {
    geo = [(e as Error).message]
  }
  if (geo.length > 0) return { ok: false, errors: geo.map((m) => `형상 문제 — ${m}`) }
  return ok(scene)
}

/** JSON 문자열을 장면으로 */
export function importSceneJson(text: string, strict = true): ParseResult {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, errors: [`파일이 너무 큽니다 (${MAX_IMPORT_BYTES / 1e6} MB 이하)`] }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch (e) {
    return { ok: false, errors: [`JSON 형식이 아닙니다 — ${(e as Error).message}`] }
  }
  return parseScene(v, strict)
}

// ---------------------------------------------------------------------------
// 자동 저장 (localStorage)
// ---------------------------------------------------------------------------

export const AUTOSAVE_KEY = 'speaker-sim:editor:scene:v1'

/** 저장소 최소 인터페이스 (테스트에서 가짜로 바꿀 수 있게) */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function saveAutosave(store: KeyValueStore, scene: SpeakerScene): boolean {
  try {
    store.setItem(AUTOSAVE_KEY, exportScene(scene))
    return true
  } catch {
    return false // 용량 초과·사생활 모드
  }
}

/** 저장된 장면 (없거나 깨졌으면 null) */
export function loadAutosave(store: KeyValueStore): SpeakerScene | null {
  let text: string | null
  try {
    text = store.getItem(AUTOSAVE_KEY)
  } catch {
    return null
  }
  if (!text) return null
  const r = importSceneJson(text, false)
  return r.ok ? r.scene : null
}
