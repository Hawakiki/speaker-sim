import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { amplifierOutputResistance } from '../sim/cable'
import { logFrequencies } from '../sim/sweep'
import { portTuningFrequency, simulateVented } from '../sim/systems/vented'
import { DRIVER_LIBRARY } from './examples'
import { add, chamberVolume, geometryIssues, mountPose, scale } from './geometry'
import { buildSceneCircuit, fieldSpl, sceneDriver, sceneField, simulateScene, solveScene, withPointSources } from './physics'
import type { DriverConnector, DriverModel, SpeakerScene, Vec3 } from './types'
import { validateSceneRefs } from './validate'

// physics.test 의 "벤트형 장면 == simulateVented" 를 슬롯 포트로 반복 (같은 회로, 반올림 오차만)

const MDF = 0.018
const IDEAL = { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null } as const
const model = (id: string): DriverModel => {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(id)
  return m
}
const SLOT = { shape: 'rect', width: 0.15, height: 0.015 } as const
const SLOT_LEN = 0.12

const BASE: SpeakerScene = {
  version: 1,
  name: '슬롯 벤트',
  enclosures: [
    { id: 'box', name: 'box', size: [0.3, 0.45, 0.3], position: [0, 0.225, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
  connectors: [
    {
      id: 'w',
      name: 'w',
      kind: 'driver',
      modelId: 'pb165',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.08] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
    {
      id: 'port',
      name: 'port',
      kind: 'port',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.12] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      crossSection: SLOT,
      length: SLOT_LEN,
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL,
  listening: { position: [0, 0.2, 1] },
  driverModels: [model('pb165')],
}

function driverOf(s: SpeakerScene): DriverConnector {
  const c = s.connectors[0]
  if (c.kind !== 'driver') throw new Error('driver')
  return c
}

/** 드라이버 음향 중심과 포트 입구에서 둘 다 1 m 인 점 (physics.test 와 같은 구성) */
function equidistantListener(s: SpeakerScene): Vec3 {
  const c = driverOf(s)
  const pose = mountPose(s, c)
  const p1 = add(pose.position, scale(pose.normal, -s.driverModels[0].geometry.acousticCenterDepth))
  const p2 = mountPose(s, s.connectors[1]).position
  const d: Vec3 = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]]
  const len = Math.hypot(...d)
  const perp: Vec3 = [0, -d[2] / len, d[1] / len]
  const sign = perp[2] > 0 ? 1 : -1
  return add(scale(add(p1, p2), 0.5), scale(perp, sign * Math.sqrt(1 - (len * len) / 4)))
}

const SCENE: SpeakerScene = { ...BASE, listening: { position: equidistantListener(BASE) } }

describe('슬롯 포트 장면 == simulateVented', () => {
  const Vb = chamberVolume(SCENE, 'main')
  const port = { ...SLOT, length: SLOT_LEN }

  it('장면이 유효하고 누설 기준 ωref = 슬롯 튜닝 ωb (같은 끝단 보정식)', () => {
    expect(validateSceneRefs(SCENE)).toEqual([])
    expect(geometryIssues(SCENE)).toEqual([])
    const { probes } = buildSceneCircuit(SCENE, air)
    expect(probes.leakReference.main / (2 * Math.PI * portTuningFrequency(Vb, port, air))).toBeCloseTo(1, 9)
  })

  it('SPL·임피던스·포트 속도 일치 (반올림 수준)', () => {
    const F = logFrequencies(10, 20000, 24)
    const s = simulateScene(SCENE, F, air)
    // simulateVented 는 축상 점음원 → 점음원 (withPointSources) 으로 비교. 지향성을 켜면 등거리 청취점이 축에서 벗어난
    // 고역 우퍼·슬롯이 D(θ) 만큼 작아진다 (physics.test 의 벤트형 검사가 그 D 를 해석식과 비교)
    const point = fieldSpl(sceneField(withPointSources(solveScene(SCENE, F, air)), SCENE.listening.position))
    const ref = simulateVented({ driver: sceneDriver(SCENE, driverOf(SCENE), air), Vb, port }, F, air, {
      Vg: 2.83,
      Rg: amplifierOutputResistance(1e6),
      distance: 1,
    })
    for (let i = 0; i < F.length; i++) {
      expect(Math.abs(point[i] - ref.splDb[i])).toBeLessThan(1e-6)
      expect(Math.abs(s.impedanceMag[i] - ref.impedanceMag[i])).toBeLessThan(1e-7)
      expect(s.ports.port.velocityPeak[i] / ref.portVelocityPeak[i]).toBeCloseTo(1, 9)
    }
  })
})
