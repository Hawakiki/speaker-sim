/**
 * 장면 기하 계산 — 에디터와 물리 엔진이 함께 쓰는 기준 구현.
 *   - 상자 로컬 좌표: 상자 중심 원점, 축은 상자 축. 월드 = Y 축 yaw 회전 + position.
 *   - 칸(cell): 칸막이 축을 따라 − 쪽부터 0, 1, 2…
 *   - 면 좌표계: u × v = 바깥 법선 (types.ts Mount 주석과 동일).
 */
import type { Connector, Divider, Enclosure, FaceId, SpeakerScene, Vec3 } from './types'

type Axis = 0 | 1 | 2
const AXIS_INDEX: Readonly<Record<'x' | 'y' | 'z', Axis>> = { x: 0, y: 1, z: 2 }

export interface Box3 {
  readonly min: Vec3
  readonly max: Vec3
}

/** 평면 위 2D 좌표계 (월드) */
export interface Frame {
  /** 평면 중심 [m] */
  readonly center: Vec3
  /** 바깥(A면) 법선, 단위 벡터 */
  readonly normal: Vec3
  readonly u: Vec3
  readonly v: Vec3
  /** u, v 방향 반폭 [m] */
  readonly halfExtents: readonly [number, number]
}

// ---------------------------------------------------------------------------
// 벡터 유틸
// ---------------------------------------------------------------------------

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2])

/** 상자 로컬 방향 → 월드 방향 (Y 축 yaw 회전) */
export function rotateYaw(v: Vec3, yawDeg: number): Vec3 {
  const t = (yawDeg * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]
}

/** 상자 로컬 점 → 월드 점 */
export function localToWorld(e: Enclosure, p: Vec3): Vec3 {
  return add(e.position, rotateYaw(p, e.yawDeg))
}

/** 월드 점 → 상자 로컬 점 */
export function worldToLocal(e: Enclosure, p: Vec3): Vec3 {
  const d: Vec3 = [p[0] - e.position[0], p[1] - e.position[1], p[2] - e.position[2]]
  return rotateYaw(d, -e.yawDeg)
}

// ---------------------------------------------------------------------------
// 면 / 칸막이 좌표계
// ---------------------------------------------------------------------------

