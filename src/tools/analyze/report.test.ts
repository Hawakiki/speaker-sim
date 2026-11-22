import { describe, expect, it } from 'vitest'
import { HORN_MONITOR, TWO_WAY_SEALED } from '../../scene/examples'
import { analyzeScene } from './report'

describe('설계 분석 보고서', () => {
  it('2웨이 예제: 개요·카드·응답 구역이 나오고 교차점·편심 줄이 있다', () => {
    const t = analyzeScene(TWO_WAY_SEALED, { sections: ['summary', 'cards', 'response'] })
    expect(t).toMatch(/## 개요/)
    expect(t).toMatch(/## 웨이 카드/)
    expect(t).toMatch(/## 응답 \(자유 공간 \+ 회절/)
    expect(t).toMatch(/교차 \d/)
    expect(t).toMatch(/편심 woofer: .*Xmax 5\.0 mm/)
    expect(t).not.toMatch(/NaN/)
  })

  it('드라이버 없이 앰프·gnd 에 걸린 소자 (유령 가지) 를 개요에 적는다', () => {
    const s = {
      ...TWO_WAY_SEALED,
      network: {
        ...TWO_WAY_SEALED.network,
        parts: [
          ...TWO_WAY_SEALED.network.parts,
          { id: 'ghost-C', kind: 'C' as const, a: 'amp', b: 'ghost', farads: 10e-6, esr: 0.1 },
          { id: 'ghost-L', kind: 'L' as const, a: 'ghost', b: 'gnd', henries: 0.5e-3, dcr: 0.2 },
        ],
      },
    }
    expect(analyzeScene(TWO_WAY_SEALED, { sections: ['summary'] })).not.toMatch(/유령 가지/)
    expect(analyzeScene(s, { sections: ['summary'] })).toMatch(/유령 가지: .*ghost-C, ghost-L/)
  })

  it('반공간·청취점·전압 덮어쓰기, 스피노라마 구역 (혼 예제)', () => {
    const t = analyzeScene(HORN_MONITOR, { sections: ['response', 'spin'], space: 'half', voltage: 10, listener: [0, 1, 2] })
    expect(t).toMatch(/## 응답 \(반공간, 10\.00 V\)/)
    expect(t).toMatch(/청취창/)
    expect(t).toMatch(/수직 \+10°/)
  }, 30_000)
})
