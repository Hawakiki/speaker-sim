/**
 * 편집 연산 — 모두 순수 함수 `(scene, args) => scene`.
 *   - 바뀌지 않은 객체는 그대로 재사용 (React.memo 가 건너뛸 수 있게)
 *   - 칸막이가 바뀌면 칸 → 챔버를 다시 짝짓고, 연결체 A/B면은 기하(geometry.ts)에서 다시 정한다
 *   - 잘못된 요청 (없는 id, 칸막이 축 섞기 등) 은 한국어 메시지의 Error 를 던진다 → UI 가 보여 준다
 * 단위 SI (m, °).
 */
import { DRIVER_LIBRARY } from '../scene/examples'
import {
  add,
  cellBounds,
  dividerFrame,
  dot,
  faceFrame,
  footprint,
  footprintHalfSpan,
  footprintsOverlap,
  innerSize,
  localToWorld,
  mountFrame,
  mountPose,
  rotateYaw,
  scale,
  worldToLocal,
  type Box3,
  type Footprint,
  type Frame,
} from '../scene/geometry'
import type {
  Chamber,
  Connector,
  CrossoverPart,
  Divider,
  DriverConnector,
  DriverHorn,
  DriverRole,
  Enclosure,
  FaceId,
  HornSpec,
  Mount,
  RoomSpec,
  RoomSurfaceMaterialId,
  Side,
  SpeakerScene,
  Vec3,
} from '../scene/types'
import type { BoxFill } from '../sim/boxFill'
import type { CableSpec } from '../sim/cable'
import type { PortCrossSection } from '../sim/systems/vented'
import { hornSpecIssues } from './horn/section'
import { normalizeSections } from './horn/sections'
import type { ConnectorTemplate, MountTarget } from './model'

type UV = readonly [number, number]
type Axis = 0 | 1 | 2
const AXIS_NAME = ['x', 'y', 'z'] as const

/** 내부 칸 최소 두께 [m] */
export const MIN_CELL = 0.01
/** 바깥 치수 최대 [m] */
export const MAX_SIZE = 3
/** 벽 두께 범위 [m] */
export const WALL_RANGE = [0.003, 0.05] as const

// ---------------------------------------------------------------------------
// id · 작은 유틸
// ---------------------------------------------------------------------------

/** 장면 안 모든 id (상자·칸막이·챔버·연결체·그릴·크로스오버 소자·앰프 채널) */
export function allIds(scene: SpeakerScene): Set<string> {
  const ids = new Set<string>()
  for (const e of scene.enclosures) {
    ids.add(e.id)
    for (const d of e.dividers) ids.add(d.id)
  }
  for (const c of scene.chambers) ids.add(c.id)
  for (const c of scene.connectors) ids.add(c.id)
  for (const g of scene.grilles ?? []) ids.add(g.id)
  for (const p of scene.network.parts) ids.add(p.id)
  for (const ch of scene.network.channels ?? []) ids.add(ch.id)
  return ids
}

/** base 가 비어 있으면 base, 아니면 base-2, base-3… */
export function uniqueId(scene: SpeakerScene | Set<string>, base: string): string {
  const ids = scene instanceof Set ? scene : allIds(scene)
  if (!ids.has(base)) return base
  for (let k = 2; ; k++) if (!ids.has(`${base}-${k}`)) return `${base}-${k}`
}

/** 격자 스냅 (step ≤ 0 이면 그대로) */
export function snap(x: number, step: number): number {
  if (!(step > 0)) return x
  const r = Math.round(x / step) * step
  // 부동소수 꼬리 제거 (0.1 + 0.2 같은)
  return Number(r.toFixed(9))
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

function findEnclosure(scene: SpeakerScene, id: string): Enclosure {
  const e = scene.enclosures.find((x) => x.id === id)
  if (!e) throw new Error(`상자 ${id} 가 없습니다`)
  return e
}

function findConnector(scene: SpeakerScene, id: string): Connector {
  const c = scene.connectors.find((x) => x.id === id)
  if (!c) throw new Error(`연결체 ${id} 가 없습니다`)
  return c
}

function replaceEnclosure(scene: SpeakerScene, e: Enclosure): SpeakerScene {
  return { ...scene, enclosures: scene.enclosures.map((x) => (x.id === e.id ? e : x)) }
}

function replaceConnector(scene: SpeakerScene, c: Connector): SpeakerScene {
  return { ...scene, connectors: scene.connectors.map((x) => (x.id === c.id ? c : x)) }
}

const sameSide = (a: Side, b: Side) =>
  a.kind === b.kind && (a.kind === 'outside' || (b.kind === 'chamber' && a.chamberId === b.chamberId))

const sameMount = (a: Mount, b: Mount) =>
  a.kind === b.kind &&
  a.enclosureId === b.enclosureId &&
  a.uv[0] === b.uv[0] &&
  a.uv[1] === b.uv[1] &&
  (a.kind === 'face' ? b.kind === 'face' && a.face === b.face : b.kind === 'divider' && a.dividerId === b.dividerId)

/** 배치 → 자리 (uv 제외) */
export function targetOf(m: Mount): MountTarget {
  return m.kind === 'face'
    ? { kind: 'face', enclosureId: m.enclosureId, face: m.face }
    : { kind: 'divider', enclosureId: m.enclosureId, dividerId: m.dividerId }
}

/** 자리 + uv → 배치 */
export function mountAt(t: MountTarget, uv: UV): Mount {
  return t.kind === 'face'
    ? { kind: 'face', enclosureId: t.enclosureId, face: t.face, uv: [uv[0], uv[1]] }
    : { kind: 'divider', enclosureId: t.enclosureId, dividerId: t.dividerId, uv: [uv[0], uv[1]] }
}

const targetKey = (t: MountTarget) => (t.kind === 'face' ? `${t.enclosureId}:${t.face}` : `${t.enclosureId}:${t.dividerId}`)

/** 자리의 평면 좌표계 (월드) */
export function targetFrame(scene: SpeakerScene, t: MountTarget): Frame {
  const e = findEnclosure(scene, t.enclosureId)
  if (t.kind === 'face') return faceFrame(e, t.face)
  if (!e.dividers.some((d) => d.id === t.dividerId)) throw new Error(`칸막이 ${t.dividerId} 가 없습니다`)
  return dividerFrame(e, t.dividerId)
}

/** 축 중심값 정렬된 칸막이 (안정 정렬: at 같으면 원래 순서) */
function sortedDividers(e: Enclosure): Divider[] {
  return [...e.dividers].sort((a, b) => a.at - b.at)
}

function axisOf(e: Enclosure): Axis | null {
  if (e.dividers.length === 0) return null
  return AXIS_NAME.indexOf(e.dividers[0].axis) as Axis
}

// ---------------------------------------------------------------------------
// 칸 · 챔버 · 양면
// ---------------------------------------------------------------------------

/**
 * 로컬 점의 칸 번호 — 칸막이 "중심면" 기준이라 판 안의 점도 가까운 쪽 칸이 된다.
 * (geometry.cellAtLocal 은 판 안이면 −1 → 형상 검사가 따로 잡아낸다)
 */
export function cellOfPoint(e: Enclosure, p: Vec3): number {
  const axis = axisOf(e)
  if (axis === null) return 0
  const L = innerSize(e)[axis]
  return sortedDividers(e).filter((d) => -L / 2 + d.at * L < p[axis]).length
}

/** 칸막이 중심면으로 자른 칸 상자 (로컬). 판 두께는 무시 — 챔버 짝짓기용 */
function roughCellBox(e: Enclosure, cell: number): Box3 {
  const inner = innerSize(e)
  const min: [number, number, number] = [-inner[0] / 2, -inner[1] / 2, -inner[2] / 2]
  const max: [number, number, number] = [inner[0] / 2, inner[1] / 2, inner[2] / 2]
  const axis = axisOf(e)
  if (axis !== null) {
    const coords = sortedDividers(e).map((d) => -inner[axis] / 2 + d.at * inner[axis])
    if (cell > 0) min[axis] = coords[cell - 1]
    if (cell < coords.length) max[axis] = coords[cell]
  }
  return { min, max }
}

function overlapVolume(a: Box3, b: Box3): number {
  let v = 1
  for (let i = 0; i < 3; i++) v *= Math.max(0, Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]))
  return v
}

function chamberIdOfCell(scene: SpeakerScene, enclosureId: string, cell: number): string | undefined {
  return scene.chambers.find((c) => c.enclosureId === enclosureId && c.cell === cell)?.id
}

/** 배치에서 A면/B면이 닿는 곳을 기하로 결정 (face: A = 바깥, B = 면 바로 안쪽 칸 / 칸막이: A = + 축 칸) */
export function resolveSides(scene: SpeakerScene, mount: Mount): { sideA: Side; sideB: Side } {
  const e = findEnclosure(scene, mount.enclosureId)
  const chamberSide = (cell: number): Side => {
    const id =
      chamberIdOfCell(scene, e.id, cell) ?? scene.chambers.find((c) => c.enclosureId === e.id)?.id ?? undefined
    if (!id) throw new Error(`${e.id}: 챔버가 하나도 없습니다`)
    return { kind: 'chamber', chamberId: id }
  }
  if (mount.kind === 'face') {
    const f = faceFrame(e, mount.face)
    const p = add(add(f.center, add(scale(f.u, mount.uv[0]), scale(f.v, mount.uv[1]))), scale(f.normal, -(e.wall + 1e-6)))
    return { sideA: { kind: 'outside' }, sideB: chamberSide(cellOfPoint(e, worldToLocal(e, p))) }
  }
  const k = sortedDividers(e).findIndex((d) => d.id === mount.dividerId)
  if (k < 0) throw new Error(`칸막이 ${mount.dividerId} 가 없습니다`)
  return { sideA: chamberSide(k + 1), sideB: chamberSide(k) }
}

