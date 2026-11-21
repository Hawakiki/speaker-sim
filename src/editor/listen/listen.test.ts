import { describe, expect, it } from 'vitest'
import { pinkNoisePsd, powerOnGrid } from '../../audio/loudness'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { P_REF } from '../../sim/air'
import { EDITOR_HELP } from '../help/editorHelpText'
import { PORT_NOISE_VELOCITY } from '../../ui/design'
import { computeIr, listenSpace, representativeSegment } from './compute'
import { flatPath, meterLevel, METER_WARN, pathGains, VIRTUAL_SPL_DEFAULT, voltageScale } from './levels'
import { formatTime, playPosition } from './player'

const FS = 48000

describe('듣기 계산 (작업 스레드 경로)', () => {
  const r = computeIr({ kind: 'ir', id: 1, scene: TWO_WAY_SEALED, space: 'room', fs: FS })

  it('방 모드는 장면에 방이 없으면 자유 공간 + 회절, 방이 있으면 무향으로 바꿔 듣고 알림', () => {
    expect(listenSpace(TWO_WAY_SEALED, 'halfSpace')).toEqual({ space: 'halfSpace', roomFallback: false })
    expect(listenSpace(TWO_WAY_SEALED, 'room')).toEqual({ space: 'freeSpaceDiffraction', roomFallback: false })
    const withRoom = {
      ...TWO_WAY_SEALED,
      room: {
        size: [4, 2.5, 5] as const,
        origin: [-2, 0, -1] as const,
        surfaces: { '-x': 'gypsum', '+x': 'gypsum', '-y': 'woodFloor', '+y': 'gypsum', '-z': 'concrete', '+z': 'gypsum' } as const,
      },
    }
    expect(listenSpace(withRoom, 'room')).toEqual({ space: 'freeSpaceDiffraction', roomFallback: true })
    expect(r.ok).toBe(true)
  })

  it('평탄 기준 = 지금 설계 통과 대역 레벨, 음량 맞춤 뒤 K 음량이 같음 (평탄 = 1)', () => {
    if (!r.ok) throw new Error('계산 실패')
    const flat = flatPath(r.set)
    const psd = pinkNoisePsd(FS)
    const g = pathGains(psd, FS, { current: r.set.power, snapshot: null, flat: flat.power }, true)
    expect(g.flat).toBe(1)
    // 2웨이 예제는 거의 평탄 → 맞춤 이득 ±1 dB 안
    expect(Math.abs(20 * Math.log10(g.current))).toBeLessThan(1)
    expect(pathGains(psd, FS, { current: r.set.power, snapshot: null, flat: flat.power }, false)).toEqual({
      current: 1,
      snapshot: 1,
      flat: 1,
    })
  })

  it('가상 청취 음량: k_v 로 키운 신호의 청취 위치 음압 RMS = 목표 dB SPL', () => {
    if (!r.ok) throw new Error('계산 실패')
    const psd = pinkNoisePsd(FS)
    const kv = voltageScale(psd, r.set.power, VIRTUAL_SPL_DEFAULT)
    // Σ P·|k_v·H|² = p_target² (정의 그대로 다시 계산)
    const ir = r.set.ir.map((v) => v * kv)
    let ms = 0
    const pw = powerOnGrid(ir)
    for (let k = 0; k < psd.length; k++) ms += psd[k] * pw[k]
    expect(20 * Math.log10(Math.sqrt(ms) / P_REF)).toBeCloseTo(VIRTUAL_SPL_DEFAULT, 6)
    // 10 dB 올리면 전압 √10 배
    expect(voltageScale(psd, r.set.power, VIRTUAL_SPL_DEFAULT + 10) / kv).toBeCloseTo(Math.sqrt(10), 9)
  })
})

describe('계기·재생 보조', () => {
  it('계기 단계: 80 % 넘으면 주의, 100 % 넘으면 넘침 (설명창 숫자와 같음)', () => {
    expect(METER_WARN).toBe(0.8)
    expect(meterLevel(0.5)).toBe('ok')
    expect(meterLevel(0.81)).toBe('warn')
    expect(meterLevel(1.01)).toBe('over')
    expect(EDITOR_HELP.listenMeterExcursion.effect).toContain('80 %')
    expect(PORT_NOISE_VELOCITY).toBe(17)
    expect(EDITOR_HELP.listenMeterPort.effect).toContain('17 m/s')
    expect(EDITOR_HELP.listenVirtualSpl.typical).toContain(`${VIRTUAL_SPL_DEFAULT} dB`)
  })

  it('재생 위치: 반복 구간 안으로 접기', () => {
    expect(playPosition(1, 2, 10, null)).toBe(3)
    expect(playPosition(9, 5, 10, null)).toBe(10)
    // 2–4 s 반복, 3 s 에서 시작해 3 s 지남 → 6 → 4 를 2 넘음 → 2 + (2 mod 2) = 2
    expect(playPosition(3, 3, 10, { start: 2, end: 4 })).toBeCloseTo(2, 12)
    expect(playPosition(3, 2.5, 10, { start: 2, end: 4 })).toBeCloseTo(3.5, 12)
    expect(formatTime(83.44)).toBe('1:23.4')
    expect(formatTime(-1)).toBe('0:00.0')
  })

  it('대표 구간: 가운데 30 s', () => {
    const x = new Float32Array(FS * 60).map((_, i) => i)
    const [seg] = representativeSegment([x], FS)
    expect(seg.length).toBe(FS * 30)
    expect(seg[0]).toBe(FS * 15)
  })
})
