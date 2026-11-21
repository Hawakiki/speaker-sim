import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { amplifierOutputResistance, awgToArea, sourceImpedance, type CableSpec } from '../sim/cable'
import { driverFromTS } from '../sim/driver'
import { logFrequencies } from '../sim/sweep'
import { simulateClosedBox } from '../sim/systems/closedBox'
import { prTuningFrequency, simulatePassiveRadiator } from '../sim/systems/passiveRadiator'
import {
  PORT_END_CORRECTION,
  portArea,
  portInnerEndCorrection,
  portOuterEndCorrection,
  portPipeFrequency,
  portTuningFrequency,
  simulateVented,
} from '../sim/systems/vented'
import {
  BANDPASS_4TH,
  DOWNFIRING_SUB,
  DRIVER_LIBRARY,
  HIDDEN_WOOFER_COAX,
  HIDDEN_WOOFER_DESIGN,
  ISOBARIC_TUNNEL_SUB,
  TWO_WAY_SEALED,
} from './examples'
import { add, chamberVolume, geometryIssues, mountPose, scale } from './geometry'
import { Complex } from '../sim/complex'
import { besselJ } from '../sim/special'
import {
  buildSceneCircuit,
  fieldSpl,
  HF_WAY_SUFFIX,
  hfWayId,
  sceneDriver,
  sceneField,
  simulateScene,
  solveScene,
  withPointSources,
  type SceneOptions,
  type SceneResponse,
} from './physics'
import type { AmpChannel, Connector, DriverConnector, DriverModel, SpeakerScene, Vec3 } from './types'
import { validateSceneRefs } from './validate'

const MDF = 0.018
const IDEAL = { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null } as const
/** IDEAL 과 같은 소스 저항 (closedBox/vented 쪽 drive) */
const IDEAL_RG = amplifierOutputResistance(1e6)

const model = (id: string): DriverModel => {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(id)
  return m
}

function driverOf(s: SpeakerScene, id: string): DriverConnector {
  const c = s.connectors.find((x) => x.id === id)
  if (!c || c.kind !== 'driver') throw new Error(id)
  return c
}

/** 드라이버 음향 중심 (physics 와 같은 정의: 장착 위치에서 법선 반대로 acousticCenterDepth) */
function acousticCenter(s: SpeakerScene, id: string): Vec3 {
  const c = driverOf(s, id)
  const p = mountPose(s, c)
  const m = s.driverModels.find((x) => x.id === c.modelId)!
  return add(p.position, scale(p.normal, c.reversed ? m.geometry.acousticCenterDepth : -m.geometry.acousticCenterDepth))
}

function withListener(s: SpeakerScene, position: Vec3): SpeakerScene {
  return { ...s, listening: { position } }
}

function mapConnector(s: SpeakerScene, id: string, f: (c: Connector) => Connector): SpeakerScene {
  return { ...s, connectors: s.connectors.map((c) => (c.id === id ? f(c) : c)) }
}

function swapTerminals(s: SpeakerScene, id: string): SpeakerScene {
  return mapConnector(s, id, (c) =>
    c.kind === 'driver' ? { ...c, terminals: { plus: c.terminals.minus, minus: c.terminals.plus } } : c,
  )
}

/**
 * 강체 피스톤 장면 (진동판 재질 제거 → 브레이크업 없음). 강체 피스톤 해석해 (등가 드라이버·밴드패스 근·슬롯 로우패스) 와
 * 비교하는 검증은 이것으로 한다 — 재질이 있으면 1 kHz 대 분할 진동이 수백 Hz 에서도 0.01 dB 이상 섞인다.
 */
function rigid(s: SpeakerScene): SpeakerScene {
  return {
    ...s,
    driverModels: s.driverModels.map(({ material: _m, coaxial, ...m }) => {
      if (!coaxial) return m
      const { material: _h, ...hf } = coaxial
      return { ...m, coaxial: hf }
    }),
  }
}

function expectValid(s: SpeakerScene) {
  expect(validateSceneRefs(s)).toEqual([])
  expect(geometryIssues(s)).toEqual([])
}

function maxAbsDiff(a: Float64Array, b: Float64Array): number {
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]))
  return m
}

/** 점음원 (지향성 끔) 청취 위치 SPL — 축상 점음원 해석해와 회로만 비교할 때 */
function pointSpl(s: SpeakerScene, freqs: Float64Array, options: SceneOptions = {}): Float64Array {
  const sol = withPointSources(solveScene(s, freqs, air, options))
  return fieldSpl(sceneField(sol, options.listener ?? s.listening.position, options))
}

/**
 * 방사체별 기여 = 점음원 기여 × D(θ) (halfSpace, 원형 개구). D 는 special.besselJ 로 따로 계산한
 * 2J₁(ka·sinθ)/(ka·sinθ), θ = 축과 청취 방향 사이 (장착면 뒤면 90°). directivity.besselJ1 근사 오차 < 1e-8 → 상대 1e-7.
 */
function expectPistonContributions(s: SpeakerScene, freqs: Float64Array, r: SceneResponse) {
  const sol = solveScene(s, freqs, air)
  const L = s.listening.position
  const pt = sceneField(withPointSources(sol), L)
  sol.radiators.forEach((rad, j) => {
    if (rad.aperture.kind !== 'circle') throw new Error('원형 개구만')
    const d: Vec3 = [L[0] - rad.position[0], L[1] - rad.position[1], L[2] - rad.position[2]]
    const cos = (d[0] * rad.axis[0] + d[1] * rad.axis[1] + d[2] * rad.axis[2]) / Math.hypot(...d)
    const sin = cos < 0 ? 1 : Math.sqrt(1 - cos * cos)
    for (let i = 0; i < freqs.length; i++) {
      const x = ((2 * Math.PI * freqs[i]) / air.c) * rad.aperture.radius * sin
      const D = x < 1e-6 ? 1 : (2 * besselJ(1, x)) / x
      const p = Math.hypot(pt.radiators[j].re[i], pt.radiators[j].im[i])
      expect(Math.abs(r.radiators[j].re[i] - D * pt.radiators[j].re[i])).toBeLessThan(1e-7 * p + 1e-15)
      expect(Math.abs(r.radiators[j].im[i] - D * pt.radiators[j].im[i])).toBeLessThan(1e-7 * p + 1e-15)
    }
  })
}

/** 범위 안 국소 최댓값 주파수들 (포물선 보간 없이 격자점) */
function localMaxima(f: Float64Array, y: Float64Array, fMin: number, fMax: number): number[] {
  const out: number[] = []
  for (let i = 1; i < y.length - 1; i++)
    if (f[i] >= fMin && f[i] <= fMax && y[i] > y[i - 1] && y[i] > y[i + 1]) out.push(f[i])
  return out
}

const at = (f: Float64Array, y: Float64Array, fx: number) => y[f.findIndex((x) => x >= fx)]

const F = logFrequencies(10, 20000, 24)

// ---------------------------------------------------------------------------
// 1. 밀폐형 == simulateClosedBox
// ---------------------------------------------------------------------------

const FILL = { material: 'polyester', packingDensity: 10, fraction: 0.6 } as const

const SEALED: SpeakerScene = {
  version: 1,
  name: '단일 밀폐',
  enclosures: [
    { id: 'box', name: 'box', size: [0.3, 0.4, 0.3], position: [0, 0.2, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: FILL }],
  connectors: [
    {
      id: 'w',
      name: 'w',
      kind: 'driver',
      modelId: 'pb165',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL,
  listening: { position: [0, 0.2, 1.125] }, // 음향 중심 z = 0.15 − 0.025 → 축 위 1 m
  driverModels: [model('pb165')],
}

describe('밀폐형 장면 == simulateClosedBox', () => {
  // 같은 회로를 다른 순서로 조립한 것 (Mab·박스 공기를 한 소자로 합치느냐의 차이) → 반올림 오차만 남는다.
  // 요구 ±0.01 dB 보다 훨씬 엄격한 1e-6 dB 로 확인.
  it('QL=∞, halfSpace, 축 위 1 m: SPL·위상·임피던스·편심 일치', () => {
    expectValid(SEALED)
    const s = simulateScene(SEALED, F, air, { leak: false })
    const d = sceneDriver(SEALED, driverOf(SEALED, 'w'), air)
    const ref = simulateClosedBox({ driver: d, Vb: chamberVolume(SEALED, 'main'), fill: FILL }, F, air, {
      Vg: 2.83,
      Rg: IDEAL_RG,
      distance: 1,
    })
    expect(s.referenceDistance).toBeCloseTo(1, 12)
    expect(maxAbsDiff(s.splDb, ref.splDb)).toBeLessThan(1e-6)
    expect(maxAbsDiff(s.splPhase, ref.splPhase)).toBeLessThan(1e-7)
    expect(maxAbsDiff(s.impedanceMag, ref.impedanceMag)).toBeLessThan(1e-7)
    expect(maxAbsDiff(s.drivers.w.excursionPeak, ref.excursionPeak)).toBeLessThan(1e-12)
  })

  it('케이블: 소스 임피던스 = cable.sourceImpedance (단자 전압·SPL 일치)', () => {
    const cable: CableSpec = {
      material: 'copper',
      length: 10,
      area: awgToArea(18),
      spacing: 0.004,
      stranding: { kind: 'stranded', strands: 41 },
    }
    const scene: SpeakerScene = { ...SEALED, drive: { ...IDEAL, amplifier: { dampingFactor: 50 }, cable } }
    const s = simulateScene(scene, F, air, { leak: false })
    const d = sceneDriver(scene, driverOf(scene, 'w'), air)
    const ref = simulateClosedBox({ driver: d, Vb: chamberVolume(scene, 'main'), fill: FILL }, F, air, {
      Vg: 2.83,
      Rg: 0,
      sourceImpedance: sourceImpedance(cable, { dampingFactor: 50 }, air),
      distance: 1,
    })
    expect(maxAbsDiff(s.splDb, ref.splDb)).toBeLessThan(1e-6)
    // 장면의 입력 임피던스 = 앰프 노드 (소스 임피던스 앞) 에서 본 값 = 단자 임피던스 + 케이블은 아님:
    // ampNode 는 소스 임피던스 뒤 → closedBox 의 'spk+' 와 같은 점
    expect(maxAbsDiff(s.impedanceMag, ref.impedanceMag)).toBeLessThan(1e-7)
    // 케이블 손실로 단자 전압 < 2.83 V
    expect(s.drivers.w.terminalVoltage[0]).toBeLessThan(2.83)
  })
})

// ---------------------------------------------------------------------------
// 2. 벤트형 == simulateVented
// ---------------------------------------------------------------------------

const PORT_SECTION = { shape: 'round', diameter: 0.05 } as const
const PORT_LEN = 0.15

const VENTED_BASE: SpeakerScene = {
  ...SEALED,
  name: '단일 벤트',
  enclosures: [
    { id: 'box', name: 'box', size: [0.3, 0.45, 0.3], position: [0, 0.225, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: FILL }], // QL 생략 → 기본 7
  connectors: [
    { ...driverOf(SEALED, 'w'), mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.08] } },
    {
      id: 'port',
      name: 'port',
      kind: 'port',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.12] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      crossSection: PORT_SECTION,
      length: PORT_LEN,
    },
  ],
}

/** 드라이버 음향 중심과 포트 입구에서 둘 다 정확히 1 m 인 점 (simulateVented 는 두 방사체를 같은 거리로 합산) */
function equidistantListener(s: SpeakerScene): Vec3 {
  const p1 = acousticCenter(s, 'w')
  const p2 = mountPose(s, s.connectors[1]).position
  const d: Vec3 = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]]
  const len = Math.hypot(...d)
  // y-z 평면에서 d 에 수직이고 +z 쪽
  const perp: Vec3 = [0, -d[2] / len, d[1] / len]
  const sign = perp[2] > 0 ? 1 : -1
  const t = Math.sqrt(1 - (len * len) / 4)
  return add(scale(add(p1, p2), 0.5), scale(perp, sign * t))
}

