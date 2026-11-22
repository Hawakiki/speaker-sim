/**
 * 그릴 편집 연산 (순수 함수, 실패는 Error). 형상 규칙은 scene/grille.ts 의 다각형 기하를 그대로 쓴다.
 *   - 외곽은 장착면 안 (면 밖 금지), 다각형은 자기 교차 금지·점 3개 이상
 *   - 프레임 폭을 깎은 안쪽 (개구) 이 남아야 함, 모서리 둥글기 ≤ min(프레임 깊이, 폭)
 * 정보 제공만 — 자동으로 "좋은 그릴" 을 고르지 않는다.
 */
import { faceFrame } from '../../scene/geometry'
import {
  ccw,
  erodePolygon,
  GRILLE_MATERIALS,
  grilleOpening,
  grilleOutline,
  outlinePolygon,
  polygonArea,
  polygonSelfIntersects,
  usesOpenings,
  type Pt,
} from '../../scene/grille'
import type { FaceId, Grille, GrilleMaterialId, GrilleMaterialSpec, GrilleShape, SpeakerScene } from '../../scene/types'
import { allIds, snap, uniqueId } from '../ops'

/** 새 그릴 기본값: 천, 깊이 15 mm, 프레임 폭 15 mm, 날카로운 모서리, 외곽 모서리 반지름 10 mm */
export const GRILLE_DEFAULTS = { standoff: 0.015, frameWidth: 0.015, frameEdgeRadius: 0, cornerRadius: 0.01 } as const

/** 범위 [m] (화면 칸의 min/max 와 같은 값) */
export const STANDOFF_RANGE = [0, 0.08] as const
export const FRAME_WIDTH_RANGE = [0, 0.1] as const
export const EDGE_RADIUS_MAX = 0.05
export const THICKNESS_RANGE = [0.05e-3, 0.06] as const
export const OPEN_AREA_RANGE = [0.02, 0.95] as const
export const HOLE_RANGE = [0.2e-3, 0.03] as const
/** 다각형 점 개수 상한 (persist 와 같음) */
export const MAX_POLYGON_POINTS = 200

export const MATERIAL_ORDER: readonly GrilleMaterialId[] = [
  'cloth',
  'sculptedFoam',
  'perforatedSteel',
  'metalMesh',
  'goldMesh',
  'woodSlats',
  'solidWood',
  'glass',
]

/** 면 반폭 [m] (u, v) */
export function faceHalf(scene: SpeakerScene, enclosureId: string, face: FaceId): readonly [number, number] {
  const e = scene.enclosures.find((x) => x.id === enclosureId)
  if (!e) throw new Error(`상자 ${enclosureId} 가 없습니다`)
  return faceFrame(e, face).halfExtents
}

/** 그릴 형상 문제 (없으면 []). 메시지는 "그릴 id: …" 로 시작 (정보줄에서 누르면 그 그릴을 고름) */
export function grilleIssues(scene: SpeakerScene, g: Grille): string[] {
  const out: string[] = []
  const e = scene.enclosures.find((x) => x.id === g.enclosureId)
  if (!e) return [`${g.id}: 그릴이 붙은 상자 ${g.enclosureId} 가 없습니다`]
  const s = g.shape
  if (s.kind === 'polygon') {
    if (s.points.length < 3) return [`${g.id}: 다각형은 점이 3개 이상이어야 합니다`]
    if (polygonSelfIntersects(s.points)) return [`${g.id}: 다각형 변이 서로 교차합니다 (꼬인 모양)`]
    if (!(Math.abs(polygonArea(s.points)) > 1e-8)) return [`${g.id}: 다각형 넓이가 0 입니다`]
  } else if (!(s.width > 0 && s.height > 0)) return [`${g.id}: 그릴 크기는 0 보다 커야 합니다`]
  const [hu, hv] = faceFrame(e, g.face).halfExtents
  const outer = grilleOutline(g)
  if (outer.some(([u, v]) => Math.abs(u) > hu + 1e-6 || Math.abs(v) > hv + 1e-6)) out.push(`${g.id}: 그릴이 면 밖으로 나갑니다`)
  if (!(g.standoff >= 0) || !(g.frameWidth >= 0) || !(g.frameEdgeRadius >= 0)) out.push(`${g.id}: 깊이·폭·둥글기는 0 이상이어야 합니다`)
  else if (!grilleOpening(g)) out.push(`${g.id}: 프레임 폭이 모양에 비해 넓어 소리가 나갈 구멍이 없습니다`)
  if (g.frameEdgeRadius > Math.min(g.standoff, g.frameWidth) + 1e-9)
    out.push(`${g.id}: 모서리 둥글기는 프레임 깊이와 폭보다 클 수 없습니다`)
  return out
}

