import { describe, expect, it } from 'vitest'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { simulateScene } from '../../scene/physics'
import { STANDARD_AIR } from '../../sim/air'
import { moveEnclosure, placeRoom, resizeRoom, roomPlacement, setListening, setRoom, setRoomSurface, speakerBounds } from '../ops'
import { roomProblems, sceneProblems } from '../problems'
import { computeResponse, effectiveSpace, replyTransfer, responseFreqs } from '../response/compute'
import { DEFAULT_PLACEMENT, ROOM_PRESETS } from './presets'
import { applyRoomPreset } from './roomOps'

const apartment = ROOM_PRESETS.find((p) => p.id === 'apartment')!

describe('방 연산', () => {
  it('프리셋: 기본 배치 (뒷벽 0.5 m, 옆벽 1.0 m, 스탠드 0.6 m), 스피커·청취점은 그대로', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, apartment)
    expect(s.room!.size).toEqual([4.2, 2.3, 5.4])
    const p = roomPlacement(s)!
    expect(p.back).toBeCloseTo(DEFAULT_PLACEMENT.back, 9)
    expect(p.side).toBeCloseTo(DEFAULT_PLACEMENT.side, 9)
    expect(p.stand).toBeCloseTo(DEFAULT_PLACEMENT.stand, 9)
    expect(s.enclosures).toBe(TWO_WAY_SEALED.enclosures)
    expect(s.listening).toBe(TWO_WAY_SEALED.listening)
    // 다른 프리셋으로 바꿔도 배치 유지
    const t = applyRoomPreset(s, ROOM_PRESETS[2])
    expect(roomPlacement(t)!.back).toBeCloseTo(0.5, 9)
  })

  it('배치 입력 → origin 이동, 방을 넘으면 거부', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, apartment)
    const b = speakerBounds(s)
    const t = placeRoom(s, { back: 1.2, stand: 0 })
    expect(t.room!.origin[2]).toBeCloseTo(b.min[2] - 1.2, 9)
    expect(t.room!.origin[1]).toBeCloseTo(b.min[1], 9)
    expect(t.enclosures).toBe(s.enclosures)
    expect(() => placeRoom(s, { stand: 2.2 })).toThrow(/방을 넘습니다/)
    expect(() => placeRoom(s, { back: -0.1 })).toThrow(/0 이상/)
  })

  it('치수·재질·지우기, 범위 밖 거부', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, apartment)
    expect(resizeRoom(s, [5, 2.5, 6]).room!.size).toEqual([5, 2.5, 6])
    expect(() => resizeRoom(s, [1, 2.5, 6])).toThrow(/1.5~30/)
    expect(setRoomSurface(s, '-y', 'carpet').room!.surfaces['-y']).toBe('carpet')
    expect(setRoomSurface(s, '-y', 'woodFloor')).toBe(s)
    expect('room' in setRoom(s, null)).toBe(false)
  })
})

describe('방 배치 문제', () => {
  it('상자가 벽을 뚫거나 방 밖, 청취점이 방 밖이면 문제 (상자 id 로 시작)', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, apartment)
    expect(roomProblems(s)).toEqual([])
    // 스탠드 0.6 m 아래로 0.7 m 내리면 바닥을 뚫음
    const sunk = moveEnclosure(s, 'box', [0, 0.17 - 0.7, 0])
    expect(roomProblems(sunk)[0]).toMatch(/^box: 상자가 방 벽을 뚫었습니다/)
    const far = moveEnclosure(s, 'box', [0, 0.17, 20])
    expect(roomProblems(far)[0]).toMatch(/^box: 상자가 방 밖/)
    const lis = setListening(s, [0, 0.27, 8])
    expect(roomProblems(lis)).toContain('청취점이 방 밖에 있습니다')
    // 방 모드가 아니면 계산을 막지 않음
    expect(sceneProblems(lis, { room: false })).toEqual([])
    expect(sceneProblems(lis)).toContain('청취점이 방 밖에 있습니다')
  })
})

describe('방 모드 응답 계산', () => {
  it('방이 없으면 자유 공간 + 회절로 계산하고 그렇게 알림', () => {
    expect(effectiveSpace(TWO_WAY_SEALED, 'room')).toBe('freeSpaceDiffraction')
    const r = computeResponse({ id: 1, scene: TWO_WAY_SEALED, space: 'room' })
    expect(r.ok && r.space).toBe('freeSpaceDiffraction')
    expect(r.ok && r.room).toBeUndefined()
  })

  it('방이 있으면 실내 SPL + 무향 비교 (= simulateScene 자유 공간 + 회절), 넘길 버퍼 중복 없음', () => {
    const s = applyRoomPreset(TWO_WAY_SEALED, apartment)
    const r = computeResponse({ id: 2, scene: s, space: 'room' })
    expect(r.ok).toBe(true)
    if (!r.ok || !r.room) throw new Error('방 결과 없음')
    expect(r.space).toBe('room')
    const ref = simulateScene(s, responseFreqs(), STANDARD_AIR, { space: 'freeSpace', diffraction: true })
    expect(Array.from(r.room.anechoicSplDb)).toEqual(Array.from(ref.splDb))
    expect(r.response.splDb).toBe(r.room.splDb)
    expect(r.response.radiators.map((x) => x.wayId)).toEqual(ref.radiators.map((x) => x.wayId))
    const t = replyTransfer(r)
    expect(new Set(t).size).toBe(t.length)
    expect(t).toContain(r.room.anechoicSplDb.buffer)
  })

  it('방 밖 청취점: 방 모드는 계산하지 않고, 다른 모드는 계산', () => {
    const s = setListening(applyRoomPreset(TWO_WAY_SEALED, apartment), [0, 0.27, 8])
    const r = computeResponse({ id: 3, scene: s, space: 'room' })
    expect(!r.ok && r.problems.join()).toMatch(/청취점이 방 밖/)
    expect(computeResponse({ id: 4, scene: s, space: 'halfSpace' }).ok).toBe(true)
  })
})
