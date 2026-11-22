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
