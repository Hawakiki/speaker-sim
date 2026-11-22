import { describe, expect, it } from 'vitest'
import { BANDPASS_4TH, EXAMPLE_SCENES, ISOBARIC_TUNNEL_SUB, TWO_WAY_SEALED } from '../scene/examples'
import { cellBounds, boxVolume, chamberVolume, faceFrame, footprintRadius, geometryIssues, mountPose } from '../scene/geometry'
import type { SpeakerScene } from '../scene/types'
import { validateSceneRefs } from '../scene/validate'
import { DEFAULT_PR, DEFAULT_RECT_PORT, DEFAULT_ROUND_PORT } from './model'
import {
  addConnector,
  addDivider,
  addEnclosure,
  clampUv,
  deleteConnector,
  deleteDivider,
  deleteEnclosure,
  duplicateConnector,
  duplicateEnclosure,
  findFreeSpot,
  flipConnector,
  minOuterSize,
  moveConnector,
  moveEnclosure,
  normalizeDeg,
  remountConnector,
  resizeEnclosure,
  resizeFace,
  setEnclosureYaw,
  snap,
  suggestDividerAt,
  uniqueId,
  updateChamber,
  updateConnector,
  updateDivider,
  updateEnclosure,
} from './ops'

/** 두 검사 문제 합계 */
const problems = (s: SpeakerScene) => [...validateSceneRefs(s), ...geometryIssues(s)]

/** 연산 뒤 새 문제가 생기지 않았는지 (예제는 원래 문제 0) */
function expectClean(s: SpeakerScene) {
  expect(problems(s)).toEqual([])
}

const conn = (s: SpeakerScene, id: string) => {
  const c = s.connectors.find((x) => x.id === id)
  if (!c) throw new Error(id)
  return c
}

const close3 = (a: readonly number[], b: readonly number[], digits = 9) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], digits))

describe('유틸', () => {
  it('uniqueId / snap / normalizeDeg', () => {
    expect(uniqueId(TWO_WAY_SEALED, 'box')).toBe('box-2')
    expect(uniqueId(TWO_WAY_SEALED, 'new')).toBe('new')
    expect(snap(0.0123, 0.005)).toBe(0.01)
    expect(snap(0.0126, 0.005)).toBe(0.015)
    expect(snap(0.0126, 0)).toBe(0.0126)
    expect(normalizeDeg(190)).toBe(-170)
    expect(normalizeDeg(-180)).toBe(180)
    expect(normalizeDeg(720)).toBe(0)
  })

  it('clampUv: 차지 반경만큼 안쪽', () => {
    const f = faceFrame(TWO_WAY_SEALED.enclosures[0], '+z') // 반폭 0.1 × 0.17
    close3(clampUv(f, 0.05, [1, -1]), [0.05, -0.12], 12)
    expect(clampUv(f, 0.5, [1, 1])).toEqual([0, 0])
  })
})

