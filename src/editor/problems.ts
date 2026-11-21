import { geometryIssues } from '../scene/geometry'
import type { SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'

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
