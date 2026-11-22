import { describe, expect, it } from 'vitest'
import { DRIVER_LIBRARY, TWO_WAY_SEALED } from '../../scene/examples'
import { geometryIssues } from '../../scene/geometry'
import { DRIVER_HORN_PRESETS, HORN_PASSAGE_PRESETS } from '../../scene/hornPresets'
import type { DriverConnector, DriverModel, HornConnector, HornSpec, SpeakerScene } from '../../scene/types'
import { validateSceneRefs } from '../../scene/validate'
import { EDITOR_HELP } from '../help/editorHelpText'
import { commit, createHistory, undo } from '../history'
import { addFromLibrary, dropFromLibrary, LIBRARY } from '../library'
import {
  addConnector,
  attachDriverHorn,
  detachDriverHorn,
  editHornSpec,
  flipConnector,
  footprintOf,
  updateConnector,
  updateDriverHorn,
  updateHornPassage,
} from '../ops'
import { exportScene, importSceneJson } from '../persist'
import { hornProblems, hornWarnings, sceneProblems } from '../problems'
import { connectorHole } from '../viewport/plates'
import { hornWallGeometry, mouthFlangeGeometry } from './hornGeometry'
import { HORN_PROFILE_TEXT, matchDriverHornPreset } from './profiles'
import { HORN_PROFILES, hornSection, hornSpecIssues, hornStations, hornVolume, sectionSpans } from './section'
import { hornSectionSize } from '../../sim/horn'
import { addSection, moveSection, normalizeSections, removeSection, toSections, toSimple, updateSection } from './sections'

// ---------------------------------------------------------------------------
// 테스트 장면
// ---------------------------------------------------------------------------

/** 가상 압축 드라이버 (1" 출구, 44 mm 진동판 Sd 15.2 cm² → Sd ÷ 출구 넓이 ≈ 3.0) */
const CD: DriverModel = {
  id: 'cd1',
  name: '가상 압축 드라이버 1"',
  role: 'tweeter',
  ts: { Re: 6, Le: 0.05e-3, Fs: 700, Qms: 2, Qes: 1, Vas: 0.02e-3, Sd: 15.2e-4, Xmax: 0.0004 },
  geometry: { frameDiameter: 0.1, cutoutDiameter: 0.03, depth: 0.06, displacement: 0.3e-3, acousticCenterDepth: 0.01, diaphragm: 'dome' },
  sealedRear: true,
  compression: { exitDiameter: 0.0254, chamberVolume: 1e-6, phasePlugLength: 0.01 },
}

/** 2웨이 밀폐형을 키운 상자 (400 × 600 × 400 mm), 트위터 위 · 우퍼 아래 */
function bigTwoWay(): SpeakerScene {
  const s = TWO_WAY_SEALED
  return {
    ...s,
    enclosures: [{ ...s.enclosures[0], size: [0.4, 0.6, 0.4], position: [0, 0.3, 0] }],
    connectors: s.connectors.map((c) => ({ ...c, mount: { ...c.mount, uv: c.id === 'tweeter' ? [0, 0.15] : [0, -0.12] } }) as typeof c),
  }
}

/** 트위터를 압축 드라이버로 바꾼 장면 */
function withCompression(): SpeakerScene {
  const s = bigTwoWay()
  return {
    ...s,
    driverModels: [...s.driverModels.filter((m) => m.id !== 'tw25'), CD],
    connectors: s.connectors.map((c) => (c.id === 'tweeter' && c.kind === 'driver' ? { ...c, modelId: 'cd1' } : c)),
  }
}

const preset = (id: string) => DRIVER_HORN_PRESETS.find((p) => p.id === id)!.horn
const passage = (id: string) => HORN_PASSAGE_PRESETS.find((p) => p.id === id)!.spec
const driver = (s: SpeakerScene, id: string) => s.connectors.find((c) => c.id === id) as DriverConnector
const clean = (s: SpeakerScene) => [...validateSceneRefs(s), ...sceneProblems(s, { room: false })]

/** 단면 크기 비교: 물리 단면은 둥근 단면을 등가 사각 (×√π/2) 로 거쳐 오므로 반올림 1e-17 m — 1e-12 m 로 비교 */
function expectSize(got: readonly number[], want: readonly number[]) {
  expect(got).toHaveLength(want.length)
  got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 12))
}

// ---------------------------------------------------------------------------
// 화면용 단면 함수
// ---------------------------------------------------------------------------