/** 상자에 붙은 연결체들의 A/B면을 기하에 맞게 다시 정한다 */
export function syncSides(scene: SpeakerScene, enclosureId: string): SpeakerScene {
  let changed = false
  const connectors = scene.connectors.map((c) => {
    if (c.mount.enclosureId !== enclosureId) return c
    const s = resolveSides(scene, c.mount)
    if (sameSide(s.sideA, c.sideA) && sameSide(s.sideB, c.sideB)) return c
    changed = true
    return { ...c, sideA: s.sideA, sideB: s.sideB }
  })
  return changed ? { ...scene, connectors } : scene
}

/**
 * 칸막이가 바뀐 뒤 칸 ↔ 챔버 다시 짝짓기.
 *   예전 칸과 새 칸의 겹친 부피가 큰 순서로 챔버를 넘겨준다 (흡음재 등 설정 유지).
 *   - 나뉜 칸: 큰 쪽이 예전 챔버, 나머지는 새 챔버
 *   - 합쳐진 칸: 겹침이 큰 챔버 하나만 남고 나머지는 지움
 * 그다음 연결체 양면을 다시 정한다.
 */
export function rebuildChambers(before: SpeakerScene, after: SpeakerScene, enclosureId: string): SpeakerScene {
  const oldE = before.enclosures.find((e) => e.id === enclosureId)
  const newE = findEnclosure(after, enclosureId)
  const oldChambers = before.chambers.filter((c) => c.enclosureId === enclosureId)
  const nCells = newE.dividers.length + 1

  const pairs: { ch: Chamber; cell: number; v: number }[] = []
  for (const ch of oldChambers) {
    if (!oldE || ch.cell < 0 || ch.cell > oldE.dividers.length) continue
    const ob = roughCellBox(oldE, ch.cell)
    for (let cell = 0; cell < nCells; cell++) pairs.push({ ch, cell, v: overlapVolume(ob, roughCellBox(newE, cell)) })
  }
  pairs.sort((a, b) => b.v - a.v)

  const byCell = new Map<number, Chamber>()
  const used = new Set<string>()
  for (const p of pairs) {
    if (p.v <= 0 || byCell.has(p.cell) || used.has(p.ch.id)) continue
    byCell.set(p.cell, p.ch.cell === p.cell ? p.ch : { ...p.ch, cell: p.cell })
    used.add(p.ch.id)
  }

  // 남은 칸: 새 챔버 (지워질 챔버 id 는 재사용하지 않음 — 되돌리기·참조 혼동 방지)
  const ids = allIds(after)
  for (const c of before.chambers) ids.add(c.id)
  for (let cell = 0; cell < nCells; cell++) {
    if (byCell.has(cell)) continue
    const id = uniqueId(ids, `${enclosureId}-room`)
    ids.add(id)
    byCell.set(cell, { id, enclosureId, cell })
  }

  const mine = [...byCell.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch)
  const others = after.chambers.filter((c) => c.enclosureId !== enclosureId)
  const unchanged =
    mine.length === oldChambers.length && mine.every((c, i) => c === oldChambers[i]) && after.chambers.length === mine.length + others.length
  const scene = unchanged ? after : { ...after, chambers: [...others, ...mine] }
  return syncSides(scene, enclosureId)
}

// ---------------------------------------------------------------------------
// 배치 clamp · 빈 자리 찾기
// ---------------------------------------------------------------------------

/**
 * 장착면 위 차지 영역 (사각 포트는 사각형). 모델이 없으면 반경 0 원.
 * 드라이버 앞 혼이 있으면 프레임과 혼 입을 함께 덮는 영역 (둥근 입 = 큰 원, 사각 입 = 둘을 덮는 사각형).
 */
export function footprintOf(scene: SpeakerScene, c: Connector): Footprint {
  let fp: Footprint
  try {
    fp = footprint(scene, c)
  } catch {
    fp = { kind: 'circle', r: 0 }
  }
  if (c.kind !== 'driver' || !c.horn) return fp
  const mouth = mouthFootprint(c.horn.spec)
  const [fu, fv] = footprintHalfSpan(fp)
  if (mouth.kind === 'circle' && fp.kind === 'circle') return { kind: 'circle', r: Math.max(mouth.r, fp.r) }
  const [mu, mv] = footprintHalfSpan(mouth)
  return { kind: 'rect', hu: Math.max(mu, fu), hv: Math.max(mv, fv) }
}

/** 혼 입의 차지 영역: 둥근 입 (가로 = 세로) 은 원, 아니면 사각 (geometry.footprint 의 혼 통로 규약과 같음) */
export function mouthFootprint(spec: HornSpec): Footprint {
  return spec.mouthWidth === spec.mouthHeight
    ? { kind: 'circle', r: spec.mouthWidth / 2 }
    : { kind: 'rect', hu: spec.mouthWidth / 2, hv: spec.mouthHeight / 2 }
}

/** 차지 영역 지정: 반경 (원) 또는 Footprint */
export type Extent = number | Footprint

const toFootprint = (x: Extent): Footprint => (typeof x === 'number' ? { kind: 'circle', r: x } : x)

/** uv 를 면 범위 안으로 (차지 영역 u·v 반폭 포함). 면보다 크면 0 */
export function clampUv(frame: Frame, extent: Extent, uv: UV): [number, number] {
  const [su, sv] = footprintHalfSpan(toFootprint(extent))
  const hu = Math.max(0, frame.halfExtents[0] - su)
  const hv = Math.max(0, frame.halfExtents[1] - sv)
  return [clamp(uv[0], -hu, hu), clamp(uv[1], -hv, hv)]
}

/**
 * 바깥면 위에서 칸막이 판이 벽과 만나는 띠 (uv 기준): |ku·u + kv·v − c| < half 이면 판 위.
 * 연결체 구멍이 이 띠에 걸리면 두 챔버를 동시에 뚫는다 → 빈 자리 찾기에서 피한다.
 */
function dividerBands(e: Enclosure, t: MountTarget): { ku: number; kv: number; c: number; half: number }[] {
  if (t.kind !== 'face') return []
  const axis = axisOf(e)
  if (axis === null) return []
  // 로컬 면 축 (yaw·위치 무시)
  const f = faceFrame({ ...e, position: [0, 0, 0], yawDeg: 0 }, t.face)
  const ku = f.u[axis]
  const kv = f.v[axis]
  if (ku === 0 && kv === 0) return [] // 칸막이와 평행한 면
  const L = innerSize(e)[axis]
  return e.dividers.map((d) => ({ ku, kv, c: -L / 2 + d.at * L, half: d.thickness / 2 }))
}

/**
 * 같은 자리의 다른 연결체와 겹치지 않는 가장 가까운 uv (격자 step 위). 없으면 null.
 * 겹침은 geometry.footprintsOverlap (사각 포트는 사각형) 과 같은 판정, 칸막이 띠는 그 방향 반폭으로 피한다.
 */
export function findFreeSpot(
  scene: SpeakerScene,
  target: MountTarget,
  extent: Extent,
  uv: UV,
  excludeId?: string,
  step = 0.01,
): [number, number] | null {
  const fp = toFootprint(extent)
  const [su, sv] = footprintHalfSpan(fp)
  const f = targetFrame(scene, target)
  const key = targetKey(target)
  const others = scene.connectors
    .filter((c) => c.id !== excludeId && targetKey(targetOf(c.mount)) === key)
    .map((c) => ({ uv: c.mount.uv, fp: footprintOf(scene, c) }))
  const hu = f.halfExtents[0] - su
  const hv = f.halfExtents[1] - sv
  if (hu < -1e-9 || hv < -1e-9) return null
  const bands = dividerBands(findEnclosure(scene, target.enclosureId), target)
  // 띠 방향 반폭: ku, kv 는 축 성분 (0 또는 ±1) 이라 한쪽만 0 이 아님
  const span = (b: { ku: number; kv: number }) => Math.abs(b.ku) * su + Math.abs(b.kv) * sv
  const free = (p: UV) =>
    Math.abs(p[0]) <= hu + 1e-9 &&
    Math.abs(p[1]) <= hv + 1e-9 &&
    others.every((o) => !footprintsOverlap(o.fp, fp, o.uv[0] - p[0], o.uv[1] - p[1])) &&
    bands.every((b) => Math.abs(b.ku * p[0] + b.kv * p[1] - b.c) >= b.half + span(b) - 1e-9)
  const start = clampUv(f, fp, uv)
  if (free(start)) return start
  const rings = Math.ceil((2 * Math.max(hu, hv)) / step) + 1
  for (let k = 1; k <= rings; k++) {
    const cand: [number, number][] = []
    for (let i = -k; i <= k; i++)
      for (const j of Math.abs(i) === k ? Array.from({ length: 2 * k + 1 }, (_, n) => n - k) : [-k, k])
        cand.push(clampUv(f, fp, [snap(start[0] + i * step, 1e-6), snap(start[1] + j * step, 1e-6)]))
    cand.sort((a, b) => Math.hypot(a[0] - start[0], a[1] - start[1]) - Math.hypot(b[0] - start[0], b[1] - start[1]))
    const hit = cand.find(free)
    if (hit) return hit
  }
  return null
}

