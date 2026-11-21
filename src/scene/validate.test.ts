import { describe, expect, it } from 'vitest'
import { EXAMPLE_SCENES, TWO_WAY_SEALED } from './examples'
import { validateSceneRefs } from './validate'

describe('장면 참조 검사', () => {
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('예제 "%s" 는 문제 없음', (_, s) => {
    expect(validateSceneRefs(s)).toEqual([])
  })

  it('없는 챔버·모델·단자를 잡아낸다', () => {
    const w = TWO_WAY_SEALED.connectors[0]
    if (w.kind !== 'driver') throw new Error('예제 첫 연결체는 드라이버여야 함')
    const broken = {
      ...TWO_WAY_SEALED,
      connectors: [
        {
          ...w,
          modelId: 'nope',
          sideB: { kind: 'chamber' as const, chamberId: 'ghost' },
          terminals: { plus: 'x+', minus: 'gnd' },
        },
      ],
    }
    const issues = validateSceneRefs(broken)
    expect(issues.some((m) => m.includes('ghost'))).toBe(true)
    expect(issues.some((m) => m.includes('nope'))).toBe(true)
    expect(issues.some((m) => m.includes('x+'))).toBe(true)
  })
})
