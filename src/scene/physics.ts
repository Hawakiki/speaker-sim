/**
 * 장면(챔버 그래프) → 물리 회로 → 청취 위치 응답.
 *
 * 회로 구성 (부호·관례는 src/sim/systems/* 와 같음)
 *   전기: Vg ─ Zsource ─ ampNode ─ 크로스오버(R, L+DCR, C+ESR) ─ 드라이버 단자들
 *   드라이버: addDriver. 진동판 앞 노드 = A면 (reversed 면 B면), 뒤 노드 = 반대 면
 *   면이 챔버에 닿으면: 면 노드 ─ Mab(8ρ/(3π²a)) ─ 챔버 노드   (closedBox/vented 관례 → 저주파 총 질량 = Mms)
 *   면이 바깥이면:     면 노드 ─ Zrad(피스톤, 무한 배플) ─ GND   (이 분기 전류 = 바깥으로 나가는 체적속도)
 *   챔버: 노드 ─ 공기(흡음재 복소 컴플라이언스) ─ GND, 노드 ─ 누설 RaL ─ GND
 *   포트: 챔버 ─ ρ(L + Σ안쪽 보정)/Sp ─ 입구 ─ Zrad ─ GND  (양 끝 챔버면 챔버 ─ 관 ─ 챔버, 방사 없음)
 *   PR: passiveRadiator.ts 와 같은 모델 (챔버 쪽 공기 질량 + 기계 임피던스/Sd² + 바깥 방사)
 * 주파수마다 circuit.solve 한 번으로 모든 출력을 읽는다.
 */
import { P_REF, STANDARD_AIR, type Air } from '../sim/air'
import { filledBoxImpedance } from '../sim/boxFill'
import { amplifierOutputResistance, sourceImpedance as cableSourceImpedance } from '../sim/cable'
import { Complex } from '../sim/complex'
import { coneRadius, driverFromTS, type Driver } from '../sim/driver'
import { Circuit, GND, type Branch, type ImpedanceFn } from '../sim/mna'
import { pistonAirMassAcoustic, pistonAirMassMechanical, pistonRadiationImpedance } from '../sim/radiation'
import { addDriver } from '../sim/systems/driverCircuit'
import { prSuspensionResistance, type PassiveRadiatorParams } from '../sim/systems/passiveRadiator'
import {
  addBoxAir,
  boxCompliance,
  PORT_END_CORRECTION,
  portArea,
  portEquivalentRadius,
} from '../sim/systems/vented'
import { baffleEdgePaths, type EdgeDiffractionOptions, type EdgePaths } from './diffraction'
import { add, chamberVolume, length, mountFrame, mountPose, scale, type Frame } from './geometry'
import type {
  Connector,
  DriverConnector,
  DriverModel,
  PassiveRadiatorConnector,
  PortConnector,
  Side,
  SpeakerScene,
  Vec3,
} from './types'

// ---------------------------------------------------------------------------
// 타입
// ---------------------------------------------------------------------------

/** 방사 공간 가정 */
export type RadiationSpace = 'halfSpace' | 'freeSpace'

export interface SceneCircuitOptions {
  /** false 면 모든 챔버 누설 무시 (QL = ∞). 기본 true (Chamber.QL, 없으면 7) */
  readonly leak?: boolean
}

export interface SceneOptions extends SceneCircuitOptions {
  /**
   * halfSpace: Ω = 2π, 모든 방사체가 무한 배플에 있다고 가정 (기본).
   * freeSpace: Ω = 4π 단극. diffraction 과 함께 쓰면 장착면을 유한 배플로 본다.
   */
  readonly space?: RadiationSpace
  /** 배플 가장자리 회절 (freeSpace 전용). 기본 false. 바깥면에 붙지 않은 방사체는 4π 단극 */
  readonly diffraction?: boolean
  /** 회절 이산화 옵션 */
  readonly edges?: EdgeDiffractionOptions
  /** 청취 위치 [m] (월드). 기본 scene.listening.position */
  readonly listener?: Vec3
}

