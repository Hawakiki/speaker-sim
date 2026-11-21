import { geometryIssues } from '../scene/geometry'
import type { SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { orphanGroups, orphanMessage } from './orphanXover'

/** 두 검사의 문제 (형상 검사가 던지면 그 메시지) */
export function sceneProblems(scene: SpeakerScene): string[] {
  const refs = validateSceneRefs(scene)
  if (refs.length > 0) return refs // 참조가 깨지면 형상 계산이 의미 없음
  try {
    return geometryIssues(scene)
  } catch (e) {
    return [(e as Error).message]
  }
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