/** 면별 로컬 (법선, u, v). u × v = 법선 */
const FACE_AXES: Readonly<Record<FaceId, readonly [Vec3, Vec3, Vec3]>> = {
  '+z': [
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
  ],
  '-z': [
    [0, 0, -1],
    [-1, 0, 0],
    [0, 1, 0],
  ],
  '+x': [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  '-x': [
    [-1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  '+y': [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, -1],
  ],
  '-y': [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
}

function absAxis(v: Vec3): Axis {
  return v[0] !== 0 ? 0 : v[1] !== 0 ? 1 : 2
}

/** 상자 바깥면 좌표계 (월드). 반폭은 바깥 치수 기준 */
export function faceFrame(e: Enclosure, face: FaceId): Frame {
  const [n, u, v] = FACE_AXES[face]
  const half = scale(e.size, 0.5)
  const centerLocal = scale(n, half[absAxis(n)])
  return {
    center: localToWorld(e, centerLocal),
    normal: rotateYaw(n, e.yawDeg),
    u: rotateYaw(u, e.yawDeg),
    v: rotateYaw(v, e.yawDeg),
    halfExtents: [half[absAxis(u)], half[absAxis(v)]],
  }
}

/** 내부 치수 [m] */
export function innerSize(e: Enclosure): Vec3 {
  return [e.size[0] - 2 * e.wall, e.size[1] - 2 * e.wall, e.size[2] - 2 * e.wall]
}

function sortedDividers(e: Enclosure): Divider[] {
  return [...e.dividers].sort((a, b) => a.at - b.at)
}

/** 칸막이 중심의 로컬 좌표 (축 방향 성분) */
function dividerCoord(e: Enclosure, d: Divider): number {
  const L = innerSize(e)[AXIS_INDEX[d.axis]]
  return -L / 2 + d.at * L
}

/** 칸막이 평면 좌표계 (월드). 법선 = + 축, 반폭 = 내부 치수 */
export function dividerFrame(e: Enclosure, dividerId: string): Frame {
  const d = e.dividers.find((x) => x.id === dividerId)
  if (!d) throw new Error(`${e.id}: 칸막이 ${dividerId} 없음`)
  const face: FaceId = d.axis === 'x' ? '+x' : d.axis === 'y' ? '+y' : '+z'
  const [n, u, v] = FACE_AXES[face]
  const inner = innerSize(e)
  const centerLocal = scale(n, dividerCoord(e, d))
  return {
    center: localToWorld(e, centerLocal),
    normal: rotateYaw(n, e.yawDeg),
    u: rotateYaw(u, e.yawDeg),
    v: rotateYaw(v, e.yawDeg),
    halfExtents: [inner[absAxis(u)] / 2, inner[absAxis(v)] / 2],
  }
}

// ---------------------------------------------------------------------------
// 칸 / 챔버 부피
// ---------------------------------------------------------------------------

/** 칸막이 축 (칸막이가 없으면 null). 첫 버전은 한 상자 안 칸막이 축이 모두 같아야 한다 */
export function dividerAxis(e: Enclosure): Axis | null {
  if (e.dividers.length === 0) return null
  const a = AXIS_INDEX[e.dividers[0].axis]
  if (e.dividers.some((d) => AXIS_INDEX[d.axis] !== a)) throw new Error(`${e.id}: 칸막이 축이 섞여 있음 (미지원)`)
  return a
}

/** 칸의 로컬 AABB (공기 영역) */
export function cellBounds(e: Enclosure, cell: number): Box3 {
  const inner = innerSize(e)
  const min: [number, number, number] = [-inner[0] / 2, -inner[1] / 2, -inner[2] / 2]
  const max: [number, number, number] = [inner[0] / 2, inner[1] / 2, inner[2] / 2]
  const axis = dividerAxis(e)
  if (axis === null) {
    if (cell !== 0) throw new Error(`${e.id}: 칸막이가 없는데 칸 ${cell}`)
    return { min, max }
  }
  const divs = sortedDividers(e)
  if (!(cell >= 0 && cell <= divs.length)) throw new Error(`${e.id}: 칸 ${cell} 범위 밖`)
  if (cell > 0) min[axis] = dividerCoord(e, divs[cell - 1]) + divs[cell - 1].thickness / 2
  if (cell < divs.length) max[axis] = dividerCoord(e, divs[cell]) - divs[cell].thickness / 2
  if (!(max[axis] > min[axis])) throw new Error(`${e.id}: 칸 ${cell} 의 두께가 0 이하 (칸막이 겹침)`)
  return { min, max }
}

export function boxVolume(b: Box3): number {
  return (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2])
}

/** 로컬 점이 속한 칸 (내부 공기 영역 밖이면 −1). 칸막이 판 안의 점도 −1 */
export function cellAtLocal(e: Enclosure, p: Vec3): number {
  const n = e.dividers.length + 1
  for (let c = 0; c < n; c++) {
    const b = cellBounds(e, c)
    if (p.every((x, i) => x >= b.min[i] - 1e-12 && x <= b.max[i] + 1e-12)) return c
  }
  return -1
}

/** 칸막이 양옆 칸: A(+축) 쪽, B(−축) 쪽 */
export function dividerCells(e: Enclosure, dividerId: string): { readonly a: number; readonly b: number } {
  const k = sortedDividers(e).findIndex((d) => d.id === dividerId)
  if (k < 0) throw new Error(`${e.id}: 칸막이 ${dividerId} 없음`)
  return { a: k + 1, b: k }
}

// ---------------------------------------------------------------------------
// 연결체 배치
// ---------------------------------------------------------------------------

export function enclosureOf(scene: SpeakerScene, id: string): Enclosure {
  const e = scene.enclosures.find((x) => x.id === id)
  if (!e) throw new Error(`상자 ${id} 없음`)
  return e
}

/** 연결체가 붙은 평면 좌표계 */
export function mountFrame(scene: SpeakerScene, c: Connector): Frame {
  const e = enclosureOf(scene, c.mount.enclosureId)
  return c.mount.kind === 'face' ? faceFrame(e, c.mount.face) : dividerFrame(e, c.mount.dividerId)
}

export interface Pose {
  /** 장착면 위 연결체 중심 [m] (월드) */
  readonly position: Vec3
  /** A면 방향 (월드 단위 벡터) */
  readonly normal: Vec3
  readonly u: Vec3
  readonly v: Vec3
}

/** 연결체 장착 위치·방향 (월드). 음향 중심 깊이·reversed 처리는 물리 모듈 몫 */
export function mountPose(scene: SpeakerScene, c: Connector): Pose {
  const f = mountFrame(scene, c)
  const [pu, pv] = c.mount.uv
  return { position: add(f.center, add(scale(f.u, pu), scale(f.v, pv))), normal: f.normal, u: f.u, v: f.v }
}

/** 장착면 위 차지 반경 [m] (원으로 근사) */
export function footprintRadius(scene: SpeakerScene, c: Connector): number {
  switch (c.kind) {
    case 'driver': {
      const m = scene.driverModels.find((x) => x.id === c.modelId)
      if (!m) throw new Error(`${c.id}: 드라이버 모델 ${c.modelId} 없음`)
      return m.geometry.frameDiameter / 2
    }
    case 'pr':
      return c.frameDiameter / 2
    case 'port':
      return c.crossSection.shape === 'round'
        ? c.crossSection.diameter / 2
        : Math.hypot(c.crossSection.width, c.crossSection.height) / 2
  }
}

/**
 * 연결체 몸통이 차지하는 부피와 그 부피가 들어가는 쪽.
 *   드라이버: 자석·바스켓 = 진동판 뒤 → reversed 가 아니면 B면 쪽, reversed 면 A면 쪽
 *   포트: 관이 벽(또는 칸막이) 두께를 지나 B면 쪽으로 들어감. 관 벽 두께는 무시 (공기 단면 × 안쪽 길이)
 *   PR: 무시 (자석 없음)
 */
export function bodyDisplacement(
  scene: SpeakerScene,
  c: Connector,
): { readonly volume: number; readonly side: 'A' | 'B' } | null {
  switch (c.kind) {
    case 'driver': {
      const m = scene.driverModels.find((x) => x.id === c.modelId)
      if (!m) throw new Error(`${c.id}: 드라이버 모델 ${c.modelId} 없음`)
      return { volume: m.geometry.displacement, side: c.reversed ? 'A' : 'B' }
    }
    case 'port': {
      const m = c.mount
      const e = enclosureOf(scene, m.enclosureId)
      const wallT = m.kind === 'face' ? e.wall : (e.dividers.find((d) => d.id === m.dividerId)?.thickness ?? 0)
      const area =
        c.crossSection.shape === 'round'
          ? (Math.PI * c.crossSection.diameter ** 2) / 4
          : c.crossSection.width * c.crossSection.height
      return { volume: area * Math.max(0, c.length - wallT), side: 'B' }
    }
    case 'pr':
      return null
  }
}

/** 챔버 순부피 [m³] = 칸 부피 − 몸통 부피들 + extraVolume */
export function chamberVolume(scene: SpeakerScene, chamberId: string): number {
  const ch = scene.chambers.find((x) => x.id === chamberId)
  if (!ch) throw new Error(`챔버 ${chamberId} 없음`)
  let V = boxVolume(cellBounds(enclosureOf(scene, ch.enclosureId), ch.cell)) + (ch.extraVolume ?? 0)
  for (const c of scene.connectors) {
    const body = bodyDisplacement(scene, c)
    if (!body) continue
    const side = body.side === 'A' ? c.sideA : c.sideB
    if (side.kind === 'chamber' && side.chamberId === chamberId) V -= body.volume
  }
  return V
}

// ---------------------------------------------------------------------------
// 형상 검사
// ---------------------------------------------------------------------------

/** 칸 → 챔버 id */
function chamberOfCell(scene: SpeakerScene, enclosureId: string, cell: number): string | undefined {
  return scene.chambers.find((c) => c.enclosureId === enclosureId && c.cell === cell)?.id
}

/**
 * 형상 문제 목록 (없으면 []).
 *   - 칸마다 챔버가 정확히 하나
 *   - 배치가 면/칸막이 범위 안 (차지 반경 포함)
 *   - 같은 면 위 연결체끼리 겹침 없음
 *   - A면/B면이 실제로 맞닿은 칸의 챔버(또는 바깥)와 일치
 *   - 챔버 순부피 > 0
 */
export function geometryIssues(scene: SpeakerScene): string[] {
  const issues: string[] = []

  for (const e of scene.enclosures) {
    let axisOk = true
    try {
      dividerAxis(e)
    } catch (err) {
      issues.push((err as Error).message)
      axisOk = false
    }
    if (!axisOk) continue
    for (let cell = 0; cell <= e.dividers.length; cell++) {
      const n = scene.chambers.filter((c) => c.enclosureId === e.id && c.cell === cell).length
      if (n !== 1) issues.push(`${e.id}: 칸 ${cell} 에 챔버가 ${n}개 (정확히 1개여야 함)`)
      try {
        cellBounds(e, cell)
      } catch (err) {
        issues.push((err as Error).message)
      }
    }
  }
  if (issues.length > 0) return issues

  for (const ch of scene.chambers) {
    const V = chamberVolume(scene, ch.id)
    if (!(V > 0)) issues.push(`${ch.id}: 순부피가 0 이하 (${V.toExponential(2)} m³)`)
  }

  const placed: { c: Connector; key: string; uv: readonly [number, number]; r: number }[] = []
  for (const c of scene.connectors) {
    const e = enclosureOf(scene, c.mount.enclosureId)
    const f = mountFrame(scene, c)
    const r = footprintRadius(scene, c)
    const [pu, pv] = c.mount.uv
    if (Math.abs(pu) + r > f.halfExtents[0] + 1e-9 || Math.abs(pv) + r > f.halfExtents[1] + 1e-9)
      issues.push(`${c.id}: 장착면 밖으로 나감`)
    const key = c.mount.kind === 'face' ? `${e.id}:${c.mount.face}` : `${e.id}:${c.mount.dividerId}`
    for (const o of placed)
      if (o.key === key && Math.hypot(o.uv[0] - pu, o.uv[1] - pv) < o.r + r - 1e-9) issues.push(`${c.id}: ${o.c.id} 와 겹침`)
    placed.push({ c, key, uv: c.mount.uv, r })

    // 맞닿은 칸 확인
    let expectA: string | 'outside' | undefined
    let expectB: string | 'outside' | undefined
    if (c.mount.kind === 'face') {
      expectA = 'outside'
      // 면 바로 안쪽 점이 속한 칸
      const local = worldToLocal(e, add(mountPose(scene, c).position, scale(f.normal, -(e.wall + 1e-6))))
      expectB = chamberOfCell(scene, e.id, cellAtLocal(e, local))
    } else {
      const cells = dividerCells(e, c.mount.dividerId)
      expectA = chamberOfCell(scene, e.id, cells.a)
      expectB = chamberOfCell(scene, e.id, cells.b)
    }
    const sideId = (s: Connector['sideA']) => (s.kind === 'outside' ? 'outside' : s.chamberId)
    if (sideId(c.sideA) !== expectA) issues.push(`${c.id}: A면이 ${expectA ?? '?'} 에 닿아야 함 (지정: ${sideId(c.sideA)})`)
    if (sideId(c.sideB) !== expectB) issues.push(`${c.id}: B면이 ${expectB ?? '?'} 에 닿아야 함 (지정: ${sideId(c.sideB)})`)
  }

  return issues
}
