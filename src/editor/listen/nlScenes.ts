/**
 * 비선형 듣기 시험용 장면 (테스트·브라우저 확인).
 *   DOME_NO_XOVER: 사용자 설계 (16) 재현 — 크로스오버 없이 1" 돔 트위터를 앰프에 바로 (scene/timeDomain.test 와 같은 구성).
 *   VENTED_SUB_2PORT: 10" 서브 (SB-1000) + 지름 50 mm 포트 2개, ≈ 50 L, 튜닝 ≈ 30 Hz.
 */
import { DRIVER_LIBRARY, TWO_WAY_SEALED } from '../../scene/examples'
import type { DriverModel, SpeakerScene } from '../../scene/types'

const model = (id: string): DriverModel => {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(id)
  return m
}

export const DOME_NO_XOVER: SpeakerScene = {
  ...TWO_WAY_SEALED,
  name: '크로스오버 없는 돔',
  connectors: TWO_WAY_SEALED.connectors
    .filter((c) => c.id === 'tweeter')
    .map((c) => (c.kind === 'driver' ? { ...c, terminals: { plus: 'amp', minus: 'gnd' } } : c)),
  network: { ampNode: 'amp', parts: [] },
  driverModels: [model('tw25')],
}

/** 설계 (16) 의 "600 W": Re 기준 전압 √(P·Re) [V RMS] */
export const DOME_600W_VOLTS = Math.sqrt(600 * 4.8)

const MDF = 0.018

export const VENTED_SUB_2PORT: SpeakerScene = {
  version: 1,
  name: '벤트 서브 (포트 2개)',
  enclosures: [{ id: 'box', name: '상자', size: [0.42, 0.52, 0.34], position: [0, 0.26, 0], yawDeg: 0, wall: MDF, dividers: [] }],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
  connectors: [
    {
      id: 'sub',
      name: '서브 우퍼',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.08] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
    ...([-0.12, 0.12] as const).map((u, i) => ({
      id: `port${i + 1}`,
      name: `포트 ${i + 1}`,
      kind: 'port' as const,
      mount: { kind: 'face' as const, enclosureId: 'box', face: '+z' as const, uv: [u, -0.19] as [number, number] },
      sideA: { kind: 'outside' as const },
      sideB: { kind: 'chamber' as const, chamberId: 'main' },
      crossSection: { shape: 'round' as const, diameter: 0.05 },
      length: 0.2,
    })),
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null },
  listening: { position: [0, 0.26, 2] },
  driverModels: [model('sb1000')],
}

/** 8 Ω 기준 레벨 P [W] → 전압 [V RMS] (klippel NOMINAL_LOAD 관례) */
export const wattsVolts = (w: number): number => Math.sqrt(8 * w)

/** 앞면 (+z) 부착 드라이버 연결체 (밖 ↔ 주 챔버) */
const faceDriver = (id: string, name: string, modelId: string, uv: [number, number], plus: string, minus = 'gnd') => ({
  id,
  name,
  kind: 'driver' as const,
  modelId,
  mount: { kind: 'face' as const, enclosureId: 'box', face: '+z' as const, uv },
  sideA: { kind: 'outside' as const },
  sideB: { kind: 'chamber' as const, chamberId: 'main' },
  reversed: false,
  terminals: { plus, minus },
})

type Section = { readonly shape: 'round'; readonly diameter: number } | { readonly shape: 'rect'; readonly width: number; readonly height: number }

const facePort = (id: string, name: string, uv: [number, number], crossSection: Section, length: number) => ({
  id,
  name,
  kind: 'port' as const,
  mount: { kind: 'face' as const, enclosureId: 'box', face: '+z' as const, uv },
  sideA: { kind: 'outside' as const },
  sideB: { kind: 'chamber' as const, chamberId: 'main' },
  crossSection,
  length,
})

/** 2차 저역 (L 직렬 + C 분로) + L 패드 — 웨이마다 따로 복사한 크로스오버 (값은 사용자 설계 그대로, DCR 400 Ω/H) */
const lowpassCopy = (p: string, plus: string, L: number, C: number, Rs: number, Rp: number) => [
  { id: `${p}-L1`, kind: 'L' as const, a: 'amp', b: `${p}.1`, henries: L, dcr: 400 * L },
  { id: `${p}-C2`, kind: 'C' as const, a: `${p}.1`, b: 'gnd', farads: C, esr: 0.02 },
  { id: `${p}-Rs`, kind: 'R' as const, a: `${p}.1`, b: plus, ohms: Rs },
  { id: `${p}-Rp`, kind: 'R' as const, a: plus, b: 'gnd', ohms: Rp },
]