/** 바깥으로 방사하는 분기 하나 (연결체의 한 면) */
export interface SceneRadiator {
  readonly connectorId: string
  readonly kind: Connector['kind']
  /** 바깥에 닿은 면 */
  readonly side: 'A' | 'B'
  /** 분기 전류 = 바깥으로 나가는 체적속도 U [m³/s] */
  readonly branch: Branch
  /** 음원 위치 [m] (드라이버 = 음향 중심, 포트·PR = 장착 위치) */
  readonly position: Vec3
  /** 장착면 좌표계 (상자 바깥면에 붙고 A면이 바깥일 때만, 아니면 null) — 회절 계산용 */
  readonly baffle: Frame | null
}

export interface SceneDriverProbe {
  readonly id: string
  /** 진동판 속도 분기 [m/s] */
  readonly cone: Branch
  readonly plus: string
  readonly minus: string
}

export interface ScenePortProbe {
  readonly id: string
  /** 관 안 체적속도 분기 (B면 → A면 방향) */
  readonly branch: Branch
  /** 단면적 [m²] */
  readonly area: number
}

export interface ScenePrProbe {
  readonly id: string
  /** PR 진동판 체적속도 분기 (B면 → A면 방향) */
  readonly branch: Branch
  readonly Sd: number
}

export interface SceneProbes {
  /** 앰프 전압원 분기 */
  readonly source: Branch
  /** 앰프 + 노드 (소스 임피던스 뒤) — 입력 임피던스 기준점 */
  readonly ampNode: string
  readonly radiators: readonly SceneRadiator[]
  readonly drivers: readonly SceneDriverProbe[]
  readonly ports: readonly ScenePortProbe[]
  readonly prs: readonly ScenePrProbe[]
  /** 챔버별 누설 기준 각주파수 [rad/s] (QL → RaL 변환에 쓴 값) */
  readonly leakReference: Readonly<Record<string, number>>
}

/** 방사체 1개의 청취 위치 음압 기여 */
export interface RadiatorContribution {
  readonly connectorId: string
  readonly kind: Connector['kind']
  readonly side: 'A' | 'B'
  /** 복소 음압 [Pa RMS] (실수/허수). 위상 기준은 SceneResponse.referenceDistance */
  readonly re: Float64Array
  readonly im: Float64Array
  /** 이 방사체만의 SPL [dB re 20 µPa] */
  readonly splDb: Float64Array
}

export interface DriverResponse {
  /** 단자 전압 V(+) − V(−) 크기 [V RMS] */
  readonly terminalVoltage: Float64Array
  /** 단자 전압 위상 [rad] */
  readonly terminalPhase: Float64Array
  /** 진동판 편심 peak [m] = √2·|u|/ω */
  readonly excursionPeak: Float64Array
}

export interface SceneResponse {
  readonly freqs: Float64Array
  /** 합산 SPL [dB re 20 µPa] */
  readonly splDb: Float64Array
  /** 합산 음압 위상 [rad] — 가장 가까운 방사체까지의 전파 지연 e^{−jk·d_ref} 를 뺀 값 */
  readonly splPhase: Float64Array
  /** 위상 기준 거리 d_ref [m] (방사체 거리 최솟값) */
  readonly referenceDistance: number
  /** 방사체별 복소 기여. 합 = 합산 음압 */
  readonly radiators: readonly RadiatorContribution[]
  /** 앰프 노드에서 본 입력 임피던스 [Ω] */
  readonly impedanceMag: Float64Array
  readonly impedancePhase: Float64Array
  /** 연결체 id → 드라이버 응답 */
  readonly drivers: Readonly<Record<string, DriverResponse>>
  /** 연결체 id → 포트 공기 속도 peak [m/s] = √2·|U|/Sp */
  readonly ports: Readonly<Record<string, { readonly velocityPeak: Float64Array }>>
  /** 연결체 id → PR 편심 peak [m] = √2·|U|/(Sd·ω) */
  readonly prs: Readonly<Record<string, { readonly excursionPeak: Float64Array }>>
}

// ---------------------------------------------------------------------------
// 보조
// ---------------------------------------------------------------------------