const VENTED = withListener(VENTED_BASE, equidistantListener(VENTED_BASE))

describe('벤트형 장면 == simulateVented', () => {
  const Vb = chamberVolume(VENTED, 'main')
  const port = { ...PORT_SECTION, length: PORT_LEN }

  it('누설 기준 ωref = 포트 튜닝 ωb (QL=7 이 같은 RaL 로 변환됨)', () => {
    expectValid(VENTED)
    const { probes } = buildSceneCircuit(VENTED, air)
    const fb = portTuningFrequency(Vb, port, air)
    expect(probes.leakReference.main / (2 * Math.PI * fb)).toBeCloseTo(1, 9)
  })

  it('QL=7 (기본), 흡음재, 두 방사체 등거리 1 m: SPL·임피던스·포트 속도 일치', () => {
    const s = simulateScene(VENTED, F, air)
    const ref = simulateVented({ driver: sceneDriver(VENTED, driverOf(VENTED, 'w'), air), Vb, port, fill: FILL }, F, air, {
      Vg: 2.83,
      Rg: IDEAL_RG,
      distance: 1,
    })
    // 등거리 → 전파 지연이 공통 → 크기·위상 모두 같아야 함. 반올림 수준 (요구 ±0.01 dB).
    // simulateVented 는 축상 점음원이라 장면도 점음원 (withPointSources) 으로 비교한다. 등거리 청취점은 두 방사체
    // 축에서 몇 도 벗어나 있어, 피스톤 지향성 (아래 검사) 을 켜면 고역 우퍼가 D(θ) 만큼 작아져 0.3 dB 넘게 다르다.
    expect(maxAbsDiff(pointSpl(VENTED, F), ref.splDb)).toBeLessThan(1e-6)
    expectPistonContributions(VENTED, F, s)
    expect(maxAbsDiff(s.impedanceMag, ref.impedanceMag)).toBeLessThan(1e-7)
    const pv = s.ports.port.velocityPeak
    for (let i = 0; i < F.length; i++) expect(pv[i] / ref.portVelocityPeak[i]).toBeCloseTo(1, 9)
  })
})

// ---------------------------------------------------------------------------
// 2b. PR == simulatePassiveRadiator, 챔버↔챔버 포트
// ---------------------------------------------------------------------------

const PR = { Sd: 0.0214, Mmd: 0.045, Cms: 4e-4, Qms: 6, addedMass: 0.02 }

const PR_BASE: SpeakerScene = {
  ...VENTED_BASE,
  name: '단일 PR',
  enclosures: [
    { id: 'box', name: 'box', size: [0.3, 0.5, 0.3], position: [0, 0.25, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  connectors: [
    { ...driverOf(SEALED, 'w'), mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.12] } },
    {
      id: 'pr',
      name: 'pr',
      kind: 'pr',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.1] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      ...PR,
      Xmax: 0.01,
      frameDiameter: 0.2,
    },
  ],
}
const PR_SCENE = withListener(PR_BASE, equidistantListener(PR_BASE))

describe('PR 장면 == simulatePassiveRadiator', () => {
  it('QL=7 기준 ωref = prTuningFrequency, SPL·임피던스·PR 편심 일치', () => {
    expectValid(PR_SCENE)
    const Vb = chamberVolume(PR_SCENE, 'main')
    const { probes } = buildSceneCircuit(PR_SCENE, air)
    expect(probes.leakReference.main / (2 * Math.PI * prTuningFrequency(Vb, PR, 1, air))).toBeCloseTo(1, 9)
    const s = simulateScene(PR_SCENE, F, air)
    const driver = sceneDriver(PR_SCENE, driverOf(PR_SCENE, 'w'), air)
    const ref = simulatePassiveRadiator({ driver, Vb, pr: PR, fill: FILL }, F, air, { Vg: 2.83, Rg: IDEAL_RG, distance: 1 })
    // 같은 회로 (PR 쪽 질량·기계 임피던스를 한 소자로 묶느냐만 다름) → 반올림 수준. 해석해가 축상 점음원이라
    // 점음원으로 비교 (등거리 청취점은 축에서 벗어나 있어 지향성을 켜면 고역 우퍼가 D(θ) 만큼 작음 — 아래 검사)
    expect(maxAbsDiff(pointSpl(PR_SCENE, F), ref.splDb)).toBeLessThan(1e-6)
    expectPistonContributions(PR_SCENE, F, s)
    expect(maxAbsDiff(s.impedanceMag, ref.impedanceMag)).toBeLessThan(1e-7)
    for (let i = 0; i < F.length; i++) expect(s.prs.pr.excursionPeak[i] / ref.prExcursionPeak[i]).toBeCloseTo(1, 9)
  })

  it('챔버↔챔버 포트 (칸막이 큰 구멍): 내부 Helmholtz 아래에서는 두 챔버 합친 밀폐형', () => {
    // 칸막이에 지름 12 cm 구멍 (길이 = 칸막이 두께, 양 끝 안쪽 보정 0.6133a).
    // 내부 공진 ωh² = (1/C1 + 1/C2)/M ≈ (270 Hz)². 그 아래에서 두 챔버 압력이 같아져 Vb = V1 + V2 밀폐형.
    // 편차 ~ (f/fh)² · (분배 비) → 10–40 Hz 에서 2% 미만의 컴플라이언스 차 → 0.1 dB.
    const split: SpeakerScene = {
      ...SEALED,
      enclosures: [
        {
          id: 'box',
          name: 'box',
          size: [0.3, 0.4, 0.4],
          position: [0, 0.2, 0],
          yawDeg: 0,
          wall: MDF,
          dividers: [{ id: 'div', axis: 'z', at: 0.5, thickness: MDF }],
        },
      ],
      chambers: [
        { id: 'back', enclosureId: 'box', cell: 0 },
        { id: 'front', enclosureId: 'box', cell: 1 },
      ],
      connectors: [
        { ...driverOf(SEALED, 'w'), sideB: { kind: 'chamber', chamberId: 'front' } },
        {
          id: 'hole',
          name: 'hole',
          kind: 'port',
          mount: { kind: 'divider', enclosureId: 'box', dividerId: 'div', uv: [0, 0] },
          sideA: { kind: 'chamber', chamberId: 'front' },
          sideB: { kind: 'chamber', chamberId: 'back' },
          crossSection: { shape: 'round', diameter: 0.12 },
          length: MDF,
        },
      ],
      listening: { position: [0, 0.2, 0.2 - 0.025 + 1] },
    }
    expectValid(split)
    const f = logFrequencies(10, 40, 24)
    const s = simulateScene(split, f, air, { leak: false })
    expect(s.radiators.map((r) => r.connectorId)).toEqual(['w']) // 내부 포트는 방사 없음
    const Vb = chamberVolume(split, 'back') + chamberVolume(split, 'front')
    const ref = simulateClosedBox({ driver: sceneDriver(split, driverOf(split, 'w'), air), Vb }, f, air, {
      Vg: 2.83,
      Rg: IDEAL_RG,
      distance: 1,
    })
    expect(maxAbsDiff(s.splDb, ref.splDb)).toBeLessThan(0.1)
    // 내부 포트로 흐르는 체적속도 ≈ 진동판 체적속도 × V_back/(V_back + V_front)
    const Ufrac = chamberVolume(split, 'back') / Vb
    const ud = s.drivers.w.excursionPeak[0] * 2 * Math.PI * f[0] * model('pb165').ts.Sd
    const up = s.ports.hole.velocityPeak[0] * portArea({ shape: 'round', diameter: 0.12 })
    expect(Math.abs(up / ud / Ufrac - 1)).toBeLessThan(0.02)
  })
})

// ---------------------------------------------------------------------------
// 3. 터널형 아이소배릭
// ---------------------------------------------------------------------------