function check(scene: SpeakerScene, g: Grille): void {
  const issues = grilleIssues(scene, g)
  if (issues.length > 0) throw new Error(issues[0].replace(`${g.id}: `, ''))
}

function findGrille(scene: SpeakerScene, id: string): Grille {
  const g = (scene.grilles ?? []).find((x) => x.id === id)
  if (!g) throw new Error(`그릴 ${id} 가 없습니다`)
  return g
}

function replace(scene: SpeakerScene, g: Grille): SpeakerScene {
  return { ...scene, grilles: (scene.grilles ?? []).map((x) => (x.id === g.id ? g : x)) }
}

/** 새 그릴 이름 "그릴", "그릴 2"… */
function grilleName(scene: SpeakerScene): string {
  const names = new Set((scene.grilles ?? []).map((g) => g.name))
  if (!names.has('그릴')) return '그릴'
  for (let k = 2; ; k++) if (!names.has(`그릴 ${k}`)) return `그릴 ${k}`
}

/** 면 전체를 덮는 기본 그릴 (둥근 사각, 천) */
export function defaultGrille(scene: SpeakerScene, id: string, enclosureId: string, face: FaceId): Grille {
  const [hu, hv] = faceHalf(scene, enclosureId, face)
  return {
    id,
    name: grilleName(scene),
    enclosureId,
    face,
    center: [0, 0],
    shape: { kind: 'rect', width: 2 * hu, height: 2 * hv, cornerRadius: Math.min(GRILLE_DEFAULTS.cornerRadius, hu, hv) },
    material: { material: 'cloth' },
    standoff: GRILLE_DEFAULTS.standoff,
    frameWidth: Math.min(GRILLE_DEFAULTS.frameWidth, hu / 2, hv / 2),
    frameEdgeRadius: GRILLE_DEFAULTS.frameEdgeRadius,
    attached: true,
  }
}

/** 그릴 달기 (면 전체 기본값). 새 id 를 돌려준다 */
export function addGrille(scene: SpeakerScene, enclosureId: string, face: FaceId, id?: string): { scene: SpeakerScene; id: string } {
  const nid = id ?? uniqueId(allIds(scene), 'grille')
  if (allIds(scene).has(nid)) throw new Error(`id ${nid} 가 이미 있습니다`)
  const g = defaultGrille(scene, nid, enclosureId, face)
  check(scene, g)
  return { scene: { ...scene, grilles: [...(scene.grilles ?? []), g] }, id: nid }
}

export function deleteGrille(scene: SpeakerScene, id: string): SpeakerScene {
  findGrille(scene, id)
  return { ...scene, grilles: (scene.grilles ?? []).filter((g) => g.id !== id) }
}

/** 떼기/달기 ("그릴 떼고 듣기") */
export function setGrilleAttached(scene: SpeakerScene, id: string, attached: boolean): SpeakerScene {
  const g = findGrille(scene, id)
  return g.attached === attached ? scene : replace(scene, { ...g, attached })
}

export interface GrillePatch {
  readonly name?: string
  readonly center?: readonly [number, number]
  readonly shape?: GrilleShape
  readonly standoff?: number
  readonly frameWidth?: number
  readonly frameEdgeRadius?: number
}

const inRange = (x: number, r: readonly [number, number], what: string) => {
  if (!Number.isFinite(x)) throw new Error(`${what} 가 숫자가 아닙니다`)
  if (x < r[0] - 1e-12 || x > r[1] + 1e-12) throw new Error(`${what} 는 ${r[0] * 1000}~${r[1] * 1000} mm 여야 합니다`)
}

/** 이름·위치·모양·프레임 치수 변경 (면 밖·자기 교차·개구 없음이면 Error) */
export function updateGrille(scene: SpeakerScene, id: string, patch: GrillePatch): SpeakerScene {
  const g = findGrille(scene, id)
  let ng: Grille = g
  if (patch.name !== undefined && patch.name !== g.name) ng = { ...ng, name: patch.name.slice(0, 80) }
  if (patch.center) ng = { ...ng, center: [patch.center[0], patch.center[1]] }
  if (patch.shape) {
    const s = patch.shape
    if (s.kind === 'polygon') {
      if (s.points.length > MAX_POLYGON_POINTS) throw new Error(`점은 ${MAX_POLYGON_POINTS}개까지입니다`)
      ng = { ...ng, shape: { kind: 'polygon', points: s.points.map(([u, v]): [number, number] => [u, v]) } }
    } else if (s.kind === 'rect') {
      if (!(s.cornerRadius >= 0)) throw new Error('모서리 반지름은 0 이상이어야 합니다')
      if (s.cornerRadius > Math.min(s.width, s.height) / 2 + 1e-9) throw new Error('모서리 반지름은 가로·세로의 절반 이하여야 합니다')
      ng = { ...ng, shape: { ...s } }
    } else ng = { ...ng, shape: { ...s } }
  }
  if (patch.standoff !== undefined) {
    inRange(patch.standoff, STANDOFF_RANGE, '프레임 깊이')
    ng = { ...ng, standoff: patch.standoff }
  }
  if (patch.frameWidth !== undefined) {
    inRange(patch.frameWidth, FRAME_WIDTH_RANGE, '프레임 폭')
    ng = { ...ng, frameWidth: patch.frameWidth }
  }
  if (patch.frameEdgeRadius !== undefined) {
    inRange(patch.frameEdgeRadius, [0, EDGE_RADIUS_MAX], '모서리 둥글기')
    ng = { ...ng, frameEdgeRadius: patch.frameEdgeRadius }
  }
  if (ng === g) return scene
  check(scene, ng)
  return replace(scene, ng)
}