describe('화면용 단면 함수 (spec, x) → [가로, 세로]', () => {
  const spec = (profile: HornSpec['profile']): HornSpec => ({
    profile,
    throatDiameter: 0.0254,
    mouthWidth: 0.32,
    mouthHeight: 0.18,
    length: 0.18,
    hyperbolicT: 0.6,
  })

  it.each(HORN_PROFILES)('%s: x = 0 에서 목, x = L 에서 입 (상대 1e-9), 사이에서 단조 증가', (p) => {
    const s = spec(p)
    const [w0, h0] = hornSection(s, 0)
    const [w1, h1] = hornSection(s, s.length)
    // 끝값은 식에 그대로 대입 (이분법 근 오차 2^-80 ≪ 1e-9)
    expect(w0).toBeCloseTo(s.throatDiameter, 9)
    expect(h0).toBeCloseTo(s.throatDiameter, 9)
    expect(w1).toBeCloseTo(s.mouthWidth, 9)
    expect(h1).toBeCloseTo(s.mouthHeight, 9)
    let prev = [w0, h0]
    for (let i = 1; i <= 200; i++) {
      const cur = hornSection(s, (s.length * i) / 200)
      expect(cur[0]).toBeGreaterThanOrEqual(prev[0] - 1e-12)
      expect(cur[1]).toBeGreaterThanOrEqual(prev[1] - 1e-12)
      prev = cur
    }
  })

  it('형상 식이 교과서 꼴: 원뿔은 곧은 선, 지수는 기하 평균, 쌍곡 T = 1 은 지수와 같음', () => {
    const [d0, d1] = [0.02, 0.2]
    // 둥근 입 (가로 = 세로) — 원 ↔ 사각 보간이 없어 지름이 형상 식 그대로
    const round = (profile: HornSpec['profile'], hyperbolicT?: number): HornSpec => ({
      profile,
      throatDiameter: d0,
      mouthWidth: d1,
      mouthHeight: d1,
      length: 1,
      ...(hyperbolicT !== undefined ? { hyperbolicT } : {}),
    })
    const d = (sp: HornSpec, s: number) => hornSection(sp, s * sp.length)[0]
    // 원뿔 r(x) 선형 → 가운데 = 산술 평균
    expect(d(round('conical'), 0.5)).toBeCloseTo((d0 + d1) / 2, 12)
    // 지수 S = S_t e^{mx} → 지름 d0·k^s, 가운데 = 기하 평균 √(d0·d1)
    expect(d(round('exponential'), 0.5)).toBeCloseTo(Math.sqrt(d0 * d1), 12)
    // 쌍곡 cosh + T sinh 은 T = 1 에서 e^a (지수). 닫힌 꼴 근 → 1e-12 m
    for (const s of [0.25, 0.5, 0.75]) expect(d(round('hyperbolic', 1), s)).toBeCloseTo(d(round('exponential'), s), 12)
    // 납작 회전타원: 목에서 기울기 0 → Δd ≈ (d1² − d0²) s² / (2 d0) (2차), 원뿔은 (d1 − d0) s (1차).
    // s = 0.001: 9.9e-7 m 대 1.8e-4 m — 테일러 근사 오차는 s² 차수라 상대 1e-3 으로 비교
    const s = 0.001
    const dOS = d(round('oblateSpheroidal'), s) - d0
    expect(dOS).toBeCloseTo(((d1 * d1 - d0 * d0) * s * s) / (2 * d0), 9)
    expect(dOS).toBeLessThan((d(round('conical'), s) - d0) * 0.01)
  })

  it('화면 단면 = 물리 단면 (sim hornSectionSize) — 형상 7종·구간 혼', () => {
    for (const p of HORN_PROFILES) {
      const sp = spec(p)
      for (let i = 0; i <= 20; i++) {
        const x = (sp.length * i) / 20
        expect(hornSection(sp, x)).toEqual([...hornSectionSize(sp, x)])
      }
    }
  })

  it('트랙트릭스: 입 근처에서 벽이 축과 거의 수직 (마지막 1 % 에서 반지름 증가가 평균 기울기보다 큼)', () => {
    const s: HornSpec = { profile: 'tractrix', throatDiameter: 0.0254, mouthWidth: 0.3, mouthHeight: 0.3, length: 0.15 }
    const r = (x: number) => hornSection(s, x)[0] / 2
    const slopeEnd = (r(s.length) - r(s.length * 0.99)) / (s.length * 0.01)
    const slopeMean = (r(s.length) - r(0)) / s.length
    expect(slopeEnd).toBeGreaterThan(5 * slopeMean)
  })

  it('형상 설명은 7종 모두 한 줄, 60자 이하, 존댓말', () => {
    for (const p of HORN_PROFILES) {
      const t = HORN_PROFILE_TEXT[p]
      expect(t.label.length).toBeGreaterThan(0)
      for (const sentence of t.plain.split(/(?<=[.!?])\s+/)) expect(sentence.length, sentence).toBeLessThanOrEqual(60)
      expect(t.plain).toMatch(/니다\.$/)
    }
  })
})

