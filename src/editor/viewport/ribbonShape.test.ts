import { describe, expect, it } from 'vitest'
import { DRIVER_LIBRARY, TWO_WAY_SEALED } from '../../scene/examples'
import { connectorHole } from './plates'
import { ribbonShape } from './ribbonShape'

describe('리본·AMT 화면 치수', () => {
  it.each(['rb60', 'amt25'])('%s: 앞판은 프레임 원에 내접, 개구 ⊂ 구멍 (몸통) ⊂ 앞판, 장착면 구멍 = 몸통 사각', (id) => {
    const m = DRIVER_LIBRARY.find((x) => x.id === id)!
    const s = ribbonShape(m)!
    // 내접: 대각선 = 프레임 지름 (근의 공식 반올림만)
    expect(Math.hypot(2 * s.plate[0], 2 * s.plate[1])).toBeCloseTo(m.geometry.frameDiameter, 12)
    for (const i of [0, 1]) {
      expect(s.aperture[i]).toBeLessThanOrEqual(s.body[i])
      expect(s.body[i]).toBeLessThan(s.plate[i])
    }
    const c = { ...TWO_WAY_SEALED.connectors[1], modelId: id }
    expect(connectorHole(c, [m])).toEqual({ kind: 'rect', u: c.mount.uv[0], v: c.mount.uv[1], hu: s.body[0], hv: s.body[1], lining: false })
    // geometry.holeRadius (cutoutDiameter / 2) 는 사각 구멍의 외접원 이상 (칸막이 걸침 검사가 보수적)
    expect(m.geometry.cutoutDiameter / 2).toBeGreaterThanOrEqual(Math.hypot(s.body[0], s.body[1]) - 1e-3)
  })

  it('리본 아닌 모델은 null', () => {
    expect(ribbonShape(DRIVER_LIBRARY.find((x) => x.id === 'tw25')!)).toBeNull()
  })
})