/** 중심 이동 (격자 step). 외곽이 면 안에 남도록 자른다 */
export function moveGrille(scene: SpeakerScene, id: string, center: readonly [number, number], step = 0): SpeakerScene {
  const g = findGrille(scene, id)
  const [hu, hv] = faceHalf(scene, g.enclosureId, g.face)
  const local = outlinePolygon(g.shape)
  const umin = Math.min(...local.map((p) => p[0]))
  const umax = Math.max(...local.map((p) => p[0]))
  const vmin = Math.min(...local.map((p) => p[1]))
  const vmax = Math.max(...local.map((p) => p[1]))
  const cl = (x: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, x)))
  const c: [number, number] = [
    cl(snap(center[0], step), -hu - umin, hu - umax),
    cl(snap(center[1], step), -hv - vmin, hv - vmax),
  ]
  if (c[0] === g.center[0] && c[1] === g.center[1]) return scene
  return updateGrille(scene, id, { center: c })
}

/** 재질 바꾸기: 다른 재질로 가면 선택 치수는 비운다 (새 재질 기본값) */
export function setGrilleMaterial(scene: SpeakerScene, id: string, material: GrilleMaterialId): SpeakerScene {
  const g = findGrille(scene, id)
  if (g.material.material === material) return scene
  return replace(scene, { ...g, material: { material } })
}

export interface GrilleMaterialPatch {
  /** null = 기본값으로 */
  readonly thickness?: number | null
  readonly openArea?: number | null
  readonly holeSize?: number | null
}

/** 선택 치수 (두께·열린 비율·구멍 크기). 열린 비율·구멍은 타공판·메쉬·나무 살만 */
export function updateGrilleMaterial(scene: SpeakerScene, id: string, patch: GrilleMaterialPatch): SpeakerScene {
  const g = findGrille(scene, id)
  const m: { -readonly [K in keyof GrilleMaterialSpec]: GrilleMaterialSpec[K] } = { ...g.material }
  const set = (key: 'thickness' | 'openArea' | 'holeSize', v: number | null | undefined, r: readonly [number, number], what: string) => {
    if (v === undefined) return
    if (v === null) {
      delete m[key]
      return
    }
    if (!Number.isFinite(v) || v < r[0] - 1e-12 || v > r[1] + 1e-12) throw new Error(`${what} 범위 밖입니다`)
    m[key] = v
  }
  set('thickness', patch.thickness, THICKNESS_RANGE, '두께')
  if ((patch.openArea !== undefined || patch.holeSize !== undefined) && !usesOpenings(g.material.material))
    throw new Error(`${GRILLE_MATERIALS[g.material.material].name} 은(는) 열린 비율·구멍 크기를 쓰지 않습니다`)
  set('openArea', patch.openArea, OPEN_AREA_RANGE, '열린 비율')
  set('holeSize', patch.holeSize, HOLE_RANGE, '구멍 크기')
  return replace(scene, { ...g, material: m })
}

// ---------------------------------------------------------------------------
// 모양 프리셋
// ---------------------------------------------------------------------------

export type ShapePreset = 'roundRect' | 'ellipse' | 'hexagon' | 'star' | 'heart'

export const SHAPE_PRESET_LABEL: Readonly<Record<ShapePreset, string>> = {
  roundRect: '둥근 사각',
  ellipse: '타원',
  hexagon: '육각형',
  star: '별 (오목)',
  heart: '하트',
}

/** 0.01 mm 반올림 (−0 은 0 으로 — JSON 왕복에서 −0 이 0 이 되므로) */
const round = (x: number) => Number(x.toFixed(5)) || 0