describe('구간 혼 단면 · 일관성', () => {
  const base: HornSpec = { profile: 'exponential', throatDiameter: 0.05, mouthWidth: 0.1, mouthHeight: 0.1, length: 0.1 }
  const sectioned = normalizeSections({
    ...base,
    sections: [
      { profile: 'exponential', length: 0.1, endWidth: 0.08, endHeight: 0.08 },
      { profile: 'straight', length: 0.05, endWidth: 0.08, endHeight: 0.08 },
      // 확장실: 앞 끝 80 mm → 150 mm 에서 시작해 200 × 120 mm 로
      { profile: 'conical', length: 0.1, endWidth: 0.2, endHeight: 0.12, startWidth: 0.15, startHeight: 0.15 },
    ],
  })

  it('일관성 맞추기: length = Σ 구간, 입 = 마지막 끝', () => {
    expect(sectioned.length).toBeCloseTo(0.25, 12)
    expect([sectioned.mouthWidth, sectioned.mouthHeight]).toEqual([0.2, 0.12])
    expect(hornSpecIssues(sectioned)).toEqual([])
  })

  it('단면이 구간 끝값을 지나고, 곧은 관은 일정, 계단은 경계에서 뒤쪽 값', () => {
    expectSize(hornSection(sectioned, 0), [0.05, 0.05])
    const end1 = hornSection(sectioned, 0.1 - 1e-12)
    expect(end1[0]).toBeCloseTo(0.08, 9)
    expectSize(hornSection(sectioned, 0.1), [0.08, 0.08])
    expectSize(hornSection(sectioned, 0.125), [0.08, 0.08])
    // 셋째 구간 시작 (확장실): x0 = 0.1 + 0.05 (부동소수 합 그대로)
    const x2 = sectionSpans(sectioned)[2].x0
    expect(x2).toBeCloseTo(0.15, 12)
    expect(hornSection(sectioned, x2)[0]).toBeCloseTo(0.15, 12)
    expect(hornSection(sectioned, x2 - 1e-9)[0]).toBeCloseTo(0.08, 12)
    expect(hornSection(sectioned, 0.25)[0]).toBeCloseTo(0.2, 12)
    expect(hornSection(sectioned, 0.25)[1]).toBeCloseTo(0.12, 12)
  })

  it('그리기 표본: 계단 자리에 같은 x 두 점 (평평한 고리 면), 이음매는 한 점', () => {
    const st = hornStations(sectioned, 30)
    const at = (x: number) => st.filter((p) => Math.abs(p.x - x) < 1e-12)
    expectSize(at(0.15).map((p) => p.w), [0.08, 0.15])
    expect(at(0.1)).toHaveLength(1)
    expect(st[0].x).toBe(0)
    expectSize([st[0].w, st[0].h], [0.05, 0.05])
    expect(st.at(-1)!.x).toBeCloseTo(0.25, 12)
  })

  it('정리: 첫 구간 시작·곧은 관 시작 = 끝, 잘못된 값은 문제로', () => {
    const n = normalizeSections({
      ...base,
      sections: [
        { profile: 'conical', length: 0.1, endWidth: 0.1, endHeight: 0.1, startWidth: 0.3 },
        { profile: 'straight', length: 0.1, endWidth: 0.1, endHeight: 0.1, startWidth: 0.2 },
      ],
    })
    expect(n.sections![0].startWidth).toBeUndefined()
    expect(n.sections![1]).toMatchObject({ startWidth: 0.1, startHeight: 0.1 })
    expect(hornSpecIssues({ ...n, length: 0.3 })).toContain('혼 길이가 구간 길이의 합과 다릅니다')
    expect(hornSpecIssues({ ...n, sections: [{ profile: 'straight', length: 0, endWidth: 0.1, endHeight: 0.1 }] })[0]).toMatch(/길이/)
  })

  it('구간 ops: 단순 → 구간 1개 (값 유지), 더하기·순서·지우기·고치기, 단순으로 돌리기', () => {
    const one = toSections({ ...base, hyperbolicT: 0.6, profile: 'hyperbolic' })
    expect(one.sections).toEqual([{ profile: 'hyperbolic', length: 0.1, endWidth: 0.1, endHeight: 0.1, hyperbolicT: 0.6 }])
    expect([one.length, one.mouthWidth, one.throatDiameter]).toEqual([0.1, 0.1, 0.05])
    // 트랙트릭스는 구간 모양에 없음 → 지수
    expect(toSections({ ...base, profile: 'tractrix' }).sections![0].profile).toBe('exponential')
    const two = addSection(one)
    expect(two.sections).toHaveLength(2)
    expect(two.length).toBeCloseTo(0.15, 12)
    expect(two.sections![1]).toEqual({ profile: 'straight', length: 0.05, endWidth: 0.1, endHeight: 0.1 })
    const moved = moveSection(two, 1, -1)
    expect(moved.sections![0].profile).toBe('straight')
    // 첫 구간이 된 곧은 관: 시작은 목 (단면이 목에서 0.1 로 계단 — 첫 구간 시작 = 목 규칙)
    expectSize(hornSection(moved, 0), [0.1, 0.1])
    const wider = updateSection(two, 1, { endWidth: 0.3, endHeight: 0.2 })
    expect([wider.mouthWidth, wider.mouthHeight]).toEqual([0.3, 0.2])
    expect(wider.sections![1].endWidth).toBe(0.3)
    const longer = updateSection(two, 0, { length: 0.2 })
    expect(longer.length).toBeCloseTo(0.25, 12)
    expect(removeSection(two, 0).sections).toHaveLength(1)
    expect(() => removeSection(one, 0)).toThrow('구간이 하나뿐')
    expect(toSimple(two).sections).toBeUndefined()
    expect(toSimple(two).length).toBeCloseTo(0.15, 12)
  })
})

