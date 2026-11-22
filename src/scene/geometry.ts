/**
 * 장면 기하 계산 — 에디터와 물리 엔진이 함께 쓰는 기준 구현.
 *   - 상자 로컬 좌표: 상자 중심 원점, 축은 상자 축. 월드 = Y 축 yaw 회전 + position.
 *   - 칸(cell): 칸막이 축을 따라 − 쪽부터 0, 1, 2…
 *   - 면 좌표계: u × v = 바깥 법선 (types.ts Mount 주석과 동일).
 *   - 장착면 위 차지 영역: 사각 포트는 축 정렬 사각형 (u 방향 = crossSection.width, v 방향 = height),
 *     나머지 (원형 포트·드라이버·PR) 는 원. 면 범위·칸막이 걸침·겹침 검사가 이 모양을 그대로 쓴다.
 *     혼 통로는 입, 드라이버 앞 혼은 max(프레임, 장착면 자리 혼 단면 — 매립이면 입) (사각 입이면 사각형).
 */
import { hornPathLength } from '../sim/horn'
import { driverHornBodyVolume, hornHoleHalfSpan, hornInsideLength, passageBodyVolume } from './hornAcoustics'
import type { Connector, Divider, DriverModel, Enclosure, FaceId, SpeakerScene, Vec3 } from './types'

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

/** 장착면 위 차지 영역: 원 (반경 r) 또는 면 u·v 축에 정렬된 사각형 (반폭 hu, hv) [m] */
export type Footprint =
  | { readonly kind: 'circle'; readonly r: number }
  | { readonly kind: 'rect'; readonly hu: number; readonly hv: number }

/** 차지 영역: 사각 포트만 사각형 (u = width, v = height), 나머지는 footprintRadius 의 원 */
export function footprint(scene: SpeakerScene, c: Connector): Footprint {
  if (c.kind === 'port' && c.crossSection.shape === 'rect')
    return { kind: 'rect', hu: c.crossSection.width / 2, hv: c.crossSection.height / 2 }
  // 혼 통로: 입이 둥글면 (가로 = 세로) 원, 아니면 사각
  if (c.kind === 'horn' && c.spec.mouthWidth !== c.spec.mouthHeight)
    return { kind: 'rect', hu: c.spec.mouthWidth / 2, hv: c.spec.mouthHeight / 2 }
  // 드라이버 + 사각 단면 혼: 프레임 원과 장착면 자리 혼 단면 (매립이면 입) 을 함께 덮는 사각형
  if (c.kind === 'driver' && c.horn && c.horn.spec.mouthWidth !== c.horn.spec.mouthHeight) {
    const r = modelOf(scene, c).geometry.frameDiameter / 2
    const [hu, hv] = hornHoleHalfSpan(c.horn)
    return { kind: 'rect', hu: Math.max(r, hu), hv: Math.max(r, hv) }
  }
  return { kind: 'circle', r: footprintRadius(scene, c) }
}

function modelOf(scene: SpeakerScene, c: Extract<Connector, { kind: 'driver' }>): DriverModel {
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) throw new Error(`${c.id}: 드라이버 모델 ${c.modelId} 없음`)
  return m
}

/** 연결체가 붙은 면 (또는 칸막이) 의 두께 [m] */
function mountThickness(scene: SpeakerScene, c: Connector): number {
  const m = c.mount
  const e = enclosureOf(scene, m.enclosureId)
  return m.kind === 'face' ? e.wall : (e.dividers.find((d) => d.id === m.dividerId)?.thickness ?? 0)
}

/** 차지 영역의 u, v 방향 반폭 [m] (원이면 둘 다 r) */
export function footprintHalfSpan(fp: Footprint): readonly [number, number] {
  return fp.kind === 'circle' ? [fp.r, fp.r] : [fp.hu, fp.hv]
}

/**
 * 같은 면 위 두 차지 영역이 겹치는지 (중심 uv 차 du, dv). 맞닿기만 하면 겹침 아님 (1e-9 여유).
 *   원-원: 중심 거리 < r1 + r2,  사각-사각: |du| < hu1 + hu2 그리고 |dv| < hv1 + hv2,
 *   사각-원: 사각형에서 원 중심까지 최단 거리 < r
 */
export function footprintsOverlap(a: Footprint, b: Footprint, du: number, dv: number): boolean {
  const eps = 1e-9
  if (a.kind === 'circle' && b.kind === 'circle') return Math.hypot(du, dv) < a.r + b.r - eps
  if (a.kind === 'rect' && b.kind === 'rect') return Math.abs(du) < a.hu + b.hu - eps && Math.abs(dv) < a.hv + b.hv - eps
  const rect = a.kind === 'rect' ? a : (b as Extract<Footprint, { kind: 'rect' }>)
  const circ = a.kind === 'circle' ? a : (b as Extract<Footprint, { kind: 'circle' }>)
  const dx = Math.max(0, Math.abs(du) - rect.hu)
  const dy = Math.max(0, Math.abs(dv) - rect.hv)
  return Math.hypot(dx, dy) < circ.r - eps
}