/** 상자에 붙은 연결체를 다시 범위 안으로 (치수·벽·칸막이 변경 뒤) */
function reclampConnectors(scene: SpeakerScene, enclosureId: string): SpeakerScene {
  let changed = false
  const connectors = scene.connectors.map((c) => {
    if (c.mount.enclosureId !== enclosureId) return c
    const uv = clampUv(mountFrame(scene, c), footprintOf(scene, c), c.mount.uv)
    if (uv[0] === c.mount.uv[0] && uv[1] === c.mount.uv[1]) return c
    changed = true
    return { ...c, mount: { ...c.mount, uv } }
  })
  return changed ? { ...scene, connectors } : scene
}

// ---------------------------------------------------------------------------
// 상자
// ---------------------------------------------------------------------------

export interface AddEnclosureArgs {
  readonly id?: string
  readonly name?: string
  /** 바깥 치수 [m]. 기본 300 × 400 × 300 mm */
  readonly size?: Vec3
  /** 중심 [m]. 기본: 바닥 위 (y = 높이/2) */
  readonly position?: Vec3
  readonly yawDeg?: number
  readonly wall?: number
}

/** 상자 추가 (챔버 1개 포함) */
export function addEnclosure(scene: SpeakerScene, args: AddEnclosureArgs = {}): SpeakerScene {
  const ids = allIds(scene)
  const id = args.id ?? uniqueId(ids, 'box')
  if (ids.has(id)) throw new Error(`id ${id} 가 이미 있습니다`)
  ids.add(id)
  const size = args.size ?? [0.3, 0.4, 0.3]
  const e: Enclosure = {
    id,
    name: args.name ?? `상자 ${scene.enclosures.length + 1}`,
    size,
    position: args.position ?? [0, size[1] / 2, 0],
    yawDeg: args.yawDeg ?? 0,
    wall: args.wall ?? 0.018,
    dividers: [],
  }
  const ch: Chamber = { id: uniqueId(ids, `${id}-room`), enclosureId: id, cell: 0 }
  return { ...scene, enclosures: [...scene.enclosures, e], chambers: [...scene.chambers, ch] }
}

/** 상자 삭제 (그 챔버·연결체·그릴도 함께) */
export function deleteEnclosure(scene: SpeakerScene, id: string): SpeakerScene {
  findEnclosure(scene, id)
  const gone = new Set(scene.chambers.filter((c) => c.enclosureId === id).map((c) => c.id))
  const touches = (s: Side) => s.kind === 'chamber' && gone.has(s.chamberId)
  return pruneModels({
    ...scene,
    enclosures: scene.enclosures.filter((e) => e.id !== id),
    chambers: scene.chambers.filter((c) => c.enclosureId !== id),
    connectors: scene.connectors.filter((c) => c.mount.enclosureId !== id && !touches(c.sideA) && !touches(c.sideB)),
    ...(scene.grilles ? { grilles: scene.grilles.filter((g) => g.enclosureId !== id) } : {}),
  })
}

/** 상자 이동 (중심 [m], step 격자 스냅) */
export function moveEnclosure(scene: SpeakerScene, id: string, position: Vec3, step = 0): SpeakerScene {
  const e = findEnclosure(scene, id)
  const p: Vec3 = [snap(position[0], step), snap(position[1], step), snap(position[2], step)]
  if (p.every((x, i) => x === e.position[i])) return scene
  if (!p.every(Number.isFinite)) throw new Error('위치가 숫자가 아닙니다')
  return replaceEnclosure(scene, { ...e, position: p })
}

/** −180 < θ ≤ 180 으로 */
export function normalizeDeg(deg: number): number {
  const r = ((((deg + 180) % 360) + 360) % 360) - 180
  return Number((r === -180 ? 180 : r).toFixed(9))
}

/** 상자 Y 축 회전 [°] */
export function setEnclosureYaw(scene: SpeakerScene, id: string, yawDeg: number, stepDeg = 0): SpeakerScene {
  const e = findEnclosure(scene, id)
  if (!Number.isFinite(yawDeg)) throw new Error('회전 각도가 숫자가 아닙니다')
  const y = normalizeDeg(snap(yawDeg, stepDeg))
  return y === e.yawDeg ? scene : replaceEnclosure(scene, { ...e, yawDeg: y })
}

/** 축 방향 최소 바깥 치수 [m]: 벽 2장 + 칸마다 MIN_CELL (칸막이 at 비율 유지 가정) */
export function minOuterSize(e: Enclosure, axis: Axis): number {
  let inner = MIN_CELL
  if (axisOf(e) === axis) {
    const divs = sortedDividers(e)
    for (let k = 0; k <= divs.length; k++) {
      const lo = k > 0 ? divs[k - 1] : null
      const hi = k < divs.length ? divs[k] : null
      const frac = (hi?.at ?? 1) - (lo?.at ?? 0)
      const need = MIN_CELL + ((lo?.thickness ?? 0) + (hi?.thickness ?? 0)) / 2
      if (frac > 0) inner = Math.max(inner, need / frac)
    }
  }
  // 반올림이 최소값 아래로 가지 않게 올림
  return Math.ceil((2 * e.wall + inner) * 1e6 - 1e-6) / 1e6
}

/**
 * 상자 한 축 크기 변경. anchor: 'center' = 중심 고정, '+'/'-' = 그 쪽 면 고정 (반대 면을 끈 것).
 * 연결체는 월드 위치를 최대한 유지하도록 uv 를 다시 투영하고 면 안으로 clamp. 칸막이는 at 비율 유지
 * (칸막이 축으로 늘리면 바깥면 부품은 자기 칸 안 비율 위치 유지).
 */
export function resizeEnclosure(
  scene: SpeakerScene,
  id: string,
  axis: Axis,
  newSize: number,
  anchor: 'center' | '+' | '-' = 'center',
): SpeakerScene {
  const e = findEnclosure(scene, id)
  if (!Number.isFinite(newSize)) throw new Error('치수가 숫자가 아닙니다')
  const s = Number(clamp(newSize, minOuterSize(e, axis), MAX_SIZE).toFixed(9))
  const old = e.size[axis]
  if (s === old) return scene
  const size = [...e.size] as [number, number, number]
  size[axis] = s
  // 고정 면이 제자리에 있도록 중심을 법선 방향으로 (s − old)/2 만큼
  const shiftLocal: [number, number, number] = [0, 0, 0]
  if (anchor !== 'center') shiftLocal[axis] = ((anchor === '-' ? 1 : -1) * (s - old)) / 2
  const dw = rotateYaw(shiftLocal, e.yawDeg)
  const ne: Enclosure = { ...e, size, position: add(e.position, dw) }
  let next = replaceEnclosure(scene, ne)

  // 연결체 월드 위치 유지 → 새 평면에 투영.
  // 단, 칸막이 축으로 늘리면 칸막이도 비율대로 움직이므로 바깥면 부품은 "자기 칸 안의 비율 위치" 를 유지한다
  // (얇은 칸 앞 슬롯이 칸막이에 걸리거나 옆 칸으로 넘어가지 않게)
  const inCell = axisOf(e) === axis
  const connectors = next.connectors.map((c) => {
    if (c.mount.enclosureId !== id) return c
    let p = mountPose(scene, c).position
    if (inCell && c.mount.kind === 'face') {
      const pl = [...worldToLocal(e, p)] as [number, number, number]
      try {
        const cell = cellOfPoint(e, pl)
        const ob = cellBounds(e, cell)
        const nb = cellBounds(ne, cell)
        const span = ob.max[axis] - ob.min[axis]
        if (span > 0) {
          const frac = (pl[axis] - ob.min[axis]) / span
          if (frac >= 0 && frac <= 1) pl[axis] = nb.min[axis] + frac * (nb.max[axis] - nb.min[axis])
          p = localToWorld(ne, pl)
        }
      } catch {
        // 칸 계산 불가 (칸막이 겹침 등) → 월드 위치 유지
      }
    }
    const f = mountFrame(next, c)
    const d: Vec3 = [p[0] - f.center[0], p[1] - f.center[1], p[2] - f.center[2]]
    const uv = clampUv(f, footprintOf(next, c), [Number(dot(d, f.u).toFixed(9)), Number(dot(d, f.v).toFixed(9))])
    return uv[0] === c.mount.uv[0] && uv[1] === c.mount.uv[1] ? c : { ...c, mount: { ...c.mount, uv } }
  })
  next = { ...next, connectors }
  return syncSides(next, id)
}

/** 면 하나를 끌어 크기 변경 (반대 면 고정). newSize = 그 축 바깥 치수 [m] */
export function resizeFace(scene: SpeakerScene, id: string, face: FaceId, newSize: number): SpeakerScene {
  const axis = (['x', 'y', 'z'] as const).indexOf(face[1] as 'x' | 'y' | 'z') as Axis
  return resizeEnclosure(scene, id, axis, newSize, face[0] === '+' ? '-' : '+')
}

export interface EnclosurePatch {
  readonly name?: string
  readonly wall?: number
}

/** 상자 이름·벽 두께 변경 */
export function updateEnclosure(scene: SpeakerScene, id: string, patch: EnclosurePatch): SpeakerScene {
  const e = findEnclosure(scene, id)
  let ne = e
  if (patch.name !== undefined && patch.name !== e.name) ne = { ...ne, name: patch.name.slice(0, 80) }
  if (patch.wall !== undefined) {
    if (!Number.isFinite(patch.wall)) throw new Error('벽 두께가 숫자가 아닙니다')
    const w = clamp(patch.wall, WALL_RANGE[0], WALL_RANGE[1])
    const test = { ...ne, wall: w }
    for (const a of [0, 1, 2] as const)
      if (e.size[a] < minOuterSize(test, a) - 1e-9) throw new Error('벽이 너무 두꺼워 안쪽 공간이 없어집니다')
    if (w !== e.wall) ne = test
  }
  if (ne === e) return scene
  return syncSides(reclampConnectors(replaceEnclosure(scene, ne), id), id)
}

