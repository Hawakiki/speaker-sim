import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { hornCutoffFrequency } from '../sim/horn'
import { DRIVER_LIBRARY } from '../scene/examples'
import { DRIVER_HORN_PRESETS, HORN_PASSAGE_PRESETS } from '../scene/hornPresets'
import { evaluateRealismWithDiaphragm, hornFindings, realismGrade, realismScore } from './evaluate'

const cd = DRIVER_LIBRARY.find((m) => m.id === 'cd175')!
const preset = (id: string) => DRIVER_HORN_PRESETS.find((p) => p.id === id)!.horn.spec
const passage = (id: string) => HORN_PASSAGE_PRESETS.find((p) => p.id === id)!.spec

describe('혼 현실성', () => {
  it('압축 드라이버 라이브러리 항목 (CD-175) 은 드라이버·진동판 규칙에서 현실적', () => {
    const r = evaluateRealismWithDiaphragm({
      driver: { ...cd.ts, frameDiameter: cd.geometry.frameDiameter, axis: 'horizontal' },
      diaphragm: { ...cd.material!, shape: cd.geometry.diaphragm },
    })
    expect(r.grade).toBe('현실적')
    expect(r.findings.filter((f) => f.severity !== 'info')).toEqual([])
  })

  it('압축 드라이버 + CD 혼: 발견 없음 (압축비 Sd/출구 = 12/5.07 ≈ 2.4, 입 둘레 ≫ 차단 파장)', () => {
    expect(hornFindings({ horn: preset('cdHorn'), Sd: cd.ts.Sd, compression: cd.compression }, air)).toEqual([])
  })

  it('압축 드라이버를 혼 없이 쓰면 major', () => {
    const f = hornFindings({ Sd: cd.ts.Sd, compression: cd.compression }, air)
    expect(f.map((x) => [x.rule, x.severity])).toEqual([['hornMissing', 'major']])
    expect(realismGrade(realismScore(f), f)).toBe('비현실적')
  })

  it('압축비: > 10 minor, > 15 major (출구 1" 에 진동판 4" ≈ 10, 6" ≈ 22)', () => {
    const exit = (Math.PI * 0.0254 ** 2) / 4
    const at = (cr: number) => hornFindings({ horn: preset('cdHorn'), Sd: cr * exit, compression: cd.compression }, air)
    expect(at(9.9)).toEqual([])
    expect(at(12).map((x) => x.severity)).toEqual(['minor'])
    expect(at(16).map((x) => [x.rule, x.severity])).toEqual([['hornCompression', 'major']])
    expect(at(16)[0].value).toBeCloseTo(16, 10)
  })

  it('입 둘레 / 차단 파장: 백로드·접힌 저음 혼은 입이 작다 (minor), 웨이브가이드·CD 혼은 문제 없음', () => {
    for (const id of ['backLoaded', 'foldedBassHorn']) {
      const f = hornFindings({ horn: passage(id) }, air)
      expect(f.map((x) => [x.rule, x.severity]), id).toEqual([['hornMouth', 'minor']])
      // 값 = 입 둘레 × f_c / c
      const s = passage(id)
      expect(f[0].value).toBeCloseTo((2 * (s.mouthWidth + s.mouthHeight) * hornCutoffFrequency(s, air)) / air.c, 12)
    }
    for (const id of ['waveguideOS', 'cdHorn', 'tractrixTweeter']) expect(hornFindings({ horn: preset(id) }, air), id).toEqual([])
  })

  it('경계: 비율 1 위는 없음, 0.5~1 info, 0.5 아래 minor', () => {
    // 지수 혼, 둥근 입 W: 비율 = πW·f_c/c 를 길이로 조절 (f_c ∝ 1/L)
    const base = { profile: 'exponential' as const, throatDiameter: 0.05, mouthWidth: 0.3, mouthHeight: 0.3 }
    const ratioAt = (L: number) => (Math.PI * 0.3 * hornCutoffFrequency({ ...base, length: L }, air)) / air.c
    const lengthFor = (r: number) => ratioAt(1) / r // ratio ∝ 1/L
    expect(hornFindings({ horn: { ...base, length: lengthFor(1.1) } }, air)).toEqual([])
    expect(hornFindings({ horn: { ...base, length: lengthFor(0.8) } }, air).map((x) => x.severity)).toEqual(['info'])
    expect(hornFindings({ horn: { ...base, length: lengthFor(0.4) } }, air).map((x) => x.severity)).toEqual(['minor'])
  })
})