// ---------------------------------------------------------------------------
// 3D 기하
// ---------------------------------------------------------------------------

describe('혼 3D 기하', () => {
  const bounds = (spec: HornSpec) => {
    const g = hornWallGeometry(spec)
    g.computeBoundingBox()
    const b = g.boundingBox!
    g.dispose()
    return b
  }

  it('둥근 혼 (회전체): z ∈ [0, L], 반지름 최대 = 입/2 (Float32 → 1e-6)', () => {
    const s = preset('sphericalMid').spec
    const b = bounds(s)
    expect(b.min.z).toBeCloseTo(0, 6)
    expect(b.max.z).toBeCloseTo(s.length, 6)
    expect(b.max.x).toBeCloseTo(s.mouthWidth / 2, 6)
    expect(b.max.y).toBeCloseTo(s.mouthWidth / 2, 6)
  })

  it('사각 입 혼 (로프트): 입에서 가로 = mouthWidth, 세로 = mouthHeight', () => {
    const s = preset('cdHorn').spec
    const b = bounds(s)
    expect(b.max.x - b.min.x).toBeCloseTo(s.mouthWidth, 6)
    expect(b.max.y - b.min.y).toBeCloseTo(s.mouthHeight, 6)
    expect(b.max.z).toBeCloseTo(s.length, 6)
  })

  it('입 플랜지: 바깥 = 입 + 테두리, 구멍이 뚫려 넓이 < 바깥 사각형', () => {
    const s = preset('cdHorn').spec
    const g = mouthFlangeGeometry(s, 0.01)
    g.computeBoundingBox()
    expect(g.boundingBox!.max.x).toBeCloseTo(s.mouthWidth / 2 + 0.01, 6)
    const pos = g.getAttribute('position')
    const idx = g.getIndex()!
    let area = 0
    for (let i = 0; i < idx.count; i += 3) {
      const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)]
      area += Math.abs((pos.getX(b) - pos.getX(a)) * (pos.getY(c) - pos.getY(a)) - (pos.getX(c) - pos.getX(a)) * (pos.getY(b) - pos.getY(a))) / 2
    }
    // 테두리 넓이 ≈ (W+2r)(H+2r) − W·H (사각 입은 64 각 근사라 구멍이 조금 작음 → 2 % 여유)
    const ring = (s.mouthWidth + 0.02) * (s.mouthHeight + 0.02) - s.mouthWidth * s.mouthHeight
    expect(area).toBeGreaterThan(ring * 0.98)
    expect(area).toBeLessThan(ring * 1.5)
    g.dispose()
  })

  it('장착면 구멍: 매립 혼은 입 크기, 반쯤 돌출은 그 자리 단면, 통째 돌출은 드라이버 구멍', () => {
    const s = attachDriverHorn(bigTwoWay(), 'tweeter', preset('waveguideOS'))
    expect(connectorHole(driver(s, 'tweeter'), s.driverModels)).toMatchObject({ kind: 'circle', r: 0.09 })
    const half = attachDriverHorn(bigTwoWay(), 'woofer', preset('exponentialMid'))
    const h = preset('exponentialMid')
    const [w, hh] = hornSection(h.spec, h.spec.length - h.protrusion)
    expect(connectorHole(driver(half, 'woofer'), half.driverModels)).toMatchObject({ kind: 'rect', hu: w / 2, hv: hh / 2 })
    const out = attachDriverHorn(bigTwoWay(), 'woofer', preset('sphericalMid'))
    const pb = DRIVER_LIBRARY.find((m) => m.id === 'pb165')!
    expect(connectorHole(driver(out, 'woofer'), out.driverModels)).toMatchObject({ kind: 'circle', r: pb.geometry.cutoutDiameter / 2 })
  })

  it('혼 부피 (화면 근사): 원뿔 둥근 혼 = 원뿔대 πL(R²+Rr+r²)/3 (사다리꼴 64 칸 → 상대 1e-3)', () => {
    const s: HornSpec = { profile: 'conical', throatDiameter: 0.02, mouthWidth: 0.2, mouthHeight: 0.2, length: 0.3 }
    const [r, R] = [0.01, 0.1]
    const exact = (Math.PI * s.length * (R * R + R * r + r * r)) / 3
    expect(Math.abs(hornVolume(s) - exact) / exact).toBeLessThan(1e-3)
  })
})