describe('터널형 아이소배릭 (ISOBARIC_TUNNEL_SUB)', () => {
  const ts = model('sb1000').ts
  /**
   * 병렬 배선 + 강체 결합 (결합 챔버 컴플라이언스 → 0) 의 등가 단일 드라이버:
   *   전류 2배·질량 2배·스프링 2배 강성 → Re/2, Le/2, Bl 그대로, Mms×2, Cms/2, Rms×2, Sd 그대로
   *   → Fs = 1/(2π√(Mms·Cms)) 그대로, Qms·Qes 그대로, Vas = ρc²Sd²Cms → Vas/2.
   * 공기 질량: 장면은 바깥 방사 + Mab 3개 = 공기 질량 4개 = 등가의 양면 공기 2×2 → 총 질량 2·Mms 로 같다.
   */
  const eq = driverFromTS({ ...ts, Re: ts.Re / 2, Le: ts.Le / 2, Vas: ts.Vas / 2 }, air)
  const Vm = chamberVolume(ISOBARIC_TUNNEL_SUB, 'main')
  const Vc = chamberVolume(ISOBARIC_TUNNEL_SUB, 'coupling')
  // 강체 피스톤 (등가 단일 드라이버 해석이 강체 결합을 가정)
  const base = withListener(rigid(ISOBARIC_TUNNEL_SUB), add(acousticCenter(ISOBARIC_TUNNEL_SUB, 'front'), [0, 0, 1]))
  const drive = { Vg: 2.83, Rg: IDEAL_RG, distance: 1 }

  it('결합 챔버 → 0: 등가 단일 드라이버 밀폐형과 일치 (10–200 Hz ±0.01 dB)', () => {
    // 결합 챔버를 1 cm³ 로 줄임. 아래 정적 해석에서 오차 ε ∝ Vc (Vc 13 L → ε ≈ 0.2) → 1 cm³ 이면 ε ~ 2e-5 (2e-4 dB).
    // 남는 차이: 서스펜션 저항에서 빼는 방사 저항이 2배/4배로 달라지는 것 (Rms 의 0.2%) → 1e-3 dB 수준.
    const tiny: SpeakerScene = {
      ...base,
      chambers: base.chambers.map((c) => (c.id === 'coupling' ? { ...c, extraVolume: -(Vc - 1e-6) } : c)),
    }
    expectValid(tiny)
    const f = logFrequencies(10, 200, 24)
    const s = simulateScene(tiny, f, air, { leak: false })
    const ref = simulateClosedBox({ driver: eq, Vb: Vm, fill: base.chambers[0].fill }, f, air, drive)
    expect(maxAbsDiff(s.splDb, ref.splDb)).toBeLessThan(0.01)
    // 입력 임피던스: 병렬 두 개 = 등가 (Re/2…)
    for (let i = 0; i < f.length; i++) expect(s.impedanceMag[i] / ref.impedanceMag[i]).toBeCloseTo(1, 2)
  })

  /*
   * 실제 결합 챔버 (Vc ≈ 13 L) 영향 — 2자유도 해석 (무손실, 음향 강성 k = 1/C, 진동판 음향 질량 m = Mms/Sd²):
   *   앞 드라이버: (k1 + kc)·x1 − kc·x2 = F,  k1 = 1/Cas            (바깥 부하 강성 없음)
   *   안 드라이버: −kc·x1 + (k2 + kc)·x2 = F, k2 = 1/Cas + 1/Cm     (뒤 메인 챔버)
   *   정적 해: x1 = F(k2 + 2kc) / (k1k2 + kc(k1 + k2)),  강체 결합: x = 2F/(k1 + k2)
   *   바깥으로 방사하는 건 앞 드라이버뿐 → 저주파 음압비 = x1/x_rigid
   *   공진: 질량 행렬 m·I, 강성 행렬 [[k1+kc, −kc], [−kc, k2+kc]] 의 최소 고윳값
   *     λ1 = (k1+k2)/2 + kc − √(((k2−k1)/2)² + kc²),  강체: λ = (k1+k2)/2 → fc 비 = √(λ1/λ)
   * 결합 챔버가 크면 (이 예제: Vc/Vm ≈ 0.56) 앞 드라이버가 더 많이 움직여 저역이 올라가고 fc 가 내려간다.
   */
  const rhoc2 = air.rho * air.c * air.c
  const Cas = sceneDriver(base, driverOf(base, 'front'), air).Cms * ts.Sd * ts.Sd
  const k1 = 1 / Cas
  const km = rhoc2 / Vm
  const k2 = k1 + km
  const kc = rhoc2 / Vc
  const noFill: SpeakerScene = { ...base, chambers: base.chambers.map((c) => ({ ...c, fill: undefined })) }

  it('저주파 (1 Hz) 음압비 = 정적 2자유도 해 x1/x_rigid (±0.02 dB)', () => {
    // 1 Hz: 질량 항 (f/fc)² ≈ 6e-4, 전기 제동 (f/Fs)/Qes·(강성비) ≈ 0.03 → 크기 영향 ~0.004 dB, 두 모델 공통 → 차이는 더 작음
    const f = Float64Array.of(1)
    const s = simulateScene(noFill, f, air, { leak: false })
    const ref = simulateClosedBox({ driver: eq, Vb: Vm }, f, air, drive)
    const ratio = ((k2 + 2 * kc) * (k1 + k2)) / (2 * (k1 * k2 + kc * (k1 + k2)))
    expect(ratio).toBeGreaterThan(1.1) // 이 예제의 결합 챔버는 무시할 수 없는 크기
    expect(Math.abs(s.splDb[0] - ref.splDb[0] - 20 * Math.log10(ratio))).toBeLessThan(0.02)
  })

  it('fc (임피던스 최대) 비 = √(λ1/λ_rigid) (±1%)', () => {
    // 손실(Rms, 전기 제동)·Le 는 두 모델에 거의 같게 들어가 봉우리 위치 비에서 상쇄 → 1% (격자 0.03%)
    const f = logFrequencies(15, 80, 2000)
    const s = simulateScene(noFill, f, air, { leak: false })
    const ref = simulateClosedBox({ driver: eq, Vb: Vm }, f, air, drive)
    const fs = localMaxima(f, s.impedanceMag, 15, 80)[0]
    const fr = localMaxima(f, ref.impedanceMag, 15, 80)[0]
    const lam = (k1 + k2) / 2
    const lam1 = (k1 + k2) / 2 + kc - Math.sqrt(((k2 - k1) / 2) ** 2 + kc * kc)
    expect(Math.abs(fs / fr / Math.sqrt(lam1 / lam) - 1)).toBeLessThan(0.01)
    // 등가 밀폐형 자체: fc = Fs·√(1 + Vas'/Vb) (±2%, Qtc 와 Le 로 |Z| 봉우리가 조금 밀림)
    expect(Math.abs(fr / (ts.Fs * Math.sqrt(1 + ts.Vas / 2 / Vm)) - 1)).toBeLessThan(0.02)
  })
})

// ---------------------------------------------------------------------------
// 4. 4차 밴드패스
// ---------------------------------------------------------------------------

describe('4차 밴드패스 (BANDPASS_4TH)', () => {
  /*
   * 무손실 해석 (음향 임피던스 유추). 진동판 음향 질량 Ma = Mms/Sd² (Mmd + 양쪽 Mab), Ca = Cms·Sd²,
   * 뒤 밀폐 챔버 Cr, 앞 챔버 Cf, 포트 질량 Mp = ρ(L + (0.6133 + 0.8488)a)/Sp.
   * 루프 임피던스 jωMa + 1/(jωCa) + 1/(jωCr) + (jωMp ‖ 1/(jωCf)) = 0 을 정리하면
   *   ω⁴ − ω²·(ωb² + ωc² + 1/(Ma·Cf)) + ωc²·ωb² = 0
   *   ωc² = (1/Ca + 1/Cr)/Ma  — 뒤 챔버 밀폐 공진,  ωb² = 1/(Mp·Cf) — 앞 챔버 + 포트 Helmholtz
   * 두 근 ω1 < ω2 가 임피던스 두 봉우리 = 통과대역 양 끝. ω1·ω2 = ωc·ωb (통과대역 기하 중심 = √(fc·fb)).
   * 음압 ∝ s²/(4차) → 통과대역 아래·위 모두 12 dB/oct.
   */
  // 강체 피스톤 (4차 해석해). 재질 있는 원래 예제는 마지막 검사에서만
  const scene = rigid(BANDPASS_4TH)
  const m = scene.driverModels[0]
  const noLe: SpeakerScene = { ...scene, driverModels: [{ ...m, ts: { ...m.ts, Le: 0 } }] }
  const d = sceneDriver(scene, driverOf(scene, 'sub'), air)
  const rhoc2 = air.rho * air.c * air.c
  const Ma = d.Mms / (d.Sd * d.Sd)
  const Ca = d.Cms * d.Sd * d.Sd
  const Cr = chamberVolume(scene, 'sealed') / rhoc2
  const Cf = chamberVolume(scene, 'ported') / rhoc2
  const portC = scene.connectors.find((c) => c.kind === 'port')!
  if (portC.kind !== 'port') throw new Error('port')
  const a = portC.crossSection.shape === 'round' ? portC.crossSection.diameter / 2 : 0
  const ends = (PORT_END_CORRECTION.free + PORT_END_CORRECTION.flanged) * a
  const Mp = (air.rho * (portC.length + ends)) / portArea(portC.crossSection)
  const wc2 = (1 / Ca + 1 / Cr) / Ma
  const wb2 = 1 / (Mp * Cf)
  const sum = wb2 + wc2 + 1 / (Ma * Cf)
  const disc = Math.sqrt(sum * sum - 4 * wc2 * wb2)
  const f1 = Math.sqrt((sum - disc) / 2) / (2 * Math.PI)
  const f2 = Math.sqrt((sum + disc) / 2) / (2 * Math.PI)

  it('임피던스 두 봉우리 = 해석해 f1, f2 (±2%), f1·f2 = fc·fb', () => {
    // Le=0, QL=∞ 로 손실 최소화. 남은 손실 (Rms·방사 저항) 은 |Z| 봉우리를 리액턴스 영점에서 조금 민다 → 2%
    expectValid(scene)
    const f = logFrequencies(10, 300, 400)
    const s = simulateScene(noLe, f, air, { leak: false })
    const peaks = localMaxima(f, s.impedanceMag, 10, 300)
    expect(peaks.length).toBe(2)
    expect(peaks[0] / f1).toBeCloseTo(1, 1)
    expect(Math.abs(peaks[0] / f1 - 1)).toBeLessThan(0.02)
    expect(Math.abs(peaks[1] / f2 - 1)).toBeLessThan(0.02)
    expect((f1 * f2) / (Math.sqrt(wc2 * wb2) / (4 * Math.PI * Math.PI))).toBeCloseTo(1, 12)
    // SPL 최대는 통과대역 안
    let im = 0
    for (let i = 0; i < f.length; i++) if (s.splDb[i] > s.splDb[im]) im = i
    expect(f[im]).toBeGreaterThan(f1)
    expect(f[im]).toBeLessThan(f2)
  })

  it('통과대역 아래 기울기 ≈ 12 dB/oct (±0.5), 위는 집중 4차 해석 + 관 전송선 보정 (±0.3 dB)', () => {
    // 기울기는 끝 주파수에서 8~16 배 떨어진 옥타브. 다음 차수 보정 ~ (f/f1)², (f2/f)² ≈ 1/64 → 0.3 dB/oct 미만.
    const lo = Float64Array.of(f1 / 16, f1 / 8)
    const sLo = simulateScene(noLe, lo, air, { leak: false })
    expect(Math.abs(sLo.splDb[1] - sLo.splDb[0] - 12)).toBeLessThan(0.5)
    // 위: 포트 관 공명 c/(2·Leff) ≈ 670 Hz 가 8~16·f2 (500~1000 Hz) 에 걸려 집중 12 dB/oct 는 성립하지 않는다
    // (실제 밴드패스의 포트 공명 — 그 대역에서 집중 추세보다 10 dB 이상 솟음). 그래서 2~4·f2 에서 해석해와 비교:
    //   집중 루프 (Le = 0, 손실 Bl²/Re + Rms 포함): U_d = p_g / (Ra + jωMa + 1/(jωCa) + 1/(jωCr) + Z_f), U_p = U_d / (1 − ω²MpCf)
    //   × 입구 속도 보정 θ/sin θ (θ = k·Leff): 앞 챔버 압력이 거의 그대로일 때 열린 관 U = p/(jZ0·sin θ) vs 집중 p/(jZ0·θ).
    // 남는 차이: 방사 저항, 끝단 집중 질량, 관 압축성의 챔버 반작용 → 실측 0.1 dB.
    const Ra = (d.Bl * d.Bl) / (d.Re * d.Sd * d.Sd) + d.Rms / (d.Sd * d.Sd)
    const Leff = portC.length + ends
    const level = (f: number) => {
      const w = 2 * Math.PI * f
      const zf = new Complex(0, w * Mp).div(1 - w * w * Mp * Cf)
      const ud = new Complex(1).div(new Complex(Ra, w * Ma - 1 / (w * Ca) - 1 / (w * Cr)).add(zf))
      const th = (w * Leff) / air.c
      return 20 * Math.log10((w * ud.abs() * (th / Math.sin(th))) / Math.abs(1 - w * w * Mp * Cf))
    }
    const hi = Float64Array.of(f2 * 2, f2 * 4)
    const sHi = simulateScene(noLe, hi, air, { leak: false })
    expect(Math.abs(sHi.splDb[0] - sHi.splDb[1] - (level(hi[0]) - level(hi[1])))).toBeLessThan(0.3)
    // 예제 그대로 (Le = 1.6 mH, QL = 7): 고역은 Re/(2πLe) ≈ 340 Hz 위로 전기 1차 저역통과가 겹쳐 더 가팔라진다
    const ex = simulateScene(BANDPASS_4TH, hi, air)
    expect(ex.splDb[0] - ex.splDb[1]).toBeGreaterThan(sHi.splDb[0] - sHi.splDb[1] + 1)
  })

  it('포트 관 공명: 집중 추세 위로 c/(2·Leff) 부근 (±3 %) 봉우리 (밴드패스 포트 honk)', () => {
    const fp = portPipeFrequency({ ...portC.crossSection, length: portC.length }, air)
    const f = logFrequencies(0.7 * fp, 1.3 * fp, 400)
    const s = simulateScene(noLe, f, air, { leak: false })
    let im = 0
    for (let i = 0; i < f.length; i++) if (s.splDb[i] > s.splDb[im]) im = i
    expect(Math.abs(f[im] / fp - 1)).toBeLessThan(0.03)
    expect(s.splDb[im] - s.splDb[0]).toBeGreaterThan(6)
  })

  it('방사체는 포트 하나 (드라이버는 완전히 갇힘)', () => {
    const s = simulateScene(scene, F, air)
    expect(s.radiators.map((r) => r.connectorId)).toEqual(['port'])
    expect(Object.keys(s.ports)).toEqual(['port'])
  })
})

