import { describe, expect, it } from 'vitest'
import { DESIGN_PRESETS, designDriver } from '.'
import { DIAPHRAGM_THICKNESS, DOME_THICKNESS_REF_DIAMETER, thicknessRange } from '../realism/rules'
import type { DriverDesign } from '../scene/types'

const w = DESIGN_PRESETS.woofer
/** 드비알레 팬텀식 큰 알루미늄 돔 우퍼 */
const domeWoofer: DriverDesign = {
  ...w,
  diaphragm: { ...w.diaphragm, shape: 'dome', effectiveDiameter: 0.16, material: 'aluminum', thickness: 0.2e-3 },
  coil: { ...w.coil, diameter: 0.05 },
}

describe('돔 모터 크기 판정', () => {
  /** 3" 돔 미드 (코일 75 mm) — 사용자 SM75 류 */
  const domeMid: DriverDesign = {
    version: 1,
    role: 'midrange',
    diaphragm: { shape: 'dome', effectiveDiameter: 0.085, material: 'silk', thickness: 250e-6 },
    suspension: { surround: 'cloth', surroundProfile: 'halfRoll', surroundWidth: 0.0055, surroundThickness: 0.0006, stiffness: 10000, travel: 0.005 },
    coil: { diameter: 0.075, windingHeight: 0.0035, layers: 2, wire: 'ccaw', wireDiameter: 0.00025, former: 'kapton' },
    motor: { magnet: 'ferrite', magnetMass: 2.5, gapHeight: 0.005, shortingRing: false, ferrofluid: false },
    rearChamber: 400e-6,
  }
  const magnetIssues = (d: DriverDesign) => designDriver(d, { id: 'x', name: 'x' }).issues.filter((i) => i.field === 'motor.magnetMass')

  it('큰 코일 돔 미드: 모터가 앞판을 키우는 건 정보일 뿐 (예전엔 늘 "비현실적")', () => {
    const is = magnetIssues(domeMid)
    expect(is.some((i) => i.severity === 'major')).toBe(false)
    expect(is.some((i) => i.severity === 'info' && /앞판/.test(i.text))).toBe(true)
  })

  it('1" 트위터에 3 kg 페라이트는 여전히 터무니없음, 콘 우퍼의 거대 자석도 그대로 잡음', () => {
    const t = DESIGN_PRESETS.tweeter
    expect(magnetIssues({ ...t, motor: { ...t.motor, magnet: 'ferrite', magnetMass: 3 } }).some((i) => i.severity === 'major')).toBe(true)
    expect(magnetIssues({ ...w, motor: { ...w.motor, magnetMass: 8 } }).some((i) => i.severity === 'major')).toBe(true)
  })
})

describe('큰 돔 (돔 우퍼·미드 돔)', () => {
  it('앞판이 크기에 비례해 부풀지 않는다: 16 cm 돔 우퍼 프레임 < 25 cm, 1" 트위터는 예전처럼 테두리의 2.2 배', () => {
    const r = designDriver(domeWoofer, { id: 'dw', name: '돔 우퍼' })
    expect(r.model.geometry.frameDiameter).toBeLessThan(0.25)
    expect(r.model.geometry.frameDiameter).toBeGreaterThan(0.16)
    const t = DESIGN_PRESETS.tweeter
    const rt = designDriver(t, { id: 'tw', name: '트위터' })
    const rim = t.diaphragm.effectiveDiameter / 2 + t.suspension.surroundWidth / 2
    expect(rt.model.geometry.frameDiameter / 2).toBeCloseTo(Math.max(2.2 * rim, rt.derived.drawing.frameRadius), 9)
  })

  it('두께 판정: 큰 돔은 위쪽 끝만 지름 비례로 늘고, 1" 돔·콘은 표 그대로', () => {
    const r = designDriver(domeWoofer, { id: 'dw', name: '돔 우퍼' })
    expect(r.issues.filter((i) => i.field === 'diaphragm.thickness')).toEqual([])
    // 1" 트위터 (TW-25 Sd 8.5 cm²) 는 표 그대로
    expect(thicknessRange('aluminum', 'dome', 8.5e-4)).toEqual(DIAPHRAGM_THICKNESS.aluminum.dome)
    expect(thicknessRange('aluminum', 'cone', 0.0132)).toEqual(DIAPHRAGM_THICKNESS.aluminum.cone)
    const big = thicknessRange('aluminum', 'dome', Math.PI * 0.08 ** 2)
    expect(big.plausible[0]).toBe(DIAPHRAGM_THICKNESS.aluminum.dome.plausible[0])
    expect(big.common[1]).toBeCloseTo((DIAPHRAGM_THICKNESS.aluminum.dome.common[1] * 0.16) / DOME_THICKNESS_REF_DIAMETER, 12)
  })
})
