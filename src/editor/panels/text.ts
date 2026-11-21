import { chamberVolume } from '../../scene/geometry'
import type { Side, SpeakerScene } from '../../scene/types'
import { formatNumber } from './units'

/** 연결체 한 면이 닿는 곳 글자 */
export function sideText(scene: SpeakerScene, s: Side): string {
  if (s.kind === 'outside') return '바깥 공기'
  return `챔버 ${s.chamberId} (${volumeText(scene, s.chamberId)})`
}

export function volumeText(scene: SpeakerScene, chamberId: string): string {
  try {
    return `${formatNumber(chamberVolume(scene, chamberId) * 1000, 2)} L`
  } catch {
    return '계산 불가'
  }
}
