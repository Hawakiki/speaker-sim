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
  dividerFrame,
  dot,
  faceFrame,
  footprintRadius,
  innerSize,
  mountFrame,
  mountPose,
  rotateYaw,
  scale,
  worldToLocal,
  type Box3,
  type Frame,
} from '../scene/geometry'
import type {
  Chamber,
  Connector,
  Divider,
  DriverRole,
  Enclosure,
  FaceId,
  Mount,
  Side,
  SpeakerScene,
  Vec3,
} from '../scene/types'
import type { BoxFill } from '../sim/boxFill'
import type { PortCrossSection } from '../sim/systems/vented'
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

/** 장면 안 모든 id (상자·칸막이·챔버·연결체·크로스오버 소자) */
export function allIds(scene: SpeakerScene): Set<string> {
  const ids = new Set<string>()
  for (const e of scene.enclosures) {
    ids.add(e.id)
    for (const d of e.dividers) ids.add(d.id)
  }
  for (const c of scene.chambers) ids.add(c.id)
  for (const c of scene.connectors) ids.add(c.id)
  for (const p of scene.network.parts) ids.add(p.id)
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

function radiusOf(scene: SpeakerScene, c: Connector): number {
  try {
    return footprintRadius(scene, c)
  } catch {
    return 0
  }
}

/** uv 를 면 범위 안으로 (차지 반경 포함). 면보다 크면 0 */
export function clampUv(frame: Frame, r: number, uv: UV): [number, number] {
  const hu = Math.max(0, frame.halfExtents[0] - r)
  const hv = Math.max(0, frame.halfExtents[1] - r)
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

/** 같은 자리의 다른 연결체와 겹치지 않는 가장 가까운 uv (격자 step 위). 없으면 null */
export function findFreeSpot(
  scene: SpeakerScene,
  target: MountTarget,
  r: number,
  uv: UV,
  excludeId?: string,
  step = 0.01,
): [number, number] | null {
  const f = targetFrame(scene, target)
  const key = targetKey(target)
  const others = scene.connectors
    .filter((c) => c.id !== excludeId && targetKey(targetOf(c.mount)) === key)
    .map((c) => ({ uv: c.mount.uv, r: radiusOf(scene, c) }))
  const hu = f.halfExtents[0] - r
  const hv = f.halfExtents[1] - r
  if (hu < -1e-9 || hv < -1e-9) return null
  const bands = dividerBands(findEnclosure(scene, target.enclosureId), target)
  const free = (p: UV) =>
    Math.abs(p[0]) <= hu + 1e-9 &&
    Math.abs(p[1]) <= hv + 1e-9 &&
    others.every((o) => Math.hypot(o.uv[0] - p[0], o.uv[1] - p[1]) >= o.r + r - 1e-9) &&
    bands.every((b) => Math.abs(b.ku * p[0] + b.kv * p[1] - b.c) >= b.half + r - 1e-9)
  const start = clampUv(f, r, uv)
  if (free(start)) return start
  const rings = Math.ceil((2 * Math.max(hu, hv)) / step) + 1
  for (let k = 1; k <= rings; k++) {
    const cand: [number, number][] = []
    for (let i = -k; i <= k; i++)
      for (const j of Math.abs(i) === k ? Array.from({ length: 2 * k + 1 }, (_, n) => n - k) : [-k, k])
        cand.push(clampUv(f, r, [snap(start[0] + i * step, 1e-6), snap(start[1] + j * step, 1e-6)]))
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
    const uv = clampUv(mountFrame(scene, c), radiusOf(scene, c), c.mount.uv)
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

/** 상자 삭제 (그 챔버·연결체도 함께) */
export function deleteEnclosure(scene: SpeakerScene, id: string): SpeakerScene {
  findEnclosure(scene, id)
  const gone = new Set(scene.chambers.filter((c) => c.enclosureId === id).map((c) => c.id))
  const touches = (s: Side) => s.kind === 'chamber' && gone.has(s.chamberId)
  return pruneModels({
    ...scene,
    enclosures: scene.enclosures.filter((e) => e.id !== id),
    chambers: scene.chambers.filter((c) => c.enclosureId !== id),
    connectors: scene.connectors.filter((c) => c.mount.enclosureId !== id && !touches(c.sideA) && !touches(c.sideB)),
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
 * 연결체는 월드 위치를 최대한 유지하도록 uv 를 다시 투영하고 면 안으로 clamp. 칸막이는 at 비율 유지.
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

  // 연결체 월드 위치 유지 → 새 평면에 투영
  const connectors = next.connectors.map((c) => {
    if (c.mount.enclosureId !== id) return c
    const p = mountPose(scene, c).position
    const f = mountFrame(next, c)
    const d: Vec3 = [p[0] - f.center[0], p[1] - f.center[1], p[2] - f.center[2]]
    const uv = clampUv(f, radiusOf(next, c), [Number(dot(d, f.u).toFixed(9)), Number(dot(d, f.v).toFixed(9))])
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
  return {
    ...scene,
    enclosures: [...scene.enclosures, ne],
    chambers: [...scene.chambers, ...chambers],
    connectors: [...scene.connectors, ...connectors],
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
  return t.kind === 'port' ? '포트' : '패시브 라디에이터'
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

function nameWithNumber(scene: SpeakerScene, base: string): string {
  const names = new Set(scene.connectors.map((c) => c.name))
  if (!names.has(base)) return base
  for (let k = 2; ; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`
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

/**
 * 연결체 추가. 양면은 기하에서 자동 결정, 드라이버는 앰프에 병렬 (+ = ampNode, − = gnd).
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
  if (t.kind === 'driver')
    c = {
      id,
      name,
      kind: 'driver',
      modelId: t.modelId,
      mount: mount0,
      ...sides0,
      reversed: false,
      terminals: { plus: next.network.ampNode, minus: 'gnd' },
    }
  else if (t.kind === 'port') c = { id, name, kind: 'port', mount: mount0, ...sides0, crossSection: t.crossSection, length: t.length }
  else c = { id, name, ...t, kind: 'pr', mount: mount0, ...sides0 }
  const r = radiusOf(next, c)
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
  const p = clampUv(mountFrame(scene, c), radiusOf(scene, c), [snap(uv[0], step), snap(uv[1], step)])
  const mount: Mount = { ...c.mount, uv: p }
  if (sameMount(mount, c.mount)) return scene
  return replaceConnector(scene, { ...c, mount, ...resolveSides(scene, mount) })
}

/** 다른 면/칸막이로 옮기기. uv 없으면 지금 uv 를 쓰고, 겹치면 가까운 빈 자리 */
export function remountConnector(scene: SpeakerScene, id: string, target: MountTarget, uv?: UV, step = 0): SpeakerScene {
  const c = findConnector(scene, id)
  const f = targetFrame(scene, target)
  const r = radiusOf(scene, c)
  const want: UV = uv ? [snap(uv[0], step), snap(uv[1], step)] : c.mount.uv
  const p = findFreeSpot(scene, target, r, want, id, step > 0 ? Math.max(step, 0.005) : 0.01) ?? clampUv(f, r, want)
  const mount = mountAt(target, p)
  if (sameMount(mount, c.mount)) return scene
  return replaceConnector(scene, { ...c, mount, ...resolveSides(scene, mount) })
}

/** 드라이버 뒤집기 (자석이 A면 쪽으로). 드라이버가 아니면 그대로 */
export function flipConnector(scene: SpeakerScene, id: string): SpeakerScene {
  const c = findConnector(scene, id)
  return c.kind === 'driver' ? replaceConnector(scene, { ...c, reversed: !c.reversed }) : scene
}

/** 연결체 복제 → 같은 자리 옆 빈 곳 */
export function duplicateConnector(scene: SpeakerScene, id: string, newId?: string): SpeakerScene {
  const c = findConnector(scene, id)
  const ids = allIds(scene)
  const nid = newId ?? uniqueId(ids, c.id)
  if (ids.has(nid)) throw new Error(`id ${nid} 가 이미 있습니다`)
  const target = targetOf(c.mount)
  const r = radiusOf(scene, c)
  const want: UV = [c.mount.uv[0] + 2 * r + 0.01, c.mount.uv[1]]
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
      nc = { ...nc, modelId: patch.modelId }
    }
    if (patch.reversed !== undefined && patch.reversed !== nc.reversed) nc = { ...nc, reversed: patch.reversed }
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
  const uv = clampUv(mountFrame(next, nc), radiusOf(next, nc), nc.mount.uv)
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
