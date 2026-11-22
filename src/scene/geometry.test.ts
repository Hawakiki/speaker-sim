import { describe, expect, it } from 'vitest'
import { BANDPASS_4TH, EXAMPLE_SCENES, ISOBARIC_TUNNEL_SUB, TWO_WAY_SEALED } from './examples'
import {
  cellBounds,
  chamberVolume,
  cross,
  dividerCells,
  dividerFrame,
  dot,
  faceFrame,
  footprintRadius,
  footprintsOverlap,
  geometryIssues,
  length,
  localToWorld,
  mountPose,
  worldToLocal,
} from './geometry'
import type { Enclosure, FaceId, SpeakerScene } from './types'

const MDF_T = 0.018
const FACES: FaceId[] = ['+x', '-x', '+y', '-y', '+z', '-z']
const box: Enclosure = { id: 'b', name: 'b', size: [0.2, 0.3, 0.4], position: [1, 2, 3], yawDeg: 30, wall: 0.02, dividers: [] }

function close(a: readonly number[], b: readonly number[], digits = 12) {
  a.forEach((x, i) => expect(x).toBeCloseTo(b[i], digits))
}

describe('면 좌표계', () => {
  it.each(FACES)('%s: 정규직교, u × v = 법선, 중심은 바깥면 위', (face) => {
    const f = faceFrame(box, face)
    for (const v of [f.normal, f.u, f.v]) expect(length(v)).toBeCloseTo(1, 12)
    expect(dot(f.u, f.v)).toBeCloseTo(0, 12)
    close(cross(f.u, f.v), f.normal)
    // 중심에서 법선 반대로 벽 두께만큼 들어가면 상자 안
    const local = worldToLocal(box, f.center)
    const axis = local.findIndex((x) => Math.abs(x) > 1e-9)
    expect(Math.abs(local[axis])).toBeCloseTo(box.size[axis] / 2, 12)
  })

  it('+z 면을 정면에서 보면 u 가 오른쪽(+x), v 가 위(+y) (yaw 0)', () => {
    const f = faceFrame({ ...box, yawDeg: 0 }, '+z')
    close(f.u, [1, 0, 0])
    close(f.v, [0, 1, 0])
    expect(f.halfExtents).toEqual([0.1, 0.15])
  })

  it('로컬 ↔ 월드 왕복', () => {
    const p = [0.05, -0.1, 0.12] as const
    close(worldToLocal(box, localToWorld(box, p)), p)
  })
})

describe('칸과 챔버 부피', () => {
  it('2웨이 밀폐형 = 내부 직육면체 − 두 드라이버 몸통', () => {
    const inner = 0.164 * 0.304 * 0.204
    expect(chamberVolume(TWO_WAY_SEALED, 'main')).toBeCloseTo(inner - 0.6e-3 - 0.08e-3, 12)
  })

  it('아이소배릭: 칸막이로 나뉜 두 칸 + 몸통이 들어가는 쪽', () => {
    const e = ISOBARIC_TUNNEL_SUB.enclosures[0]
    const zDiv = -0.232 + 0.62 * 0.464
    const c0 = cellBounds(e, 0)
    const c1 = cellBounds(e, 1)
    expect(c0.max[2]).toBeCloseTo(zDiv - 0.009, 12)
    expect(c1.min[2]).toBeCloseTo(zDiv + 0.009, 12)
    // 앞 드라이버 몸통 → 결합 챔버, 안쪽 드라이버 몸통 → 메인 챔버
    expect(chamberVolume(ISOBARIC_TUNNEL_SUB, 'coupling')).toBeCloseTo(0.304 * 0.304 * (0.232 - zDiv - 0.009) - 2.2e-3, 12)
    expect(chamberVolume(ISOBARIC_TUNNEL_SUB, 'main')).toBeCloseTo(0.304 * 0.304 * (zDiv - 0.009 + 0.232) - 2.2e-3, 12)
    expect(dividerCells(e, 'div')).toEqual({ a: 1, b: 0 })
    close(dividerFrame(e, 'div').normal, [0, 0, 1])
  })

  it('포트 관 부피는 벽 안쪽 길이만큼 B면 챔버에서 빠짐', () => {
    const e = BANDPASS_4TH.enclosures[0]
    const gross = (c: number) => {
      const b = cellBounds(e, c)
      return (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2])
    }
    const tube = (Math.PI * 0.075 ** 2) / 4 * (0.2 - 0.018)
    expect(chamberVolume(BANDPASS_4TH, 'ported')).toBeCloseTo(gross(1) - tube, 12)
    expect(chamberVolume(BANDPASS_4TH, 'sealed')).toBeCloseTo(gross(0) - 2.2e-3, 12)
  })
})