// ---------------------------------------------------------------------------
// ops
// ---------------------------------------------------------------------------

describe('혼 편집 연산', () => {
  it('달기 → 값 편집 → 떼기, 프리셋 일치 판정', () => {
    const s0 = bigTwoWay()
    const s1 = attachDriverHorn(s0, 'tweeter', preset('waveguideOS'))
    expect(driver(s1, 'tweeter').horn).toEqual(preset('waveguideOS'))
    expect(matchDriverHornPreset(driver(s1, 'tweeter').horn!)).toBe('waveguideOS')
    expect(clean(s1)).toEqual([])
    const s2 = updateDriverHorn(s1, 'tweeter', { mouthWidth: 0.2, mouthHeight: 0.15, coverage: [100, 70] })
    expect(driver(s2, 'tweeter').horn!.spec).toMatchObject({ mouthWidth: 0.2, mouthHeight: 0.15, coverage: [100, 70] })
    expect(matchDriverHornPreset(driver(s2, 'tweeter').horn!)).toBeNull()
    // 다른 부품은 그대로 재사용
    expect(s2.connectors.find((c) => c.id === 'woofer')).toBe(s0.connectors.find((c) => c.id === 'woofer'))
    const s3 = detachDriverHorn(s2, 'tweeter')
    expect('horn' in driver(s3, 'tweeter')).toBe(false)
  })

  it('잘못된 값 거부: 입 < 목, 돌출 > 길이, T 범위, 덮는 각 범위', () => {
    const s = attachDriverHorn(bigTwoWay(), 'tweeter', preset('waveguideOS'))
    expect(() => updateDriverHorn(s, 'tweeter', { mouthWidth: 0.01 })).toThrow('입은 목보다')
    expect(() => updateDriverHorn(s, 'tweeter', { protrusion: 0.5 })).toThrow('돌출')
    expect(() => updateDriverHorn(s, 'tweeter', { hyperbolicT: 1.5 })).toThrow('T')
    expect(() => updateDriverHorn(s, 'tweeter', { coverage: [5, 90] })).toThrow('덮는 각')
    // 길이를 돌출보다 짧게 → 돌출 = 길이 (통째 돌출 유지)
    const out = attachDriverHorn(bigTwoWay(), 'woofer', preset('sphericalMid'))
    expect(driver(updateDriverHorn(out, 'woofer', { length: 0.3 }), 'woofer').horn!.protrusion).toBe(0.3)
  })

  it('동축 유닛·뒤집은 드라이버에는 혼을 못 단다, 혼 단 드라이버는 뒤집기·동축 교체 거부', () => {
    const coax = updateConnector(bigTwoWay(), 'woofer', { modelId: 'cx110' })
    expect(() => attachDriverHorn(coax, 'woofer', preset('cdHorn'))).toThrow('동축')
    const rev = flipConnector(bigTwoWay(), 'woofer')
    expect(() => attachDriverHorn(rev, 'woofer', preset('cdHorn'))).toThrow('뒤집어')
    const h = attachDriverHorn(bigTwoWay(), 'woofer', preset('sphericalMid'))
    expect(() => flipConnector(h, 'woofer')).toThrow('혼')
    expect(() => updateConnector(h, 'woofer', { modelId: 'cx110' })).toThrow('동축')
  })

  it('히스토리: 달기·편집·떼기 각각 1건, 되돌리면 이전 장면', () => {
    let h = createHistory(bigTwoWay())
    const steps = [
      (s: SpeakerScene) => attachDriverHorn(s, 'tweeter', preset('waveguideOS')),
      (s: SpeakerScene) => updateDriverHorn(s, 'tweeter', { length: 0.05 }),
      (s: SpeakerScene) => editHornSpec(s, 'tweeter', toSections),
      (s: SpeakerScene) => detachDriverHorn(s, 'tweeter'),
    ]
    const scenes = [h.present]
    for (const f of steps) {
      h = commit(h, f(h.present))
      scenes.push(h.present)
    }
    expect(h.past).toHaveLength(4)
    for (let k = 3; k >= 0; k--) {
      h = undo(h)
      expect(h.present).toBe(scenes[k])
    }
  })

  it('혼 통로: 추가 (프리셋) · 편집 · 접음 · 구간', () => {
    const s0 = bigTwoWay()
    const s1 = addConnector(s0, { template: { kind: 'horn', spec: passage('flaredPort') }, target: { kind: 'face', enclosureId: 'box', face: '+z' }, uv: [0.12, 0.15] })
    const c = s1.connectors.at(-1) as HornConnector
    expect(c).toMatchObject({ kind: 'horn', name: '혼 통로', spec: passage('flaredPort'), sideA: { kind: 'outside' }, sideB: { kind: 'chamber', chamberId: 'main' } })
    expect(geometryIssues(s1)).toEqual([])
    const s2 = updateHornPassage(s1, c.id, { folded: true, mouthWidth: 0.12 })
    expect((s2.connectors.at(-1) as HornConnector).spec).toMatchObject({ folded: true, mouthWidth: 0.12 })
    const s3 = updateHornPassage(s2, c.id, { folded: false })
    expect('folded' in (s3.connectors.at(-1) as HornConnector).spec).toBe(false)
    const s4 = editHornSpec(s3, c.id, (x) => addSection(toSections(x)))
    expect((s4.connectors.at(-1) as HornConnector).spec.length).toBeCloseTo(0.17, 12)
    expect(() => updateHornPassage(s1, c.id, { throatDiameter: 0 })).toThrow()
  })

  it('차지 영역: 혼 단 드라이버는 프레임과 입을 함께 덮음', () => {
    const s = attachDriverHorn(bigTwoWay(), 'tweeter', preset('cdHorn'))
    expect(footprintOf(s, driver(s, 'tweeter'))).toEqual({ kind: 'rect', hu: 0.16, hv: 0.09 })
    const os = attachDriverHorn(bigTwoWay(), 'tweeter', preset('waveguideOS'))
    expect(footprintOf(os, driver(os, 'tweeter'))).toEqual({ kind: 'circle', r: 0.09 })
  })
})