// ---------------------------------------------------------------------------
// 5. 2웨이 합산
// ---------------------------------------------------------------------------

describe('2웨이 합산', () => {
  it('TWO_WAY_SEALED: 합산 = 웨이별 복소 기여의 합 (1e-9)', () => {
    expectValid(TWO_WAY_SEALED)
    const s = simulateScene(TWO_WAY_SEALED, F, air)
    expect(s.radiators.map((r) => r.connectorId)).toEqual(['woofer', 'tweeter'])
    for (let i = 0; i < F.length; i++) {
      const re = s.radiators[0].re[i] + s.radiators[1].re[i]
      const im = s.radiators[0].im[i] + s.radiators[1].im[i]
      const p = 20e-6 * 10 ** (s.splDb[i] / 20)
      expect(Math.abs(Math.hypot(re, im) / p - 1)).toBeLessThan(1e-9)
      expect(Math.abs(Math.atan2(im, re) - s.splPhase[i])).toBeLessThan(1e-9)
    }
  })

  /*
   * 교과서 LR2 (Linkwitz-Riley 2차, R 부하): LP = 1/(1+s)², HP = s²/(1+s)²  (s = jω/ωc)
   *   같은 극성 합 = (1 + s²)/(1+s)² → ω = ωc 에서 0 (노치)
   *   트위터 반전 합 = (1 − s²)/(1+s)² = (1 − s)/(1 + s) → 전역 통과 (크기 1)
   * 이 성질은 (1) 두 드라이버의 음향 응답이 크로스오버 부근에서 평탄·같은 위상, (2) 부하가 R, (3) 청취 위치까지
   * 경로가 같을 때만 성립한다. 그래서 같은 우퍼 두 개 (Le=0, 질량 제어 대역 300 Hz 크로스오버, R = Re) 를
   * 등거리 청취 위치에서 비교한다.
   */
  const w0: DriverModel = { ...model('pb165'), id: 'w0', ts: { ...model('pb165').ts, Le: 0 } }
  const R = w0.ts.Re
  const wc = 2 * Math.PI * 300
  const L = (2 * R) / wc
  const C = 1 / (2 * R * wc)
  const woofer = driverOf(TWO_WAY_SEALED, 'woofer')
  const lr2 = (invertHigh: boolean): SpeakerScene => ({
    ...TWO_WAY_SEALED,
    driverModels: [w0],
    connectors: [
      { ...woofer, id: 'lo', modelId: 'w0', mount: { ...woofer.mount, uv: [0, -0.085] } as typeof woofer.mount },
      {
        ...woofer,
        id: 'hi',
        modelId: 'w0',
        mount: { ...woofer.mount, uv: [0, 0.085] } as typeof woofer.mount,
        terminals: invertHigh ? { plus: 'gnd', minus: 't+' } : { plus: 't+', minus: 'gnd' },
      },
    ],
    network: {
      ampNode: 'amp',
      parts: [
        { id: 'L1', kind: 'L', a: 'amp', b: 'w+', henries: L, dcr: 0 },
        { id: 'C1', kind: 'C', a: 'w+', b: 'gnd', farads: C, esr: 0 },
        { id: 'C2', kind: 'C', a: 'amp', b: 't+', farads: C, esr: 0 },
        { id: 'L2', kind: 'L', a: 't+', b: 'gnd', henries: L, dcr: 0 },
      ],
    },
    listening: { position: [0, 0.17, 2] }, // 두 드라이버 (y = 0.17 ± 0.085, 프레임 0.168 m 라 붙여 배치) 의 수직 이등분면 위
  })

  /**
   * 상쇄 지수 = 20·log(Σ|p_i| / |Σp_i|) [dB]. 0 = 같은 위상, 3 = 같은 크기 직교, ∞ = 완전 상쇄.
   * 교과서 LR2: 반전 배선은 |LP| + |HP| = (1 + x²)/|1 + s|² = 1 = |합| → 전 대역 0 dB, 정상 배선은 fc 에서 ∞.
   */
  const cancellation = (s: ReturnType<typeof simulateScene>, i: number) => {
    let mag = 0
    for (const r of s.radiators) mag += Math.hypot(r.re[i], r.im[i])
    return 20 * Math.log10(mag / (20e-6 * 10 ** (s.splDb[i] / 20)))
  }

  it('LR2 정상 극성: fc 에서 깊은 노치 (> 30 dB), 트위터 반전: 노치 없음 (상쇄 지수 < 3 dB)', () => {
    const f = logFrequencies(100, 1000, 96)
    const normal = simulateScene(lr2(false), f, air)
    const inverted = simulateScene(lr2(true), f, air)
    expectValid(lr2(false))
    let k = 0
    for (let i = 0; i < f.length; i++) if (normal.splDb[i] < normal.splDb[k]) k = i
    // 노치 위치: 드라이버 운동 임피던스가 R 부하를 조금 흐트러뜨림 → fc ±3%
    expect(Math.abs(f[k] / 300 - 1)).toBeLessThan(0.03)
    expect(at(f, inverted.splDb, 300) - normal.splDb[k]).toBeGreaterThan(30)
    expect(cancellation(normal, k)).toBeGreaterThan(30)
    // 반전: 이상적이면 0 dB. 부하가 순수 R 이 아니고 (운동 임피던스) 두 드라이버가 같은 챔버를 공유해 생기는 편차 → 3 dB 미만
    for (let i = 0; i < f.length; i++) expect(cancellation(inverted, i)).toBeLessThan(3)
  })

  /*
   * 재설계 예제 (examples.ts TWO_WAY_DESIGN): 드라이버 자체 롤오프·경로차까지 포함한 음향 LR2 목표.
   * 교과서 음향 LR2 의 성질을 장면 계산으로 확인한다:
   *   - 교차점에서 각 웨이 = 합 − 6.02 dB, 위상차 0 → 합 평탄 (상쇄 지수 0 dB)
   *   - 한쪽 극성을 뒤집으면 교차점에서 합 = 0 (깊은 노치)
   * 허용오차: 실제 슬로프는 정확한 LR2 가 아니라서 (우퍼 ≈ 3차 + 종이 콘 브레이크업, 트위터 ≈ 4차 음향) 교차점 ±1 dB,
   * 위상 ±20°, 노치 > 20 dB (측정 ≈ 39 dB). 평탄도: 측정값 ≈ 3.17 dB 에 여유를 둔 3.4 dB.
   *   2질량 시절 ≈ 1.34 dB (한도 1.6) 였으나 동심 링 모델에서 종이 콘이 2.3 kHz 에 +3.9 dB 브레이크업 혹과 그 위
   *   가파른 하락을 보인다 — 실제 종이 콘 제품에도 흔한 모양이고, 2질량 (위로 −5 dB 고원) 보다 정직한 결과.
   *   2차 수동망 탐색 (examples.ts TWO_WAY_DESIGN 주석) 으로 교차 1.85–2.15 kHz 를 지키며 얻은 최소가 ≈ 3.0–3.2 dB.
   * 재질 도입 (PB-165 종이 콘 브레이크업) 으로 교차를 ≈ 2.5 → ≈ 2 kHz 로 재설계 (examples.ts TWO_WAY_DESIGN).
   */
  const spread = (y: Float64Array) => Math.max(...y) - Math.min(...y)

  it('TWO_WAY_SEALED 예제: 축상 200 Hz–15 kHz 평탄 (halfSpace, 최대−최소 < 3.4 dB)', () => {
    expectValid(TWO_WAY_SEALED)
    const f = logFrequencies(200, 15000, 24)
    const s = simulateScene(TWO_WAY_SEALED, f, air)
    expect(spread(s.splDb)).toBeLessThan(3.4)
  })

  it('TWO_WAY_SEALED 예제: 음향 교차 ≈ 2 kHz 에서 각 웨이 −6 dB·같은 위상, 트위터 반전은 깊은 노치', () => {
    const f = logFrequencies(1000, 6000, 96)
    const s = simulateScene(TWO_WAY_SEALED, f, air)
    const [w, t] = s.radiators
    let k = 0
    for (let i = 0; i < f.length; i++) if (Math.abs(w.splDb[i] - t.splDb[i]) < Math.abs(w.splDb[k] - t.splDb[k])) k = i
    expect(f[k]).toBeGreaterThan(1800)
    expect(f[k]).toBeLessThan(2200)
    expect(Math.abs(s.splDb[k] - w.splDb[k] - 6.02)).toBeLessThan(1)
    const dphi = Math.atan2(t.im[k], t.re[k]) - Math.atan2(w.im[k], w.re[k])
    expect(Math.abs((Math.atan2(Math.sin(dphi), Math.cos(dphi)) * 180) / Math.PI)).toBeLessThan(20)
    expect(cancellation(s, k)).toBeLessThan(0.5)
    const flipped = simulateScene(swapTerminals(TWO_WAY_SEALED, 'tweeter'), f, air)
    expect(s.splDb[k] - Math.min(...flipped.splDb)).toBeGreaterThan(20)
    // 트위터 극성만 바꾸면 트위터 기여는 거의 −1 배. 정확히는 아님: 우퍼와 같은 챔버를 공유해서 트위터 뒷면
    // 체적속도의 부호가 챔버 압력 → 두 드라이버 부하를 바꾼다. 1–6 kHz 에서는 그 결합이 1% 미만.
    let peak = 0
    for (let i = 0; i < f.length; i++) peak = Math.max(peak, Math.hypot(t.re[i], t.im[i]))
    expect(maxAbsDiff(t.re, flipped.radiators[1].re.map((x) => -x)) / peak).toBeLessThan(0.01)
  })

  it('TWO_WAY_SEALED 예제: freeSpace + 배플 회절은 배플 스텝 (저역이 낮음, 보정 안 함)', () => {
    // 폭 0.2 m 배플: 저주파 극한 4π (−6 dB). 얇은 모서리 모델이라 전이가 경험식 115/W ≈ 575 Hz 보다 낮아
    // 200 Hz 에서는 아직 −6 dB 에 다 이르지 않는다 (측정 ≈ −4.3 dB) → 3~6.1 dB 범위.
    const f = logFrequencies(200, 15000, 24)
    const half = simulateScene(TWO_WAY_SEALED, f, air)
    const free = simulateScene(TWO_WAY_SEALED, f, air, { space: 'freeSpace', diffraction: true })
    expect(half.splDb[0] - free.splDb[0]).toBeGreaterThan(3)
    expect(half.splDb[0] - free.splDb[0]).toBeLessThan(6.1)
    expect(spread(free.splDb)).toBeGreaterThan(spread(half.splDb))
  })
})