/** 상자 복제 (칸막이·챔버·연결체 포함, 새 id). 옆(+x)으로 폭 + 50 mm 만큼 띄움 */
export function duplicateEnclosure(scene: SpeakerScene, id: string, newId?: string): SpeakerScene {
  const e = findEnclosure(scene, id)
  const ids = allIds(scene)
  const nid = newId ?? uniqueId(ids, id)
  if (ids.has(nid)) throw new Error(`id ${nid} 가 이미 있습니다`)
  ids.add(nid)
  const fresh = (base: string) => {
    const x = uniqueId(ids, base)
    ids.add(x)
    return x
  }
  const divMap = new Map(e.dividers.map((d) => [d.id, fresh(d.id)]))
  const chMap = new Map(scene.chambers.filter((c) => c.enclosureId === id).map((c) => [c.id, fresh(c.id)]))
  const t = (e.yawDeg * Math.PI) / 180
  const off = e.size[0] + 0.05
  const ne: Enclosure = {
    ...e,
    id: nid,
    name: `${e.name} 사본`,
    position: [e.position[0] + Math.cos(t) * off, e.position[1], e.position[2] - Math.sin(t) * off],
    dividers: e.dividers.map((d) => ({ ...d, id: divMap.get(d.id) ?? d.id })),
  }
  const chambers = scene.chambers
    .filter((c) => c.enclosureId === id)
    .map((c) => ({ ...c, id: chMap.get(c.id) ?? c.id, enclosureId: nid }))
  const mapSide = (s: Side): Side =>
    s.kind === 'chamber' ? { kind: 'chamber', chamberId: chMap.get(s.chamberId) ?? s.chamberId } : s
  const connectors = scene.connectors
    .filter((c) => c.mount.enclosureId === id)
    .map((c): Connector => {
      const mount: Mount =
        c.mount.kind === 'face'
          ? { ...c.mount, enclosureId: nid }
          : { ...c.mount, enclosureId: nid, dividerId: divMap.get(c.mount.dividerId) ?? c.mount.dividerId }
      return { ...c, id: fresh(c.id), mount, sideA: mapSide(c.sideA), sideB: mapSide(c.sideB) }
    })
  const grilles = (scene.grilles ?? []).filter((g) => g.enclosureId === id).map((g) => ({ ...g, id: fresh(g.id), enclosureId: nid }))
  return {
    ...scene,
    enclosures: [...scene.enclosures, ne],
    chambers: [...scene.chambers, ...chambers],
    connectors: [...scene.connectors, ...connectors],
    ...(scene.grilles ? { grilles: [...scene.grilles, ...grilles] } : {}),
  }
}

// ---------------------------------------------------------------------------
// 칸막이
// ---------------------------------------------------------------------------

/** 칸막이가 겹치거나 칸이 MIN_CELL 보다 얇으면 Error */
function checkCells(e: Enclosure): void {
  const axis = axisOf(e)
  if (axis === null) return
  if (e.dividers.some((d) => d.axis !== e.dividers[0].axis))
    throw new Error('한 상자의 칸막이는 모두 같은 방향이어야 합니다 (첫 버전 제한)')
  const L = innerSize(e)[axis]
  const divs = sortedDividers(e)
  for (let k = 0; k <= divs.length; k++) {
    const d = divs[k]
    const lo = k > 0 ? -L / 2 + divs[k - 1].at * L + divs[k - 1].thickness / 2 : -L / 2
    const hi = d ? -L / 2 + d.at * L - d.thickness / 2 : L / 2
    if (hi - lo < MIN_CELL - 1e-9) throw new Error('칸막이 사이(또는 벽과의 사이)가 너무 좁습니다')
  }
}

export interface AddDividerArgs {
  readonly id?: string
  readonly axis: 'x' | 'y' | 'z'
  /** 내부 공간 기준 위치 0~1 (중심) */
  readonly at: number
  readonly thickness?: number
}

/** 칸막이 추가 → 나뉜 칸에 새 챔버 */
export function addDivider(scene: SpeakerScene, enclosureId: string, args: AddDividerArgs): SpeakerScene {
  const e = findEnclosure(scene, enclosureId)
  const ids = allIds(scene)
  const id = args.id ?? uniqueId(ids, `${enclosureId}-div`)
  if (ids.has(id)) throw new Error(`id ${id} 가 이미 있습니다`)
  if (e.dividers.length > 0 && e.dividers[0].axis !== args.axis)
    throw new Error(`이 상자의 칸막이는 ${e.dividers[0].axis} 축입니다. 다른 방향은 섞을 수 없습니다`)
  const d: Divider = { id, axis: args.axis, at: Number(clamp(args.at, 0.01, 0.99).toFixed(6)), thickness: args.thickness ?? e.wall }
  const ne: Enclosure = { ...e, dividers: [...e.dividers, d] }
  checkCells(ne)
  return rebuildChambers(scene, replaceEnclosure(scene, ne), enclosureId)
}

/** 새 칸막이를 놓기 좋은 자리: 그 축에서 가장 긴 칸의 가운데 (at) */
export function suggestDividerAt(e: Enclosure, axis: 'x' | 'y' | 'z'): number {
  const ats = [0, ...sortedDividers(e).filter((d) => d.axis === axis).map((d) => d.at), 1]
  let best = 0.5
  let gap = -1
  for (let k = 1; k < ats.length; k++)
    if (ats[k] - ats[k - 1] > gap) {
      gap = ats[k] - ats[k - 1]
      best = (ats[k] + ats[k - 1]) / 2
    }
  return Number(best.toFixed(6))
}

export interface DividerPatch {
  readonly at?: number
  readonly thickness?: number
  /** 칸막이가 하나뿐일 때만 바꿀 수 있음 */
  readonly axis?: 'x' | 'y' | 'z'
}

/** 칸막이 이동·두께·축 변경 → 칸 재구성 */
export function updateDivider(scene: SpeakerScene, enclosureId: string, dividerId: string, patch: DividerPatch): SpeakerScene {
  const e = findEnclosure(scene, enclosureId)
  const d = e.dividers.find((x) => x.id === dividerId)
  if (!d) throw new Error(`칸막이 ${dividerId} 가 없습니다`)
  let nd = d
  if (patch.at !== undefined) {
    if (!Number.isFinite(patch.at)) throw new Error('칸막이 위치가 숫자가 아닙니다')
    const at = Number(clamp(patch.at, 0.01, 0.99).toFixed(6))
    if (at !== d.at) nd = { ...nd, at }
  }
  if (patch.thickness !== undefined) {
    if (!(patch.thickness > 0)) throw new Error('칸막이 두께는 0 보다 커야 합니다')
    const t = clamp(patch.thickness, WALL_RANGE[0], WALL_RANGE[1])
    if (t !== d.thickness) nd = { ...nd, thickness: t }
  }
  if (patch.axis !== undefined && patch.axis !== d.axis) {
    if (e.dividers.length > 1) throw new Error('칸막이가 여러 개면 방향을 바꿀 수 없습니다')
    nd = { ...nd, axis: patch.axis }
  }
  if (nd === d) return scene
  const ne: Enclosure = { ...e, dividers: e.dividers.map((x) => (x.id === dividerId ? nd : x)) }
  checkCells(ne)
  const next = reclampConnectors(replaceEnclosure(scene, ne), enclosureId)
  return rebuildChambers(scene, next, enclosureId)
}

/** 칸막이 삭제 (거기 붙은 연결체도 삭제) → 칸 병합 */
export function deleteDivider(scene: SpeakerScene, enclosureId: string, dividerId: string): SpeakerScene {
  const e = findEnclosure(scene, enclosureId)
  if (!e.dividers.some((d) => d.id === dividerId)) throw new Error(`칸막이 ${dividerId} 가 없습니다`)
  const ne: Enclosure = { ...e, dividers: e.dividers.filter((d) => d.id !== dividerId) }
  const next: SpeakerScene = {
    ...replaceEnclosure(scene, ne),
    connectors: scene.connectors.filter((c) => !(c.mount.kind === 'divider' && c.mount.dividerId === dividerId)),
  }
  return pruneModels(rebuildChambers(scene, next, enclosureId))
}

// ---------------------------------------------------------------------------
// 연결체
// ---------------------------------------------------------------------------

const ROLE_NAME: Readonly<Record<DriverRole, string>> = {
  woofer: '우퍼',
  midrange: '미드레인지',
  tweeter: '트위터',
  fullrange: '풀레인지',
  subwoofer: '서브우퍼',
}

/** 템플릿 기본 이름 */
export function templateName(scene: SpeakerScene, t: ConnectorTemplate): string {
  if (t.kind === 'driver') {
    const m = scene.driverModels.find((x) => x.id === t.modelId) ?? DRIVER_LIBRARY.find((x) => x.id === t.modelId)
    return m ? ROLE_NAME[m.role] : '드라이버'
  }
  return t.kind === 'port' ? '포트' : t.kind === 'horn' ? '혼 통로' : '패시브 라디에이터'
}

/** 라이브러리 모델을 장면 사본에 넣기 (이미 있으면 그대로) */
function ensureModel(scene: SpeakerScene, modelId: string): SpeakerScene {
  if (scene.driverModels.some((m) => m.id === modelId)) return scene
  const m = DRIVER_LIBRARY.find((x) => x.id === modelId)
  if (!m) throw new Error(`드라이버 모델 ${modelId} 가 라이브러리에 없습니다`)
  return { ...scene, driverModels: [...scene.driverModels, m] }
}

