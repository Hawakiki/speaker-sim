import { dividerFrame, faceFrame, type Frame } from '../../scene/geometry'
import type { Enclosure, FaceId, Mount } from '../../scene/types'

/** 단면 보기에서 숨기는 판 */
export const SECTION_HIDDEN: readonly FaceId[] = ['+z', '+y']

/** 위치·yaw 를 뺀 상자 (로컬 좌표 계산용) */
export function localEnclosure(e: Enclosure): Enclosure {
  return { ...e, position: [0, 0, 0], yawDeg: 0 }
}

/** 장착면 로컬 좌표계 */
export function localMountFrame(e: Enclosure, m: Mount): Frame {
  const l = localEnclosure(e)
  return m.kind === 'face' ? faceFrame(l, m.face) : dividerFrame(l, m.dividerId)
}
