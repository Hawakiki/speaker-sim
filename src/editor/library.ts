/**
 * 라이브러리 항목 (왼쪽 패널) 과 "추가" 동작 — 클릭(선택한 면에 추가)과 끌어 놓기가 같은 함수를 쓴다.
 */
import { DRIVER_LIBRARY } from '../scene/examples'
import { innerSize, worldToLocal } from '../scene/geometry'
import type { Enclosure, SpeakerScene, Vec3 } from '../scene/types'
import { diaphragmLabel } from './diaphragm'
import { addGrille } from './grille/ops'
import type { EditorHelpKey } from './help/editorHelpText'
import { DEFAULT_PR, DEFAULT_RECT_PORT, DEFAULT_ROUND_PORT, SNAP, type ConnectorTemplate, type MountTarget, type Selection } from './model'
import { addConnector, addDivider, addEnclosure, allIds, snap, suggestDividerAt, targetOf, uniqueId } from './ops'
import type { PickHit } from './pick'

export interface LibraryItem {
  readonly id: string
  readonly label: string
  /** 한 줄 요약 (크기 등) */
  readonly detail: string
  readonly help: EditorHelpKey
  readonly kind: 'connector' | 'box' | 'divider' | 'grille'
  readonly template?: ConnectorTemplate
}

const mm = (m: number) => `${Math.round(m * 1000)} mm`

export const LIBRARY: readonly LibraryItem[] = [
  ...DRIVER_LIBRARY.map(
    (m): LibraryItem => ({
      id: `driver:${m.id}`,
      label: m.name,
      detail: m.coaxial
        ? `동축 LF ${diaphragmLabel(m.geometry.diaphragm, m.material)} + HF ${diaphragmLabel(m.coaxial.diaphragm, m.coaxial.material)} · 프레임 ${mm(m.geometry.frameDiameter)} · Fs ${m.ts.Fs} Hz · 뒤 밀폐`
        : `${diaphragmLabel(m.geometry.diaphragm, m.material)} · 프레임 ${mm(m.geometry.frameDiameter)} · Fs ${m.ts.Fs} Hz · Sd ${Math.round(m.ts.Sd * 1e4)} cm²${m.sealedRear ? ' · 뒤 밀폐' : ''}`,
      help: m.coaxial ? 'libCoax' : 'libDriver',
      kind: 'connector',
      template: { kind: 'driver', modelId: m.id },
    }),
  ),
  { id: 'port-round', label: '원형 포트', detail: '지름 50 mm · 길이 120 mm', help: 'libPortRound', kind: 'connector', template: DEFAULT_ROUND_PORT },
  { id: 'port-rect', label: '사각 포트', detail: '150 × 30 mm · 길이 150 mm', help: 'libPortRect', kind: 'connector', template: DEFAULT_RECT_PORT },
  { id: 'pr', label: '패시브 라디에이터 8"', detail: '프레임 210 mm · Sd 214 cm²', help: 'libPR', kind: 'connector', template: DEFAULT_PR },
  { id: 'box', label: '상자', detail: '300 × 400 × 300 mm · MDF 18 mm', help: 'libBox', kind: 'box' },
  { id: 'divider', label: '칸막이', detail: '상자 안을 둘로 나눔', help: 'libDivider', kind: 'divider' },
  { id: 'grille', label: '그릴', detail: '면 전체 · 천 · 깊이 15 mm · 프레임 15 mm', help: 'libGrille', kind: 'grille' },
]

/** 끌어 놓기 dataTransfer 형식 */
export const DRAG_MIME = 'application/x-speaker-sim-item'

export interface AddResult {
  readonly scene: SpeakerScene
  readonly selection: Selection
  readonly message: string
}

/** 선택 상태에서 "선택한 면에 추가" 의 대상 자리 */
export function addTargetFor(scene: SpeakerScene, sel: Selection): MountTarget | null {
  if (sel?.kind === 'enclosure') return { kind: 'face', enclosureId: sel.id, face: sel.face ?? '+z' }
  if (sel?.kind === 'divider') return { kind: 'divider', enclosureId: sel.enclosureId, dividerId: sel.id }
  if (sel?.kind === 'connector') {
    const c = scene.connectors.find((x) => x.id === sel.id)
    return c ? targetOf(c.mount) : null
  }
  if (sel?.kind === 'chamber') {
    const ch = scene.chambers.find((x) => x.id === sel.id)
    return ch ? { kind: 'face', enclosureId: ch.enclosureId, face: '+z' } : null
  }
  if (sel?.kind === 'grille') {
    const g = scene.grilles?.find((x) => x.id === sel.id)
    return g ? { kind: 'face', enclosureId: g.enclosureId, face: g.face } : null
  }
  const e = scene.enclosures[0]
  return e ? { kind: 'face', enclosureId: e.id, face: '+z' } : null
}

function enclosureForDivider(scene: SpeakerScene, sel: Selection): Enclosure | undefined {
  const id =
    sel?.kind === 'enclosure'
      ? sel.id
      : sel?.kind === 'divider'
        ? sel.enclosureId
        : sel?.kind === 'connector'
          ? scene.connectors.find((c) => c.id === sel.id)?.mount.enclosureId
          : sel?.kind === 'chamber'
            ? scene.chambers.find((c) => c.id === sel.id)?.enclosureId
            : sel?.kind === 'grille'
              ? scene.grilles?.find((g) => g.id === sel.id)?.enclosureId
              : scene.enclosures[0]?.id
  return scene.enclosures.find((e) => e.id === id)
}