/** 아무 드라이버도 안 쓰는 모델 사본 제거 */
function pruneModels(scene: SpeakerScene): SpeakerScene {
  const used = new Set(scene.connectors.flatMap((c) => (c.kind === 'driver' ? [c.modelId] : [])))
  const models = scene.driverModels.filter((m) => used.has(m.id))
  return models.length === scene.driverModels.length ? scene : { ...scene, driverModels: models }
}

/**
 * 장면 안에서 겹치지 않는 이름. 끝의 " 번호" 는 떼고 같은 줄기의 다음 번호를 붙인다
 * ("우퍼 2" 복제 → "우퍼 3", "우퍼 2 2" 처럼 쌓이지 않음). 줄기 그대로가 비어 있으면 그대로.
 */
export function nameWithNumber(scene: SpeakerScene, base: string): string {
  const names = new Set(scene.connectors.map((c) => c.name))
  if (!names.has(base)) return base
  const stem = base.replace(/(?:\s+\d+)+$/, '') || base
  let max = 1
  const re = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s+(\\d+))?$`)
  for (const n of names) {
    const m = re.exec(n)
    if (m) max = Math.max(max, m[1] ? Number(m[1]) : 1)
  }
  for (let k = max + 1; ; k++) if (!names.has(`${stem} ${k}`)) return `${stem} ${k}`
}

export interface AddConnectorArgs {
  readonly id?: string
  readonly name?: string
  readonly template: ConnectorTemplate
  readonly target: MountTarget
  /** 면 중심 기준 [m]. 기본 [0, 0] */
  readonly uv?: UV
  /** 격자 [m] (0 = 스냅 없음) */
  readonly step?: number
  /** 다른 연결체와 겹치면 가까운 빈 자리로 (기본 true) */
  readonly avoidOverlap?: boolean
}

/** 드라이버 단자 쌍 전부 (동축이면 LF, HF) */
export function terminalPairs(c: Connector): { readonly plus: string; readonly minus: string }[] {
  return c.kind === 'driver' ? [c.terminals, ...(c.hfTerminals ? [c.hfTerminals] : [])] : []
}

/**
 * 새 드라이버 웨이 n개를 이을 + 노드.
 *   패시브: 모두 앰프 노드 (병렬)
 *   액티브: 아직 아무 단자도 안 단 채널 노드 (채널 순서) 부터, 모자라면 첫 채널 노드 (나중에 고를 수 있음)
 */
export function defaultDriveNodes(scene: SpeakerScene, n: number): string[] {
  const channels = scene.network.channels ?? []
  if (channels.length === 0) return Array.from({ length: n }, () => scene.network.ampNode)
  const used = new Set(scene.connectors.flatMap((c) => terminalPairs(c).flatMap((t) => [t.plus, t.minus])))
  const free = channels.map((ch) => ch.node).filter((x) => !used.has(x))
  return Array.from({ length: n }, (_, i) => free[i] ?? channels[0].node)
}

/** 모델이 동축이면 HF 단자를 넣고, 아니면 뺀 드라이버 */
function withHfTerminals(
  scene: SpeakerScene,
  c: Extract<Connector, { kind: 'driver' }>,
  hfPlus: string,
): Extract<Connector, { kind: 'driver' }> {
  const coax = scene.driverModels.find((m) => m.id === c.modelId)?.coaxial !== undefined
  if (coax) return c.hfTerminals ? c : { ...c, hfTerminals: { plus: hfPlus, minus: 'gnd' } }
  if (!c.hfTerminals) return c
  const rest: { -readonly [K in keyof typeof c]: (typeof c)[K] } = { ...c }
  delete rest.hfTerminals
  return rest
}

/**
 * 연결체 추가. 양면은 기하에서 자동 결정.
 * 드라이버 단자: 패시브면 앰프에 병렬 (+ = ampNode, − = gnd), 액티브면 빈 채널 노드 (defaultDriveNodes).
 * 동축 모델이면 HF 단자(hfTerminals)도 같은 규칙으로 만든다.
 */
export function addConnector(scene: SpeakerScene, args: AddConnectorArgs): SpeakerScene {
  const ids = allIds(scene)
  const t = args.template
  const base = t.kind === 'driver' ? 'driver' : t.kind
  const id = args.id ?? uniqueId(ids, base)
  if (ids.has(id)) throw new Error(`id ${id} 가 이미 있습니다`)
  let next = t.kind === 'driver' ? ensureModel(scene, t.modelId) : scene
  const frame = targetFrame(next, args.target)
  const name = args.name ?? nameWithNumber(next, templateName(next, t))
  const raw = args.uv ?? [0, 0]
  const step = args.step ?? 0
  const uv0: UV = [snap(raw[0], step), snap(raw[1], step)]
  const mount0 = mountAt(args.target, uv0)
  const sides0 = { sideA: { kind: 'outside' } as Side, sideB: { kind: 'outside' } as Side }
  let c: Connector
  if (t.kind === 'driver') {
    const [lf, hf] = defaultDriveNodes(next, 2)
    c = withHfTerminals(next, {
      id,
      name,
      kind: 'driver',
      modelId: t.modelId,
      mount: mount0,
      ...sides0,
      reversed: false,
      terminals: { plus: lf, minus: 'gnd' },
    }, hf)
  } else if (t.kind === 'port') c = { id, name, kind: 'port', mount: mount0, ...sides0, crossSection: t.crossSection, length: t.length }
  else if (t.kind === 'horn') {
    const spec = normalizeSections(t.spec)
    checkHornSpec(spec)
    c = { id, name, kind: 'horn', mount: mount0, ...sides0, spec }
  } else c = { id, name, ...t, kind: 'pr', mount: mount0, ...sides0 }
  const r = footprintOf(next, c)
  const uv =
    args.avoidOverlap === false
      ? clampUv(frame, r, uv0)
      : (findFreeSpot(next, args.target, r, uv0, undefined, step > 0 ? Math.max(step, 0.005) : 0.01) ?? clampUv(frame, r, uv0))
  const mount = mountAt(args.target, uv)
  c = { ...c, mount, ...resolveSides(next, mount) }
  next = { ...next, connectors: [...next.connectors, c] }
  return next
}

/** 연결체 삭제 */
export function deleteConnector(scene: SpeakerScene, id: string): SpeakerScene {
  findConnector(scene, id)
  return pruneModels({ ...scene, connectors: scene.connectors.filter((c) => c.id !== id) })
}

/** 같은 자리 위 uv 이동 (격자 스냅 → 면 범위 clamp) */
export function moveConnector(scene: SpeakerScene, id: string, uv: UV, step = 0): SpeakerScene {
  const c = findConnector(scene, id)
  if (!uv.every(Number.isFinite)) throw new Error('위치가 숫자가 아닙니다')
  const p = clampUv(mountFrame(scene, c), footprintOf(scene, c), [snap(uv[0], step), snap(uv[1], step)])
  const mount: Mount = { ...c.mount, uv: p }
  if (sameMount(mount, c.mount)) return scene
  return replaceConnector(scene, { ...c, mount, ...resolveSides(scene, mount) })
}

/** 다른 면/칸막이로 옮기기. uv 없으면 지금 uv 를 쓰고, 겹치면 가까운 빈 자리 */
export function remountConnector(scene: SpeakerScene, id: string, target: MountTarget, uv?: UV, step = 0): SpeakerScene {
  const c = findConnector(scene, id)
  const f = targetFrame(scene, target)
  const r = footprintOf(scene, c)
  const want: UV = uv ? [snap(uv[0], step), snap(uv[1], step)] : c.mount.uv
  const p = findFreeSpot(scene, target, r, want, id, step > 0 ? Math.max(step, 0.005) : 0.01) ?? clampUv(f, r, want)
  const mount = mountAt(target, p)
  if (sameMount(mount, c.mount)) return scene
  return replaceConnector(scene, { ...c, mount, ...resolveSides(scene, mount) })
}

/** 드라이버 뒤집기 (자석이 A면 쪽으로). 드라이버가 아니면 그대로 */
export function flipConnector(scene: SpeakerScene, id: string): SpeakerScene {
  const c = findConnector(scene, id)
  if (c.kind !== 'driver') return scene
  if (c.horn) throw new Error('혼을 단 드라이버는 뒤집을 수 없습니다. 혼을 먼저 떼세요')
  return replaceConnector(scene, { ...c, reversed: !c.reversed })
}

/** 연결체 복제 → 같은 자리 옆 빈 곳 */
export function duplicateConnector(scene: SpeakerScene, id: string, newId?: string): SpeakerScene {
  const c = findConnector(scene, id)
  const ids = allIds(scene)
  const nid = newId ?? uniqueId(ids, c.id)
  if (ids.has(nid)) throw new Error(`id ${nid} 가 이미 있습니다`)
  const target = targetOf(c.mount)
  const r = footprintOf(scene, c)
  const want: UV = [c.mount.uv[0] + 2 * footprintHalfSpan(r)[0] + 0.01, c.mount.uv[1]]
  const uv = findFreeSpot(scene, target, r, want) ?? clampUv(targetFrame(scene, target), r, want)
  const mount = mountAt(target, uv)
  const copy: Connector = { ...c, id: nid, name: nameWithNumber(scene, c.name), mount, ...resolveSides(scene, mount) }
  return { ...scene, connectors: [...scene.connectors, copy] }
}

/** 연결체 속성 변경. 종류에 맞지 않는 필드는 무시 */
export interface ConnectorPatch {
  readonly name?: string
  readonly modelId?: string
  readonly reversed?: boolean
  readonly crossSection?: PortCrossSection
  readonly length?: number
  readonly Sd?: number
  readonly Mmd?: number
  readonly Cms?: number
  readonly Qms?: number
  readonly addedMass?: number
  readonly Xmax?: number
  readonly frameDiameter?: number
  /** 드라이버 앞 혼: 값 = 달기·바꾸기, null = 떼기 (동축·뒤집은 드라이버는 거부) */
  readonly horn?: DriverHorn | null
  /** 혼 통로 단면·길이·접음 */
  readonly spec?: HornSpec
}

/** 혼 값이 잘못이면 첫 문제를 Error 로 */
export function checkHornSpec(spec: HornSpec): void {
  const issues = hornSpecIssues(spec)
  if (issues.length > 0) throw new Error(issues[0])
}

/** 드라이버 앞 혼 검사: 값 범위 + 0 ≤ 돌출 ≤ 길이 */
export function checkDriverHorn(h: DriverHorn): void {
  checkHornSpec(h.spec)
  if (!(Number.isFinite(h.protrusion) && h.protrusion >= 0)) throw new Error('돌출 길이는 0 이상이어야 합니다')
  if (h.protrusion > h.spec.length + 1e-12) throw new Error('돌출 길이는 혼 길이보다 길 수 없습니다')
}

/** 이 드라이버에 혼을 달 수 있는지 — 못 달면 이유 (동축 유닛, 뒤집어 장착) */
export function hornBlockReason(scene: SpeakerScene, c: DriverConnector): string | null {
  if (scene.driverModels.find((m) => m.id === c.modelId)?.coaxial) return '동축 유닛에는 혼을 달 수 없습니다'
  if (c.reversed) return '뒤집어 장착한 드라이버에는 혼을 달 수 없습니다'
  return null
}

/** 드라이버에서 horn 필드 빼기 */
function withoutHorn(c: DriverConnector): DriverConnector {
  const rest: { -readonly [K in keyof DriverConnector]: DriverConnector[K] } = { ...c }
  delete rest.horn
  return rest
}

/** 드라이버에 혼 달기 (이미 있으면 바꿈) — updateConnector 의 horn 패치 */
export function attachDriverHorn(scene: SpeakerScene, id: string, horn: DriverHorn): SpeakerScene {
  const c = findConnector(scene, id)
  if (c.kind !== 'driver') throw new Error('혼은 드라이버에만 달 수 있습니다')
  return updateConnector(scene, id, { horn })
}

/** 드라이버 혼 떼기 */
export function detachDriverHorn(scene: SpeakerScene, id: string): SpeakerScene {
  return updateConnector(scene, id, { horn: null })
}

/** 혼 값 일부 바꾸기 (빈 칸은 그대로). 길이가 돌출보다 짧아지면 돌출을 길이로 줄인다 (통째 돌출 유지) */
export interface HornPatch {
  readonly profile?: HornSpec['profile']
  readonly throatDiameter?: number
  readonly mouthWidth?: number
  readonly mouthHeight?: number
  readonly length?: number
  readonly hyperbolicT?: number
  readonly coverage?: readonly [number, number]
  readonly folded?: boolean
  readonly protrusion?: number
}

/** HornSpec 에 패치 (검사는 부르는 쪽 — update 가 한다) */
export function patchHornSpec(spec: HornSpec, p: HornPatch): HornSpec {
  let s: { -readonly [K in keyof HornSpec]: HornSpec[K] } = { ...spec }
  const keys = ['profile', 'throatDiameter', 'mouthWidth', 'mouthHeight', 'length', 'hyperbolicT', 'coverage'] as const
  for (const k of keys) if (p[k] !== undefined) s = { ...s, [k]: p[k] }
  if (p.folded !== undefined) {
    if (p.folded) s.folded = true
    else delete s.folded
  }
  // 구간 혼이면 길이·입은 구간이 정한다 (직접 고친 값은 구간 값으로 되돌아감)
  return normalizeSections(s)
}

/**
 * 혼 값을 함수로 바꾸기 (구간 편집 등) — 드라이버 혼이든 혼 통로든. 드라이버는 길이가 돌출보다 짧아지면 돌출 = 길이.
 */
export function editHornSpec(scene: SpeakerScene, id: string, fn: (spec: HornSpec) => HornSpec): SpeakerScene {
  const c = findConnector(scene, id)
  if (c.kind === 'horn') return updateConnector(scene, id, { spec: fn(c.spec) })
  if (c.kind !== 'driver' || !c.horn) throw new Error('이 부품에는 혼이 없습니다')
  const spec = normalizeSections(fn(c.horn.spec))
  return updateConnector(scene, id, { horn: { spec, protrusion: Math.min(c.horn.protrusion, spec.length) } })
}

/** 드라이버 혼 값 편집 (히스토리 1건 = apply 1번) */
export function updateDriverHorn(scene: SpeakerScene, id: string, p: HornPatch): SpeakerScene {
  const c = findConnector(scene, id)
  if (c.kind !== 'driver' || !c.horn) throw new Error('이 드라이버에는 혼이 없습니다')
  const spec = patchHornSpec(c.horn.spec, p)
  const want = p.protrusion ?? c.horn.protrusion
  const protrusion = p.protrusion === undefined && want > spec.length ? spec.length : want
  return updateConnector(scene, id, { horn: { spec, protrusion } })
}

/** 혼 통로 값 편집 */
export function updateHornPassage(scene: SpeakerScene, id: string, p: HornPatch): SpeakerScene {
  const c = findConnector(scene, id)
  if (c.kind !== 'horn') throw new Error('혼 통로가 아닙니다')
  return updateConnector(scene, id, { spec: patchHornSpec(c.spec, p) })
}

const positive = (x: number | undefined, what: string) => {
  if (x !== undefined && !(Number.isFinite(x) && x > 0)) throw new Error(`${what} 는 0 보다 커야 합니다`)
}

export function updateConnector(scene: SpeakerScene, id: string, patch: ConnectorPatch): SpeakerScene {
  const c = findConnector(scene, id)
  let next = scene
  let nc: Connector = c
  if (patch.name !== undefined && patch.name !== c.name) nc = { ...nc, name: patch.name.slice(0, 80) }
  if (nc.kind === 'driver') {
    if (patch.modelId !== undefined && patch.modelId !== nc.modelId) {
      next = ensureModel(next, patch.modelId)
      // 동축 ↔ 일반: HF 단자를 만들거나 뺀다 (새 HF 는 앰프 병렬 / 빈 채널)
      nc = withHfTerminals(next, { ...nc, modelId: patch.modelId }, defaultDriveNodes(next, 1)[0])
    }
    if (patch.reversed !== undefined && patch.reversed !== nc.reversed) {
      if (nc.horn && patch.horn !== null) throw new Error('혼을 단 드라이버는 뒤집을 수 없습니다. 혼을 먼저 떼세요')
      nc = { ...nc, reversed: patch.reversed }
    }
    if (patch.horn === null) {
      if (nc.horn) nc = withoutHorn(nc)
    } else if (patch.horn !== undefined) {
      const why = hornBlockReason(next, nc)
      if (why) throw new Error(why)
      const horn = { spec: normalizeSections(patch.horn.spec), protrusion: patch.horn.protrusion }
      checkDriverHorn(horn)
      nc = { ...nc, horn }
    } else if (patch.modelId !== undefined && nc.horn && next.driverModels.find((m) => m.id === patch.modelId)?.coaxial)
      // 모델을 동축으로 바꿈 → 계약상 혼을 못 단다
      throw new Error('동축 유닛에는 혼을 달 수 없습니다. 혼을 먼저 떼세요')
  } else if (nc.kind === 'port') {
    if (patch.crossSection) {
      const x = patch.crossSection
      if (x.shape === 'round') positive(x.diameter, '포트 지름')
      else {
        positive(x.width, '포트 폭')
        positive(x.height, '포트 높이')
      }
      nc = { ...nc, crossSection: x }
    }
    positive(patch.length, '포트 길이')
    if (patch.length !== undefined && patch.length !== nc.length) nc = { ...nc, length: patch.length }
  } else if (nc.kind === 'horn') {
    if (patch.spec) {
      const spec = normalizeSections(patch.spec)
      checkHornSpec(spec)
      nc = { ...nc, spec }
    }
  } else {
    const keys = ['Sd', 'Mmd', 'Cms', 'Qms', 'Xmax', 'frameDiameter'] as const
    for (const k of keys) {
      positive(patch[k], k)
      const v = patch[k]
      if (v !== undefined && v !== nc[k]) nc = { ...nc, [k]: v }
    }
    if (patch.addedMass !== undefined) {
      if (!(Number.isFinite(patch.addedMass) && patch.addedMass >= 0)) throw new Error('추가 질량은 0 이상이어야 합니다')
      if (patch.addedMass !== nc.addedMass) nc = { ...nc, addedMass: patch.addedMass }
    }
  }
  if (nc === c && next === scene) return scene
  next = replaceConnector(next, nc)
  // 차지 반경이 바뀌었을 수 있음 → 면 안으로
  const uv = clampUv(mountFrame(next, nc), footprintOf(next, nc), nc.mount.uv)
  if (uv[0] !== nc.mount.uv[0] || uv[1] !== nc.mount.uv[1]) {
    const mount = { ...nc.mount, uv }
    next = replaceConnector(next, { ...nc, mount, ...resolveSides(next, mount) })
  }
  return pruneModels(next)
}

// ---------------------------------------------------------------------------
// 챔버 · 장면
// ---------------------------------------------------------------------------

export interface ChamberPatch {
  /** null = 흡음재 없음 */
  readonly fill?: BoxFill | null
  /** Infinity = 완전 밀폐 */
  readonly QL?: number
  /** [m³] */
  readonly extraVolume?: number
}

export function updateChamber(scene: SpeakerScene, id: string, patch: ChamberPatch): SpeakerScene {
  const ch = scene.chambers.find((c) => c.id === id)
  if (!ch) throw new Error(`챔버 ${id} 가 없습니다`)
  let n: Chamber = ch
  if (patch.fill !== undefined) {
    if (patch.fill === null) {
      if (n.fill) {
        const rest: { -readonly [K in keyof Chamber]: Chamber[K] } = { ...n }
        delete rest.fill
        n = rest
      }
    } else {
      const f = patch.fill
      if (!(f.packingDensity > 0)) throw new Error('충전 밀도는 0 보다 커야 합니다')
      if (!(f.fraction >= 0 && f.fraction <= 1)) throw new Error('충전 비율은 0~1 입니다')
      n = { ...n, fill: f }
    }
  }
  if (patch.QL !== undefined) {
    if (!(patch.QL > 0)) throw new Error('누설 Q 는 0 보다 커야 합니다')
    n = { ...n, QL: patch.QL }
  }
  if (patch.extraVolume !== undefined) {
    if (!Number.isFinite(patch.extraVolume)) throw new Error('부피 보정이 숫자가 아닙니다')
    n = { ...n, extraVolume: patch.extraVolume }
  }
  return n === ch ? scene : { ...scene, chambers: scene.chambers.map((c) => (c.id === id ? n : c)) }
}

export function renameScene(scene: SpeakerScene, name: string): SpeakerScene {
  const n = name.slice(0, 80)
  return n === scene.name ? scene : { ...scene, name: n }
}

// ---------------------------------------------------------------------------
// 크로스오버 망 · 단자
// ---------------------------------------------------------------------------

/** 노드 이름 최대 길이 */
export const MAX_NODE_NAME = 40

/** 앰프가 구동하는 노드: 패시브면 [ampNode], 액티브면 채널 노드들 (채널 순서) */
export function sourceNodes(scene: SpeakerScene): string[] {
  const ch = scene.network.channels ?? []
  return ch.length > 0 ? ch.map((c) => c.node) : [scene.network.ampNode]
}

/**
 * 망의 모든 노드 (validateSceneRefs 와 같은 집합): 앰프 노드 (액티브면 채널 노드들), gnd, 소자 양 끝.
 * 앰프·채널 노드와 gnd 먼저, 나머지는 이름순. 액티브면 ampNode 는 망에 없음 (쓰지 않음)
 */
export function networkNodes(scene: SpeakerScene): string[] {
  const src = sourceNodes(scene)
  const rest = new Set<string>()
  for (const p of scene.network.parts) {
    rest.add(p.a)
    rest.add(p.b)
  }
  for (const n of src) rest.delete(n)
  rest.delete('gnd')
  return [...new Set(src), 'gnd', ...[...rest].sort()]
}

/** 노드 이름 정리·검사 (앞뒤 공백 제거, 비어 있거나 너무 길면 Error) */
export function cleanNodeName(name: string): string {
  const n = name.trim()
  if (n.length === 0) throw new Error('노드 이름이 비어 있습니다')
  if (n.length > MAX_NODE_NAME) throw new Error(`노드 이름은 ${MAX_NODE_NAME}자 이하입니다`)
  return n
}

/** 아직 안 쓰는 노드 이름: base1, base2… */
export function freshNode(scene: SpeakerScene, base = 'n'): string {
  const used = new Set(networkNodes(scene))
  for (let k = 1; ; k++) if (!used.has(`${base}${k}`)) return `${base}${k}`
}

/** 망이 바뀐 뒤 드라이버 단자 노드가 망에 남아 있는지 (validateSceneRefs 의 "네트워크에 없는 단자 노드" 를 미리 막음) */
export function checkTerminalsKept(next: SpeakerScene): SpeakerScene {
  const nodes = new Set(networkNodes(next))
  for (const c of next.connectors) {
    for (const t of terminalPairs(c).flatMap((x) => [x.plus, x.minus]))
      if (!nodes.has(t))
        throw new Error(`${c.name} 단자가 연결된 노드 ${t} 가 망에서 사라집니다. 먼저 단자를 다른 노드로 옮기세요`)
  }
  return next
}

function findPart(scene: SpeakerScene, id: string): CrossoverPart {
  const p = scene.network.parts.find((x) => x.id === id)
  if (!p) throw new Error(`소자 ${id} 가 없습니다`)
  return p
}

/** 소자 종류별 기본값: R 4 Ω, L 1 mH (DCR 0.4 Ω), C 10 µF (ESR 0.02 Ω) */
export const DEFAULT_PART = {
  R: { ohms: 4 },
  L: { henries: 1e-3, dcr: 0.4 },
  C: { farads: 10e-6, esr: 0.02 },
} as const

export interface AddPartArgs {
  readonly kind: CrossoverPart['kind']
  readonly id?: string
  /** 기본: 앰프 노드 */
  readonly a?: string
  /** 기본: 새 노드 (한쪽이 매달려 있어 소리에 영향 없음) */
  readonly b?: string
}

/** 크로스오버 소자 추가 (기본값) */
export function addPart(scene: SpeakerScene, args: AddPartArgs): SpeakerScene {
  const ids = allIds(scene)
  const id = args.id ?? uniqueId(ids, `${args.kind}1`)
  if (ids.has(id)) throw new Error(`id ${id} 가 이미 있습니다`)
  const a = cleanNodeName(args.a ?? sourceNodes(scene)[0])
  const b = cleanNodeName(args.b ?? freshNode(scene))
  if (a === b) throw new Error('소자 양 끝이 같은 노드입니다')
  const p: CrossoverPart =
    args.kind === 'R'
      ? { id, kind: 'R', a, b, ...DEFAULT_PART.R }
      : args.kind === 'L'
        ? { id, kind: 'L', a, b, ...DEFAULT_PART.L }
        : { id, kind: 'C', a, b, ...DEFAULT_PART.C }
  return { ...scene, network: { ...scene.network, parts: [...scene.network.parts, p] } }
}

export interface PartPatch {
  readonly a?: string
  readonly b?: string
  /** R [Ω] */
  readonly ohms?: number
  /** L [H] */
  readonly henries?: number
  /** L 직류 저항 [Ω] */
  readonly dcr?: number
  /** C [F] */
  readonly farads?: number
  /** C 직렬 저항 [Ω] */
  readonly esr?: number
}

const nonNegative = (x: number | undefined, what: string) => {
  if (x !== undefined && !(Number.isFinite(x) && x >= 0)) throw new Error(`${what} 는 0 이상이어야 합니다`)
}

/** 소자 값·노드 변경. 종류에 맞지 않는 필드는 무시. 드라이버 단자 노드를 망에서 떼어 내면 Error */
export function updatePart(scene: SpeakerScene, id: string, patch: PartPatch): SpeakerScene {
  const p = findPart(scene, id)
  const a = patch.a !== undefined ? cleanNodeName(patch.a) : p.a
  const b = patch.b !== undefined ? cleanNodeName(patch.b) : p.b
  if (a === b) throw new Error('소자 양 끝이 같은 노드입니다')
  let n: CrossoverPart
  if (p.kind === 'R') {
    positive(patch.ohms, '저항')
    n = { ...p, a, b, ohms: patch.ohms ?? p.ohms }
  } else if (p.kind === 'L') {
    positive(patch.henries, '인덕턴스')
    nonNegative(patch.dcr, 'DCR')
    n = { ...p, a, b, henries: patch.henries ?? p.henries, dcr: patch.dcr ?? p.dcr }
  } else {
    positive(patch.farads, '정전 용량')
    nonNegative(patch.esr, 'ESR')
    n = { ...p, a, b, farads: patch.farads ?? p.farads, esr: patch.esr ?? p.esr }
  }
  const before = p as Readonly<Record<string, unknown>>
  const after = n as Readonly<Record<string, unknown>>
  if (Object.keys(after).every((k) => after[k] === before[k])) return scene
  const parts = scene.network.parts.map((x) => (x.id === id ? n : x))
  return checkTerminalsKept({ ...scene, network: { ...scene.network, parts } })
}

/** 소자 삭제. 그 소자에만 있던 노드에 드라이버 단자가 달려 있으면 Error */
export function deletePart(scene: SpeakerScene, id: string): SpeakerScene {
  findPart(scene, id)
  const parts = scene.network.parts.filter((p) => p.id !== id)
  return checkTerminalsKept({ ...scene, network: { ...scene.network, parts } })
}

/** 드라이버 웨이: 저역 (보통 단자 terminals) 또는 동축 고역 (hfTerminals) */
export type DriverWay = 'lf' | 'hf'

function wayTerminals(c: Extract<Connector, { kind: 'driver' }>, way: DriverWay) {
  if (way === 'lf') return c.terminals
  if (!c.hfTerminals) throw new Error(`${c.name} 은(는) 동축 유닛이 아닙니다 (HF 단자 없음)`)
  return c.hfTerminals
}

function withWayTerminals(
  c: Extract<Connector, { kind: 'driver' }>,
  way: DriverWay,
  t: { readonly plus: string; readonly minus: string },
): Connector {
  return way === 'lf' ? { ...c, terminals: t } : { ...c, hfTerminals: t }
}

/** 드라이버 단자 노드 변경 (망에 있는 노드만). way = 'hf' 면 동축 HF 단자 */
export function setTerminals(
  scene: SpeakerScene,
  connectorId: string,
  terminals: { readonly plus?: string; readonly minus?: string },
  way: DriverWay = 'lf',
): SpeakerScene {
  const c = findConnector(scene, connectorId)
  if (c.kind !== 'driver') throw new Error(`${c.name} 은(는) 드라이버가 아닙니다`)
  const cur = wayTerminals(c, way)
  const plus = terminals.plus !== undefined ? cleanNodeName(terminals.plus) : cur.plus
  const minus = terminals.minus !== undefined ? cleanNodeName(terminals.minus) : cur.minus
  if (plus === minus) throw new Error('+ 와 − 단자가 같은 노드입니다')
  const nodes = new Set(networkNodes(scene))
  for (const t of [plus, minus]) if (!nodes.has(t)) throw new Error(`노드 ${t} 가 망에 없습니다`)
  if (plus === cur.plus && minus === cur.minus) return scene
  return replaceConnector(scene, withWayTerminals(c, way, { plus, minus }))
}

/** 극성 반전: + 와 − 단자를 맞바꾼다 (음압 부호 반전). way = 'hf' 면 동축 HF 만 */
export function invertPolarity(scene: SpeakerScene, connectorId: string, way: DriverWay = 'lf'): SpeakerScene {
  const c = findConnector(scene, connectorId)
  if (c.kind !== 'driver') throw new Error(`${c.name} 은(는) 드라이버가 아닙니다`)
  const cur = wayTerminals(c, way)
  return replaceConnector(scene, withWayTerminals(c, way, { plus: cur.minus, minus: cur.plus }))
}

// ---------------------------------------------------------------------------
// 앰프 · 케이블 · 청취 위치
// ---------------------------------------------------------------------------

/** 앰프 전압 범위 [V RMS] */
export const VOLTAGE_RANGE = [0.01, 200] as const
/** 청취 위치 좌표 한계 [m] (원점 기준 각 축) */
export const LISTENER_LIMIT = 20

export interface DrivePatch {
  readonly voltage?: number
  readonly dampingFactor?: number
  /** null = 케이블 없음 (이상적 연결) */
  readonly cable?: CableSpec | null
}

/** 케이블 사양 검사 (cable.ts 가 계산할 수 있는 모양인지) */
export function checkCable(c: CableSpec): void {
  positive(c.length, '케이블 길이')
  positive(c.area, '케이블 단면적')
  positive(c.spacing, '선간 거리')
  if (c.stranding.kind !== 'solid' && !(Number.isInteger(c.stranding.strands) && c.stranding.strands >= 1))
    throw new Error('가닥 수는 1 이상 정수여야 합니다')
  const dia = 2 * Math.sqrt(c.area / Math.PI)
  if (!(c.spacing > dia)) throw new Error(`선간 거리는 도체 지름 ${(dia * 1000).toFixed(2)} mm 보다 커야 합니다`)
}

/** 앰프 전압·댐핑 팩터·케이블 변경 */
export function updateDrive(scene: SpeakerScene, patch: DrivePatch): SpeakerScene {
  const d = scene.drive
  let n = d
  if (patch.voltage !== undefined && patch.voltage !== d.voltage) {
    if (!(patch.voltage >= VOLTAGE_RANGE[0] && patch.voltage <= VOLTAGE_RANGE[1]))
      throw new Error(`전압은 ${VOLTAGE_RANGE[0]}~${VOLTAGE_RANGE[1]} V 입니다`)
    n = { ...n, voltage: patch.voltage }
  }
  if (patch.dampingFactor !== undefined && patch.dampingFactor !== d.amplifier.dampingFactor) {
    positive(patch.dampingFactor, '댐핑 팩터')
    n = { ...n, amplifier: { ...n.amplifier, dampingFactor: patch.dampingFactor } }
  }
  if (patch.cable !== undefined && patch.cable !== d.cable) {
    if (patch.cable) checkCable(patch.cable)
    n = { ...n, cable: patch.cable }
  }
  return n === d ? scene : { ...scene, drive: n }
}

/** 청취(마이크) 위치 [m] (월드). step 격자로 스냅 */
export function setListening(scene: SpeakerScene, position: Vec3, step = 0): SpeakerScene {
  if (!position.every(Number.isFinite)) throw new Error('청취 위치가 숫자가 아닙니다')
  const p: Vec3 = [snap(position[0], step), snap(position[1], step), snap(position[2], step)]
  if (p.some((x) => Math.abs(x) > LISTENER_LIMIT))
    throw new Error(`청취 위치는 원점에서 각 축 ${LISTENER_LIMIT} m 안이어야 합니다`)
  const old = scene.listening.position
  if (p.every((x, i) => x === old[i])) return scene
  return { ...scene, listening: { ...scene.listening, position: p } }
}

// ---------------------------------------------------------------------------
// 방 (직육면체 청취실). 스피커·청취점은 그대로 두고 방 (origin) 을 옮긴다 — types.ts RoomSpec
// ---------------------------------------------------------------------------

/** 방 안쪽 치수 범위 [m] (각 축) */
export const ROOM_SIZE_RANGE = [1.5, 30] as const
/** 방 원점 좌표 범위 [m] (각 축, 저장 형식과 같음) */
export const ROOM_ORIGIN_LIMIT = 100

function checkRoom(room: RoomSpec): void {
  const [lo, hi] = ROOM_SIZE_RANGE
  if (!room.size.every((x) => Number.isFinite(x) && x >= lo && x <= hi)) throw new Error(`방 크기는 각 축 ${lo}~${hi} m 여야 합니다`)
  if (!room.origin.every((x) => Number.isFinite(x) && Math.abs(x) <= ROOM_ORIGIN_LIMIT))
    throw new Error(`방 위치는 각 축 ±${ROOM_ORIGIN_LIMIT} m 안이어야 합니다`)
}

/** 방 넣기·바꾸기 (null = 지우기) */
export function setRoom(scene: SpeakerScene, room: RoomSpec | null): SpeakerScene {
  if (room === null) {
    if (!scene.room) return scene
    const next: { -readonly [K in keyof SpeakerScene]: SpeakerScene[K] } = { ...scene }
    delete next.room
    return next
  }
  checkRoom(room)
  return { ...scene, room }
}

function requireRoom(scene: SpeakerScene): RoomSpec {
  if (!scene.room) throw new Error('방이 없습니다. 먼저 방을 넣어 주세요')
  return scene.room
}

/** 방 치수 바꾸기 (origin = 최소 모서리는 그대로 → 뒷벽·옆벽·바닥 거리 유지) */
export function resizeRoom(scene: SpeakerScene, size: Vec3): SpeakerScene {
  const room = requireRoom(scene)
  const s: Vec3 = [Number(size[0].toFixed(4)), Number(size[1].toFixed(4)), Number(size[2].toFixed(4))]
  if (s.every((x, i) => x === room.size[i])) return scene
  return setRoom(scene, { ...room, size: s })
}

/** 면 재질 바꾸기 */
export function setRoomSurface(scene: SpeakerScene, face: FaceId, material: RoomSurfaceMaterialId): SpeakerScene {
  const room = requireRoom(scene)
  const s = room.surfaces
  if (s[face] === material) return scene
  const pick = (f: FaceId) => (f === face ? material : s[f])
  const surfaces = { '-x': pick('-x'), '+x': pick('+x'), '-y': pick('-y'), '+y': pick('+y'), '-z': pick('-z'), '+z': pick('+z') }
  return setRoom(scene, { ...room, surfaces })
}

/** 모든 상자의 월드 축 정렬 경계 (yaw 포함 모서리 8개). 상자가 없으면 청취점 한 점 */
export function speakerBounds(scene: SpeakerScene): Box3 {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const e of scene.enclosures)
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const p = localToWorld(e, [(sx * e.size[0]) / 2, (sy * e.size[1]) / 2, (sz * e.size[2]) / 2])
          for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a], p[a])
            max[a] = Math.max(max[a], p[a])
          }
        }
  if (!Number.isFinite(min[0])) {
    const p = scene.listening.position
    return { min: p, max: p }
  }
  return { min: min as unknown as Vec3, max: max as unknown as Vec3 }
}

/**
 * 스피커 배치 (방 기준 거리) [m]
 *   back: 스피커 뒷면 → 뒷벽 (−z), side: 스피커 −x 면 → −x 옆벽, stand: 바닥 → 상자 밑면 (스탠드 높이)
 */
export interface RoomPlacement {
  readonly back: number
  readonly side: number
  readonly stand: number
}

/** 지금 방에서의 스피커 배치 거리 (방이 없으면 null) */
export function roomPlacement(scene: SpeakerScene): RoomPlacement | null {
  const room = scene.room
  if (!room) return null
  const b = speakerBounds(scene)
  return { back: b.min[2] - room.origin[2], side: b.min[0] - room.origin[0], stand: b.min[1] - room.origin[1] }
}

/** 스피커 배치 거리를 주면 방 origin 을 옮긴다 (스피커·청취점은 그대로). 빠진 값은 지금 값 유지 */
export function placeRoom(scene: SpeakerScene, patch: Partial<RoomPlacement>, step = 0): SpeakerScene {
  const room = requireRoom(scene)
  const cur = roomPlacement(scene)!
  const next = { ...cur, ...patch }
  const b = speakerBounds(scene)
  const span = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  const want = [next.side, next.stand, next.back]
  const names = ['옆벽까지 거리', '스탠드 높이', '뒷벽까지 거리']
  want.forEach((d, a) => {
    if (!Number.isFinite(d) || d < 0) throw new Error(`${names[a]}는 0 이상이어야 합니다`)
    if (d + span[a] > room.size[a] + 1e-9) throw new Error(`${names[a]} ${d.toFixed(2)} m 이면 스피커가 방을 넘습니다`)
  })
  const origin: Vec3 = [
    snap(b.min[0] - next.side, step),
    snap(b.min[1] - next.stand, step),
    snap(b.min[2] - next.back, step),
  ]
  if (origin.every((x, i) => x === room.origin[i])) return scene
  return setRoom(scene, { ...room, origin })
}