// ---------------------------------------------------------------------------
// 문제 · 경고
// ---------------------------------------------------------------------------

describe('혼 문제 · 정보', () => {
  it('혼을 달면 입이 면 안에 들어오게 옮김 (ops), 들어와도 겹치면 문제', () => {
    const moved = attachDriverHorn(TWO_WAY_SEALED, 'tweeter', preset('waveguideOS'))
    // 면 반높이 170 mm − 입 반지름 90 mm = 80 mm 까지
    expect(driver(moved, 'tweeter').mount.uv[1]).toBeCloseTo(0.08, 12)
    // 매립 입의 겹침은 장면 기하 (footprint = max(프레임, 입)) 가 잡는다 → 사용자에게는 sceneProblems 로 한 번
    expect(geometryIssues(moved)).toEqual(['tweeter: woofer 와 겹침'])
    expect(sceneProblems(moved, { room: false })).toEqual(['tweeter: woofer 와 겹침'])
    expect(hornProblems(moved)).toEqual([]) // 중복 없음
  })

  it('입이 면 밖으로 나감, 다른 부품과 겹침 (프레임끼리는 안 겹쳐도) — 가져온 장면', () => {
    const small: SpeakerScene = {
      ...TWO_WAY_SEALED,
      connectors: TWO_WAY_SEALED.connectors.map((c) => (c.id === 'tweeter' ? { ...c, horn: preset('waveguideOS') } : c)),
    }
    // 200 × 340 mm 면에 180 mm 입: 트위터 v = 0.1 + 0.09 > 0.17 (면 반높이) → 밖, 우퍼 (v = −0.06, 프레임 84 mm) 와도 겹침
    const p = sceneProblems(small, { room: false })
    expect(p).toContain('tweeter: 장착면 밖으로 나감')
    expect(p).toContain('tweeter: woofer 와 겹침')
    // 혼 검사는 장면 기하와 같은 문제를 다시 내지 않는다
    expect(hornProblems(small)).toEqual([])
    expect(new Set(p).size).toBe(p.length)
  })

  it('면 앞에 뜬 돌출 입의 겹침은 혼 검사가 잡는다 (장면 기하는 장착면 자리 단면만 봄)', () => {
    // 트위터 웨이브가이드를 통째 돌출: 면에는 프레임 104 mm 만 (우퍼와 안 겹침), 떠 있는 180 mm 입은 우퍼와 겹침
    const wg = preset('waveguideOS')
    const floating: SpeakerScene = {
      ...TWO_WAY_SEALED,
      connectors: TWO_WAY_SEALED.connectors.map((c) => (c.id === 'tweeter' ? { ...c, horn: { ...wg, protrusion: wg.spec.length } } : c)),
    }
    expect(geometryIssues(floating)).toEqual([])
    expect(hornProblems(floating)).toEqual(['tweeter: 혼 입이 woofer 와 겹침'])
    expect(sceneProblems(floating, { room: false })).toEqual(['tweeter: 혼 입이 woofer 와 겹침'])
  })

  it('통째 돌출한 큰 혼은 입이 상자보다 커도 됨 (면에는 목만 지남), 매립이면 문제', () => {
    const solo: SpeakerScene = { ...TWO_WAY_SEALED, connectors: TWO_WAY_SEALED.connectors.filter((c) => c.id === 'woofer') }
    const out = attachDriverHorn(solo, 'woofer', preset('sphericalMid'))
    // 550 mm 입 > 200 mm 폭 면이지만 면을 지나는 건 목 쪽뿐 → 장면 기하·혼 검사 모두 문제 없음
    expect(geometryIssues(out)).toEqual([])
    expect(hornProblems(out)).toEqual([])
    const flush: SpeakerScene = {
      ...solo,
      connectors: solo.connectors.map((c) => (c.kind === 'driver' ? { ...c, horn: { ...preset('sphericalMid'), protrusion: 0 } } : c)),
    }
    expect(sceneProblems(flush, { room: false })).toContain('woofer: 장착면 밖으로 나감')
    expect(hornProblems(flush)).toEqual([])
  })

  it('매립 혼 깊이가 안쪽 여유보다 길면 문제 (장면 기하가 드라이버 + 벽 뒤 혼 길이로)', () => {
    const s = bigTwoWay()
    const shallow = { ...s, enclosures: [{ ...s.enclosures[0], size: [0.4, 0.6, 0.2] as const }] }
    const deep = attachDriverHorn(shallow, 'woofer', { spec: preset('exponentialMid').spec, protrusion: 0 })
    expect(sceneProblems(deep, { room: false }).some((m) => m.startsWith('woofer: 몸통 깊이'))).toBe(true)
    expect(hornProblems(deep).some((m) => m.includes('깊이'))).toBe(false)
  })

  it('압축 드라이버를 혼 없이 → 정보, 혼을 달면 사라짐, 목 ≠ 출구면 정보', () => {
    const s = withCompression()
    expect(clean(s)).toEqual([])
    expect(hornWarnings(s).map((w) => w.connectorId)).toEqual(['tweeter'])
    const h = attachDriverHorn(s, 'tweeter', preset('cdHorn'))
    expect(hornWarnings(h)).toEqual([])
    expect(clean(h)).toEqual([])
    const odd = updateDriverHorn(h, 'tweeter', { throatDiameter: 0.05 })
    expect(hornWarnings(odd)[0].message).toContain('출구 25 mm')
  })

  it('압축비 설명의 숫자: 44 mm 진동판 ÷ 25.4 mm 출구 넓이 = (44/25.4)² ≈ 3.0', () => {
    expect((0.044 / 0.0254) ** 2).toBeCloseTo(3.0, 1)
    expect(CD.ts.Sd / ((Math.PI * CD.compression!.exitDiameter ** 2) / 4)).toBeCloseTo(3.0, 1)
    expect(EDITOR_HELP.compressionRatio.typical).toContain('약 3배')
  })
})