describe('상자', () => {
  it('추가: 챔버 1개와 함께, 바닥 위', () => {
    const s = addEnclosure(TWO_WAY_SEALED, { id: 'b2', position: [1, 0.2, 0] })
    expect(s.enclosures).toHaveLength(2)
    expect(s.chambers.filter((c) => c.enclosureId === 'b2')).toEqual([{ id: 'b2-room', enclosureId: 'b2', cell: 0 }])
    expectClean(s)
    expect(() => addEnclosure(s, { id: 'b2' })).toThrow()
  })

  it('삭제: 챔버·연결체·안 쓰는 모델 사본도 함께', () => {
    const s = deleteEnclosure(TWO_WAY_SEALED, 'box')
    expect(s.enclosures).toEqual([])
    expect(s.chambers).toEqual([])
    expect(s.connectors).toEqual([])
    expect(s.driverModels).toEqual([])
    expectClean(s)
  })

  it('이동(스냅)·yaw: 연결체 uv 는 그대로, 월드 위치는 따라감', () => {
    const s = moveEnclosure(TWO_WAY_SEALED, 'box', [0.1234, 0.17, -0.0512], 0.005)
    expect(s.enclosures[0].position).toEqual([0.125, 0.17, -0.05])
    expect(conn(s, 'woofer').mount).toBe(conn(TWO_WAY_SEALED, 'woofer').mount)
    const before = mountPose(TWO_WAY_SEALED, conn(TWO_WAY_SEALED, 'woofer')).position
    const after = mountPose(s, conn(s, 'woofer')).position
    close3([after[0] - before[0], after[1] - before[1], after[2] - before[2]], [0.125, 0, -0.05])
    const r = setEnclosureYaw(s, 'box', 97, 15)
    expect(r.enclosures[0].yawDeg).toBe(90)
    // yaw 90°: 로컬 +z 법선 → 월드 +x
    close3(mountPose(r, conn(r, 'woofer')).normal, [1, 0, 0])
    expectClean(r)
  })

  it('면 끌기(+z 앞면 40 mm 늘림): 뒷면 고정, 앞면 연결체는 앞면과 함께, 부피 증가 = 내부 단면 × 40 mm', () => {
    const e0 = TWO_WAY_SEALED.enclosures[0]
    const back0 = faceFrame(e0, '-z').center
    const s = resizeFace(TWO_WAY_SEALED, 'box', '+z', e0.size[2] + 0.04)
    const e = s.enclosures[0]
    expect(e.size[2]).toBeCloseTo(0.28, 12)
    close3(faceFrame(e, '-z').center, back0, 12)
    expect(faceFrame(e, '+z').center[2]).toBeCloseTo(faceFrame(e0, '+z').center[2] + 0.04, 12)
    expect(conn(s, 'woofer').mount.uv).toEqual(conn(TWO_WAY_SEALED, 'woofer').mount.uv)
    // 직육면체 내부 부피 증가분 = (W−2t)(H−2t)·ΔD (몸통 부피는 그대로)
    const dV = chamberVolume(s, 'main') - chamberVolume(TWO_WAY_SEALED, 'main')
    expect(dV).toBeCloseTo(0.164 * 0.304 * 0.04, 12)
    expectClean(s)
  })

  it('옆면 연결체는 반대 면이 고정된 채 월드 위치 유지 (uv 재투영)', () => {
    // +x 면에 포트를 달고 앞면(+z)을 늘린다 → 포트 월드 위치 그대로
    const a = addConnector(TWO_WAY_SEALED, { id: 'p', template: DEFAULT_ROUND_PORT, target: { kind: 'face', enclosureId: 'box', face: '+x' }, uv: [0.03, 0] })
    const p0 = mountPose(a, conn(a, 'p')).position
    const s = resizeFace(a, 'box', '+z', 0.3)
    close3(mountPose(s, conn(s, 'p')).position, p0, 12)
    expect(conn(s, 'p').mount.uv[0]).toBeCloseTo(0.03 + 0.03, 12) // +x 면 u = −z, 면 중심이 +z 로 0.03 이동
    expectClean(s)
  })

  it('줄이면 연결체가 면 안으로 clamp, 최소 치수 아래로는 안 줄어듦', () => {
    const s = resizeEnclosure(TWO_WAY_SEALED, 'box', 1, 0.3, '-') // 높이 340 → 300 mm, 바닥 고정
    expect(s.enclosures[0].position[1]).toBeCloseTo(0.15, 12)
    const t = conn(s, 'tweeter')
    const r = footprintRadius(s, t)
    expect(t.mount.uv[1]).toBeCloseTo(0.15 - r, 12)
    expect(problems(s).filter((m) => m.includes('장착면 밖'))).toEqual([])
    const tiny = resizeEnclosure(TWO_WAY_SEALED, 'box', 0, 0.0001)
    expect(tiny.enclosures[0].size[0]).toBeCloseTo(minOuterSize(TWO_WAY_SEALED.enclosures[0], 0), 12)
  })

  it('칸막이 축 방향 최소 치수는 칸이 MIN_CELL 이상 남게', () => {
    const e = BANDPASS_4TH.enclosures[0]
    const m = minOuterSize(e, 2)
    const s = resizeEnclosure(BANDPASS_4TH, 'box', 2, 0)
    expect(s.enclosures[0].size[2]).toBeCloseTo(m, 9)
    const b0 = cellBounds(s.enclosures[0], 0)
    const b1 = cellBounds(s.enclosures[0], 1)
    expect(Math.min(b0.max[2] - b0.min[2], b1.max[2] - b1.min[2])).toBeGreaterThanOrEqual(0.01 - 1e-9)
  })

  it('벽 두께 변경 → 부피 = (W−2t)(H−2t)(D−2t) − 몸통', () => {
    const s = updateEnclosure(TWO_WAY_SEALED, 'box', { wall: 0.025, name: '두꺼운 상자' })
    expect(s.enclosures[0].name).toBe('두꺼운 상자')
    expect(chamberVolume(s, 'main')).toBeCloseTo(0.15 * 0.29 * 0.19 - 0.6e-3 - 0.08e-3, 12)
    expectClean(s)
  })

  it('상자 복제: 새 id, 참조 모두 새 것으로, 옆으로 띄움', () => {
    const s = duplicateEnclosure(BANDPASS_4TH, 'box', 'box-2')
    expect(s.enclosures).toHaveLength(2)
    const e2 = s.enclosures[1]
    expect(e2.position[0]).toBeCloseTo(0.36 + 0.05, 12)
    expect(s.chambers).toHaveLength(4)
    expect(s.connectors).toHaveLength(4)
    for (const c of s.connectors.slice(2)) expect(c.mount.enclosureId).toBe('box-2')
    expectClean(s)
    expect(chamberVolume(s, s.chambers[2].id)).toBeCloseTo(chamberVolume(BANDPASS_4TH, 'sealed'), 12)
  })
})

