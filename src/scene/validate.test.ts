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

describe('동축·액티브 참조 검사', () => {
  const coaxModel = {
    ...TWO_WAY_SEALED.driverModels[0],
    id: 'coax',
    coaxial: {
      name: 'HF',
      role: 'tweeter' as const,
      ts: TWO_WAY_SEALED.driverModels[1].ts,
      diaphragm: 'dome' as const,
      acousticCenterDepth: 0.01,
    },
  }

  it('동축 모델인데 HF 단자가 없으면 문제, 있으면 통과', () => {
    const w = TWO_WAY_SEALED.connectors[0]
    if (w.kind !== 'driver') throw new Error('driver')
    const base = { ...TWO_WAY_SEALED, driverModels: [...TWO_WAY_SEALED.driverModels, coaxModel] }
    const missing = { ...base, connectors: [{ ...w, modelId: 'coax' }] }
    expect(validateSceneRefs(missing).some((m) => m.includes('hfTerminals'))).toBe(true)
    const ok = { ...base, connectors: [{ ...w, modelId: 'coax', hfTerminals: { plus: 't+', minus: 'gnd' } }] }
    expect(validateSceneRefs(ok)).toEqual([])
  })

  it('액티브 채널: 노드 중복·LR 홀수 차수를 잡아냄, 채널 노드를 단자로 쓸 수 있음', () => {
    const w = TWO_WAY_SEALED.connectors[0]
    if (w.kind !== 'driver') throw new Error('driver')
    const s = {
      ...TWO_WAY_SEALED,
      network: {
        ampNode: 'amp',
        parts: [],
        channels: [
          { id: 'lo', name: 'LF', node: 'chLo', dsp: [{ kind: 'lowpass' as const, alignment: 'linkwitz-riley' as const, order: 3, freq: 2000 }], gainDb: 0, delay: 0, invert: false },
          { id: 'hi', name: 'HF', node: 'chLo', dsp: [], gainDb: 0, delay: 0, invert: false },
        ],
      },
      connectors: [{ ...w, terminals: { plus: 'chLo', minus: 'gnd' } }],
    }
    const issues = validateSceneRefs(s)
    expect(issues.some((m) => m.includes('같은 노드 chLo'))).toBe(true)
    expect(issues.some((m) => m.includes('짝수 차수'))).toBe(true)
    expect(issues.some((m) => m.includes('단자 노드'))).toBe(false)
  })
})

describe('DSP 베셀 차수', () => {
  it('베셀 3차는 문제 (dsp.ts 가 2차까지만 계산)', () => {
    const s = {
      ...TWO_WAY_SEALED,
      network: {
        ampNode: 'amp',
        parts: [],
        channels: [
          { id: 'c', name: 'C', node: 'w+', dsp: [{ kind: 'lowpass' as const, alignment: 'bessel' as const, order: 3, freq: 1000 }], gainDb: 0, delay: 0, invert: false },
        ],
      },
    }
    expect(validateSceneRefs(s).some((m) => m.includes('베셀은 2차'))).toBe(true)
  })
})