/** 기본 누설 Q (types.ts Chamber.QL 주석과 같음) */
export const DEFAULT_QL = 7

const netNode = (n: string): string => (n === 'gnd' ? GND : `net:${n}`)
const chamberNode = (id: string): string => `ch:${id}`

function modelOf(scene: SpeakerScene, c: DriverConnector): DriverModel {
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) throw new Error(`${c.id}: 드라이버 모델 ${c.modelId} 없음`)
  return m
}

/** 장면 드라이버 → sim Driver (T/S 그대로) */
export function sceneDriver(scene: SpeakerScene, c: DriverConnector, air: Air): Driver {
  const m = modelOf(scene, c)
  return driverFromTS({ name: `${c.id}(${m.id})`, ...m.ts }, air)
}

function prParams(c: PassiveRadiatorConnector): PassiveRadiatorParams {
  return { Sd: c.Sd, Mmd: c.Mmd, Cms: c.Cms, Qms: c.Qms, addedMass: c.addedMass }
}

/** 포트 안쪽 끝 보정 계수 (챔버 쪽 끝 하나) */
function innerEndK(c: PortConnector): number {
  return PORT_END_CORRECTION[c.crossSection.innerEnd ?? 'free']
}

/**
 * 연결체가 챔버에 거는 음향 질량·컴플라이언스 (누설 기준 공진 계산용, 반대쪽은 압력 0 으로 봄).
 *   포트(바깥): Ma = ρ(L + (k_in + 0.8488)a)/Sp — vented.portAcousticMass 와 같음, Ca = ∞
 *   포트(챔버↔챔버): Ma = ρ(L + 2k_in·a)/Sp
 *   PR: Ma = Mmp/Sd² (양면 공기 포함), Ca = Cms·Sd²  — prTuningFrequency 와 같은 꼴
 *   드라이버: Ma = Mms/Sd², Ca = Cms·Sd²  — 밀폐형 fc = Fs·√(1 + Vas/Vb) 를 준다
 */
function acousticLoad(scene: SpeakerScene, c: Connector, air: Air): { Ma: number; Ca: number } {
  switch (c.kind) {
    case 'port': {
      const a = portEquivalentRadius(c.crossSection)
      const outside = c.sideA.kind === 'outside' || c.sideB.kind === 'outside'
      const ends = outside ? innerEndK(c) + PORT_END_CORRECTION.flanged : 2 * innerEndK(c)
      return { Ma: (air.rho * (c.length + ends * a)) / portArea(c.crossSection), Ca: Infinity }
    }
    case 'pr': {
      const a = Math.sqrt(c.Sd / Math.PI)
      const Mmp = c.Mmd + c.addedMass + 2 * pistonAirMassMechanical(a, air)
      return { Ma: Mmp / (c.Sd * c.Sd), Ca: c.Cms * c.Sd * c.Sd }
    }
    case 'driver': {
      const d = sceneDriver(scene, c, air)
      return { Ma: d.Mms / (d.Sd * d.Sd), Ca: d.Cms * d.Sd * d.Sd }
    }
  }
}

const touches = (s: Side, chamberId: string) => s.kind === 'chamber' && s.chamberId === chamberId

/**
 * 챔버 누설 기준 각주파수 ωref [rad/s].
 * Small 의 QL 정의 (RaL = QL/(ωref·Cab)) 는 벤트 튜닝 ωb 를 기준으로 한다. 그래서
 *   - 챔버에 포트/PR 이 있으면: 그것들만 붙인 챔버의 Helmholtz 공진 (단일 포트 → 정확히 vented 의 fb,
 *     단일 PR → prTuningFrequency) → 단일 벤트 장면이 simulateVented 와 같은 RaL 을 갖는다.
 *   - 없으면 (밀폐): 붙은 드라이버들의 밀폐 공진 (단일 → fc = Fs·√(1 + Vas/Vb)).
 * 일반해: 챔버 노드 서셉턴스 B(ω) = ωCab − Σ 1/(ωMa − 1/(ωCa)) 의 가장 낮은 영점.
 * Foster 리액턴스 정리: B 는 극 (각 소자의 직렬 공진 1/√(Ma·Ca), 포트는 ω = 0) 사이에서 −∞ → +∞ 로 단조 증가.
 *   포트가 있으면 첫 영점은 (0, 첫 극) 구간, 없으면 B(0⁺) > 0 이라 (첫 극, 둘째 극) 구간 → 그 구간을 로그 이분법.
 *   (극과 영점이 아주 가까워도 — 큰 상자 속 작은 트위터 — 구간이 정확해서 놓치지 않는다.)
 */