// ---------------------------------------------------------------------------
// 6. 극성
// ---------------------------------------------------------------------------

describe('극성', () => {
  it('단자 반전: 음압 부호 반전 (위상 180°, 크기 동일), 임피던스 동일', () => {
    const a = simulateScene(SEALED, F, air)
    const b = simulateScene(swapTerminals(SEALED, 'w'), F, air)
    for (let i = 0; i < F.length; i++) {
      expect(b.radiators[0].re[i]).toBeCloseTo(-a.radiators[0].re[i], 15)
      expect(b.radiators[0].im[i]).toBeCloseTo(-a.radiators[0].im[i], 15)
    }
    expect(maxAbsDiff(a.splDb, b.splDb)).toBeLessThan(1e-9)
    expect(maxAbsDiff(a.impedanceMag, b.impedanceMag)).toBeLessThan(1e-9)
  })

  it('reversed 장착 (몸통 부피·음향 중심 깊이 0 인 모델): 위상 180°, 크기 동일', () => {
    // 회로가 앞/뒤 대칭 (바깥 = Zrad, 안 = Mab + 챔버) 이라 진동판 방향만 바뀌면 U_out → −U_out 정확히
    const g = { ...model('pb165').geometry, displacement: 0, acousticCenterDepth: 0 }
    const flat: DriverModel = { ...model('pb165'), geometry: g }
    const s0: SpeakerScene = { ...SEALED, driverModels: [flat] }
    const s1 = mapConnector(s0, 'w', (c) => (c.kind === 'driver' ? { ...c, reversed: true } : c))
    const a = simulateScene(s0, F, air)
    const b = simulateScene(s1, F, air)
    expect(maxAbsDiff(a.splDb, b.splDb)).toBeLessThan(1e-9)
    for (let i = 0; i < F.length; i++) {
      const d = Math.abs(Math.abs(b.splPhase[i] - a.splPhase[i]) - Math.PI)
      expect(d).toBeLessThan(1e-9)
    }
  })

  it('reversed 실제 모델: 몸통이 바깥으로 → 챔버가 displacement 만큼 커지고 음향 중심이 앞으로', () => {
    const s1 = mapConnector(SEALED, 'w', (c) => (c.kind === 'driver' ? { ...c, reversed: true } : c))
    expect(chamberVolume(s1, 'main') - chamberVolume(SEALED, 'main')).toBeCloseTo(model('pb165').geometry.displacement, 12)
    const r0 = buildSceneCircuit(SEALED, air).probes.radiators[0].position
    const r1 = buildSceneCircuit(s1, air).probes.radiators[0].position
    expect(r1[2] - r0[2]).toBeCloseTo(2 * model('pb165').geometry.acousticCenterDepth, 12)
  })
})

// ---------------------------------------------------------------------------
// 7. 다운파이어링
// ---------------------------------------------------------------------------

describe('다운파이어링 (DOWNFIRING_SUB)', () => {
  const front = mapConnector(DOWNFIRING_SUB, 'sub', (c) => ({
    ...c,
    mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
  }))
  const f = logFrequencies(10, 100, 24)

  it('회로는 같음 → halfSpace 단일 방사체 SPL 차 = 거리비 20·log(d_front/d_down) 정확히 (점음원)', () => {
    expectValid(DOWNFIRING_SUB)
    expectValid(front)
    expect(chamberVolume(front, 'main')).toBeCloseTo(chamberVolume(DOWNFIRING_SUB, 'main'), 15)
    // 점음원으로 비교: 지향성을 켜면 아래 보는 유닛은 청취점이 장착면 뒤쪽이라 θ = 90° (D(90°)), 앞 보는 유닛은
    // 거의 축상 → 100 Hz 에서도 ka ≈ 0.25 라 0.0004 dB 쯤 차이 (아래 expectPistonContributions 가 그 값을 확인)
    const a = { splDb: pointSpl(DOWNFIRING_SUB, f) }
    const b = { splDb: pointSpl(front, f) }
    expectPistonContributions(DOWNFIRING_SUB, f, simulateScene(DOWNFIRING_SUB, f, air))
    expectPistonContributions(front, f, simulateScene(front, f, air))
    const L = DOWNFIRING_SUB.listening.position
    const dist = (p: Vec3) => Math.hypot(p[0] - L[0], p[1] - L[1], p[2] - L[2])
    const dDown = dist(acousticCenter(DOWNFIRING_SUB, 'sub'))
    const dFront = dist(acousticCenter(front, 'sub'))
    for (let i = 0; i < f.length; i++) expect(a.splDb[i] - b.splDb[i]).toBeCloseTo(20 * Math.log10(dFront / dDown), 9)
  })

  it('청취 거리 4 m: 100 Hz 이하 ±0.5 dB', () => {
    // 1 m (예제 청취점) 에서는 앞면 음향 중심이 13.5 cm 더 가까워 1/r 차이 ≈ 1.3 dB.
    // 4 m 에서는 20·log(3.003/2.865) ≈ 0.41 dB → ±0.5 dB 안. (바닥 반사·회절 없음)
    const L: Vec3 = [0, 0.23, 4]
    const a = simulateScene(withListener(DOWNFIRING_SUB, L), f, air)
    const b = simulateScene(withListener(front, L), f, air)
    expect(maxAbsDiff(a.splDb, b.splDb)).toBeLessThan(0.5)
  })
})

// ---------------------------------------------------------------------------
// 출력 형태 · 성능
// ---------------------------------------------------------------------------