/** 기존 상자 오른쪽 빈 바닥 (x) */
function freeFloorX(scene: SpeakerScene): number {
  let x = -Infinity
  for (const e of scene.enclosures) x = Math.max(x, e.position[0] + Math.hypot(e.size[0], e.size[2]) / 2)
  return Number.isFinite(x) ? snap(x + 0.25, SNAP) : 0
}

function addBox(scene: SpeakerScene, at?: Vec3): AddResult {
  const id = uniqueId(scene, 'box')
  const h = 0.4
  const position: Vec3 = at ? [snap(at[0], SNAP), h / 2, snap(at[2], SNAP)] : [freeFloorX(scene), h / 2, 0]
  const next = addEnclosure(scene, { id, position, size: [0.3, h, 0.3] })
  return { scene: next, selection: { kind: 'enclosure', id }, message: '상자를 추가했습니다' }
}

function addConn(scene: SpeakerScene, item: LibraryItem, target: MountTarget, uv: readonly [number, number]): AddResult {
  if (!item.template) throw new Error('부품 정보가 없습니다')
  const base = item.template.kind === 'driver' ? 'driver' : item.template.kind
  const id = uniqueId(allIds(scene), base)
  const next = addConnector(scene, { id, template: item.template, target, uv, step: SNAP })
  const c = next.connectors.find((x) => x.id === id)
  return { scene: next, selection: { kind: 'connector', id }, message: `${c?.name ?? item.label} 을(를) 추가했습니다` }
}

function addDiv(scene: SpeakerScene, e: Enclosure, axis: 'x' | 'y' | 'z', at: number): AddResult {
  const id = uniqueId(scene, `${e.id}-div`)
  const next = addDivider(scene, e.id, { id, axis, at })
  return { scene: next, selection: { kind: 'divider', enclosureId: e.id, id }, message: '칸막이를 추가했습니다. 새 공기 방이 생겼습니다' }
}

/** 그릴 달기 (면 전체 기본값, editor/grille/ops) — 상자 바깥면만 */
function addGrilleAt(scene: SpeakerScene, target: MountTarget): AddResult {
  if (target.kind !== 'face') throw new Error('그릴은 상자 바깥면에만 달 수 있습니다')
  const r = addGrille(scene, target.enclosureId, target.face)
  return { scene: r.scene, selection: { kind: 'grille', id: r.id }, message: '그릴을 달았습니다. 인스펙터에서 모양·재질을 고르세요' }
}

/** 클릭: 선택한 면(또는 선택한 상자)에 추가 */
export function addFromLibrary(scene: SpeakerScene, item: LibraryItem, sel: Selection): AddResult {
  if (item.kind === 'box') return addBox(scene)
  if (item.kind === 'grille') {
    const target = addTargetFor(scene, sel)
    if (!target) throw new Error('그릴을 달 상자가 없습니다. 먼저 상자를 추가하세요')
    return addGrilleAt(scene, target)
  }
  if (item.kind === 'divider') {
    const e = enclosureForDivider(scene, sel)
    if (!e) throw new Error('칸막이를 넣을 상자가 없습니다. 먼저 상자를 추가하세요')
    const face = sel?.kind === 'enclosure' ? sel.face : undefined
    const axis = e.dividers[0]?.axis ?? (face ? (face[1] as 'x' | 'y' | 'z') : 'z')
    return addDiv(scene, e, axis, suggestDividerAt(e, axis))
  }
  const target = addTargetFor(scene, sel)
  if (!target) throw new Error('부품을 붙일 상자가 없습니다. 먼저 상자를 추가하세요')
  return addConn(scene, item, target, [0, 0])
}

/** 끌어 놓기: 광선이 맞은 자리(또는 바닥)에 추가 */
export function dropFromLibrary(scene: SpeakerScene, item: LibraryItem, hit: PickHit | null, floor: Vec3 | null): AddResult {
  if (item.kind === 'box') {
    if (!floor) throw new Error('상자는 바닥 위에 놓아 주세요')
    return addBox(scene, floor)
  }
  if (!hit) throw new Error('상자 면 위에 놓아 주세요')
  if (item.kind === 'connector') return addConn(scene, item, hit.target, hit.uv)
  if (item.kind === 'grille') return addGrilleAt(scene, hit.target)
  const e = scene.enclosures.find((x) => x.id === hit.target.enclosureId)
  if (!e) throw new Error('상자를 찾지 못했습니다')
  const faceAxis = hit.target.kind === 'face' ? (hit.target.face[1] as 'x' | 'y' | 'z') : null
  const axis = e.dividers[0]?.axis ?? faceAxis ?? 'z'
  if (faceAxis && faceAxis !== axis) {
    // 옆면에 놓으면 그 점을 지나가게
    const a = ({ x: 0, y: 1, z: 2 } as const)[axis]
    const L = innerSize(e)[a]
    const p = worldToLocal(e, hit.point)
    return addDiv(scene, e, axis, Math.min(0.95, Math.max(0.05, (p[a] + L / 2) / L)))
  }
  return addDiv(scene, e, axis, suggestDividerAt(e, axis))
}
