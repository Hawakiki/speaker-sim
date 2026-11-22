import { describe, expect, it } from 'vitest'
import { DESIGN_PRESETS, DESIGN_RANGES, designDriver, type DesignPresetId } from '.'

describe('유닛 설계 계약', () => {
  it.each(Object.keys(DESIGN_PRESETS) as DesignPresetId[])('%s 시작 설계: T/S 가 유한한 양수, 불가능 문제 없음, 모델에 design 이 붙음', (id) => {
    const d = DESIGN_PRESETS[id]
    const r = designDriver(d, { id: `my-${id}`, name: id })
    for (const [k, v] of Object.entries(r.model.ts)) expect(v > 0 && Number.isFinite(v), k).toBe(true)
    expect(r.issues.filter((x) => x.severity === 'impossible')).toEqual([])
    expect(r.model.design).toBe(d)
    expect(r.model.id).toBe(`my-${id}`)
    console.info(
      `[설계] ${id}: Fs ${r.derived.Fs.toFixed(0)} Hz, Qts ${r.derived.Qts.toFixed(2)}, Vas ${(r.derived.Vas * 1e3).toFixed(2)} L, Re ${r.derived.Re.toFixed(2)} Ω, Bl ${r.derived.Bl.toFixed(2)}, B ${r.derived.Bgap.toFixed(2)} T, Mms ${(r.derived.Mms * 1e3).toFixed(2)} g, Xmax ${(r.derived.Xmax * 1e3).toFixed(2)} mm, 감도 ${r.derived.sensitivity2V83.toFixed(1)} dB`,
    )
  })

  it('시작 설계의 입력은 모두 DESIGN_RANGES 안', () => {
    for (const d of Object.values(DESIGN_PRESETS)) {
      const values: Record<string, number | undefined> = {
        'diaphragm.effectiveDiameter': d.diaphragm.effectiveDiameter,
        'diaphragm.thickness': d.diaphragm.thickness,
        'suspension.surroundWidth': d.suspension.surroundWidth,
        'suspension.surroundThickness': d.suspension.surroundThickness,
        'suspension.stiffness': d.suspension.stiffness,
        'suspension.travel': d.suspension.travel,
        'coil.diameter': d.coil.diameter,
        'coil.windingHeight': d.coil.windingHeight,
        'coil.layers': d.coil.layers,
        'coil.wireDiameter': d.coil.wireDiameter,
        'motor.magnetMass': d.motor.magnetMass,
        'motor.gapHeight': d.motor.gapHeight,
        rearChamber: d.rearChamber,
      }
      for (const [k, [lo, hi]] of Object.entries(DESIGN_RANGES)) {
        const v = values[k]
        if (v === undefined) continue
        expect(v >= lo && v <= hi, `${d.role} ${k}`).toBe(true)
      }
    }
  })
})