/** 3웨이 + 포트 2개 (성능 측정용): 서브 우퍼 + 미드 + 트위터, 뒷면 포트 2개, 2차 크로스오버 */
const THREE_WAY: SpeakerScene = {
  version: 1,
  name: '3웨이 벤트',
  enclosures: [
    { id: 'box', name: 'box', size: [0.32, 0.9, 0.38], position: [0, 0.45, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: FILL }],
  connectors: [
    {
      id: 'woofer',
      name: 'woofer',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.28] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'w+', minus: 'gnd' },
    },
    {
      id: 'mid',
      name: 'mid',
      kind: 'driver',
      modelId: 'pb165',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.04] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'm+', minus: 'gnd' },
    },
    {
      id: 'tweeter',
      name: 'tweeter',
      kind: 'driver',
      modelId: 'tw25',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.25] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'gnd', minus: 't+' },
    },
    ...[-0.07, 0.07].map(
      (u, k): Connector => ({
        id: `port${k + 1}`,
        name: `port${k + 1}`,
        kind: 'port',
        mount: { kind: 'face', enclosureId: 'box', face: '-z', uv: [u, -0.3] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        crossSection: { shape: 'round', diameter: 0.07 },
        length: 0.2,
      }),
    ),
  ],
  network: {
    ampNode: 'amp',
    parts: [
      { id: 'Lw', kind: 'L', a: 'amp', b: 'w+', henries: 3.6e-3, dcr: 0.3 },
      { id: 'Cw', kind: 'C', a: 'w+', b: 'gnd', farads: 100e-6, esr: 0.05 },
      { id: 'Cm', kind: 'C', a: 'amp', b: 'm1', farads: 68e-6, esr: 0.05 },
      { id: 'Lm1', kind: 'L', a: 'm1', b: 'gnd', henries: 3.3e-3, dcr: 0.3 },
      { id: 'Lm2', kind: 'L', a: 'm1', b: 'm+', henries: 0.6e-3, dcr: 0.15 },
      { id: 'Cm2', kind: 'C', a: 'm+', b: 'gnd', farads: 8e-6, esr: 0.02 },
      { id: 'Ct', kind: 'C', a: 'amp', b: 't1', farads: 4.7e-6, esr: 0.02 },
      { id: 'Lt', kind: 'L', a: 't1', b: 'gnd', henries: 0.5e-3, dcr: 0.2 },
      { id: 'Rt', kind: 'R', a: 't1', b: 't+', ohms: 3 },
    ],
  },
  drive: IDEAL,
  listening: { position: [0, 0.7, 1.5] },
  driverModels: [model('sb1000'), model('pb165'), model('tw25')],
}

describe('출력 · 성능', () => {
  it('연결체 id 로 드라이버·포트 결과를 찾는다', () => {
    expectValid(THREE_WAY)
    const s = simulateScene(THREE_WAY, F, air)
    expect(Object.keys(s.drivers).sort()).toEqual(['mid', 'tweeter', 'woofer'])
    expect(Object.keys(s.ports).sort()).toEqual(['port1', 'port2'])
    expect(s.radiators.map((r) => r.connectorId)).toEqual(['woofer', 'mid', 'tweeter', 'port1', 'port2'])
    // 트위터 단자 전압: 저역은 하이패스로 거의 0, 고역은 L-pad (Rt) 뒤라 2.83 V 보다 작음
    expect(at(F, s.drivers.tweeter.terminalVoltage, 50)).toBeLessThan(0.05)
    // 우퍼 단자: 30 Hz 에서 Lw 의 DCR 0.3 Ω 만큼 분압 (Re 3.4 Ω + 운동 임피던스) → 2.83 V 보다 조금 작음
    const vw = at(F, s.drivers.woofer.terminalVoltage, 30)
    expect(vw).toBeGreaterThan(2.5)
    expect(vw).toBeLessThan(2.83)
    // 같은 포트 두 개 → 같은 속도
    expect(maxAbsDiff(s.ports.port1.velocityPeak, s.ports.port2.velocityPeak)).toBeLessThan(1e-12)
  })

  it('3웨이 + 포트 2개, 1/24 옥타브 10 Hz–20 kHz 스윕 시간', () => {
    const f = logFrequencies(10, 20000, 24)
    simulateScene(THREE_WAY, f, air) // 워밍업 (JIT)
    const runs = 5
    const t0 = performance.now()
    for (let k = 0; k < runs; k++) simulateScene(THREE_WAY, f, air)
    const ms = (performance.now() - t0) / runs
    const { circuit } = buildSceneCircuit(THREE_WAY, air)
    console.info(`[perf] 3웨이+포트2: ${f.length} 점, 미지수 ${circuit.size}, ${ms.toFixed(1)} ms/스윕`)
    // 목표 100 ms. CI 기계 편차를 감안해 실패 기준은 넉넉히
    expect(ms).toBeLessThan(300)
  })
})

// ---------------------------------------------------------------------------
// 8. 뒤 밀폐 (sealedRear)
// ---------------------------------------------------------------------------

describe('뒤 밀폐 (sealedRear)', () => {
  const tw = (sealedRear: boolean): DriverModel => ({ ...model('tw25'), id: 'tw', sealedRear })
  /** 2웨이 상자: 우퍼는 앰프 직결, 트위터는 1 GΩ 로만 접지 (사실상 개방 → 전기 제동 없음) */
  const shared = (sealedRear: boolean): SpeakerScene => ({
    ...TWO_WAY_SEALED,
    connectors: TWO_WAY_SEALED.connectors.map((c) =>
      c.kind !== 'driver' ? c : c.id === 'woofer' ? { ...c, terminals: { plus: 'amp', minus: 'gnd' } } : { ...c, modelId: 'tw' },
    ),
    network: { ampNode: 'amp', parts: [{ id: 'Rt', kind: 'R', a: 't+', b: 'gnd', ohms: 1e9 }] },
    driverModels: [model('pb165'), tw(sealedRear)],
  })

  it('같은 챔버: 열린 뒤면 저역에서 트위터가 상자 압력에 밀림 (편심 = p·Sd·Cms ±1%), 밀폐면 0', () => {
    // 정적 극한: 상자 압력 p 가 뒷면을 밀면 힘 p·Sd, 서스펜션 강성 1/Cms → x = p·Sd·Cms.
    // 20 Hz 는 트위터 Fs (650 Hz) 의 1/32 → 동적 보정 1/(1 − (f/Fs)²) ≈ 1.001, 전기는 개방이라 제동 없음 → ±1%
    const w = 2 * Math.PI * 20
    for (const sealed of [false, true]) {
      const s = shared(sealed)
      expectValid(s)
      const { circuit, probes } = buildSceneCircuit(s, air)
      const sol = circuit.solve(w)
      const p = sol.voltage('ch:main').abs()
      const tProbe = probes.drivers.find((d) => d.id === 'tweeter')!
      const x = sol.current(tProbe.cone).abs() / w
      const d = sceneDriver(s, driverOf(s, 'tweeter'), air)
      const xStatic = p * d.Sd * d.Cms
      if (sealed) expect(x / xStatic).toBeLessThan(1e-9)
      else expect(Math.abs(x / xStatic - 1)).toBeLessThan(0.01)
    }
  })

  it('우퍼 응답은 거의 그대로 (트위터 컴플라이언스 Cms·Sd² ≈ 박스의 0.2 %) — 우퍼 방사 10–200 Hz 차 < 0.02 dB', () => {
    const f = logFrequencies(10, 200, 24)
    const a = simulateScene(shared(false), f, air)
    const b = simulateScene(shared(true), f, air)
    expect(maxAbsDiff(a.radiators[0].splDb, b.radiators[0].splDb)).toBeLessThan(0.02)
    // 밀폐면 방사체 목록은 같고 (트위터 앞면은 바깥), 뒷면은 어디로도 방사하지 않음
    expect(b.radiators.map((r) => `${r.wayId}:${r.side}`)).toEqual(['woofer:A', 'tweeter:A'])
  })

  /** 밀폐 트위터 하나 (Le = 0) 를 상자에 단 장면. 상자 깊이만 바꿔 본다 */
  const lone = (depth: number): SpeakerScene => {
    const m: DriverModel = { ...tw(true), ts: { ...tw(true).ts, Le: 0 } }
    const t = driverOf(TWO_WAY_SEALED, 'tweeter')
    return {
      ...TWO_WAY_SEALED,
      enclosures: [{ ...TWO_WAY_SEALED.enclosures[0], size: [0.2, 0.34, depth] }],
      connectors: [{ ...t, modelId: 'tw', terminals: { plus: 'amp', minus: 'gnd' } }],
      network: { ampNode: 'amp', parts: [] },
      driverModels: [m],
    }
  }

  it('밀폐 유닛 응답은 상자 부피와 무관 (앞면 위치가 같게 상자를 뒤로만 늘림, 1e-9 dB)', () => {
    const a0 = lone(0.24)
    const b0 = lone(0.5)
    // 상자 중심을 옮겨 앞면 z 를 맞춤 → 청취점까지 거리 같음
    const b: SpeakerScene = { ...b0, enclosures: [{ ...b0.enclosures[0], position: [0, 0.17, 0.12 - 0.25] }] }
    expectValid(a0)
    expectValid(b)
    const ra = simulateScene(a0, F, air)
    const rb = simulateScene(b, F, air)
    expect(maxAbsDiff(ra.splDb, rb.splDb)).toBeLessThan(1e-9)
    expect(maxAbsDiff(ra.impedanceMag, rb.impedanceMag)).toBeLessThan(1e-9)
  })

  it('반공간에서 T/S 재현: 임피던스 최대 = Fs (±0.5 %), |Z|max = Re + Bl²/Rms (±1 %) — 총 질량 Mms·손실 Qms 유지', () => {
    // 뒤 = Mab + Fs 에서의 방사 저항, 앞 = 피스톤 방사 → Fs 에서 질량·저항이 무한 배플 양면 방사와 같다.
    // 남는 차이: 앞면 방사 리액턴스가 ka ≈ 0.19 에서 저주파 질량식과 조금 다름 (< 0.1 %) → 여유 있게 ±0.5 %, ±1 %
    const f = logFrequencies(400, 1000, 960)
    const s = lone(0.24)
    const r = simulateScene(s, f, air)
    let k = 0
    for (let i = 0; i < f.length; i++) if (r.impedanceMag[i] > r.impedanceMag[k]) k = i
    const d = sceneDriver(s, driverOf(s, 'tweeter'), air)
    expect(Math.abs(f[k] / model('tw25').ts.Fs - 1)).toBeLessThan(0.005)
    expect(Math.abs(r.impedanceMag[k] / (d.Re + (d.Bl * d.Bl) / d.Rms) - 1)).toBeLessThan(0.01)
  })
})

// ---------------------------------------------------------------------------
// 9. 동축 유닛
// ---------------------------------------------------------------------------

