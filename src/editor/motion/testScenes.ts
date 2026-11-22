/**
 * 움직임 시험용 장면 (테스트·브라우저 확인). physics.test 의 단일 벤트·단일 PR 과 같은 구성 (pb165, 18 mm MDF), 흡음재만 뺌.
 */
import { DRIVER_LIBRARY } from '../../scene/examples'
import type { DriverModel, SpeakerScene } from '../../scene/types'

const MDF = 0.018
const IDEAL = { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null } as const

const model = (id: string): DriverModel => {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(id)
  return m
}

const WOOFER = {
  id: 'w',
  name: '우퍼',
  kind: 'driver',
  modelId: 'pb165',
  mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.08] },
  sideA: { kind: 'outside' },
  sideB: { kind: 'chamber', chamberId: 'main' },
  reversed: false,
  terminals: { plus: 'amp', minus: 'gnd' },
} as const

/** 단일 벤트: 0.3 × 0.45 × 0.3 m, 지름 50 mm × 150 mm 포트 */
export const MOTION_VENTED: SpeakerScene = {
  version: 1,
  name: '단일 벤트 (움직임 시험)',
  enclosures: [{ id: 'box', name: '상자', size: [0.3, 0.45, 0.3], position: [0, 0.225, 0], yawDeg: 0, wall: MDF, dividers: [] }],
  // 흡음재 없음 (튜닝이 집중 정수 fb 에 가깝게 — 테스트 기준). 누설 QL 기본 7
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
  connectors: [
    WOOFER,
    {
      id: 'port',
      name: '포트',
      kind: 'port',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.12] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      crossSection: { shape: 'round', diameter: 0.05 },
      length: 0.15,
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL,
  listening: { position: [0, 0.225, 1.15] },
  driverModels: [model('pb165')],
}

/** PR 값 (physics.test 와 같음) */
export const MOTION_PR_PARAMS = { Sd: 0.0214, Mmd: 0.045, Cms: 4e-4, Qms: 6, addedMass: 0.02 } as const

/** 단일 PR: 0.3 × 0.5 × 0.3 m, 8" PR */
export const MOTION_PR: SpeakerScene = {
  ...MOTION_VENTED,
  name: '단일 PR (움직임 시험)',
  enclosures: [{ id: 'box', name: '상자', size: [0.3, 0.5, 0.3], position: [0, 0.25, 0], yawDeg: 0, wall: MDF, dividers: [] }],
  connectors: [
    { ...WOOFER, mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.12] } },
    {
      id: 'pr',
      name: 'PR',
      kind: 'pr',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.1] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      ...MOTION_PR_PARAMS,
      Xmax: 0.01,
      frameDiameter: 0.2,
    },
  ],
}
