import { describe, expect, it } from 'vitest'
import { TWO_WAY_SEALED } from '../scene/examples'
import type { SpeakerScene, Vec3 } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { issueTarget } from './pick'
import { floorNotes, sceneNotes, sceneProblems, STANDING_WAVE_NOTE_HZ, standingWaveNotes } from './problems'
import { ROOM_PRESETS } from './room/presets'
import { applyRoomPreset } from './room/roomOps'

/** 2웨이 예제의 상자 크기·위치만 바꿈 (바닥 y = 0 에 앉힘이 기본) */
function box(size: Vec3, y = size[1] / 2): SpeakerScene {
  const [e] = TWO_WAY_SEALED.enclosures
  return { ...TWO_WAY_SEALED, enclosures: [{ ...e, size, position: [0, y, 0] }] }
}

describe('장면 정보: 바닥 아래 상자 (방 없음)', () => {
  it('바닥에 앉으면 없음, 내려가면 그만큼 mm 로 알림 (계산은 막지 않음)', () => {
    expect(floorNotes(TWO_WAY_SEALED)).toEqual([])
    // 높이 0.34 m, 가운데 y = 0.1 → 바닥 −0.07 m
    const low = box([0.2, 0.34, 0.24], 0.1)
    const [n] = floorNotes(low)
    expect(n.topic).toBe('floorBelow')
    expect(n.message).toContain('70 mm')
    expect(issueTarget(low, n.message)).toEqual({ kind: 'enclosure', id: 'box' })
    expect(sceneProblems(low)).toEqual(sceneProblems(TWO_WAY_SEALED))
    // 부동소수 앉힘 (−1e-12) 은 알리지 않음
    expect(floorNotes(box([0.2, 0.34, 0.24], 0.17 - 1e-12))).toEqual([])
  })

  it('방이 있으면 방 배치 문제가 맡으므로 정보 없음', () => {
    const roomed = applyRoomPreset(box([0.2, 0.34, 0.24], 0.1), ROOM_PRESETS[0])
    expect(floorNotes(roomed)).toEqual([])
  })
})

describe('장면 정보: 내부 정재파 (첫 축 모드 c/2L < 300 Hz, 열린 드라이버 대역 안)', () => {
  const f1 = (L: number) => STANDARD_AIR.c / (2 * L)

  it('2웨이 북쉘프 (안쪽 가장 긴 0.304 m → 564 Hz) 에는 없음', () => {
    expect(f1(0.34 - 2 * 0.018)).toBeGreaterThan(STANDING_WAVE_NOTE_HZ)
    expect(sceneNotes(TWO_WAY_SEALED)).toEqual([])
  })

  it.each([
    ['1.4 m 톨보이', [0.2, 1.4, 0.24] as Vec3],
    ['3 m 정육면체', [3, 3, 3] as Vec3],
  ])('%s: 우퍼 대역 (로우패스 위 끝까지) 안 → 알림, 숫자는 c/(2·(치수 − 2·벽))', (_n, size) => {
    const s = box(size)
    const notes = standingWaveNotes(s)
    expect(notes).toHaveLength(1)
    const L = Math.max(...size) - 2 * 0.018
    expect(notes[0].message).toContain(`${(L * 1000).toFixed(0)} mm`)
    expect(notes[0].message).toContain(`${f1(L).toFixed(0)} Hz`)
    expect(notes[0].message).toContain('우퍼')
    expect(notes[0].topic).toBe('internalStandingWave')
    expect(issueTarget(s, notes[0].message)).toEqual({ kind: 'enclosure', id: 'box' })
    // 계산은 막지 않음
    expect(sceneProblems(s).some((m) => m.includes('정재파'))).toBe(false)
  })

  it('경계: f₁ 이 300 Hz 바로 위면 없음, 바로 아래면 있음 (안쪽 L = c/600 ≈ 0.57 m)', () => {
    const L0 = STANDARD_AIR.c / (2 * STANDING_WAVE_NOTE_HZ)
    expect(L0).toBeGreaterThan(0.56)
    expect(L0).toBeLessThan(0.58)
    expect(standingWaveNotes(box([0.2, L0 + 2 * 0.018 - 1e-3, 0.24]))).toEqual([])
    expect(standingWaveNotes(box([0.2, L0 + 2 * 0.018 + 1e-3, 0.24]))).toHaveLength(1)
  })

  it('뒤가 밀폐된 드라이버만 있으면 없음 (상자 공기에 닿지 않음)', () => {
    const s = box([0.2, 1.4, 0.24])
    const sealed = { ...s, driverModels: s.driverModels.map((m) => ({ ...m, sealedRear: true })) }
    expect(standingWaveNotes(sealed)).toEqual([])
  })
})