describe('칸막이', () => {
  it('2웨이에 z 칸막이 추가 → 칸 2개, 큰 쪽이 원래 챔버(흡음재 유지), 앞면 드라이버 B면 = 앞 칸', () => {
    // 앞 칸 깊이 ≥ 우퍼 자석 75 mm 가 되게 at 0.55 (앞 칸 ≈ 83 mm)
    const s = addDivider(TWO_WAY_SEALED, 'box', { id: 'd1', axis: 'z', at: 0.55 })
    expect(s.chambers).toHaveLength(2)
    const main = s.chambers.find((c) => c.id === 'main')
    expect(main?.cell).toBe(0) // at 0.55 → 뒤(−z) 칸 0 (0~0.55) 이 더 큼
    expect(main?.fill).toEqual(TWO_WAY_SEALED.chambers[0].fill)
    const front = s.chambers.find((c) => c.cell === 1)
    expect(front?.id).toBe('box-room')
    for (const id of ['woofer', 'tweeter']) expect(conn(s, id).sideB).toEqual({ kind: 'chamber', chamberId: 'box-room' })
    expectClean(s)
    // 두 칸 공기 합 = 내부 − 칸막이 판 (164 × 304 × 18 mm)
    const e = s.enclosures[0]
    const gross = boxVolume(cellBounds(e, 0)) + boxVolume(cellBounds(e, 1))
    expect(gross).toBeCloseTo(0.164 * 0.304 * 0.204 - 0.164 * 0.304 * 0.018, 12)
  })

  it('축을 섞거나 너무 붙이면 거부', () => {
    expect(() => addDivider(ISOBARIC_TUNNEL_SUB, 'box', { axis: 'x', at: 0.5 })).toThrow(/z 축/)
    expect(() => addDivider(ISOBARIC_TUNNEL_SUB, 'box', { axis: 'z', at: 0.63 })).toThrow(/좁습니다/)
  })

  it('칸막이 이동: 칸막이 위 드라이버는 함께, 챔버 짝 유지', () => {
    const s = updateDivider(ISOBARIC_TUNNEL_SUB, 'box', 'div', { at: 0.7 })
    expect(s.chambers.map((c) => [c.id, c.cell])).toEqual([
      ['main', 0],
      ['coupling', 1],
    ])
    expect(conn(s, 'inner').mount.uv).toEqual([0, 0])
    expect(chamberVolume(s, 'coupling')).toBeLessThan(chamberVolume(ISOBARIC_TUNNEL_SUB, 'coupling'))
    expectClean(s)
  })

  it('칸막이 하나뿐이면 축 변경 가능 → 옆면 연결체 양면도 다시 계산', () => {
    // 앞면 중앙 포트(지름 75 mm)가 칸막이 띠에 걸리지 않고, 칸막이 위 서브 자석(130 mm)이
    // 아래 칸에 들어가게 at 0.7 (칸막이 y = +0.065 m, 아래 칸 ≈ 218 mm)
    const s = updateDivider(BANDPASS_4TH, 'box', 'div', { axis: 'y', at: 0.7 })
    expect(s.enclosures[0].dividers[0].axis).toBe('y')
    expectClean(s)
    expect(() => updateDivider(addDivider(BANDPASS_4TH, 'box', { axis: 'z', at: 0.2 }), 'box', 'div', { axis: 'x' })).toThrow()
  })

  it('칸막이 순서가 바뀌어도 (서로 지나쳐도) 챔버가 칸을 따라감', () => {
    const deep = resizeEnclosure(TWO_WAY_SEALED, 'box', 2, 0.5) // 칸이 MIN_CELL 보다 두껍고, 앞 칸이 우퍼 자석보다 깊게
    const a = addDivider(deep, 'box', { id: 'd1', axis: 'z', at: 0.3 })
    const b = addDivider(a, 'box', { id: 'd2', axis: 'z', at: 0.7 })
    expect(b.chambers).toHaveLength(3)
    const ids = [0, 1, 2].map((cell) => b.chambers.find((c) => c.cell === cell)?.id)
    // d1 을 d2 너머 (0.8) 로 → 새 칸 [0,0.7] [0.7,0.8] [0.8,1].
    // 겹침 큰 순: 예전 칸1(0.4)→새 칸0, 예전 칸2(0.2)→새 칸2, 예전 칸0 은 병합돼 사라지고 새 칸1 은 새 챔버
    const c = updateDivider(b, 'box', 'd1', { at: 0.8 })
    const now = [0, 1, 2].map((cell) => c.chambers.find((x) => x.cell === cell)?.id)
    expect(now[0]).toBe(ids[1])
    expect(now[2]).toBe(ids[2])
    expect(ids).not.toContain(now[1])
    expect(c.chambers).toHaveLength(3)
    expectClean(c)
  })

  it('칸막이 삭제 → 두 칸 병합 (큰 쪽 챔버만 남음), 칸막이 위 연결체 삭제', () => {
    const s = deleteDivider(ISOBARIC_TUNNEL_SUB, 'box', 'div')
    expect(s.chambers.map((c) => [c.id, c.cell])).toEqual([['main', 0]])
    expect(s.connectors.map((c) => c.id)).toEqual(['front'])
    expect(conn(s, 'front').sideB).toEqual({ kind: 'chamber', chamberId: 'main' })
    expectClean(s)
    // 병합 부피 = 내부 전체 − 앞 드라이버 몸통
    expect(chamberVolume(s, 'main')).toBeCloseTo(0.304 * 0.304 * 0.464 - 2.2e-3, 12)
  })

  it('suggestDividerAt: 가장 긴 칸의 가운데', () => {
    expect(suggestDividerAt(TWO_WAY_SEALED.enclosures[0], 'z')).toBe(0.5)
    expect(suggestDividerAt(ISOBARIC_TUNNEL_SUB.enclosures[0], 'z')).toBe(0.31)
  })
})