describe('동축 유닛 (coaxial)', () => {
  const cx = model('cx110')
  const coaxScene = (reversed = false): SpeakerScene => ({
    version: 1,
    name: '동축 단독',
    enclosures: [
      { id: 'box', name: 'box', size: [0.2, 0.3, 0.25], position: [0, 0.15, 0], yawDeg: 0, wall: MDF, dividers: [] },
    ],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 'cx',
        name: 'cx',
        kind: 'driver',
        modelId: 'cx110',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.03] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed,
        terminals: { plus: 'lf', minus: 'gnd' },
        hfTerminals: { plus: 'hf', minus: 'gnd' },
      },
    ],
    network: {
      ampNode: 'amp',
      parts: [
        { id: 'Rl', kind: 'R', a: 'amp', b: 'lf', ohms: 1 },
        { id: 'Rh', kind: 'R', a: 'amp', b: 'hf', ohms: 2 },
      ],
    },
    // 공통 소스 저항이 두 웨이를 잇지 않게 거의 0 Ω (DF 1e15 → 8e-15 Ω)
    drive: { ...IDEAL, amplifier: { dampingFactor: 1e15 } },
    listening: { position: [0, 0.18, 1.2] },
    driverModels: [cx],
  })

  it('웨이 id 규칙: LF = 연결체 id, HF = id + "#hf" — 방사체·드라이버 응답 모두', () => {
    const s = coaxScene()
    expectValid(s)
    const r = simulateScene(s, F, air)
    expect(r.radiators.map((x) => [x.connectorId, x.wayId, x.side])).toEqual([
      ['cx', 'cx', 'A'],
      ['cx', hfWayId('cx'), 'A'],
    ])
    expect(hfWayId('cx')).toBe(`cx${HF_WAY_SUFFIX}`)
    expect(Object.keys(r.drivers).sort()).toEqual(['cx', 'cx#hf'])
  })

  it('HF 음향 중심 = 장착점에서 법선 반대로 coaxial.acousticCenterDepth (reversed 면 법선 쪽)', () => {
    for (const rev of [false, true]) {
      const s = coaxScene(rev)
      const pose = mountPose(s, s.connectors[0])
      const rads = buildSceneCircuit(s, air).probes.radiators
      const sign = rev ? 1 : -1
      const expHf = add(pose.position, scale(pose.normal, sign * cx.coaxial!.acousticCenterDepth))
      const expLf = add(pose.position, scale(pose.normal, sign * cx.geometry.acousticCenterDepth))
      const hf = rads.find((x) => x.wayId === hfWayId('cx'))
      const lf = rads.find((x) => (x.wayId ?? x.connectorId) === 'cx')
      // reversed: 진동판 앞이 B면 (챔버) → 두 웨이 모두 챔버로 방사, 바깥 방사체 없음
      if (rev) {
        expect(rads).toEqual([])
        continue
      }
      hf!.position.forEach((x, i) => expect(x).toBeCloseTo(expHf[i], 12))
      lf!.position.forEach((x, i) => expect(x).toBeCloseTo(expLf[i], 12))
    }
  })

  it('HF == 같은 T/S·같은 자리의 단독 밀폐 드라이버, LF == coaxial 을 뺀 모델 (서로 결합 없음, 1e-9)', () => {
    const s = coaxScene()
    const r = simulateScene(s, F, air)
    const base = s.connectors[0] as DriverConnector
    const { coaxial: hfSection, ...lfModel } = cx
    // HF 만: coaxial T/S 를 같은 자리에 둔 밀폐 모델 (음향 중심 깊이 = HF 값)
    // 진동판 형태·재질도 HF 값 (HF 브레이크업이 같게)
    const hfOnly: DriverModel = {
      ...lfModel,
      id: 'hfOnly',
      ts: hfSection!.ts,
      geometry: { ...cx.geometry, acousticCenterDepth: hfSection!.acousticCenterDepth, diaphragm: hfSection!.diaphragm },
      sealedRear: true,
      material: hfSection!.material,
    }
    const { hfTerminals: _h, ...plain } = base
    const sh: SpeakerScene = {
      ...s,
      connectors: [{ ...plain, modelId: 'hfOnly', terminals: { plus: 'hf', minus: 'gnd' } }],
      driverModels: [hfOnly],
    }
    const sl: SpeakerScene = { ...s, connectors: [{ ...plain, modelId: 'lfOnly' }], driverModels: [{ ...lfModel, id: 'lfOnly' }] }
    expectValid(sh)
    expectValid(sl)
    const rh = simulateScene(sh, F, air)
    const rl = simulateScene(sl, F, air)
    // 위상 기준 거리 d_ref (가장 가까운 방사체) 가 장면마다 달라 크기·편심으로 비교
    expect(maxAbsDiff(r.radiators[1].splDb, rh.radiators[0].splDb)).toBeLessThan(1e-9)
    expect(maxAbsDiff(r.radiators[0].splDb, rl.radiators[0].splDb)).toBeLessThan(1e-9)
    expect(maxAbsDiff(r.drivers['cx#hf'].excursionPeak, rh.drivers.cx.excursionPeak)).toBeLessThan(1e-15)
    // 입력 어드미턴스 = 두 단독 장면 어드미턴스의 합 (복소)
    for (let i = 0; i < F.length; i++) {
      const y = Complex.polar(1 / rl.impedanceMag[i], -rl.impedancePhase[i]).add(
        Complex.polar(1 / rh.impedanceMag[i], -rh.impedancePhase[i]),
      )
      expect(r.impedanceMag[i] * y.abs()).toBeCloseTo(1, 9)
    }
  })
})

// ---------------------------------------------------------------------------
// 10. 액티브 채널
// ---------------------------------------------------------------------------

describe('액티브 채널 (network.channels)', () => {
  const R = 8
  /** 연결체 없이 채널 → 저항 부하만 있는 장면 */
  const resistive = (channels: readonly AmpChannel[]): SpeakerScene => ({
    version: 1,
    name: '저항 부하',
    enclosures: [],
    chambers: [],
    connectors: [],
    network: {
      ampNode: 'amp',
      parts: channels.map((ch) => ({ id: `R_${ch.id}`, kind: 'R' as const, a: ch.node, b: 'gnd', ohms: R })),
      channels,
    },
    drive: IDEAL,
    listening: { position: [0, 0, 1] },
    driverModels: [],
  })
  const ch = (id: string, extra: Partial<AmpChannel> = {}): AmpChannel => ({
    id,
    name: id,
    node: `${id}+`,
    dsp: [],
    gainDb: 0,
    delay: 0,
    invert: false,
    ...extra,
  })
  const out = (r: SceneResponse, id: string, i: number) =>
    Complex.polar(r.channels[id].outputVoltage[i], r.channels[id].outputPhase[i])

  it('저항 부하 LR4 LP + HP 합 평탄 (±0.01 dB) — LR4 는 전역 통과, 소스 저항 8 Ω/1e6 분압은 1e-5 dB', () => {
    const s = resistive([
      ch('lo', { dsp: [{ kind: 'lowpass', alignment: 'linkwitz-riley', order: 4, freq: 1200 }] }),
      ch('hi', { dsp: [{ kind: 'highpass', alignment: 'linkwitz-riley', order: 4, freq: 1200 }] }),
    ])
    expect(validateSceneRefs(s)).toEqual([])
    const r = simulateScene(s, F, air)
    for (let i = 0; i < F.length; i++) {
      const sum = out(r, 'lo', i).add(out(r, 'hi', i)).abs()
      expect(Math.abs(20 * Math.log10(sum / 2.83))).toBeLessThan(0.01)
    }
    // 채널 부하 임피던스 = R, 응답 impedanceMag 는 첫 채널 값
    for (let i = 0; i < F.length; i += 10) {
      expect(r.channels.hi.impedanceMag[i] / R).toBeCloseTo(1, 9)
      expect(r.impedanceMag[i]).toBe(r.channels.lo.impedanceMag[i])
    }
  })

  it('지연 τ → 출력 위상 −ωτ, 극성 반전 → 부호 반전, 게인 dB, peak EQ 중심 = gainDb', () => {
    const tau = 0.25e-3
    const s = resistive([
      ch('d', { delay: tau }),
      ch('inv', { invert: true, gainDb: -3 }),
      ch('eq', { dsp: [{ kind: 'peak', freq: 1000, gainDb: 4, q: 3 }] }),
    ])
    const f = new Float64Array([100, 1000, 3000])
    const r = simulateScene(s, f, air)
    // 소스 저항 R/1e6 분압 → 크기 k 배, 위상 그대로
    const k = R / (R + amplifierOutputResistance(1e6))
    for (let i = 0; i < f.length; i++) {
      const w = 2 * Math.PI * f[i]
      expect(out(r, 'd', i).sub(Complex.polar(2.83 * k, -w * tau)).abs()).toBeLessThan(1e-12)
      expect(out(r, 'inv', i).sub(new Complex(-2.83 * k * 10 ** (-3 / 20))).abs()).toBeLessThan(1e-12)
    }
    expect(20 * Math.log10(r.channels.eq.outputVoltage[1] / (2.83 * k))).toBeCloseTo(4, 9)
  })

  it('채널이 있으면 ampNode 소스는 없음 (ampNode 에 단 소자는 전압 0)', () => {
    const base = resistive([ch('a')])
    const s: SpeakerScene = {
      ...base,
      network: { ...base.network, parts: [...base.network.parts, { id: 'Rx', kind: 'R', a: 'amp', b: 'gnd', ohms: 4 }] },
    }
    const { circuit, probes } = buildSceneCircuit(s, air)
    expect(probes.channels.map((c) => c.id)).toEqual(['a'])
    const sol = circuit.solve(2 * Math.PI * 1000)
    expect(sol.voltage('net:amp').abs()).toBe(0)
    expect(() => sol.voltage('amp:src')).toThrow()
  })

  it('DSP 없는 채널 1개 == 패시브 ampNode 구동 (SPL·임피던스 1e-9)', () => {
    const active: SpeakerScene = { ...SEALED, network: { ampNode: 'amp', parts: [], channels: [ch('m', { node: 'amp' })] } }
    expect(validateSceneRefs(active)).toEqual([])
    const a = simulateScene(SEALED, F, air)
    const b = simulateScene(active, F, air)
    expect(maxAbsDiff(a.splDb, b.splDb)).toBeLessThan(1e-9)
    expect(maxAbsDiff(a.impedanceMag, b.impedanceMag)).toBeLessThan(1e-9)
    expect(maxAbsDiff(a.impedanceMag, b.channels.m.impedanceMag)).toBeLessThan(1e-9)
    expect(a.channels).toEqual({})
  })
})