/** 장착면 위 차지 반경 [m] (원으로 근사 — 사각 포트는 외접원. 검사는 footprint 를 쓴다) */
export function footprintRadius(scene: SpeakerScene, c: Connector): number {
  switch (c.kind) {
    case 'driver': {
      const r = modelOf(scene, c).geometry.frameDiameter / 2
      if (!c.horn) return r
      // 드라이버 + 혼: max(프레임, 장착면 자리 혼 단면) — 매립 혼은 입, 돌출 혼은 면을 지나는 단면 (면 앞에 뜬 입은
      // 면을 차지하지 않는다 — 떠 있는 입끼리·다른 부품과의 겹침은 에디터 hornProblems 가 따로 본다). 사각은 외접원
      const [hu, hv] = hornHoleHalfSpan(c.horn)
      const s = c.horn.spec
      return s.mouthWidth === s.mouthHeight ? Math.max(r, hu) : Math.hypot(Math.max(r, hu), Math.max(r, hv))
    }
    case 'pr':
      return c.frameDiameter / 2
    case 'port':
      return c.crossSection.shape === 'round'
        ? c.crossSection.diameter / 2
        : Math.hypot(c.crossSection.width, c.crossSection.height) / 2
    case 'horn':
      return c.spec.mouthWidth === c.spec.mouthHeight ? c.spec.mouthWidth / 2 : Math.hypot(c.spec.mouthWidth, c.spec.mouthHeight) / 2
  }
}

/**
 * 연결체 몸통이 차지하는 부피와 그 부피가 들어가는 쪽.
 *   드라이버: 자석·바스켓 = 진동판 뒤 → reversed 가 아니면 B면 쪽, reversed 면 A면 쪽
 *   포트: 관이 벽(또는 칸막이) 두께를 지나 B면 쪽으로 들어감. 관 벽 두께는 무시 (공기 단면 × 안쪽 길이)
 *   PR: 무시 (자석 없음)
 *   드라이버 앞 혼: 상자 안에 든 몸통 (벽 두께 뒤 x ∈ [0, length − protrusion − 벽]) 의 ∫S dx 를 드라이버 몸통에 더함
 *   혼 통로: 벽 두께 뒤 혼 전체의 ∫S dx (접은 혼도 같음 — 경로 모양은 자유). 혼 벽 두께는 무시
 */