const L = (id: string, a: string, b: string, henries: number) => ({ id, kind: 'L' as const, a, b, henries, dcr: 400 * henries })
const C = (id: string, a: string, b: string, farads: number) => ({ id, kind: 'C' as const, a, b, farads, esr: 0.02 })
const R = (id: string, a: string, b: string, ohms: number) => ({ id, kind: 'R' as const, a, b, ohms })

/**
 * 사용자 설계 (11) "포트 동물원" 재현: 한 챔버에 6.5" 우퍼 2 (웨이마다 같은 값의 크로스오버를 따로), 트위터 1,
 * 사각 포트 1, PR 1, 같은 원형 포트 4. 방사체 9, 난류 포트 5. 200 V 구동.
 */
export const PORT_ZOO: SpeakerScene = {
  version: 1,
  name: '포트 동물원 (설계 11)',
  enclosures: [{ id: 'box', name: '본체', size: [0.255, 1.1, 0.325], position: [0.0275, 0.55, -0.0425], yawDeg: 0, wall: MDF, dividers: [] }],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, QL: 7, fill: { material: 'polyester', packingDensity: 10, fraction: 0.5 } }],
  connectors: [
    faceDriver('driver', '우퍼', 'al165', [0, 0], 'driver.2'),
    faceDriver('driver-2', '우퍼 2', 'al165', [0, 0.2], 'driver-2.3'),
    faceDriver('driver-3', '트위터', 'tw25', [0, 0.43], 'driver-3.2'),
    facePort('port', '포트', [0, -0.49], { shape: 'rect', width: 0.15, height: 0.03 }, 0.12067),
    {
      id: 'pr',
      name: '패시브 라디에이터',
      kind: 'pr',
      Sd: 0.012,
      Mmd: 0.1,
      Cms: 0.0004,
      Qms: 10,
      addedMass: 0,
      Xmax: 0.008,
      frameDiameter: 0.21,
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.255] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
    },
    facePort('port-2', '포트 2', [-0.08, -0.12], { shape: 'round', diameter: 0.05 }, 0.067),
    facePort('port-2-2', '포트 3', [0.08, -0.12], { shape: 'round', diameter: 0.05 }, 0.067),
    facePort('port-2-3', '포트 4', [0.08, -0.405], { shape: 'round', diameter: 0.05 }, 0.067),
    facePort('port-2-3-2', '포트 5', [-0.08, -0.41], { shape: 'round', diameter: 0.05 }, 0.067),
  ],
  network: {
    ampNode: 'amp',
    parts: [
      ...lowpassCopy('driver-2', 'driver-2.3', 0.000713014145051691, 0.000005684105110424834, 1.400592427738247, 16.790525165584274),
      ...lowpassCopy('driver', 'driver.2', 0.000713014145051691, 0.000005684105110424834, 1.400592427738247, 16.790525165584274),
      C('driver-3-C1', 'amp', 'driver-3.1', 0.000006631455962162306),
      L('driver-3-L2', 'driver-3.1', 'gnd', 0.000611154981472878),
      R('driver-3-Rs', 'driver-3.1', 'driver-3.2', 1.9408217110607495),
      R('driver-3-Rp', 'driver-3.2', 'gnd', 7.071260440201673),
    ],
  },
  drive: { voltage: 200, amplifier: { dampingFactor: 1e6 }, cable: null },
  listening: { position: [0.0275, 0.98, 1.2506] },
  driverModels: [model('al165'), model('tw25')],
}

/**
 * 사용자 설계 (19) 재현 (ATC 비슷한 3웨이, 방은 뺌): 15" 우퍼 2 (웨이마다 같은 값의 크로스오버, 반전 단자),
 * 3" 돔 미드, 트위터, 같은 원형 포트 2. 63 V 구동.
 */
