/**
 * 포인터 광선 → 장착 자리·uv (순수 계산, three 없이). 라이브러리 끌어 놓기와 면 넘기기 끌기에 쓴다.
 * 상자 로컬로 광선을 옮긴 뒤 바깥면 6장 + 칸막이 평면과 교차해 가장 가까운 것을 고른다.
 * 숨긴 면(단면 보기)은 건너뛰므로 안쪽 칸막이·반대편 벽 안쪽에 놓을 수 있다.
 */
import { dividerFrame, dot, faceFrame, innerSize, rotateYaw, worldToLocal } from '../scene/geometry'
import type { Enclosure, FaceId, SpeakerScene, Vec3 } from '../scene/types'
import type { MountTarget, Selection } from './model'
import { FACES } from './model'

export interface PickHit {
  readonly target: MountTarget
  readonly uv: readonly [number, number]
  /** 광선 매개변수 (원점에서 거리, dir 이 단위 벡터일 때 [m]) */
  readonly t: number
  /** 맞은 점 (월드) */
  readonly point: Vec3
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const AXIS_OF_FACE = (f: FaceId) => ({ x: 0, y: 1, z: 2 })[f[1] as 'x' | 'y' | 'z']

/** 한 상자와 광선의 가장 가까운 장착 자리 (없으면 null) */
export function pickEnclosure(
  e: Enclosure,
  origin: Vec3,
  dir: Vec3,
  hiddenFaces: readonly FaceId[] = [],
  excludeFace?: FaceId,
): PickHit | null {
  const o = worldToLocal(e, origin)
  const d = rotateYaw(dir, -e.yawDeg)
  const half = [e.size[0] / 2, e.size[1] / 2, e.size[2] / 2]
  let best: { t: number; target: MountTarget } | null = null
  const eps = 1e-9

  const consider = (t: number, target: MountTarget) => {
    if (!(t > eps) || (best && t >= best.t)) return
    best = { t, target }
  }

  for (const face of FACES) {
    if (hiddenFaces.includes(face) || face === excludeFace) continue
    const a = AXIS_OF_FACE(face)
    if (Math.abs(d[a]) < 1e-12) continue
    const plane = (face[0] === '+' ? 1 : -1) * half[a]
    const t = (plane - o[a]) / d[a]
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]
    if ([0, 1, 2].every((i) => i === a || Math.abs(p[i]) <= half[i] + 1e-9))
      consider(t, { kind: 'face', enclosureId: e.id, face })
  }

  const inner = innerSize(e)
  for (const dv of e.dividers) {
    const a = AXIS_OF_FACE(`+${dv.axis}` as FaceId)
    if (Math.abs(d[a]) < 1e-12) continue
    const plane = -inner[a] / 2 + dv.at * inner[a]
    const t = (plane - o[a]) / d[a]
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]
    if ([0, 1, 2].every((i) => i === a || Math.abs(p[i]) <= inner[i] / 2 + 1e-9))
      consider(t, { kind: 'divider', enclosureId: e.id, dividerId: dv.id })
  }

  const hit = best as { t: number; target: MountTarget } | null
  if (!hit) return null
  const point: Vec3 = [origin[0] + dir[0] * hit.t, origin[1] + dir[1] * hit.t, origin[2] + dir[2] * hit.t]
  const f = hit.target.kind === 'face' ? faceFrame(e, hit.target.face) : dividerFrame(e, hit.target.dividerId)
  const rel = sub(point, f.center)
  return { target: hit.target, uv: [dot(rel, f.u), dot(rel, f.v)], t: hit.t, point }
}

/** 장면 전체에서 가장 가까운 자리 */
export function pickScene(scene: SpeakerScene, origin: Vec3, dir: Vec3, hiddenFaces: readonly FaceId[] = []): PickHit | null {
  let best: PickHit | null = null
  for (const e of scene.enclosures) {
    const h = pickEnclosure(e, origin, dir, hiddenFaces)
    if (h && (!best || h.t < best.t)) best = h
  }
  return best
}

/** 광선과 바닥(y = 0) 교점. 위로 향하거나 평행하면 null */
export function pickFloor(origin: Vec3, dir: Vec3): Vec3 | null {
  if (!(dir[1] < -1e-9)) return null
  const t = -origin[1] / dir[1]
  if (!(t > 0)) return null
  return [origin[0] + dir[0] * t, 0, origin[2] + dir[2] * t]
}

/** 광선 위에서 직선(축) 에 가장 가까운 점의 축 매개변수 s (axisPoint + s·axisDir). 평행이면 null */
export function closestOnAxis(axisPoint: Vec3, axisDir: Vec3, origin: Vec3, dir: Vec3): number | null {
  // 두 직선 최근접: w0 = P0 − Q0, a = u·u, b = u·v, c = v·v, d = u·w0, e = v·w0, s = (b·e − c·d)/(a·c − b²)
  const w0 = sub(axisPoint, origin)
  const a = dot(axisDir, axisDir)
  const b = dot(axisDir, dir)
  const c = dot(dir, dir)
  const d = dot(axisDir, w0)
  const e = dot(dir, w0)
  const den = a * c - b * b
  if (Math.abs(den) < 1e-12) return null
  return (b * e - c * d) / den
}

/**
 * 문제 메시지 → 선택할 객체. 메시지는 "<id>: …" 꼴 (geometry/validate 공통),
 * "id 중복: <id> (…)" 는 그 id.
 */
export function issueTarget(scene: SpeakerScene, message: string): Selection {
  const m = /^id 중복: (.+?) \(/.exec(message) ?? /^([^:\s]+):/.exec(message)
  if (!m) return null
  const id = m[1]
  if (scene.connectors.some((c) => c.id === id)) return { kind: 'connector', id }
  if (scene.enclosures.some((e) => e.id === id)) return { kind: 'enclosure', id }
  if (scene.chambers.some((c) => c.id === id)) return { kind: 'chamber', id }
  if (scene.grilles?.some((g) => g.id === id)) return { kind: 'grille', id }
  for (const e of scene.enclosures)
    if (e.dividers.some((d) => d.id === id)) return { kind: 'divider', enclosureId: e.id, id }
  return null
}