export function leakReferenceOmega(scene: SpeakerScene, chamberId: string, air: Air = STANDARD_AIR): number {
  const Cab = boxCompliance(chamberVolume(scene, chamberId), air)
  const attached = scene.connectors.filter((c) => touches(c.sideA, chamberId) || touches(c.sideB, chamberId))
  const vents = attached.filter((c) => c.kind !== 'driver')
  const loads = (vents.length > 0 ? vents : attached).map((c) => acousticLoad(scene, c, air))
  if (loads.length === 0) return 2 * Math.PI * 100 // 아무것도 안 붙은 챔버: 응답에 영향 없음
  const B = (w: number) => {
    let s = w * Cab
    for (const { Ma, Ca } of loads) s -= 1 / (w * Ma - (Number.isFinite(Ca) ? 1 / (w * Ca) : 0))
    return s
  }
  const poles = loads
    .filter((l) => Number.isFinite(l.Ca))
    .map((l) => 1 / Math.sqrt(l.Ma * l.Ca))
    .sort((a, b) => a - b)
    .filter((p, i, arr) => i === 0 || p > arr[i - 1] * (1 + 1e-12))
  const hasPort = loads.some((l) => !Number.isFinite(l.Ca))
  const W_MIN = 2 * Math.PI * 1e-4
  const W_MAX = 2 * Math.PI * 1e7
  const EPS = 1e-10
  let lo = hasPort ? W_MIN : poles[0] * (1 + EPS)
  let hi = hasPort ? (poles.length > 0 ? poles[0] * (1 - EPS) : W_MAX) : poles.length > 1 ? poles[1] * (1 - EPS) : W_MAX
  if (!(B(lo) < 0 && B(hi) > 0)) throw new Error(`${chamberId}: 누설 기준 공진을 찾지 못함`)
  for (let k = 0; k < 200 && hi / lo > 1 + 1e-14; k++) {
    const mid = Math.sqrt(lo * hi)
    if (B(mid) < 0) lo = mid
    else hi = mid
  }
  return Math.sqrt(lo * hi)
}

/** 드라이버 음향 중심 [m] (월드): 장착 위치에서 자석 쪽(비반전 = 법선 반대)으로 acousticCenterDepth */
function driverAcousticCenter(scene: SpeakerScene, c: DriverConnector): Vec3 {
  const pose = mountPose(scene, c)
  const depth = modelOf(scene, c).geometry.acousticCenterDepth
  return add(pose.position, scale(pose.normal, c.reversed ? depth : -depth))
}

/** 바깥면 방사체의 배플 정보 (상자 바깥면 장착 + 바깥으로 나가는 면이 A면일 때) */
function baffleOf(scene: SpeakerScene, c: Connector, side: 'A' | 'B'): Frame | null {
  return c.mount.kind === 'face' && side === 'A' ? mountFrame(scene, c) : null
}

// ---------------------------------------------------------------------------
// 회로
// ---------------------------------------------------------------------------

/**
 * 장면 → MNA 회로 + 출력 프로브.
 * 소스 임피던스: drive.cable 있으면 cable.sourceImpedance(cable, amplifier), 없으면 amplifierOutputResistance(DF).
 */