export function bodyDisplacement(
  scene: SpeakerScene,
  c: Connector,
): { readonly volume: number; readonly side: 'A' | 'B' } | null {
  switch (c.kind) {
    case 'driver': {
      const m = modelOf(scene, c)
      const horn = c.horn ? driverHornBodyVolume(c.horn, mountThickness(scene, c)) : 0
      return { volume: m.geometry.displacement + horn, side: c.reversed ? 'A' : 'B' }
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
    case 'horn':
      return { volume: passageBodyVolume(c.spec, mountThickness(scene, c)), side: 'B' }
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

  const placed: { c: Connector; key: string; uv: readonly [number, number]; fp: Footprint }[] = []
  for (const c of scene.connectors) {
    const e = enclosureOf(scene, c.mount.enclosureId)
    const f = mountFrame(scene, c)
    const fp = footprint(scene, c)
    const [hu, hv] = footprintHalfSpan(fp)
    const [pu, pv] = c.mount.uv
    if (Math.abs(pu) + hu > f.halfExtents[0] + 1e-9 || Math.abs(pv) + hv > f.halfExtents[1] + 1e-9)
      issues.push(`${c.id}: 장착면 밖으로 나감`)
    const key = c.mount.kind === 'face' ? `${e.id}:${c.mount.face}` : `${e.id}:${c.mount.dividerId}`
    for (const o of placed)
      if (o.key === key && footprintsOverlap(o.fp, fp, o.uv[0] - pu, o.uv[1] - pv)) issues.push(`${c.id}: ${o.c.id} 와 겹침`)
    placed.push({ c, key, uv: c.mount.uv, fp })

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

    issues.push(...clearanceIssues(scene, c))
  }

  return issues
}

/**
 * 배플을 뚫는 구멍 반경 [m]: 드라이버 컷아웃, 포트 차지 반경, PR 은 프레임의 90 % 로 근사.
 * 드라이버 + 혼: max(컷아웃, 장착면 자리 혼 단면 — 매립 입이면 입, 사각은 외접원)
 */
export function holeRadius(scene: SpeakerScene, c: Connector): number {
  if (c.kind === 'driver') {
    const r = modelOf(scene, c).geometry.cutoutDiameter / 2
    if (!c.horn) return r
    const [hu, hv] = hornHoleHalfSpan(c.horn)
    return Math.max(r, hu === hv ? hu : Math.hypot(hu, hv))
  }
  if (c.kind === 'pr') return (c.frameDiameter / 2) * 0.9
  return footprintRadius(scene, c)
}

/** 장착면에서 상자 안쪽으로 들어가는 몸통 깊이 [m] 와 그 쪽 (A/B). 없으면 null */
function bodyDepth(scene: SpeakerScene, c: Connector): { readonly depth: number; readonly side: 'A' | 'B' } | null {
  if (c.kind === 'driver') {
    const m = modelOf(scene, c)
    // 앞 혼: 드라이버는 목 뒤 → 벽 뒤 혼 길이 (length − protrusion − 벽) 만큼 더 깊이 들어감
    const horn = c.horn ? Math.max(0, hornInsideLength(c.horn) - mountThickness(scene, c)) : 0
    return { depth: m.geometry.depth + horn, side: c.reversed ? 'A' : 'B' }
  }
  if (c.kind === 'port') return { depth: Math.max(0, c.length - mountThickness(scene, c)), side: 'B' }
  // 접히지 않은 혼 통로는 곧게 안으로 뻗음. 접은 혼은 경로가 자유라 깊이 검사 안 함 (몸통 부피만 뺌)
  if (c.kind === 'horn' && !c.spec.folded)
    return { depth: Math.max(0, hornPathLength(c.spec) - mountThickness(scene, c)), side: 'B' }
  return null
}

/**
 * 실제로 만들 수 없는 배치:
 *   - 구멍이 칸막이에 걸침 → 두 공기 방이 구멍(바스켓)으로 이어져 칸막이가 의미 없음
 *   - 자석·바스켓·포트 관이 반대쪽 벽이나 칸막이에 닿음
 */
function clearanceIssues(scene: SpeakerScene, c: Connector): string[] {
  const issues: string[] = []
  const e = enclosureOf(scene, c.mount.enclosureId)
  const divAxis = dividerAxis(e)
  const body = bodyDepth(scene, c)
  const mm = (x: number) => (x * 1000).toFixed(0)

  if (c.mount.kind === 'face') {
    const n = FACE_AXES[c.mount.face][0]
    const a = absAxis(n)
    const sign = n[a]
    const local = worldToLocal(e, mountPose(scene, c).position)

    if (divAxis !== null && divAxis !== a) {
      // 칸막이 축 방향 구멍 반폭: 원이면 반경, 사각 포트면 칸막이 축과 나란한 면 축(u 또는 v)의 반폭
      const fp = footprint(scene, c)
      const rh =
        fp.kind === 'rect' ? (absAxis(FACE_AXES[c.mount.face][1]) === divAxis ? fp.hu : fp.hv) : holeRadius(scene, c)
      const what = fp.kind === 'rect' ? `반폭 ${mm(rh)} mm` : `반경 ${mm(rh)} mm`
      for (const d of e.dividers) {
        const gap = Math.abs(local[divAxis] - dividerCoord(e, d)) - d.thickness / 2
        if (gap < rh - 1e-9)
          issues.push(`${c.id}: 구멍(${what})이 칸막이 ${d.id} 에 걸침 — 두 공기 방이 구멍으로 이어짐`)
      }
    }

    // 바깥면 배치에서 B면 = 상자 안쪽. reversed 드라이버는 몸통이 바깥(A)이라 검사 안 함
    if (body && body.side === 'B') {
      const inner = sign * (e.size[a] / 2 - e.wall)
      const probe: [number, number, number] = [local[0], local[1], local[2]]
      probe[a] = inner - sign * 1e-6
      const cell = cellAtLocal(e, probe)
      if (cell >= 0) {
        const b = cellBounds(e, cell)
        const avail = Math.abs(inner - (sign > 0 ? b.min[a] : b.max[a]))
        if (body.depth > avail + 1e-9)
          issues.push(`${c.id}: 몸통 깊이 ${mm(body.depth)} mm 가 안쪽 여유 ${mm(avail)} mm 보다 김 — 반대쪽 벽/칸막이에 닿음`)
      }
    }
  } else if (body) {
    const divId = c.mount.dividerId
    const d = e.dividers.find((x) => x.id === divId)
    if (d) {
      const a = AXIS_INDEX[d.axis]
      const dc = dividerCoord(e, d)
      const cells = dividerCells(e, d.id)
      const avail =
        body.side === 'A' ? cellBounds(e, cells.a).max[a] - (dc + d.thickness / 2) : dc - d.thickness / 2 - cellBounds(e, cells.b).min[a]
      if (body.depth > avail + 1e-9)
        issues.push(`${c.id}: 몸통 깊이 ${mm(body.depth)} mm 가 칸 여유 ${mm(avail)} mm 보다 김 — 벽에 닿음`)
    }
  }
  return issues
}