// ---------------------------------------------------------------------------
// 11. 숨은 우퍼 동축 모니터 (HIDDEN_WOOFER_COAX)
// ---------------------------------------------------------------------------

describe('숨은 우퍼 동축 모니터 (HIDDEN_WOOFER_COAX)', () => {
  const S = HIDDEN_WOOFER_COAX
  const spread = (y: Float64Array) => Math.max(...y) - Math.min(...y)

  it('형상·참조 문제 없음, 방사체 = 동축 LF·HF + 슬롯 (우퍼는 슬롯 칸에 갇힘)', () => {
    expectValid(S)
    const r = simulateScene(S, F, air)
    expect(r.radiators.map((x) => x.wayId)).toEqual(['coax', hfWayId('coax'), 'slotPort'])
    expect(Object.keys(r.channels)).toEqual(['chW', 'chL', 'chH'])
  })

  it('슬롯 칸 + 슬롯 = 음향 로우패스: |U_slot / ΣU_cone| = 1/|D − ωCa·Z0·b| (전송선 해석, 저역 → 1/|1 − (f/fh)²|)', () => {
    // 슬롯 칸 컴플라이언스 Ca 와 슬롯 관의 로우패스. 관 = [안쪽 끝단 질량]·[전송선 L]·[바깥 끝단 질량], 입구 압력 0:
    //   θ = kL, mᵢ = kΔin, mₒ = kΔout, Z0 = ρc/S 로 ABCD 를 곱하면 B = jZ0·b, b = mₒ(cos θ − mᵢ sin θ) + sin θ + mᵢ cos θ,
    //   D = cos θ − mₒ sin θ → U_입구 = p/B, U_안쪽 = p·D/B, 칸 KCL U_cone = jωCa·p + U_안쪽.
    // θ, m → 0 이면 b → k·Leff, D → 1 → 집중식 1/|1 − ω²·Ma·Ca| (fh = portTuningFrequency).
    // 집중식으로는 4 fh 에서 관 압축성·(kL)² 로 9 % 차. 남는 차이: 누설 QL 7·방사 저항 (공진 근처만), 바깥 끝 방사
    // 리액턴스의 ka 의존 (Δout 이 저주파 값보다 짧아짐) → fh/2 이하 ±1 %, 2–4 fh ±3 %
    const Vs = chamberVolume(S, 'slot')
    const slot = { shape: 'rect', ...HIDDEN_WOOFER_DESIGN.slot, length: MDF } as const
    const fh = portTuningFrequency(Vs, slot, air)
    expect(fh).toBeGreaterThan(200)
    expect(fh).toBeLessThan(330)
    const Ca = Vs / (air.rho * air.c * air.c)
    const Z0 = (air.rho * air.c) / portArea(slot)
    const dIn = portInnerEndCorrection(slot)
    const dOut = portOuterEndCorrection(slot)
    // 강체 피스톤: 체적속도 = Sd·코일 속도 (브레이크업이 있으면 S1·u1 + S2·u2 라 1.9 kHz PP 분할 진동이 4·fh 에서 섞임)
    const { circuit, probes } = buildSceneCircuit(rigid(S), air)
    const Sd = model('lw130').ts.Sd
    for (const [x, tol] of [[0.1, 0.01], [0.2, 0.01], [0.5, 0.01], [2, 0.03], [3, 0.03], [4, 0.03]] as const) {
      const w = 2 * Math.PI * x * fh
      const sol = circuit.solve(w)
      let u = new Complex(0)
      for (const d of probes.drivers) if (d.id.startsWith('woofer')) u = u.add(sol.current(d.cone))
      const ratio = sol.current(probes.ports[0].branch).abs() / (u.abs() * Sd)
      const k = w / air.c
      const [th, mi, mo] = [k * MDF, k * dIn, k * dOut]
      const b = mo * (Math.cos(th) - mi * Math.sin(th)) + Math.sin(th) + mi * Math.cos(th)
      const D = Math.cos(th) - mo * Math.sin(th)
      expect(Math.abs(ratio * Math.abs(D - w * Ca * Z0 * b) - 1)).toBeLessThan(tol)
    }
  })

  it('반공간 축상 1 m: 50 Hz–15 kHz 최대−최소 < 1.5 dB (설계 목표 ±2 dB, 측정 ≈ 1.0 dB — 재질 전 0.8 dB)', () => {
    const f = logFrequencies(50, 15000, 24)
    const r = simulateScene(S, f, air)
    expect(spread(r.splDb)).toBeLessThan(1.5)
  })

  it('두 교차점 (≈ 170 Hz, ≈ 3.3 kHz) 에서 두 웨이 크기가 같고 합이 각 웨이보다 +5 dB 이상 (같은 쪽 위상)', () => {
    // 위상차가 0 이면 +6.02 dB, ±45° 면 +5.3 dB. 측정 ≈ −44° (우퍼↔LF), −30° (LF↔HF) → +5.4·+5.5 dB
    const f = logFrequencies(60, 10000, 96)
    const r = simulateScene(S, f, air)
    const [lf, hf, slot] = r.radiators
    const cross = (a: typeof lf, b: typeof lf, lo: number, hi: number) => {
      let k = -1
      for (let i = 0; i < f.length; i++)
        if (f[i] > lo && f[i] < hi && (k < 0 || Math.abs(a.splDb[i] - b.splDb[i]) < Math.abs(a.splDb[k] - b.splDb[k]))) k = i
      return k
    }
    const k1 = cross(slot, lf, 100, 400)
    const k2 = cross(hf, lf, 1500, 6000)
    expect(f[k1]).toBeGreaterThan(140)
    expect(f[k1]).toBeLessThan(210)
    expect(f[k2]).toBeGreaterThan(2800)
    expect(f[k2]).toBeLessThan(3900)
    for (const [k, w] of [[k1, slot], [k2, hf]] as const) expect(r.splDb[k] - w.splDb[k]).toBeGreaterThan(5)
  })

  it('2.83 V 에서 우퍼 편심 < Xmax/2, 동축 LF·HF 편심 < Xmax/2 (20 Hz 이상)', () => {
    const f = logFrequencies(20, 20000, 24)
    const r = simulateScene(S, f, air)
    for (const [id, xmax] of [
      ['woofer1', model('lw130').ts.Xmax],
      ['woofer2', model('lw130').ts.Xmax],
      ['coax', model('cx110').ts.Xmax],
      [hfWayId('coax'), model('cx110').coaxial!.ts.Xmax],
    ] as const)
      expect(Math.max(...r.drivers[id].excursionPeak)).toBeLessThan(xmax / 2)
  })

  it('freeSpace + 배플 회절: 배플 스텝 (저역 4π → 최대 −6 dB) 보정이 없어 폭이 커짐 (보고값 고정)', () => {
    // 폭 0.24 m 배플 → 저역이 ≈ 6 dB 낮아지고 가장자리 회절 리플이 더해짐 → 50 Hz–15 kHz 폭 ≈ 9.2 dB (측정)
    const f = logFrequencies(50, 15000, 24)
    const half = simulateScene(S, f, air)
    const free = simulateScene(S, f, air, { space: 'freeSpace', diffraction: true })
    expect(half.splDb[0] - free.splDb[0]).toBeGreaterThan(4.5)
    expect(half.splDb[0] - free.splDb[0]).toBeLessThan(6.1)
    expect(spread(free.splDb)).toBeGreaterThan(6)
    expect(spread(free.splDb)).toBeLessThan(12)
  })

  it('1/24 옥타브 10 Hz–20 kHz 스윕 시간 (액티브 3채널, 드라이버 4웨이 + 슬롯)', () => {
    const f = logFrequencies(10, 20000, 24)
    simulateScene(S, f, air) // 워밍업
    const runs = 5
    const t0 = performance.now()
    for (let k = 0; k < runs; k++) simulateScene(S, f, air)
    const ms = (performance.now() - t0) / runs
    const { circuit } = buildSceneCircuit(S, air)
    console.info(`[perf] 숨은 우퍼 동축: ${f.length} 점, 미지수 ${circuit.size}, ${ms.toFixed(1)} ms/스윕`)
    expect(ms).toBeLessThan(300)
  })
})

describe('solveScene + sceneField (회로 한 번, 음장 여러 점)', () => {
  const f = logFrequencies(20, 20000, 6)
  const opts = { space: 'freeSpace', diffraction: true } as const

  it('청취 위치 sceneField = simulateScene (비트 단위)', () => {
    const r = simulateScene(TWO_WAY_SEALED, f, air, opts)
    const field = sceneField(solveScene(TWO_WAY_SEALED, f, air), TWO_WAY_SEALED.listening.position, opts)
    expect(field.referenceDistance).toBe(r.referenceDistance)
    field.radiators.forEach((c, j) => {
      expect(c.re).toEqual(r.radiators[j].re)
      expect(c.im).toEqual(r.radiators[j].im)
    })
  })

  it('dRef 를 Δ 만큼 키우면 크기는 같고 위상만 e^{+jkΔ} (공통 시간 기준)', () => {
    const sol = solveScene(TWO_WAY_SEALED, f, air)
    const p: Vec3 = [0.3, 0.5, 2]
    const a = sceneField(sol, p, opts)
    const delta = 0.37
    const b = sceneField(sol, p, opts, a.referenceDistance + delta)
    for (let i = 0; i < f.length; i++) {
      const k = (2 * Math.PI * f[i]) / air.c
      const rot = new Complex(a.re[i], a.im[i]).mul(new Complex(Math.cos(k * delta), Math.sin(k * delta)))
      // 같은 식을 곱셈 순서만 바꿔 계산 → 부동소수 반올림 수준 (상대 1e-9)
      const tol = 1e-9 * Math.hypot(a.re[i], a.im[i])
      expect(Math.abs(b.re[i] - rot.re)).toBeLessThan(tol)
      expect(Math.abs(b.im[i] - rot.im)).toBeLessThan(tol)
    }
  })

  it('방사체 체적속도·기하가 회로 결과와 같다 (점과 무관)', () => {
    const sol = solveScene(HIDDEN_WOOFER_COAX, f, air)
    expect(sol.radiators.map((x) => x.wayId)).toEqual(simulateScene(HIDDEN_WOOFER_COAX, f, air).radiators.map((x) => x.wayId))
    for (const x of sol.radiators) expect(x.uRe.length).toBe(f.length)
  })
})