export function buildSceneCircuit(
  scene: SpeakerScene,
  air: Air = STANDARD_AIR,
  options: SceneCircuitOptions = {},
): { circuit: Circuit; probes: SceneProbes } {
  const c = new Circuit()
  const ampNode = netNode(scene.network.ampNode)
  if (ampNode === GND) throw new Error('ampNode 가 gnd')

  // 앰프 + 소스 임피던스
  const source = c.voltageSource('amp:src', GND, scene.drive.voltage, 'Vg')
  const zs: ImpedanceFn | number = scene.drive.cable
    ? cableSourceImpedance(scene.drive.cable, scene.drive.amplifier, air)
    : amplifierOutputResistance(scene.drive.amplifier.dampingFactor)
  c.impedance('amp:src', ampNode, zs, 'Zsource')

  // 크로스오버
  for (const p of scene.network.parts) {
    const a = netNode(p.a)
    const b = netNode(p.b)
    const label = `xo:${p.id}`
    switch (p.kind) {
      case 'R':
        c.resistor(a, b, p.ohms, label)
        break
      case 'L': {
        const { henries, dcr } = p
        c.impedance(a, b, (w) => new Complex(dcr, w * henries), label)
        break
      }
      case 'C': {
        const { farads, esr } = p
        c.impedance(a, b, (w) => new Complex(esr, -1 / (w * farads)), label)
        break
      }
    }
  }

  // 챔버
  const leakReference: Record<string, number> = {}
  for (const ch of scene.chambers) {
    const V = chamberVolume(scene, ch.id)
    const wref = leakReferenceOmega(scene, ch.id, air)
    leakReference[ch.id] = wref
    const QL = options.leak === false ? Infinity : (ch.QL ?? DEFAULT_QL)
    const airZ = filledBoxImpedance(V, ch.fill, air)
    addBoxAir(c, chamberNode(ch.id), boxCompliance(V, air), wref, QL, Infinity, `ch:${ch.id}`, airZ)
  }

  const radiators: SceneRadiator[] = []
  const drivers: SceneDriverProbe[] = []
  const ports: ScenePortProbe[] = []
  const prs: ScenePrProbe[] = []

  /**
   * 피스톤 면 노드를 그 면이 닿는 곳에 잇는다.
   *   챔버: 면 ─ Mab ─ 챔버  /  바깥: 면 ─ Zrad ─ GND (방사체로 등록)
   */
  const attachPistonFace = (con: Connector, side: 'A' | 'B', node: string, radius: number, position: Vec3) => {
    const s = side === 'A' ? con.sideA : con.sideB
    if (s.kind === 'chamber') {
      c.inductor(node, chamberNode(s.chamberId), pistonAirMassAcoustic(radius, air), `${con.id}:${side}.Mab`)
    } else {
      const branch = c.impedance(node, GND, pistonRadiationImpedance(radius, air), `${con.id}:${side}.Zrad`)
      radiators.push({ connectorId: con.id, kind: con.kind, side, branch, position, baffle: baffleOf(scene, con, side) })
    }
  }

  for (const con of scene.connectors) {
    if (con.sideA.kind === 'outside' && con.sideB.kind === 'outside') throw new Error(`${con.id}: 양면이 모두 바깥`)
    const nA = `${con.id}:A`
    const nB = `${con.id}:B`
    switch (con.kind) {
      case 'driver': {
        const d = sceneDriver(scene, con, air)
        const plus = netNode(con.terminals.plus)
        const minus = netNode(con.terminals.minus)
        // reversed: 진동판 앞이 B면 쪽
        const front = con.reversed ? nB : nA
        const rear = con.reversed ? nA : nB
        const { coneVelocity } = addDriver(c, d, air, { elecPlus: plus, elecMinus: minus, front, rear }, `drv:${con.id}`)
        const a = coneRadius(d)
        const center = driverAcousticCenter(scene, con)
        attachPistonFace(con, 'A', nA, a, center)
        attachPistonFace(con, 'B', nB, a, center)
        drivers.push({ id: con.id, cone: coneVelocity, plus, minus })
        break
      }
      case 'pr': {
        const pr = prParams(con)
        const a = Math.sqrt(con.Sd / Math.PI)
        const S2 = con.Sd * con.Sd
        const M = (con.Mmd + con.addedMass) / S2
        const R = prSuspensionResistance(pr, air) / S2
        const C = con.Cms * S2
        // 진동판 기계 임피던스 (음향 환산), 분기 방향 B → A
        const branch = c.impedance(nB, nA, (w) => new Complex(R, w * M - 1 / (w * C)), `${con.id}.mech`)
        const pos = mountPose(scene, con).position
        attachPistonFace(con, 'A', nA, a, pos)
        attachPistonFace(con, 'B', nB, a, pos)
        prs.push({ id: con.id, branch, Sd: con.Sd })
        break
      }
      case 'port': {
        // crossSection.count 는 쓰지 않음 (포트 여러 개 = 연결체 여러 개, types.ts)
        const ap = portEquivalentRadius(con.crossSection)
        const Sp = portArea(con.crossSection)
        const kIn = innerEndK(con)
        const sA = con.sideA
        const sB = con.sideB
        const pos = mountPose(scene, con).position
        const tube = (ends: number) => {
          const M = (air.rho * (con.length + ends * kIn * ap)) / Sp
          return (w: number) => new Complex(0, w * M)
        }
        if (sA.kind === 'chamber' && sB.kind === 'chamber') {
          // 챔버 ↔ 챔버: 양 끝 안쪽 보정, 방사 없음
          const branch = c.impedance(chamberNode(sB.chamberId), chamberNode(sA.chamberId), tube(2), `${con.id}.tube`)
          ports.push({ id: con.id, branch, area: Sp })
        } else {
          // 챔버 쪽 끝만 안쪽 보정, 바깥 끝은 방사 임피던스 (저주파 0.8488a 를 자동으로 넣음)
          const outSide: 'A' | 'B' = sA.kind === 'outside' ? 'A' : 'B'
          const inner = outSide === 'A' ? sB : sA
          if (inner.kind !== 'chamber') throw new Error(`${con.id}: 포트 안쪽이 챔버가 아님`)
          const mouth = outSide === 'A' ? nA : nB
          const tubeBr = c.impedance(chamberNode(inner.chamberId), mouth, tube(1), `${con.id}.tube`)
          const branch = c.impedance(mouth, GND, pistonRadiationImpedance(ap, air), `${con.id}:${outSide}.Zrad`)
          radiators.push({
            connectorId: con.id,
            kind: 'port',
            side: outSide,
            branch,
            position: pos,
            baffle: baffleOf(scene, con, outSide),
          })
          // 관 안 체적속도 (B → A 방향 양수)
          ports.push({ id: con.id, branch: tubeBr, area: Sp })
        }
        break
      }
    }
  }

  return { circuit: c, probes: { source, ampNode, radiators, drivers, ports, prs, leakReference } }
}

