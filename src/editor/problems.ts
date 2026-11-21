import { geometryIssues, localToWorld } from '../scene/geometry'
import type { SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { insideRoom } from '../room/geometry'
import { ROOM_SIZE_RANGE } from './ops'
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
    out = geometryIssues(scene)
  } catch (e) {
    return [(e as Error).message]
  }
  return options.room === false ? out : [...out, ...roomProblems(scene)]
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
