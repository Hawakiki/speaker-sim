import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { wattsToVolts } from '../../scene/klippel'
import { ALPHA_CU, KLIPPEL_BL_AT_XMAX, KLIPPEL_CMS_AT_XMAX } from '../../sim/nonlinear/curves'
import { PROTECT_X } from '../../sim/nonlinear/engine'
import { DEFAULT_FAIL_MARGIN } from '../../sim/nonlinear/failure'
import { AHEAD_CHANGE_MARGIN_S } from '../listen/nlAhead'
import { EVENT_LOG_LIMIT } from '../listen/nlMeters'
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
  it('1 W = 2.83 V, Klippel Xmax 82 %·75 %, 포트 17 m/s, 구리 0.39 %/°C', () => {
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
    expect(EDITOR_HELP.distCoilTemp.typical).toContain('사망 온도')
  })

  it('코일 사망 여유 90 K·보호 80 %·수리 뒤 다시 계산 0.1 s 가 설명과 같음', () => {
    expect(DEFAULT_FAIL_MARGIN).toBe(90)
    expect(EDITOR_HELP.listenCoilDeath.typical).toContain('90 K')
    expect(PROTECT_X).toBe(0.8)
    expect(EDITOR_HELP.listenProtection.typical).toContain('80 %')
    expect(AHEAD_CHANGE_MARGIN_S).toBe(0.1)
    expect(EDITOR_HELP.listenRepair.effect).toContain('0.1초')
    expect(EVENT_LOG_LIMIT).toBe(20)
    expect(EDITOR_HELP.listenEventLog.typical).toContain('20건')
  })
})
