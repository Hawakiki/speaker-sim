import { footprint, footprintsOverlap, geometryIssues, localToWorld, type Footprint } from '../scene/geometry'
import { distanceToBoundary, grilleOpening, grilleOutline, pointInPolygon } from '../scene/grille'
import type { Connector, DriverConnector, SpeakerScene } from '../scene/types'
import { grilleIssues } from './grille/ops'
import { hornSpecIssues } from './horn/section'
import { validateSceneRefs } from '../scene/validate'
import { insideRoom } from '../room/geometry'
import { footprintOf, hornBlockReason, ROOM_SIZE_RANGE } from './ops'
import { orphanGroups, orphanMessage } from './orphanXover'

/**
 * 두 검사의 문제 (형상 검사가 던지면 그 메시지) + 방 배치 문제.
 * room = false 면 방 배치 문제는 빼고 본다 (방 모드가 아닐 때 응답 계산을 막지 않게).
 */
export function sceneProblems(scene: SpeakerScene, options: { readonly room?: boolean } = {}): string[] {
  const refs = validateSceneRefs(scene)
  if (refs.length > 0) return refs // 참조가 깨지면 형상 계산이 의미 없음
  let out: string[]
  try {
    out = [...geometryIssues(scene), ...grilleProblems(scene), ...hornProblems(scene)]
  } catch (e) {
    return [(e as Error).message]
  }
  return options.room === false ? out : [...out, ...roomProblems(scene)]
}

/** 그릴 형상 문제 (면 밖, 다각형 꼬임, 열린 곳 없음, 상자 없음) — 계산을 막는다 */
export function grilleProblems(scene: SpeakerScene): string[] {
  return (scene.grilles ?? []).flatMap((g) => grilleIssues(scene, g))
}

const mountKey = (c: Connector) =>
  `${c.mount.enclosureId}:${c.mount.kind === 'face' ? c.mount.face : c.mount.dividerId}`

/** 장면 기하(geometry.footprint) 의 차지 영역 — 장착면 자리 혼 단면까지 (면 앞에 뜬 돌출 입은 모름). 모델이 없으면 반경 0 */
function sceneFootprint(scene: SpeakerScene, c: Connector): Footprint {
  try {
    return footprint(scene, c)
  } catch {
    return { kind: 'circle', r: 0 }
  }
}

const mm = (x: number) => (x * 1000).toFixed(0)

/**
 * 혼 문제 (계산을 막는다):
 *   - 혼 값 범위 (가져온 파일), 동축·뒤집은 드라이버에 단 혼 (계약 위반), 돌출 길이 범위
 *   - 돌출해 면 앞에 뜬 입이 다른 부품과 겹침 (장면 기하는 장착면 자리 단면만 본다)
 * 장착면 밖·겹침 (장착면 자리 단면 = 매립이면 입)·몸통 깊이·접지 않은 혼 통로 길이는 geometryIssues 가 혼까지 보므로
 * 여기서 다시 내지 않는다 (sceneProblems 에 한 번만).
 */
export function hornProblems(scene: SpeakerScene): string[] {
  const out: string[] = []
  const list = scene.connectors
  for (let i = 0; i < list.length; i++) {
    const c = list[i]
    const spec = c.kind === 'horn' ? c.spec : c.kind === 'driver' ? c.horn?.spec : undefined
    if (!spec) continue
    const bad = hornSpecIssues(spec)
    for (const msg of bad) out.push(`${c.id}: ${msg}`)
    if (bad.length > 0) continue
    if (c.kind === 'driver') {
      const h = c.horn!
      const why = hornBlockReason(scene, c)
      if (why) out.push(`${c.id}: ${why}`)
      if (!(h.protrusion >= 0 && h.protrusion <= spec.length)) out.push(`${c.id}: 돌출 길이는 0 이상, 혼 길이 이하여야 합니다`)
      // 장착면 밖·몸통 깊이는 geometryIssues 가 혼까지 본다 (footprint = max(프레임, 장착면 자리 혼 단면),
      // bodyDepth = 드라이버 + 벽 뒤 혼 길이) → 여기서 다시 내지 않는다
    }
    // 접지 않은 혼 통로 길이도 geometry.clearanceIssues 가 본다
  }
  // 겹침: 어느 한쪽이라도 드라이버 혼이 있는 쌍만, 장면 기하가 이미 겹침으로 알린 쌍은 빼고
  const hasHorn = (c: Connector): c is DriverConnector => c.kind === 'driver' && c.horn !== undefined
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]
      const b = list[j]
      if ((!hasHorn(a) && !hasHorn(b)) || mountKey(a) !== mountKey(b)) continue
      const du = a.mount.uv[0] - b.mount.uv[0]
      const dv = a.mount.uv[1] - b.mount.uv[1]
      if (footprintsOverlap(sceneFootprint(scene, a), sceneFootprint(scene, b), du, dv)) continue
      if (!footprintsOverlap(footprintOf(scene, a), footprintOf(scene, b), du, dv)) continue
      const [h, o] = hasHorn(b) ? [b, a] : [a, b]
      out.push(`${h.id}: 혼 입이 ${o.id} 와 겹침`)
    }
  return out
}

/** 계산은 막지 않는 혼 정보 (압축 드라이버를 혼 없이 씀, 목과 출구 크기가 다름) */
export interface HornWarning {
  readonly connectorId: string
  readonly message: string
}