// ---------------------------------------------------------------------------
// 응답
// ---------------------------------------------------------------------------

/**
 * 장면 주파수 응답.
 * 청취 위치 음압 (원거리 단극 합): p = Σ jωρ·U_i·e^{−jk·d_i} / (Ω·d_i)
 *   halfSpace: Ω = 2π (무한 배플), freeSpace: Ω = 4π.
 *   freeSpace + diffraction: 상자 바깥면 방사체는 직접음 Ω = 2π (장착면 = 국소 배플) + 그 면 가장자리 회절음
 *   (diffraction.ts) → 저주파에서 4π, 고주파에서 2π 로 가는 배플 스텝.
 * 위상은 e^{−jk·d_ref} (d_ref = 가장 가까운 방사체 거리) 를 뺀다 — 방사체끼리의 상대 지연은 남는다.
 */
export function simulateScene(
  scene: SpeakerScene,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  options: SceneOptions = {},
): SceneResponse {
  const space = options.space ?? 'halfSpace'
  const diffraction = options.diffraction ?? false
  if (diffraction && space !== 'freeSpace') throw new Error('diffraction 은 space: freeSpace 에서만')
  const listener = options.listener ?? scene.listening.position

  const { circuit, probes } = buildSceneCircuit(scene, air, options)
  const nf = freqs.length
  const nr = probes.radiators.length

  // 방사체별 기하 (주파수 무관)
  const dist = probes.radiators.map((r) =>
    length([listener[0] - r.position[0], listener[1] - r.position[1], listener[2] - r.position[2]]),
  )
  const dRef = nr > 0 ? Math.min(...dist) : 0
  const edges: (EdgePaths | null)[] = probes.radiators.map((r) =>
    diffraction && r.baffle ? baffleEdgePaths(r.baffle, r.position, listener, options.edges) : null,
  )

  const contrib = probes.radiators.map((r) => ({
    connectorId: r.connectorId,
    kind: r.kind,
    side: r.side,
    re: new Float64Array(nf),
    im: new Float64Array(nf),
    splDb: new Float64Array(nf),
  }))
  const splDb = new Float64Array(nf)
  const splPhase = new Float64Array(nf)
  const impedanceMag = new Float64Array(nf)
  const impedancePhase = new Float64Array(nf)
  const drivers: Record<string, DriverResponse> = {}
  for (const d of probes.drivers)
    drivers[d.id] = {
      terminalVoltage: new Float64Array(nf),
      terminalPhase: new Float64Array(nf),
      excursionPeak: new Float64Array(nf),
    }
  const ports: Record<string, { velocityPeak: Float64Array }> = {}
  for (const p of probes.ports) ports[p.id] = { velocityPeak: new Float64Array(nf) }
  const prs: Record<string, { excursionPeak: Float64Array }> = {}
  for (const p of probes.prs) prs[p.id] = { excursionPeak: new Float64Array(nf) }

  for (let i = 0; i < nf; i++) {
    const w = 2 * Math.PI * freqs[i]
    const k = w / air.c
    const sol = circuit.solve(w)

    const iIn = sol.current(probes.source).neg()
    const z = sol.voltage(probes.ampNode).div(iIn)
    impedanceMag[i] = z.abs()
    impedancePhase[i] = z.arg()

    for (const d of probes.drivers) {
      const v = sol.voltage(d.plus).sub(sol.voltage(d.minus))
      const out = drivers[d.id]
      out.terminalVoltage[i] = v.abs()
      out.terminalPhase[i] = v.arg()
      out.excursionPeak[i] = (Math.SQRT2 * sol.current(d.cone).abs()) / w
    }
    for (const p of probes.ports) ports[p.id].velocityPeak[i] = (Math.SQRT2 * sol.current(p.branch).abs()) / p.area
    for (const p of probes.prs) prs[p.id].excursionPeak[i] = (Math.SQRT2 * sol.current(p.branch).abs()) / (p.Sd * w)

    let pr = 0
    let pi = 0
    for (let j = 0; j < nr; j++) {
      const r = probes.radiators[j]
      const U = sol.current(r.branch)
      // jωρU (Ω 와 거리는 아래 전달 함수 g 에)
      const sr = -w * air.rho * U.im
      const si = w * air.rho * U.re
      let gr: number
      let gi: number
      const e = edges[j]
      if (e) {
        // 직접음 (2π, 그림자면 0) + 가장자리 회절음
        const g = e.transfer(k, dRef)
        gr = g.re
        gi = g.im
      } else {
        const omega = space === 'halfSpace' ? 2 * Math.PI : 4 * Math.PI
        const ph = -k * (dist[j] - dRef)
        gr = Math.cos(ph) / (omega * dist[j])
        gi = Math.sin(ph) / (omega * dist[j])
      }
      const cr = sr * gr - si * gi
      const ci = sr * gi + si * gr
      const cj = contrib[j]
      cj.re[i] = cr
      cj.im[i] = ci
      cj.splDb[i] = 20 * Math.log10(Math.hypot(cr, ci) / P_REF)
      pr += cr
      pi += ci
    }
    splDb[i] = 20 * Math.log10(Math.hypot(pr, pi) / P_REF)
    splPhase[i] = Math.atan2(pi, pr)
  }

  return {
    freqs,
    splDb,
    splPhase,
    referenceDistance: dRef,
    radiators: contrib,
    impedanceMag,
    impedancePhase,
    drivers,
    ports,
    prs,
  }
}