// ---------------------------------------------------------------------------
// persist
// ---------------------------------------------------------------------------

describe('혼 저장 · 불러오기', () => {
  function full(): SpeakerScene {
    let s = attachDriverHorn(withCompression(), 'tweeter', preset('cdHorn'))
    s = attachDriverHorn(s, 'woofer', preset('exponentialMid'))
    s = { ...s, enclosures: [{ ...s.enclosures[0], size: [0.5, 0.8, 0.6] }] }
    s = addConnector(s, { template: { kind: 'horn', spec: passage('backLoaded') }, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    return editHornSpec(s, s.connectors.at(-1)!.id, (x) =>
      updateSection(addSection(toSections(x)), 1, { startWidth: 0.35, startHeight: 0.2, endWidth: 0.35, endHeight: 0.2 }),
    )
  }

  it('driver.horn · model.compression · 혼 통로 (구간 포함) 왕복이 같음', () => {
    const s = full()
    expect(clean(s)).toEqual([])
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
  })

  it('이전 파일 (혼 필드 없음) 은 그대로 열림', () => {
    expect(importSceneJson(exportScene(TWO_WAY_SEALED))).toEqual({ ok: true, scene: TWO_WAY_SEALED })
  })

  it('거부: 입 < 목, 돌출 > 길이, T > 1, 덮는 각 < 10°, 모르는 형상·구간 모양, 압축 출구 0', () => {
    const base = JSON.parse(exportScene(full()))
    const bad = (f: (o: any) => void) => {
      const o = structuredClone(base)
      f(o)
      const r = importSceneJson(JSON.stringify(o))
      expect(r.ok).toBe(false)
    }
    const tw = (o: any) => o.connectors.find((c: any) => c.id === 'tweeter')
    const hp = (o: any) => o.connectors.find((c: any) => c.kind === 'horn')
    bad((o) => (tw(o).horn.spec.mouthWidth = 0.01))
    bad((o) => (tw(o).horn.protrusion = 1))
    bad((o) => (tw(o).horn.protrusion = -0.01))
    bad((o) => (tw(o).horn.spec.hyperbolicT = 1.2))
    bad((o) => (tw(o).horn.spec.coverage = [5, 50]))
    bad((o) => (tw(o).horn.spec.profile = 'bananaHorn'))
    bad((o) => (hp(o).spec.sections[0].profile = 'spiral'))
    bad((o) => (hp(o).spec.sections[1].length = 0))
    bad((o) => (o.driverModels.find((m: any) => m.id === 'cd1').compression.exitDiameter = 0))
  })

  it('구간과 안 맞는 top-level 값 (길이·입) 은 불러올 때 맞춰 준다', () => {
    const o = JSON.parse(exportScene(full()))
    const hp = o.connectors.find((c: any) => c.kind === 'horn')
    hp.spec.length = 9
    hp.spec.mouthWidth = 0.9
    const r = importSceneJson(JSON.stringify(o))
    expect(r.ok).toBe(true)
    const spec = (r.ok ? r.scene.connectors.find((c) => c.kind === 'horn') : null) as HornConnector
    expect(spec.spec.length).toBeCloseTo(1.85, 12)
    expect(spec.spec.mouthWidth).toBe(0.35)
  })
})

// ---------------------------------------------------------------------------
// 라이브러리
// ---------------------------------------------------------------------------

describe('라이브러리 혼 항목', () => {
  const item = (id: string) => LIBRARY.find((x) => x.id === id)!

  it('드라이버 혼 5종 (혼 달기) + 혼 통로 3종 (부품)', () => {
    const dh = LIBRARY.filter((i) => i.kind === 'driverHorn')
    expect(dh.map((i) => i.id)).toEqual(DRIVER_HORN_PRESETS.map((p) => `horn:${p.id}`))
    expect(dh.every((i) => i.help === 'libDriverHorn' && i.horn)).toBe(true)
    const hp = LIBRARY.filter((i) => i.template?.kind === 'horn')
    expect(hp.map((i) => i.id)).toEqual(HORN_PASSAGE_PRESETS.map((p) => `hornPassage:${p.id}`))
    expect(hp.every((i) => i.kind === 'connector' && i.help === 'libHornPassage')).toBe(true)
    expect(item('horn:cdHorn').detail).toContain('입 320 × 180 mm')
  })

  it('혼 달기: 드라이버를 골라야 함, 고른 드라이버에 달리고 선택 유지', () => {
    expect(() => addFromLibrary(bigTwoWay(), item('horn:waveguideOS'), null)).toThrow('드라이버를 먼저')
    const r = addFromLibrary(bigTwoWay(), item('horn:waveguideOS'), { kind: 'connector', id: 'tweeter' })
    expect(driver(r.scene, 'tweeter').horn).toEqual(preset('waveguideOS'))
    expect(r.selection).toEqual({ kind: 'connector', id: 'tweeter' })
  })

  it('끌어 놓기: 혼은 드라이버 위에, 혼 통로는 면 위에', () => {
    const s = bigTwoWay()
    const target = { kind: 'face', enclosureId: 'box', face: '+z' } as const
    const hit = (uv: [number, number]) => ({ target, uv, point: [0, 0, 0] as const }) as unknown as Parameters<typeof dropFromLibrary>[2]
    const r = dropFromLibrary(s, item('horn:sphericalMid'), hit([0.01, -0.11]), null)
    expect(driver(r.scene, 'woofer').horn).toEqual(preset('sphericalMid'))
    expect(() => dropFromLibrary(s, item('horn:sphericalMid'), hit([0.15, 0.25]), null)).toThrow('드라이버 위에')
    const p = dropFromLibrary(s, item('hornPassage:flaredPort'), hit([0.12, 0.15]), null)
    expect(p.scene.connectors.at(-1)).toMatchObject({ kind: 'horn', spec: passage('flaredPort') })
    expect(clean(p.scene)).toEqual([])
  })
})