export function hornWarnings(scene: SpeakerScene): HornWarning[] {
  const out: HornWarning[] = []
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const cmp = scene.driverModels.find((m) => m.id === c.modelId)?.compression
    if (!cmp) continue
    if (!c.horn)
      out.push({ connectorId: c.id, message: `${c.name}: 압축 드라이버에 혼이 없습니다 — 작은 출구 구멍만 배플에 뚫린 셈입니다` })
    else if (Math.abs(c.horn.spec.throatDiameter - cmp.exitDiameter) > 1e-4)
      out.push({
        connectorId: c.id,
        message: `${c.name}: 혼 목 ${mm(c.horn.spec.throatDiameter)} mm 가 드라이버 출구 ${mm(cmp.exitDiameter)} mm 와 다릅니다`,
      })
  }
  return out
}

/** 계산은 막지 않는 그릴 경고: 프레임이 진동판·포트를 가림 (붙은 그릴만) */
export interface GrilleWarning {
  readonly grilleId: string
  readonly connectorId: string
  /** 'partial' = 일부 가림 (그릴 효과는 계산), 'covered' = 중심이 프레임 밑 (그릴 효과 없이 계산) */
  readonly kind: 'partial' | 'covered'
  readonly message: string
}

/** 방사 개구 반경 [m]: 드라이버·PR = Sd 원, 포트 = 단면 (사각은 외접원) */
function apertureRadius(scene: SpeakerScene, c: Connector): number {
  if (c.kind === 'pr') return Math.sqrt(c.Sd / Math.PI)
  if (c.kind === 'port') return c.crossSection.shape === 'round' ? c.crossSection.diameter / 2 : Math.hypot(c.crossSection.width, c.crossSection.height) / 2
  if (c.kind === 'horn') return Math.hypot(c.spec.mouthWidth, c.spec.mouthHeight) / 2
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  return m ? Math.sqrt(m.ts.Sd / Math.PI) : 0
}

export function grilleWarnings(scene: SpeakerScene): GrilleWarning[] {
  const out: GrilleWarning[] = []
  for (const g of scene.grilles ?? []) {
    if (!g.attached || grilleIssues(scene, g).length > 0) continue
    const outer = grilleOutline(g)
    const opening = grilleOpening(g)
    if (!opening) continue
    for (const c of scene.connectors) {
      if (c.mount.kind !== 'face' || c.mount.enclosureId !== g.enclosureId || c.mount.face !== g.face) continue
      const q = c.mount.uv
      const r = apertureRadius(scene, c)
      const what = c.kind === 'port' ? '포트' : '진동판'
      if (pointInPolygon(q, opening)) {
        if (distanceToBoundary(q, opening) < r - 1e-9)
          out.push({ grilleId: g.id, connectorId: c.id, kind: 'partial', message: `${g.id}: 프레임이 ${c.name} ${what}를 일부 가립니다` })
      } else if (pointInPolygon(q, outer) || distanceToBoundary(q, outer) < r - 1e-9)
        out.push({
          grilleId: g.id,
          connectorId: c.id,
          kind: 'covered',
          message: `${g.id}: 프레임이 ${c.name} ${what}를 가립니다 (가운데가 막 밖이라 그릴 효과 없이 계산)`,
        })
    }
  }
  return out
}

/**
 * 방 배치 문제: 상자 모서리 (8개, yaw 포함) 나 청취점이 방 안쪽 밖이면 (벽을 뚫거나 방 밖) 문제.
 * 메시지는 "상자 id: …" 로 시작 → 정보줄에서 누르면 그 상자를 고른다.
 */
export function roomProblems(scene: SpeakerScene): string[] {
  const room = scene.room
  if (!room) return []
  const out: string[] = []
  const [lo, hi] = ROOM_SIZE_RANGE
  if (room.size.some((x) => !(x >= lo && x <= hi))) out.push(`방 크기는 각 축 ${lo}~${hi} m 여야 합니다`)
  for (const e of scene.enclosures) {
    let outside = 0
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const p = localToWorld(e, [(sx * e.size[0]) / 2, (sy * e.size[1]) / 2, (sz * e.size[2]) / 2])
          if (!insideRoom(room, p, -1e-9)) outside++
        }
    if (outside === 8) out.push(`${e.id}: 상자가 방 밖에 있습니다`)
    else if (outside > 0) out.push(`${e.id}: 상자가 방 벽을 뚫었습니다 (방을 옮기거나 키우세요)`)
  }
  if (!insideRoom(room, scene.listening.position)) out.push('청취점이 방 밖에 있습니다')
  return out
}

/** 계산은 막지 않는 망 경고 (유령 가지). partIds = "지우기" 로 지울 소자 */
export interface NetworkWarning {
  readonly id: string
  readonly message: string
  readonly partIds: readonly string[]
}

/**
 * 크로스오버 망 경고: 드라이버 단자에 이어지지 않고 앰프 (채널) 노드 → gnd 로만 닫히는 소자 묶음.
 * 참조가 깨진 장면이면 [] (sceneProblems 가 먼저 알림). scene/validate 로 옮길 후보.
 */
export function networkWarnings(scene: SpeakerScene): NetworkWarning[] {
  if (validateSceneRefs(scene).length > 0) return []
  return orphanGroups(scene).map((g) => ({
    id: `orphan:${g.parts.map((p) => p.id).join(',')}`,
    message: orphanMessage(scene, g),
    partIds: g.parts.map((p) => p.id),
  }))
}
