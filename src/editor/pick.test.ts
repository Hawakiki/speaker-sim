import { describe, expect, it } from 'vitest'
import { BANDPASS_4TH, TWO_WAY_SEALED } from '../scene/examples'
import { closestOnAxis, issueTarget, pickEnclosure, pickFloor, pickScene } from './pick'

const close = (a: readonly number[], b: readonly number[], digits = 9) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], digits))

describe('광선 피킹', () => {
  const box = TWO_WAY_SEALED.enclosures[0] // 200 × 340 × 240 mm, 중심 (0, 0.17, 0)

  it('정면(+z)에서 쏘면 앞면, uv = 맞은 점의 면 좌표', () => {
    const h = pickEnclosure(box, [0.03, 0.2, 2], [0, 0, -1])
    expect(h?.target).toEqual({ kind: 'face', enclosureId: 'box', face: '+z' })
    close(h?.uv ?? [], [0.03, 0.03])
    expect(h?.t).toBeCloseTo(2 - 0.12, 12)
  })

  it('위에서 쏘면 윗면 (+y: u = +x, v = −z)', () => {
    const h = pickEnclosure(box, [0.05, 3, 0.04], [0, -1, 0])
    expect(h?.target).toEqual({ kind: 'face', enclosureId: 'box', face: '+y' })
    close(h?.uv ?? [], [0.05, -0.04])
  })

  it('yaw 90°: 월드 +x 에서 쏘면 로컬 앞면', () => {
    const e = { ...box, yawDeg: 90 }
    const h = pickEnclosure(e, [2, 0.17, 0], [-1, 0, 0])
    expect(h?.target).toMatchObject({ face: '+z' })
  })

  it('빗나가면 null, 숨긴 면은 통과해 칸막이·안쪽 벽에 맞음', () => {
    expect(pickEnclosure(box, [1, 0.2, 2], [0, 0, -1])).toBeNull()
    const e = BANDPASS_4TH.enclosures[0]
    expect(pickEnclosure(e, [0, 0.18, 2], [0, 0, -1])?.target).toMatchObject({ kind: 'face', face: '+z' })
    const inside = pickEnclosure(e, [0, 0.18, 2], [0, 0, -1], ['+z', '+y'])
    expect(inside?.target).toEqual({ kind: 'divider', enclosureId: 'box', dividerId: 'div' })
    const back = pickEnclosure({ ...e, dividers: [] }, [0, 0.18, 2], [0, 0, -1], ['+z'])
    expect(back?.target).toMatchObject({ face: '-z' })
    // 제외한 면 (끌기 중인 연결체의 현재 면) 은 건너뜀
    expect(pickEnclosure(box, [0, 0.2, 2], [0, 0, -1], [], '+z')?.target).toMatchObject({ face: '-z' })
  })

  it('장면 전체: 가까운 상자, 바닥 교점, 축 최근접', () => {
    expect(pickScene(TWO_WAY_SEALED, [0, 0.2, 2], [0, 0, -1])?.target).toMatchObject({ face: '+z' })
    close(pickFloor([0, 1, 1], [0, -Math.SQRT1_2, -Math.SQRT1_2]) ?? [], [0, 0, 0])
    expect(pickFloor([0, 1, 0], [0, 1, 0])).toBeNull()
    // 축: z 축 (0,0,s). 광선: (1, 0, 0.3) 에서 −x 방향 → s = 0.3
    expect(closestOnAxis([0, 0, 0], [0, 0, 1], [1, 0, 0.3], [-1, 0, 0])).toBeCloseTo(0.3, 12)
    expect(closestOnAxis([0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, 1])).toBeNull()
  })
})

describe('문제 → 선택', () => {
  it('메시지 앞 id 로 객체 찾기', () => {
    expect(issueTarget(TWO_WAY_SEALED, 'woofer: tweeter 와 겹침')).toEqual({ kind: 'connector', id: 'woofer' })
    expect(issueTarget(TWO_WAY_SEALED, 'main: 순부피가 0 이하')).toEqual({ kind: 'chamber', id: 'main' })
    expect(issueTarget(TWO_WAY_SEALED, 'box: 칸 0 에 챔버가 2개')).toEqual({ kind: 'enclosure', id: 'box' })
    expect(issueTarget(BANDPASS_4TH, 'div: at 은 0~1 사이')).toEqual({ kind: 'divider', enclosureId: 'box', id: 'div' })
    expect(issueTarget(TWO_WAY_SEALED, 'id 중복: woofer (connector)')).toEqual({ kind: 'connector', id: 'woofer' })
    expect(issueTarget(TWO_WAY_SEALED, '알 수 없음')).toBeNull()
  })
})