export const ATC_3WAY: SpeakerScene = {
  version: 1,
  name: '3웨이 우퍼 둘 (설계 19)',
  enclosures: [{ id: 'box', name: '본체', size: [0.925, 0.884, 0.46], position: [0, 0.442, 0], yawDeg: 0, wall: MDF, dividers: [] }],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'wool', packingDensity: 20, fraction: 0.8 } }],
  connectors: [
    faceDriver('driver', '우퍼', 'wf380', [-0.235, -0.09], 'gnd', 'driver.2'),
    faceDriver('driver-2', '우퍼 2', 'wf380', [0.235, -0.085], 'gnd', 'driver-2.2'),
    faceDriver('driver-3', '미드레인지', 'md75', [0.295, 0.21], 'gnd', 'driver-3.6'),
    faceDriver('driver-4', '트위터', 'tw25', [0.295, 0.35], 'gnd', 'driver-4.2'),
    facePort('port', '포트', [-0.365, -0.35], { shape: 'round', diameter: 0.1142 }, 0.3),
    facePort('port-2', '포트 2', [0.365, -0.35], { shape: 'round', diameter: 0.1142 }, 0.3),
  ],
  network: {
    ampNode: 'amp',
    parts: [
      C('driver-3-C1', 'amp', 'driver-3.1', 0.00003582540519513103),
      L('driver-3-L2', 'driver-3.1', 'gnd', 0.0016321523860158061),
      C('driver-3-C3', 'driver-3.1', 'driver-3.2', 0.00007165081039026204),
      L('driver-3-L4', 'driver-3.2', 'gnd', 0.007344685737071128),
      L('driver-3-L5', 'driver-3.2', 'driver-3.3', 0.0005316153485880054),
      C('driver-3-C6', 'driver-3.3', 'gnd', 0.000011668846263556963),
      L('driver-3-L7', 'driver-3.3', 'driver-3.4', 0.0002658076742940028),
      C('driver-3-C8', 'driver-3.4', 'gnd', 0.0000025930769474571027),
      R('driver-3-Rs', 'driver-3.4', 'driver-3.6', 3.3332376673245863),
      R('driver-3-Rp', 'driver-3.6', 'gnd', 5.332330975622797),
      C('driver-4-C1', 'amp', 'driver-4.1', 0.000004736754258687361),
      L('driver-4-L2', 'driver-4.1', 'gnd', 0.0004365392724806272),
      R('driver-4-Rs', 'driver-4.1', 'driver-4.2', 2.5805710972835505),
      R('driver-4-Rp', 'driver-4.2', 'gnd', 4.128256239191843),
      ...lowpassCopy('driver', 'driver.2', 0.004607116773712759, 0.000038075345237295536, 4.118462462669731, 1.8449740708310098),
      ...lowpassCopy('driver-2', 'driver-2.2', 0.004607116773712759, 0.000038075345237295536, 4.118462462669731, 1.8449740708310098),
    ],
  },
  drive: { voltage: 63.245553203367585, amplifier: { dampingFactor: 1e6 }, cable: null },
  listening: { position: [0.295, 0.792, 1.2055] },
  driverModels: [model('wf380'), model('md75'), model('tw25')],
}

/** 사용자 설계 (16) 재현: 15" 우퍼·트위터 모두 같은 구면 혼 (목 90 mm, 입 0.55 m, 길이 0.4 m), 69 V */
export const HORN_PAIR: SpeakerScene = (() => {
  const horn = { spec: { profile: 'spherical' as const, throatDiameter: 0.09, mouthWidth: 0.55, mouthHeight: 0.55, length: 0.4 }, protrusion: 0.4 }
  return {
    version: 1,
    name: '혼 둘 (설계 16)',
    enclosures: [{ id: 'box', name: '본체', size: [0.665, 1.375, 0.46], position: [0.186, 0.615, -0.093], yawDeg: 0, wall: MDF, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 0.5 } }],
    connectors: [
      { ...faceDriver('tweeter', '트위터', 'tw25', [0.045, 0.305], 'tweeter.1'), horn },
      { ...faceDriver('driver', '우퍼', 'wf380', [-0.05, -0.315], 'driver.4'), horn },
    ],
    network: {
      ampNode: 'amp',
      parts: [
        C('tweeter-C1', 'amp', 'tweeter.1', 0.00003315727981081153),
        L('driver-L1', 'amp', 'driver.1', 0.0016505799129546944),
        C('driver-C2', 'driver.1', 'gnd', 0.00004603890253076112),
        L('driver-L3', 'driver.1', 'driver.2', 0.0008252899564773474),
        C('driver-C4', 'driver.2', 'gnd', 0.000010230867229058026),
        R('driver-Rs', 'driver.2', 'driver.4', 2.40712271145308),
        R('driver-Rp', 'driver.4', 'gnd', 7.06687075240104),
      ],
    },
    drive: { voltage: 69.2820323027551, amplifier: { dampingFactor: 1e6 }, cable: null },
    listening: { position: [0.231, 0.92, 1.1059] },
    driverModels: [model('tw25'), model('wf380')],
  }
})()
