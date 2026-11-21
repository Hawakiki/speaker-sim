import { describe, expect, it } from 'vitest'
import { DOWNFIRING_SUB, HIDDEN_WOOFER_COAX, ISOBARIC_TUNNEL_SUB, TWO_WAY_SEALED } from '../scene/examples'
import type { SpeakerScene, Vec3 } from '../scene/types'
import { alignListener, alignedPosition, arrayCenter, autoReference, followListener, wayCenter } from './listenOps'
import { moveConnector, setListening } from './ops'

const close3 = (a: Vec3 | null, b: Vec3) => {
  expect(a).not.toBeNull()
  b.forEach((x, i) => expect((a as Vec3)[i]).toBeCloseTo(x, 9))
}
const auto = { kind: 'auto' } as const

describe('청취점 자동 맞춤: 기준 웨이', () => {
  it('2웨이: 기준 = 트위터, 음향 중심 = 앞면 (z 0.12) − 2 mm, 높이 0.17 + 0.1 = 0.27 m', () => {
    expect(autoReference(TWO_WAY_SEALED)?.label).toBe('트위터')
    close3(wayCenter(TWO_WAY_SEALED, { connectorId: 'tweeter', way: 'lf' }), [0, 0.27, 0.118])
    // 예제 청취점 (트위터 축 1 m) 은 이미 맞음 → 같은 장면
    expect(alignListener(TWO_WAY_SEALED, auto)).toBe(TWO_WAY_SEALED)
    // 벗어난 청취점 → 높이·좌우는 트위터 축, 거리는 유지
    const off = setListening(TWO_WAY_SEALED, [0.3, 1.0, 2])
    const d = Math.hypot(0.3, 1.0 - 0.27, 2 - 0.118)
    close3(alignListener(off, auto).listening.position, [0, 0.27, 0.118 + d])
  })

  it('숨은 우퍼: 기준 = 동축 HF (음향 중심 깊이 28 mm), LF 직접 고르면 18 mm', () => {
    expect(autoReference(HIDDEN_WOOFER_COAX)).toMatchObject({ connectorId: 'coax', way: 'hf' })
    close3(wayCenter(HIDDEN_WOOFER_COAX, { connectorId: 'coax', way: 'hf' }), [0, 0.19, 0.155 - 0.028])
    expect(alignListener(HIDDEN_WOOFER_COAX, auto)).toBe(HIDDEN_WOOFER_COAX)
    const lf = { kind: 'way', way: { connectorId: 'coax', way: 'lf' } } as const
    const p = alignedPosition(setListening(HIDDEN_WOOFER_COAX, [0, 1.2, 2]), lf)
    close3(p, [0, 0.19, 0.155 - 0.018 + Math.hypot(1.2 - 0.19, 2 - 0.137)])
  })

  it('아이소배릭: 칸막이 안 드라이버는 제외 (바깥을 안 봄), 앞 드라이버 축', () => {
    expect(autoReference(ISOBARIC_TUNNEL_SUB)?.connectorId).toBe('front')
    expect(alignListener(ISOBARIC_TUNNEL_SUB, auto)).toBe(ISOBARIC_TUNNEL_SUB)
  })

  it('다운파이어링: 축이 아래 (세로) → 높이만 음향 중심 (0.05 + 0.045 m) 에, 수평 위치 유지', () => {
    close3(alignListener(DOWNFIRING_SUB, auto).listening.position, [0, 0.095, 1.0])
  })
})

describe('배열 중심 · 따라가기', () => {
  it('배열 중심 = Sd 가중 무게중심 (2웨이: 우퍼 132 cm², 트위터 8.5 cm²)', () => {
    const a = arrayCenter(TWO_WAY_SEALED)
    const w = 0.0132
    const t = 8.5e-4
    close3(a?.center ?? null, [0, (w * 0.11 + t * 0.27) / (w + t), (w * (0.12 - 0.025) + t * 0.118) / (w + t)])
    close3(a?.normal ?? null, [0, 0, 1])
    const s = alignListener(TWO_WAY_SEALED, { kind: 'array' })
    expect(s.listening.position[1]).toBeCloseTo((w * 0.11 + t * 0.27) / (w + t), 9)
    expect(s.listening.position[0]).toBeCloseTo(0, 12)
  })

  it('따라가기: 기준 트위터를 옮기면 청취점이 따라감, 청취점만 옮기면 그대로', () => {
    const before = TWO_WAY_SEALED
    const moved = moveConnector(before, 'tweeter', [0.03, 0.11])
    const f = followListener(before, moved, auto)
    expect(f.listening.position[1]).toBeCloseTo(0.28, 9)
    expect(f.listening.position[0]).toBeCloseTo(0.03, 9)
    const only = setListening(before, [0.5, 1.5, 3]) as SpeakerScene
    expect(followListener(before, only, auto)).toBe(only)
    // 기준이 사라지면 편집 결과 그대로
    const gone = { ...moved, connectors: [] }
    expect(followListener(before, gone, auto)).toBe(gone)
  })
})