describe('배치', () => {
  it('2웨이: 트위터가 우퍼보다 0.16 m 위, 앞면 위', () => {
    const [w, t] = TWO_WAY_SEALED.connectors.map((c) => mountPose(TWO_WAY_SEALED, c))
    expect(t.position[1] - w.position[1]).toBeCloseTo(0.16, 12)
    expect(w.position[2]).toBeCloseTo(0.12, 12)
    close(w.normal, [0, 0, 1])
  })

  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('예제 "%s" 형상 문제 없음', (_, s) => {
    expect(geometryIssues(s)).toEqual([])
  })

  it('면 밖·겹침·잘못된 챔버 연결을 잡아낸다', () => {
    const [w, t] = TWO_WAY_SEALED.connectors
    const broken: SpeakerScene = {
      ...TWO_WAY_SEALED,
      connectors: [
        { ...w, mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0.05, 0] } },
        { ...t, mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.05] }, sideA: { kind: 'chamber', chamberId: 'main' } },
      ],
    }
    const issues = geometryIssues(broken)
    expect(issues.some((m) => m.includes('장착면 밖'))).toBe(true)
    expect(issues.some((m) => m.includes('겹침'))).toBe(true)
    expect(issues.some((m) => m.includes('A면'))).toBe(true)
  })
})

describe('만들 수 없는 배치', () => {
  it('우퍼 구멍이 칸막이에 걸치면 문제', () => {
    const [w, t] = TWO_WAY_SEALED.connectors
    const s: SpeakerScene = {
      ...TWO_WAY_SEALED,
      enclosures: [{ ...TWO_WAY_SEALED.enclosures[0], dividers: [{ id: 'mid', axis: 'y', at: 0.5, thickness: 0.018 }] }],
      chambers: [
        { id: 'main', enclosureId: 'box', cell: 0 },
        { id: 'upper', enclosureId: 'box', cell: 1 },
      ],
      connectors: [w, { ...t, sideB: { kind: 'chamber', chamberId: 'upper' } }],
    }
    const issues = geometryIssues(s)
    expect(issues.some((m) => m.startsWith('woofer') && m.includes('칸막이'))).toBe(true)
    expect(issues.some((m) => m.startsWith('tweeter'))).toBe(false)
  })

  it('상자가 얕아 우퍼 자석이 뒷벽에 닿으면 문제 (트위터는 괜찮음)', () => {
    const s: SpeakerScene = {
      ...TWO_WAY_SEALED,
      enclosures: [{ ...TWO_WAY_SEALED.enclosures[0], size: [0.2, 0.34, 0.09] }],
    }
    const issues = geometryIssues(s)
    expect(issues.some((m) => m.startsWith('woofer') && m.includes('몸통'))).toBe(true)
    expect(issues.some((m) => m.startsWith('tweeter'))).toBe(false)
  })

  it('포트 관이 칸보다 길면 문제', () => {
    const s: SpeakerScene = {
      ...BANDPASS_4TH,
      connectors: BANDPASS_4TH.connectors.map((c) => (c.kind === 'port' ? { ...c, length: 0.4 } : c)),
    }
    expect(geometryIssues(s).some((m) => m.startsWith('port') && m.includes('몸통'))).toBe(true)
  })
})