describe('연결체', () => {
  it('드라이버 추가: 모델 사본, 앰프 병렬, 양면 자동 (아랫면 → 다운파이어링)', () => {
    const base = addEnclosure({ ...TWO_WAY_SEALED, enclosures: [], chambers: [], connectors: [], driverModels: [] }, { id: 'b', size: [0.4, 0.4, 0.4] })
    const s = addConnector(base, { id: 'w', template: { kind: 'driver', modelId: 'sb1000' }, target: { kind: 'face', enclosureId: 'b', face: '-y' } })
    const c = conn(s, 'w')
    expect(c.kind === 'driver' && c.terminals).toEqual({ plus: 'amp', minus: 'gnd' })
    expect(c.sideA).toEqual({ kind: 'outside' })
    expect(c.sideB).toEqual({ kind: 'chamber', chamberId: 'b-room' })
    expect(c.name).toBe('서브우퍼')
    expect(s.driverModels.map((m) => m.id)).toEqual(['sb1000'])
    close3(mountPose(s, c).normal, [0, -1, 0])
    expectClean(s)
  })

  it('칸막이 위 추가 → A = + 축 칸, B = − 축 칸', () => {
    const s = addConnector(BANDPASS_4TH, { id: 'p2', template: DEFAULT_ROUND_PORT, target: { kind: 'divider', enclosureId: 'box', dividerId: 'div' }, uv: [0, 0] })
    const c = conn(s, 'p2')
    expect(c.sideA).toEqual({ kind: 'chamber', chamberId: 'ported' })
    expect(c.sideB).toEqual({ kind: 'chamber', chamberId: 'sealed' })
    // 서브와 겹치지 않게 빈 자리로 밀림
    expect(Math.hypot(...c.mount.uv)).toBeGreaterThanOrEqual(0.131 + 0.025 - 1e-9)
    expectClean(s)
  })

  it('칸막이로 나뉜 상자의 옆면: 면 위치에 따라 B면 칸이 달라짐', () => {
    // 아이소배릭 상자 +x 면: u = −z. 칸막이 z = −0.232 + 0.62·0.464 ≈ 0.0557 → u < −0.0557 이 앞 칸
    const t = { kind: 'face', enclosureId: 'box', face: '+x' } as const
    const a = addConnector(ISOBARIC_TUNNEL_SUB, { id: 'pa', template: DEFAULT_ROUND_PORT, target: t, uv: [-0.15, 0] })
    const b = addConnector(a, { id: 'pb', template: DEFAULT_ROUND_PORT, target: t, uv: [0.1, 0] })
    expect(conn(b, 'pa').sideB).toEqual({ kind: 'chamber', chamberId: 'coupling' })
    expect(conn(b, 'pb').sideB).toEqual({ kind: 'chamber', chamberId: 'main' })
    expectClean(b)
  })

  it('추가 시 겹치면 가장 가까운 빈 자리, 자리가 없으면 그대로 clamp', () => {
    const s = addConnector(TWO_WAY_SEALED, { id: 'x', template: DEFAULT_ROUND_PORT, target: { kind: 'face', enclosureId: 'box', face: '+z' }, uv: [0, -0.06] })
    expectClean(s)
    const big = addConnector(TWO_WAY_SEALED, { id: 'y', template: DEFAULT_PR, target: { kind: 'face', enclosureId: 'box', face: '+z' } })
    // 210 mm PR 은 폭 200 mm 앞면에 안 들어감 → 중심에 둠 (형상 검사가 "장착면 밖" 을 알려 줌)
    expect(conn(big, 'y').mount.uv).toEqual([0, 0])
    expect(geometryIssues(big).some((m) => m.startsWith('y: 장착면 밖'))).toBe(true)
  })

  it('findFreeSpot: 비어 있으면 그 자리, 아니면 겹치지 않는 가장 가까운 격자', () => {
    const t = { kind: 'face', enclosureId: 'box', face: '+z' } as const
    expect(findFreeSpot(TWO_WAY_SEALED, t, 0.01, [0.08, -0.15])).toEqual([0.08, -0.15])
    const p = findFreeSpot(TWO_WAY_SEALED, t, 0.02, [0, -0.06])
    expect(p).not.toBeNull()
    const [u, v] = p ?? [0, 0]
    expect(Math.hypot(u, v + 0.06)).toBeGreaterThanOrEqual(0.084 + 0.02 - 1e-9)
    expect(findFreeSpot(TWO_WAY_SEALED, t, 0.3, [0, 0])).toBeNull()
  })

  it('이동: 스냅 → 면 clamp, 양면 다시 계산', () => {
    const s = moveConnector(TWO_WAY_SEALED, 'woofer', [0.0123, -0.0612], 0.005)
    expect(conn(s, 'woofer').mount.uv).toEqual([0.01, -0.06])
    const far = moveConnector(TWO_WAY_SEALED, 'woofer', [5, -5])
    close3(conn(far, 'woofer').mount.uv, [0.1 - 0.084, -0.17 + 0.084], 12)
    expect(moveConnector(TWO_WAY_SEALED, 'woofer', [0, -0.06])).toBe(TWO_WAY_SEALED)
    expect(geometryIssues(far).filter((m) => m.includes('장착면 밖'))).toEqual([])
  })

  it('다른 면/칸막이로 옮기기 → 양면 갱신 (앞면 → 아랫면 = 다운파이어링, 칸막이 → 아이소배릭)', () => {
    const s = remountConnector(BANDPASS_4TH, 'port', { kind: 'face', enclosureId: 'box', face: '-z' })
    expect(conn(s, 'port').sideB).toEqual({ kind: 'chamber', chamberId: 'sealed' })
    expectClean(s)
    const t = remountConnector(DOWNFIRING_like(), 'sub', { kind: 'face', enclosureId: 'box', face: '+y' })
    close3(mountPose(t, conn(t, 'sub')).normal, [0, 1, 0])
    expectClean(t)
  })

  it('뒤집기: reversed 토글 → 몸통 부피가 A면 쪽 챔버로', () => {
    const s = flipConnector(ISOBARIC_TUNNEL_SUB, 'inner')
    const c = conn(s, 'inner')
    expect(c.kind === 'driver' && c.reversed).toBe(true)
    // 안쪽 드라이버 몸통 2.2 L 가 main → coupling 으로 옮겨감
    expect(chamberVolume(s, 'main') - chamberVolume(ISOBARIC_TUNNEL_SUB, 'main')).toBeCloseTo(2.2e-3, 12)
    expect(chamberVolume(s, 'coupling') - chamberVolume(ISOBARIC_TUNNEL_SUB, 'coupling')).toBeCloseTo(-2.2e-3, 12)
    expect(flipConnector(BANDPASS_4TH, 'port')).toBe(BANDPASS_4TH)
    expectClean(s)
  })

  it('복제: 새 id·이름, 옆 빈 자리', () => {
    const big = resizeEnclosure(TWO_WAY_SEALED, 'box', 0, 0.5)
    const s = duplicateConnector(big, 'woofer')
    const c = conn(s, 'woofer-2')
    expect(c.name).toBe('우퍼 2')
    expect(c.kind === 'driver' && c.terminals).toEqual({ plus: 'w+', minus: 'gnd' })
    expectClean(s)
  })

  it('삭제: 마지막 사용자면 모델 사본도 정리', () => {
    const s = deleteConnector(TWO_WAY_SEALED, 'tweeter')
    expect(s.driverModels.map((m) => m.id)).toEqual(['pb165'])
    expectClean(s)
  })

  it('속성 변경: 모델 교체, 포트 단면, PR 값 (잘못된 값은 거부)', () => {
    const a = updateConnector(TWO_WAY_SEALED, 'woofer', { modelId: 'sb1000' })
    // 262 mm 프레임은 200 mm 폭 면을 넘음 → 중심으로 clamp, "장착면 밖" 은 형상 검사가 알림
    expect(conn(a, 'woofer').mount.uv[0]).toBe(0)
    expect(a.driverModels.map((m) => m.id).sort()).toEqual(['sb1000', 'tw25'])
    const b = updateConnector(BANDPASS_4TH, 'port', { crossSection: DEFAULT_RECT_PORT.kind === 'port' ? DEFAULT_RECT_PORT.crossSection : { shape: 'round', diameter: 1 }, length: 0.25 })
    expect(conn(b, 'port').kind === 'port' && conn(b, 'port')).toMatchObject({ length: 0.25 })
    expectClean(b)
    expect(() => updateConnector(BANDPASS_4TH, 'port', { length: -1 })).toThrow()
    const pr = addConnector(resizeEnclosure(TWO_WAY_SEALED, 'box', 0, 0.3), { id: 'pr', template: DEFAULT_PR, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    const p2 = updateConnector(pr, 'pr', { addedMass: 0.02, Qms: 8 })
    expect(conn(p2, 'pr')).toMatchObject({ addedMass: 0.02, Qms: 8 })
    expect(() => updateConnector(pr, 'pr', { Cms: 0 })).toThrow()
    expectClean(p2)
  })
})

describe('챔버', () => {
  it('흡음재 제거·누설 Q·부피 보정', () => {
    const s = updateChamber(TWO_WAY_SEALED, 'main', { fill: null, QL: Infinity, extraVolume: -0.5e-3 })
    const ch = s.chambers[0]
    expect('fill' in ch).toBe(false)
    expect(ch.QL).toBe(Infinity)
    expect(chamberVolume(s, 'main')).toBeCloseTo(chamberVolume(TWO_WAY_SEALED, 'main') - 0.5e-3, 12)
    expect(() => updateChamber(s, 'main', { QL: 0 })).toThrow()
  })
})

describe('예제 장면 위 연산 묶음 → 새 문제 없음', () => {
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s', (_, s0) => {
    let s = s0
    const id = s.enclosures[0].id
    s = moveEnclosure(s, id, [0.2, s.enclosures[0].position[1], 0.1], 0.005)
    s = setEnclosureYaw(s, id, 30)
    s = resizeFace(s, id, '+x', s.enclosures[0].size[0] + 0.1)
    s = resizeFace(s, id, '-y', s.enclosures[0].size[1] + 0.05)
    expectClean(s)
    s = addConnector(s, { template: DEFAULT_ROUND_PORT, target: { kind: 'face', enclosureId: id, face: '-z' }, step: 0.005 })
    expectClean(s)
    const c = s.connectors[s.connectors.length - 1]
    s = moveConnector(s, c.id, [c.mount.uv[0] + 0.02, c.mount.uv[1]], 0.005)
    s = duplicateConnector(s, c.id)
    expectClean(s)
    s = remountConnector(s, c.id, { kind: 'face', enclosureId: id, face: '+x' })
    expectClean(s)
    s = deleteConnector(s, c.id)
    s = updateEnclosure(s, id, { wall: 0.02 })
    expectClean(s)
  })
})

function DOWNFIRING_like(): SpeakerScene {
  return EXAMPLE_SCENES[3]
}
