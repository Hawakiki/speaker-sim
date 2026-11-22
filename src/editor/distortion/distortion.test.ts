import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { COIL_TEMP_LIMIT, wattsToVolts } from '../../scene/klippel'
import { ALPHA_CU, KLIPPEL_BL_AT_XMAX, KLIPPEL_CMS_AT_XMAX } from '../../sim/nonlinear/curves'
import { PORT_NOISE_VELOCITY } from '../../ui/design'
import { EDITOR_HELP } from '../help/editorHelpText'
import { IMD_F1_CHOICES, IMD_F2_CHOICES, imdDefaults, measureSpace } from './compute'

describe('왜곡 창 계산', () => {
  it('공간: 방 모드는 무향 (자유 공간 + 회절)', () => {
    expect(measureSpace('halfSpace')).toBe('halfSpace')
    expect(measureSpace('room')).toBe('freeSpaceDiffraction')
  })

  it('기본 IMD 주파수는 고르기 목록 안 (동축 = f₁ 200 Hz·f₂ 4 kHz, 2웨이 f₂ 1 kHz)', () => {
    const c = imdDefaults(HIDDEN_WOOFER_COAX)!
    expect(c).toEqual({ f1: 200, f2: 4000 })
    const t = imdDefaults(TWO_WAY_SEALED)!
    expect(t.f2).toBe(1000)
    expect(IMD_F1_CHOICES).toContain(t.f1)
    expect(IMD_F2_CHOICES).toContain(t.f2)
  })
})

describe('설명의 숫자가 코드와 일치', () => {
  it('1 W = 2.83 V, Klippel Xmax 82 %·75 %, 포트 17 m/s, 구리 0.39 %/°C, 코일 한계 200 °C', () => {
    expect(wattsToVolts(1)).toBeCloseTo(2.83, 2)
    expect(EDITOR_HELP.distStatus.plain).toContain('2.83 V')
    expect(KLIPPEL_BL_AT_XMAX).toBe(0.82)
    expect(KLIPPEL_CMS_AT_XMAX).toBe(0.75)
    expect(EDITOR_HELP.distXmax.plain).toContain('82 %')
    expect(EDITOR_HELP.distXmax.plain).toContain('75 %')
    expect(PORT_NOISE_VELOCITY).toBe(17)
    expect(EDITOR_HELP.distMaxSpl.typical).toContain('17 m/s')
    expect((100 * ALPHA_CU).toFixed(2)).toBe('0.39')
    expect(EDITOR_HELP.distCoilTemp.effect).toContain('0.39 %')
    expect(COIL_TEMP_LIMIT).toBe(200)
    expect(EDITOR_HELP.distCoilTemp.typical).toContain('200 °C')
  })
})