describe('사각 포트 차지 영역 (축 정렬 사각형: u = width, v = height)', () => {
  // 높이 0.34 m 상자, 아래에 높이 40 mm 슬롯 칸 (칸막이 아랫면 = 내부 바닥 + 40 mm). 슬롯 중심은 칸 한가운데
  const inner = 0.34 - 2 * MDF_T
  const slotBox: Enclosure = {
    id: 'box',
    name: 'box',
    size: [0.22, 0.34, 0.3],
    position: [0, 0.17, 0],
    yawDeg: 0,
    wall: MDF_T,
    dividers: [{ id: 'div', axis: 'y', at: (0.04 + MDF_T / 2) / inner, thickness: MDF_T }],
  }
  const vSlot = -inner / 2 + 0.02
  const slotScene = (width: number, height: number, uv: readonly [number, number] = [0, vSlot]): SpeakerScene => ({
    ...TWO_WAY_SEALED,
    enclosures: [slotBox],
    chambers: [
      { id: 'slot', enclosureId: 'box', cell: 0 },
      { id: 'main', enclosureId: 'box', cell: 1 },
    ],
    connectors: [
      {
        id: 'slotPort',
        name: 'slot',
        kind: 'port',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'slot' },
        crossSection: { shape: 'rect', width, height },
        length: MDF_T,
      },
    ],
  })

  it('납작 슬롯 160×16 mm 가 40 mm 칸에 들어감 (외접원 반경 80 mm 였다면 칸막이 걸침)', () => {
    const s = slotScene(0.16, 0.016)
    expect(footprintRadius(s, s.connectors[0])).toBeGreaterThan(0.02)
    expect(geometryIssues(s)).toEqual([])
  })

  it('너무 넓으면 면 밖 (반폭 + |u| > 면 반폭 0.11 m)', () => {
    expect(geometryIssues(slotScene(0.21, 0.016))).toEqual([])
    expect(geometryIssues(slotScene(0.23, 0.016)).some((m) => m.includes('장착면 밖'))).toBe(true)
  })

  it('칸막이 걸침: v 반폭 (height/2) > 칸막이까지 20 mm 이면 문제, 세로로 세우면 (width 가 u) 높이가 v', () => {
    expect(geometryIssues(slotScene(0.16, 0.039))).toEqual([])
    expect(geometryIssues(slotScene(0.16, 0.041)).some((m) => m.includes('칸막이') && m.includes('반폭 21 mm'))).toBe(true)
    // 16×160 mm (세로 슬롯): v 반폭 80 mm → 걸침
    expect(geometryIssues(slotScene(0.016, 0.16)).some((m) => m.includes('칸막이'))).toBe(true)
  })

  it('겹침 판정: 사각-원 (모서리·변 경계), 사각-사각, 원-원', () => {
    const rect = { kind: 'rect', hu: 0.08, hv: 0.008 } as const
    const circ = { kind: 'circle', r: 0.05 } as const
    // 모서리: 최단 거리 = hypot(0.03, 0.04) = 0.05 = r → 맞닿음 (겹침 아님), 조금 더 가까우면 겹침
    expect(footprintsOverlap(rect, circ, 0.08 + 0.03, 0.008 + 0.04)).toBe(false)
    expect(footprintsOverlap(rect, circ, 0.08 + 0.03, 0.008 + 0.0399)).toBe(true)
    expect(footprintsOverlap(circ, rect, -(0.08 + 0.03), -(0.008 + 0.0399))).toBe(true)
    // 변: 원 중심이 긴 변 위쪽 바로 위
    expect(footprintsOverlap(rect, circ, 0.05, 0.008 + 0.05)).toBe(false)
    expect(footprintsOverlap(rect, circ, 0.05, 0.008 + 0.0499)).toBe(true)
    // 외접원으로 봤다면 겹쳤을 자리 (중심 거리 0.1 < 0.0804 + 0.05) 가 실제로는 떨어져 있음
    expect(footprintsOverlap(rect, circ, 0, 0.1)).toBe(false)
    // 사각-사각: 두 축 모두 겹쳐야 겹침
    expect(footprintsOverlap(rect, rect, 0.16, 0)).toBe(false)
    expect(footprintsOverlap(rect, rect, 0.1599, 0.0159)).toBe(true)
    expect(footprintsOverlap(rect, rect, 0.1, 0.016)).toBe(false)
    expect(footprintsOverlap(circ, circ, 0.1, 0)).toBe(false)
    expect(footprintsOverlap(circ, circ, 0.0999, 0)).toBe(true)
  })

  it('장면에서: 슬롯 바로 위 원형 포트 (칸막이 위 칸) 는 맞닿을 때까지 겹침 아님', () => {
    const base = slotScene(0.16, 0.016)
    const r = 0.02
    const roundAt = (v: number): SpeakerScene => ({
      ...base,
      connectors: [
        ...base.connectors,
        {
          id: 'round',
          name: 'round',
          kind: 'port',
          mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0.07, v] },
          sideA: { kind: 'outside' },
          sideB: { kind: 'chamber', chamberId: v > vSlot + 0.05 ? 'main' : 'slot' },
          crossSection: { shape: 'round', diameter: 2 * r },
          length: MDF_T,
        },
      ],
    })
    // 위 칸: 칸막이 윗면 = vSlot + 0.02 + 0.018. 원 아래끝이 칸막이 윗면에 닿는 위치
    const vMain = vSlot + 0.02 + MDF_T + r
    expect(geometryIssues(roundAt(vMain))).toEqual([])
    // 슬롯 칸 안 (같은 칸) 에서 슬롯과 u 로 겹치는 자리 → 겹침
    expect(geometryIssues(roundAt(vSlot)).some((m) => m.includes('겹침'))).toBe(true)
  })
})