/** 반폭 (hu, hv) 상자 안에 맞춘 모양 (그릴 중심 기준) */
export function shapePreset(preset: ShapePreset, hu: number, hv: number): GrilleShape {
  const r = Math.min(hu, hv)
  switch (preset) {
    case 'roundRect':
      return { kind: 'rect', width: 2 * hu, height: 2 * hv, cornerRadius: Math.min(GRILLE_DEFAULTS.cornerRadius, hu, hv) }
    case 'ellipse':
      return { kind: 'ellipse', width: 2 * hu, height: 2 * hv }
    case 'hexagon':
      return {
        kind: 'polygon',
        points: Array.from({ length: 6 }, (_, i): [number, number] => {
          const a = (Math.PI / 3) * i
          return [round(r * Math.cos(a)), round(r * Math.sin(a))]
        }),
      }
    case 'star':
      return {
        kind: 'polygon',
        points: Array.from({ length: 10 }, (_, i): [number, number] => {
          const a = Math.PI / 2 + (Math.PI / 5) * i
          const k = i % 2 === 0 ? r : 0.45 * r
          return [round(k * Math.cos(a)), round(k * Math.sin(a))]
        }),
      }
    case 'heart': {
      // 하트 = 두 원 (중심 (±0.45r, 0.3r), 반지름 0.5r) 의 위쪽 호 + 아래 꼭짓점 (0, −r) 으로 가는 접선.
      // 두 원이 겹쳐 가운데 홈이 유한한 각도라 프레임 깎기가 된다 (매개 하트 곡선은 홈이 뾰족해서 깎이지 않음).
      const cx = 0.45 * r
      const cy = 0.3 * r
      const rho = 0.5 * r
      const tip: [number, number] = [0, -r]
      const dx = tip[0] - cx
      const dy = tip[1] - cy
      const tangent = Math.atan2(dy, dx) + Math.acos(rho / Math.hypot(dx, dy)) // 바깥쪽 접점 각
      const cusp = Math.atan2(cy + Math.sqrt(rho * rho - cx * cx) - cy, -cx) // 두 원의 위쪽 교점 각 (오른쪽 원 기준)
      const n = 12
      const right: [number, number][] = []
      for (let i = 0; i <= n; i++) {
        const a = tangent + ((cusp - tangent) * i) / n
        right.push([cx + rho * Math.cos(a), cy + rho * Math.sin(a)])
      }
      // 꼭짓점 → 오른쪽 호 (아래 → 위 → 홈) → 왼쪽 호 (거울, 홈 → 위 → 아래) : 반시계
      const left = right
        .slice(0, -1)
        .reverse()
        .map(([x, y]): [number, number] => [-x, y])
      const pts = [tip, ...right, ...left].map(([x, y]): [number, number] => [round(x), round(y)])
      return { kind: 'polygon', points: ccw(pts) as [number, number][] }
    }
  }
}

/** 모양 바꾸기: 지금 외곽 크기 (없으면 면) 안에 프리셋을 맞춘다. 프레임 폭이 너무 넓으면 줄인다 */
export function applyShapePreset(scene: SpeakerScene, id: string, preset: ShapePreset): SpeakerScene {
  const g = findGrille(scene, id)
  const [fu, fv] = faceHalf(scene, g.enclosureId, g.face)
  const local = outlinePolygon(g.shape)
  const hu = Math.min(fu - Math.abs(g.center[0]), Math.max(...local.map((p) => Math.abs(p[0]))))
  const hv = Math.min(fv - Math.abs(g.center[1]), Math.max(...local.map((p) => Math.abs(p[1]))))
  const shape = shapePreset(preset, hu, hv)
  let frameWidth = g.frameWidth
  const outer = outlinePolygon(shape)
  while (frameWidth > 0.001 && !erodePolygon(outer, frameWidth)) frameWidth = Number((frameWidth * 0.7).toFixed(4))
  const frameEdgeRadius = Math.min(g.frameEdgeRadius, frameWidth, g.standoff)
  const next = replace(scene, { ...g, frameWidth, frameEdgeRadius })
  return updateGrille(next, id, { shape })
}

/** 다각형 점 글자 ("u, v" mm 한 줄에 하나) → 점 [m]. 실패하면 Error */
export function parsePointsMm(text: string): [number, number][] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (lines.length > MAX_POLYGON_POINTS) throw new Error(`점은 ${MAX_POLYGON_POINTS}개까지입니다`)
  return lines.map((l, i) => {
    const m = l.replace('−', '-').split(/[\s,;]+/).filter(Boolean)
    const u = Number(m[0])
    const v = Number(m[1])
    if (m.length !== 2 || !Number.isFinite(u) || !Number.isFinite(v)) throw new Error(`${i + 1}번째 줄: "u, v" 숫자 두 개를 적어 주세요`)
    return [u / 1000, v / 1000]
  })
}

/** 점 [m] → 글자 (mm, 소수 1자리) */
export function formatPointsMm(points: readonly Pt[]): string {
  return points.map(([u, v]) => `${Number((u * 1000).toFixed(1))}, ${Number((v * 1000).toFixed(1))}`).join('\n')
}
