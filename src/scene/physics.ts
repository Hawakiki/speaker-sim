/**
 * 장면(챔버 그래프) → 물리 회로 → 청취 위치 응답.
 *
 * 회로 구성 (부호·관례는 src/sim/systems/* 와 같음)
 *   전기: Vg ─ Zsource ─ ampNode ─ 크로스오버(R, L+DCR, C+ESR) ─ 드라이버 단자들
 *     액티브 (network.channels): 채널마다 Vg·T(jω) ─ Zsource ─ 채널 노드 (dsp.ts). 이때 ampNode 소스는 없음
 *   드라이버: addDriver. 진동판 앞 노드 = A면 (reversed 면 B면), 뒤 노드 = 반대 면
 *     material (모델·동축 HF 각각): sim/materials.withBreakup → 2질량 분할 진동 (없으면 강체 피스톤, 이전과 비트 단위 동일)
 *     sealedRear: 뒤 노드 ─ (뒤 공기 질량 + 뒤 캐비티 손실) ─ GND (챔버와 분리, sealedRearImpedance)
 *     동축: HF 는 별도 드라이버 회로 (hfTerminals), 뒤는 항상 밀폐, 앞은 LF 앞과 같은 면 (웨이 id = hfWayId)
 *   면이 챔버에 닿으면: 면 노드 ─ Mab(8ρ/(3π²a)) ─ 챔버 노드   (closedBox/vented 관례 → 저주파 총 질량 = Mms)
 *   면이 바깥이면:     면 노드 ─ Zrad(피스톤, 무한 배플) ─ GND   (이 분기 전류 = 바깥으로 나가는 체적속도)
 *   챔버: 노드 ─ 공기(흡음재 복소 컴플라이언스) ─ GND, 노드 ─ 누설 RaL ─ GND
 *   포트: 챔버 ─ ρ(L + Σ안쪽 보정)/Sp ─ 입구 ─ Zrad ─ GND  (양 끝 챔버면 챔버 ─ 관 ─ 챔버, 방사 없음)
 *   PR: passiveRadiator.ts 와 같은 모델 (챔버 쪽 공기 질량 + 기계 임피던스/Sd² + 바깥 방사)
 *   드라이버 앞 혼·압축 드라이버: 앞 노드 ─ [압축 챔버 + 위상 플러그] ─ [혼 (sim/horn 원뿔 조각 ABCD)] ─ 입 ─ 방사
 *     (attachLoadedFront). 혼 통로: B면 챔버 ─ 목 끝단 질량 ─ 혼 ─ 입 ─ 방사 (또는 A면 챔버)
 * 주파수마다 circuit.solve 한 번으로 모든 출력을 읽는다.
 */
import { P_REF, STANDARD_AIR, type Air } from '../sim/air'
import { filledBoxImpedance } from '../sim/boxFill'
import { amplifierOutputResistance, sourceImpedance as cableSourceImpedance } from '../sim/cable'
import { Complex } from '../sim/complex'
import { coneRadius, driverFromTS, type Driver } from '../sim/driver'
import { withBreakup, type DiaphragmMaterialId as SimMaterialId } from '../sim/materials'
import {
  compressionAbcd,
  hornAbcd,
  hornAcousticMass,
  hornMouthArea,
  hornMouthImpedance,
  hornThroatArea,
  openEndMass,
} from '../sim/horn'
import { cascadeAbcd, Circuit, GND, seriesAbcd, type Abcd, type AbcdFn, type Branch, type ImpedanceFn } from '../sim/mna'
import { pistonAirMassAcoustic, pistonAirMassMechanical, pistonRadiationImpedance } from '../sim/radiation'
import { pistonR1X1 } from '../sim/radiation'
import { addDriver } from '../sim/systems/driverCircuit'
import { prSuspensionResistance, type PassiveRadiatorParams } from '../sim/systems/passiveRadiator'
import {
  addBoxAir,
  boxCompliance,
  portArea,
  portEndCorrection,
  portInnerEndCorrection,
  portRadiationImpedance,
  portTubeAbcd,
} from '../sim/systems/vented'
import { baffleEdgePaths, type EdgeDiffractionOptions, type EdgePaths } from './diffraction'
import { aperturePattern, pistonFactors, type Aperture } from './directivity'
import { channelTransfer } from './dsp'
import { add, chamberVolume, length, mountFrame, mountPose, scale, type Frame } from './geometry'
import { frameEdgePaths, grilleTransmission, radiatorGrille, type FramePaths, type RadiatorGrille } from './grille'
import { hornMouthAperture } from './hornAcoustics'
import type {
  Connector,
  DiaphragmMaterialId,
  DiaphragmSpec,
  DriverConnector,
  DriverModel,
  HornConnector,
  PassiveRadiatorConnector,
  PortConnector,
  Side,
  SpeakerScene,
  SurroundSim,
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
  /** 포트 벽 경계층 손실 (vented.portLineConstants, simulateVented 의 wallLoss 와 같음). 기본 false = 무손실 관 */
  readonly portWallLoss?: boolean
  /** 혼·위상 플러그 벽 경계층 손실 (horn.lossyMedium — 포트와 같은 식). 기본 false = 무손실 */
  readonly hornWallLoss?: boolean
}

/** 음장 계산 옵션 (점 하나든 여러 점이든 같음) */
export interface FieldOptions {
  /**
   * halfSpace: Ω = 2π, 모든 방사체가 무한 배플에 있다고 가정 (기본).
   * freeSpace: Ω = 4π 단극. diffraction 과 함께 쓰면 장착면을 유한 배플로 본다.
   */
  readonly space?: RadiationSpace
  /** 배플 가장자리 회절 (freeSpace 전용). 기본 false. 바깥면에 붙지 않은 방사체는 4π 단극 */
  readonly diffraction?: boolean
  /** 회절 이산화 옵션 */
  readonly edges?: EdgeDiffractionOptions
}

export interface SceneOptions extends SceneCircuitOptions, FieldOptions {
  /** 청취 위치 [m] (월드). 기본 scene.listening.position */
  readonly listener?: Vec3
}

/** 바깥으로 방사하는 분기 하나 (연결체의 한 면) */
export interface SceneRadiator {
  readonly connectorId: string
  /** 웨이 id. 없으면 connectorId. 동축 유닛의 HF 는 hfWayId(connectorId) */
  readonly wayId?: string
  readonly kind: Connector['kind']
  /** 바깥에 닿은 면 */
  readonly side: 'A' | 'B'
  /** 분기 전류 = 바깥으로 나가는 체적속도 U [m³/s] */
  readonly branch: Branch
  /** 음원 위치 [m] (드라이버 = 음향 중심, 포트·PR = 장착 위치) */
  readonly position: Vec3
  /** 장착면 좌표계 (상자 바깥면에 붙고 A면이 바깥일 때만, 아니면 null) — 회절 계산용 */
  readonly baffle: Frame | null
  /** 진동판(개구)이 바깥을 보는 단위 법선: 장착 법선, 바깥 면이 B면이면 반대 — 지향성 축 */
  readonly axis: Vec3
  /** 방사 개구 (드라이버·동축 HF·PR = Sd 원, 둥근 포트 = 지름/2, 사각 포트 = 단면 w×h) */
  readonly aperture: Aperture
}

export interface SceneDriverProbe {
  /** 웨이 id (보통 연결체 id, 동축 HF 는 hfWayId(연결체 id)) */
  readonly id: string
  /** 진동판 속도 분기 [m/s] */
  readonly cone: Branch
  readonly plus: string
  readonly minus: string
}

export interface ScenePortProbe {
  readonly id: string
  /**
   * 관 끝 체적속도 분기 (B면 → A면 방향). 바깥 포트는 입구 (방사 쪽) 끝, 챔버↔챔버는 A면 쪽 끝.
   * 관이 전송선이라 두 끝의 체적속도가 다르다 (저주파에선 같음).
   */
  readonly branch: Branch
  /** 양 끝 체적속도 분기 [B면 쪽, A면 쪽] — 포트 속도는 둘 중 큰 값 */
  readonly ends: readonly [Branch, Branch]
  /** 단면적 [m²] */
  readonly area: number
}

export interface ScenePrProbe {
  readonly id: string
  /** PR 진동판 체적속도 분기 (B면 → A면 방향) */
  readonly branch: Branch
  readonly Sd: number
}

/** 액티브 채널 하나의 앰프 */
export interface SceneChannelProbe {
  readonly id: string
  /** 채널 전압원 분기 */
  readonly source: Branch
  /** 채널 출력 노드 (소스 임피던스 뒤) */
  readonly node: string
}

export interface SceneProbes {
  /** 앰프 전압원 분기 (액티브면 첫 채널) */
  readonly source: Branch
  /** 앰프 + 노드 (소스 임피던스 뒤) — 입력 임피던스 기준점 (액티브면 첫 채널 노드) */
  readonly ampNode: string
  /** 액티브 채널 (network.channels 순서). 패시브면 [] */
  readonly channels: readonly SceneChannelProbe[]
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
  /** 웨이 id: 보통 connectorId, 동축 HF 는 `${connectorId}#hf` (hfWayId). 장면 안 (wayId, side) 는 유일 */
  readonly wayId: string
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

/** 액티브 채널 하나의 응답 */
export interface ChannelResponse {
  /**
   * 채널 출력에서 본 부하 임피던스 [Ω] = V(node)/I (모든 채널 동시 구동 상태).
   * 채널끼리 결합이 없으면 (전기 소자 공유 없음, 같은 챔버에 열린 뒷면 공유 없음) 순수 입력 임피던스와 같다.
   */
  readonly impedanceMag: Float64Array
  readonly impedancePhase: Float64Array
  /** 채널 출력 전압 (소스 임피던스 뒤) 크기 [V RMS]·위상 [rad] */
  readonly outputVoltage: Float64Array
  readonly outputPhase: Float64Array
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
  /** 앰프 노드에서 본 입력 임피던스 [Ω] (액티브면 첫 채널 — 채널별 값은 channels) */
  readonly impedanceMag: Float64Array
  readonly impedancePhase: Float64Array
  /** 웨이 id → 드라이버 응답 (보통 연결체 id, 동축 HF 는 hfWayId(연결체 id)) */
  readonly drivers: Readonly<Record<string, DriverResponse>>
  /** 액티브 채널 id → 채널 응답. 패시브면 빈 객체 */
  readonly channels: Readonly<Record<string, ChannelResponse>>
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

/** 동축 유닛 HF 웨이 id 접미사 */
export const HF_WAY_SUFFIX = '#hf'
/** 동축 유닛 HF 웨이 id = 연결체 id + '#hf' (응답 radiators[].wayId, drivers 키) */
export const hfWayId = (connectorId: string): string => `${connectorId}${HF_WAY_SUFFIX}`

const netNode = (n: string): string => (n === 'gnd' ? GND : `net:${n}`)
const chamberNode = (id: string): string => `ch:${id}`

function modelOf(scene: SpeakerScene, c: DriverConnector): DriverModel {
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) throw new Error(`${c.id}: 드라이버 모델 ${c.modelId} 없음`)
  return m
}

// 장면 재질 id 와 sim 재질 표 id 가 같은 집합인지 컴파일 때 확인
type SameIds = [DiaphragmMaterialId] extends [SimMaterialId] ? ([SimMaterialId] extends [DiaphragmMaterialId] ? true : never) : never
const MATERIAL_IDS_MATCH: SameIds = true
void MATERIAL_IDS_MATCH

/** T/S + 진동판 재질 (있으면 브레이크업 2질량, 없으면 강체 피스톤 = 기존 결과 그대로) */
function driverWithMaterial(
  name: string,
  ts: DriverModel['ts'],
  shape: DriverModel['geometry']['diaphragm'],
  spec: DiaphragmSpec | undefined,
  air: Air,
  surround?: SurroundSim,
): Driver {
  const d = driverFromTS({ name, ...ts }, air)
  return spec ? withBreakup(d, { material: spec.material, thickness: spec.thickness, shape }, air, undefined, surround) : d
}

/** 장면 드라이버 → sim Driver (T/S 그대로, material 이 있으면 브레이크업 포함) */
export function sceneDriver(scene: SpeakerScene, c: DriverConnector, air: Air): Driver {
  const m = modelOf(scene, c)
  return driverWithMaterial(`${c.id}(${m.id})`, m.ts, m.geometry.diaphragm, m.material, air, m.surround)
}

/** 동축 유닛 HF → sim Driver (동축이 아니면 null, coaxial.material 이 있으면 브레이크업 포함) */
export function sceneHfDriver(scene: SpeakerScene, c: DriverConnector, air: Air): Driver | null {
  const m = modelOf(scene, c)
  const x = m.coaxial
  return x ? driverWithMaterial(`${c.id}(${m.id} HF)`, x.ts, x.diaphragm, x.material, air) : null
}

/**
 * 자체 밀폐 뒷면의 음향 임피던스 [Pa·s/m³]: Z = jω·Mab + Rab
 *   Mab = 8ρ/(3π²a) — 뒤쪽 공기 질량 (T/S Mms 의 한쪽 공기 부하) → 저주파 총 질량 = Mms 유지
 *   Rab = (ρc/Sd)·R₁(k_s·a) — suspensionResistance 가 뺀 뒷면 방사 저항 (Fs 에서) 을 뒤 캐비티 손실로 되돌림
 *   → 반공간에서 Fs·Qms 가 T/S 그대로. 뒤 캐비티 컴플라이언스는 T/S 의 Cms (Vas) 에 이미 들어 있다.
 */
export function sealedRearImpedance(d: Driver, air: Air): ImpedanceFn {
  const a = coneRadius(d)
  const M = pistonAirMassAcoustic(a, air)
  const ks = 1 / Math.sqrt(d.Mms * d.Cms) / air.c
  const R = ((air.rho * air.c) / d.Sd) * pistonR1X1(ks * a).R1
  return (w) => new Complex(R, w * M)
}

function prParams(c: PassiveRadiatorConnector): PassiveRadiatorParams {
  return { Sd: c.Sd, Mmd: c.Mmd, Cms: c.Cms, Qms: c.Qms, addedMass: c.addedMass }
}

/** 포트 안쪽 끝단 보정 길이 [m] (챔버 쪽 끝 하나, 사각은 사각 피스톤 해석) — vented.portInnerEndCorrection */
function innerEndDelta(c: PortConnector): number {
  return portInnerEndCorrection(c.crossSection)
}

/**
 * 연결체가 챔버에 거는 음향 질량·컴플라이언스 (누설 기준 공진 계산용, 반대쪽은 압력 0 으로 봄).
 *   포트(바깥): Ma = ρ(L + Δin + Δout)/Sp — vented.portAcousticMass 와 같음, Ca = ∞
 *   포트(챔버↔챔버): Ma = ρ(L + 2Δin)/Sp
 *   PR: Ma = Mmp/Sd² (양면 공기 포함), Ca = Cms·Sd²  — prTuningFrequency 와 같은 꼴
 *   드라이버: Ma = Mms/Sd², Ca = Cms·Sd²  — 밀폐형 fc = Fs·√(1 + Vas/Vb) 를 준다
 */
function acousticLoad(scene: SpeakerScene, c: Connector, air: Air): { Ma: number; Ca: number } {
  switch (c.kind) {
    case 'port': {
      const outside = c.sideA.kind === 'outside' || c.sideB.kind === 'outside'
      const ends = outside ? portEndCorrection(c.crossSection) : 2 * innerEndDelta(c)
      return { Ma: (air.rho * (c.length + ends)) / portArea(c.crossSection), Ca: Infinity }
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
    case 'horn':
      // 혼 통로: ρ∫dx/S + 목 끝단 (챔버 쪽, 비플랜지) + 입 끝단 (바깥이면 배플 플랜지, 챔버면 비플랜지) — 포트와 같은 꼴
      return { Ma: hornPassageLowMass(c, air), Ca: Infinity }
  }
}

/** 혼 통로 저주파 음향 질량 [kg/m⁴] (acousticLoad 와 회로 끝단 질량이 같은 식) */
function hornPassageLowMass(c: HornConnector, air: Air): number {
  const outsideMouth = c.sideA.kind === 'outside'
  return (
    hornAcousticMass(c.spec, air) +
    openEndMass(hornThroatArea(c.spec), false, air) +
    openEndMass(hornMouthArea(c.spec), outsideMouth, air)
  )
}

const touches = (s: Side, chamberId: string) => s.kind === 'chamber' && s.chamberId === chamberId

/**
 * 연결체가 챔버와 공기로 이어지는지. sealedRear 드라이버는 진동판 앞면 쪽만 (뒤는 자체 밀폐).
 * 동축 HF 앞면은 LF 앞면과 같은 쪽이라 따로 보지 않는다 (누설 기준 공진에는 LF 만 — HF 부하는 작음).
 */
function opensTo(scene: SpeakerScene, c: Connector, chamberId: string): boolean {
  if (c.kind === 'driver' && modelOf(scene, c).sealedRear) return touches(c.reversed ? c.sideB : c.sideA, chamberId)
  return touches(c.sideA, chamberId) || touches(c.sideB, chamberId)
}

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
  const attached = scene.connectors.filter((c) => opensTo(scene, c, chamberId))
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

/**
 * 드라이버 음향 중심 [m] (월드): 장착 위치에서 자석 쪽(비반전 = 법선 반대)으로 depth.
 * depth 기본 = geometry.acousticCenterDepth (동축 HF 는 coaxial.acousticCenterDepth)
 */
function driverAcousticCenter(
  scene: SpeakerScene,
  c: DriverConnector,
  depth = modelOf(scene, c).geometry.acousticCenterDepth,
): Vec3 {
  const pose = mountPose(scene, c)
  return add(pose.position, scale(pose.normal, c.reversed ? depth : -depth))
}

/**
 * 드라이버 진동판 방사 개구: geometry.ribbon 이 있으면 장착면 u (width)·v (height) 축의 사각형, 없으면 Sd 원 (반경 a).
 * 방사 임피던스는 둘 다 Sd 원 피스톤 (AMT 는 Sd = 주름 면적이라 개구보다 큼 — 저주파 R ∝ ω²ρ/(2πc) 는 면적과 무관)
 */
function driverAperture(scene: SpeakerScene, c: DriverConnector, m: DriverModel, a: number): Aperture {
  const rb = m.geometry.ribbon
  if (!rb) return { kind: 'circle', radius: a }
  const pose = mountPose(scene, c)
  return { kind: 'rect', width: rb.width, height: rb.height, u: pose.u, v: pose.v }
}

/** 바깥면 방사체의 배플 정보 (상자 바깥면 장착 + 바깥으로 나가는 면이 A면일 때) */
function baffleOf(scene: SpeakerScene, c: Connector, side: 'A' | 'B'): Frame | null {
  return c.mount.kind === 'face' && side === 'A' ? mountFrame(scene, c) : null
}

/** 바깥으로 나가는 면의 법선 (A면 = 장착 법선, B면 = 반대) — 지향성 축 */
function axisOf(scene: SpeakerScene, c: Connector, side: 'A' | 'B'): Vec3 {
  const n = mountPose(scene, c).normal
  return side === 'A' ? n : scale(n, -1)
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
  const zs: ImpedanceFn | number = scene.drive.cable
    ? cableSourceImpedance(scene.drive.cable, scene.drive.amplifier, air)
    : amplifierOutputResistance(scene.drive.amplifier.dampingFactor)

  // 앰프 + 소스 임피던스. 액티브면 채널마다 독립 앰프 — 모든 채널이 같은 DF·같은 케이블 사양을 쓴다고 본다
  // (채널별 앰프·케이블 설정은 아직 장면 형식에 없음 → 근사). 이때 ampNode 소스는 만들지 않는다.
  const channelProbes: SceneChannelProbe[] = []
  for (const ch of scene.network.channels ?? []) {
    const node = netNode(ch.node)
    if (node === GND) throw new Error(`${ch.id}: 채널 노드가 gnd`)
    const src = `amp:${ch.id}:src`
    const V = scene.drive.voltage
    const branch = c.voltageSource(src, GND, (w) => channelTransfer(ch, w).scale(V), `Vg:${ch.id}`)
    c.impedance(src, node, zs, `Zsource:${ch.id}`)
    channelProbes.push({ id: ch.id, source: branch, node })
  }
  let source: Branch
  let ampNode: string
  if (channelProbes.length > 0) {
    source = channelProbes[0].source
    ampNode = channelProbes[0].node
  } else {
    ampNode = netNode(scene.network.ampNode)
    if (ampNode === GND) throw new Error('ampNode 가 gnd')
    source = c.voltageSource('amp:src', GND, scene.drive.voltage, 'Vg')
    c.impedance('amp:src', ampNode, zs, 'Zsource')
  }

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
  const attachPistonFace = (
    con: Connector,
    side: 'A' | 'B',
    node: string,
    radius: number,
    position: Vec3,
    wayId = con.id,
    aperture: Aperture = { kind: 'circle', radius },
  ) => {
    const s = side === 'A' ? con.sideA : con.sideB
    if (s.kind === 'chamber') {
      c.inductor(node, chamberNode(s.chamberId), pistonAirMassAcoustic(radius, air), `${wayId}:${side}.Mab`)
    } else {
      const branch = c.impedance(node, GND, pistonRadiationImpedance(radius, air), `${wayId}:${side}.Zrad`)
      radiators.push({
        connectorId: con.id,
        wayId,
        kind: con.kind,
        side,
        branch,
        position,
        baffle: baffleOf(scene, con, side),
        axis: axisOf(scene, con, side),
        aperture,
      })
    }
  }

  /**
   * 혼·압축 드라이버의 진동판 앞면 (A면):
   *   앞 노드 ─[압축 챔버 Cc 분로 + 위상 플러그 관 (compression 이 있으면)]─[혼 2포트 (horn 이 있으면)]─ 입 노드
   *   입 노드 ─ 방사 ─ GND (A면 바깥) 또는 ─ 끝단 질량 ─ 챔버 (A면 챔버)
   * 하나의 Circuit.twoPort (ABCD 곱) 라 미지수는 2개만 늘어난다.
   * 방사체: 입 중심 = 장착점 + 법선 × protrusion (혼 없는 압축 드라이버는 장착점 — 출구가 배플 구멍),
   *   개구 = 입 (혼 빔 포함), 축 = 장착 법선, 회절 = 입이 배플면에 있을 때 (protrusion 0) 만 장착면 가장자리.
   *   돌출 입은 baffle = null → freeSpace 에서 4π 단극 × D, 방사 임피던스는 플랜지 없는 관 끝.
   * 진동판 앞 공기 부하: T/S Mms 는 맨 배플에서 잰 값 그대로 두고 (addDriver 가 피스톤 공기 질량 2개를 뺌),
   *   앞쪽은 이 사슬의 저주파 질량 (위상 플러그·혼 공기 + 입 끝단) 이 대신 들어간다 → Fs 가 맨 배플보다 조금 내려감.
   */
  const attachLoadedFront = (con: DriverConnector, m: DriverModel, node: string) => {
    if (con.reversed) throw new Error(`${con.id}: 뒤집어 단 드라이버에는 혼·압축 드라이버를 쓸 수 없습니다`)
    if (m.coaxial) throw new Error(`${con.id}: 동축 유닛에는 혼을 붙이지 않습니다`)
    const horn = con.horn
    const comp = m.compression
    const wallLoss = options.hornWallLoss ?? false
    const chain: AbcdFn[] = []
    if (comp) chain.push(compressionAbcd(comp, air, { wallLoss }))
    if (horn) chain.push(hornAbcd(horn.spec, air, { wallLoss }))
    const mouth = `${con.id}:A.mouth`
    c.twoPort(node, GND, mouth, GND, (w): Abcd => cascadeAbcd(...chain.map((f) => f(w))), `${con.id}.horn`)
    const exitRadius = comp ? comp.exitDiameter / 2 : coneRadius(sceneDriver(scene, con, air))
    const flush = !horn || horn.protrusion <= 0
    const s = con.sideA
    if (s.kind === 'chamber') {
      const area = horn ? hornMouthArea(horn.spec) : Math.PI * exitRadius * exitRadius
      c.inductor(mouth, chamberNode(s.chamberId), openEndMass(area, flush, air), `${con.id}:A.Mend`)
      return
    }
    const zrad = horn ? hornMouthImpedance(horn.spec, flush, air) : pistonRadiationImpedance(exitRadius, air)
    const branch = c.impedance(mouth, GND, zrad, `${con.id}:A.Zrad`)
    const pose = mountPose(scene, con)
    radiators.push({
      connectorId: con.id,
      wayId: con.id,
      kind: con.kind,
      side: 'A',
      branch,
      position: horn ? add(pose.position, scale(pose.normal, horn.protrusion)) : pose.position,
      baffle: flush ? baffleOf(scene, con, 'A') : null,
      axis: axisOf(scene, con, 'A'),
      aperture: horn ? hornMouthAperture(horn.spec, pose.u, pose.v, air) : { kind: 'circle', radius: exitRadius },
    })
  }

  for (const con of scene.connectors) {
    if (con.sideA.kind === 'outside' && con.sideB.kind === 'outside') throw new Error(`${con.id}: 양면이 모두 바깥`)
    const nA = `${con.id}:A`
    const nB = `${con.id}:B`
    switch (con.kind) {
      case 'driver': {
        const m = modelOf(scene, con)
        const d = sceneDriver(scene, con, air)
        const plus = netNode(con.terminals.plus)
        const minus = netNode(con.terminals.minus)
        // reversed: 진동판 앞이 B면 쪽
        const frontSide: 'A' | 'B' = con.reversed ? 'B' : 'A'
        const front = con.reversed ? nB : nA
        const rear = con.reversed ? nA : nB
        const { coneVelocity } = addDriver(c, d, air, { elecPlus: plus, elecMinus: minus, front, rear }, `drv:${con.id}`)
        const a = coneRadius(d)
        const center = driverAcousticCenter(scene, con)
        const loaded = con.horn !== undefined || m.compression !== undefined
        for (const side of ['A', 'B'] as const) {
          const node = side === 'A' ? nA : nB
          // 자체 밀폐 뒷면: 챔버·바깥 어디에도 잇지 않음 (상자 압력에 안 밀리고, 뒤로 방사하지 않음)
          if (m.sealedRear && side !== frontSide)
            c.impedance(node, GND, sealedRearImpedance(d, air), `${con.id}:${side}.sealed`)
          else if (loaded && side === frontSide) attachLoadedFront(con, m, node)
          else attachPistonFace(con, side, node, a, center, con.id, driverAperture(scene, con, m, a))
        }
        drivers.push({ id: con.id, cone: coneVelocity, plus, minus })

        // 동축 HF: 같은 장착점·같은 축, 별도 보이스코일 (hfTerminals). 뒤는 항상 밀폐, 앞은 LF 앞면과 같은 쪽으로
        // 자기 반경의 피스톤 방사. 범위 밖 (이후 M5·M7): LF 콘이 HF 의 웨이브가이드가 되는 지향성·회절,
        // LF 콘 운동에 의한 HF 도플러 IMD, 두 진동판 사이 상호 방사 임피던스.
        const dh = sceneHfDriver(scene, con, air)
        if (dh && m.coaxial) {
          if (!con.hfTerminals) throw new Error(`${con.id}: 동축 유닛인데 hfTerminals 없음`)
          const way = hfWayId(con.id)
          const hPlus = netNode(con.hfTerminals.plus)
          const hMinus = netNode(con.hfTerminals.minus)
          const hfPorts = { elecPlus: hPlus, elecMinus: hMinus, front: `${way}:F`, rear: `${way}:R` }
          const hf = addDriver(c, dh, air, hfPorts, `drv:${way}`)
          c.impedance(`${way}:R`, GND, sealedRearImpedance(dh, air), `${way}:sealed`)
          const hCenter = driverAcousticCenter(scene, con, m.coaxial.acousticCenterDepth)
          attachPistonFace(con, frontSide, `${way}:F`, coneRadius(dh), hCenter, way)
          drivers.push({ id: way, cone: hf.coneVelocity, plus: hPlus, minus: hMinus })
        }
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
        // 관 = 분포 정수 전송선 2단자쌍 (vented.portTubeAbcd, simulateVented 와 같은 모델). 관 공명 (≈ c/(2·Leff)) 포함.
        // 챔버는 여전히 집중 정수 (압력 균일) — 관 공명이 포트로 새는 크기의 박스 모드·흡음재 위치 의존은 모름.
        const Sp = portArea(con.crossSection)
        const geom = { ...con.crossSection, length: con.length }
        const wallLoss = options.portWallLoss ?? false
        const sA = con.sideA
        const sB = con.sideB
        const pos = mountPose(scene, con).position
        if (sA.kind === 'chamber' && sB.kind === 'chamber') {
          // 챔버 ↔ 챔버: 양 끝 안쪽 보정, 방사 없음. 포트1 = B면 챔버, 포트2 = A면 챔버 (B → A 양수)
          const abcd = portTubeAbcd(geom, air, { wallLoss, innerEnds: 2 })
          const t = c.twoPort(chamberNode(sB.chamberId), GND, chamberNode(sA.chamberId), GND, abcd, `${con.id}.tube`)
          ports.push({ id: con.id, branch: t.port2, ends: [t.port1, t.port2], area: Sp })
        } else {
          // 챔버 쪽 끝만 안쪽 보정, 바깥 끝은 방사 임피던스 (저주파 바깥 끝단 질량을 자동으로 넣음)
          const outSide: 'A' | 'B' = sA.kind === 'outside' ? 'A' : 'B'
          const inner = outSide === 'A' ? sB : sA
          if (inner.kind !== 'chamber') throw new Error(`${con.id}: 포트 안쪽이 챔버가 아님`)
          const mouth = outSide === 'A' ? nA : nB
          const abcd = portTubeAbcd(geom, air, { wallLoss })
          const t = c.twoPort(chamberNode(inner.chamberId), GND, mouth, GND, abcd, `${con.id}.tube`)
          const zrad = portRadiationImpedance(con.crossSection, air)
          const branch = c.impedance(mouth, GND, zrad, `${con.id}:${outSide}.Zrad`)
          const x = con.crossSection
          const pose = mountPose(scene, con)
          radiators.push({
            connectorId: con.id,
            kind: 'port',
            side: outSide,
            branch,
            position: pos,
            baffle: baffleOf(scene, con, outSide),
            axis: axisOf(scene, con, outSide),
            // 사각 단면: 장착면 위 width = u, height = v (types.ts PortConnector.crossSection)
            aperture:
              x.shape === 'round'
                ? { kind: 'circle', radius: x.diameter / 2 }
                : { kind: 'rect', width: x.width, height: x.height, u: pose.u, v: pose.v },
          })
          // 관 끝 체적속도: 포트1 = 챔버 쪽 끝, 포트2 = 입구 (챔버 → 입구 양수)
          const ends: readonly [Branch, Branch] = outSide === 'A' ? [t.port1, t.port2] : [t.port2, t.port1]
          ports.push({ id: con.id, branch: t.port2, ends, area: Sp })
        }
        break
      }
      case 'horn': {
        // 혼 통로: B면 챔버 ─ 목 끝단 질량 (챔버 쪽 비플랜지 0.6133a) ─ 혼 2포트 ─ 입 (A면).
        //   A면 바깥: 입 ─ 배플 피스톤 방사 (매립 입, 저주파 끝단 질량 포함) ─ GND.  A면 챔버: 입 ─ 끝단 질량 ─ 챔버.
        const sB = con.sideB
        if (sB.kind !== 'chamber') throw new Error(`${con.id}: 혼 통로의 목 (B면) 은 챔버여야 합니다`)
        const spec = con.spec
        const Mt = openEndMass(hornThroatArea(spec), false, air)
        const horn = hornAbcd(spec, air, { wallLoss: options.hornWallLoss ?? false })
        const abcd = (w: number): Abcd => cascadeAbcd(seriesAbcd(new Complex(0, w * Mt)), horn(w))
        const t = c.twoPort(chamberNode(sB.chamberId), GND, nA, GND, abcd, `${con.id}.horn`)
        const sA = con.sideA
        if (sA.kind === 'chamber') {
          c.inductor(nA, chamberNode(sA.chamberId), openEndMass(hornMouthArea(spec), false, air), `${con.id}:A.Mend`)
        } else {
          const branch = c.impedance(nA, GND, hornMouthImpedance(spec, true, air), `${con.id}:A.Zrad`)
          const pose = mountPose(scene, con)
          radiators.push({
            connectorId: con.id,
            kind: 'horn',
            side: 'A',
            branch,
            position: pose.position,
            baffle: baffleOf(scene, con, 'A'),
            axis: axisOf(scene, con, 'A'),
            aperture: hornMouthAperture(spec, pose.u, pose.v, air),
          })
        }
        // 공기 속도는 가장 빠른 목 기준 (두 끝 모두 목 분기, 넓이 = 목) — 입 체적속도는 branch (B → A 양수)
        ports.push({ id: con.id, branch: t.port2, ends: [t.port1, t.port1], area: hornThroatArea(spec) })
        break
      }
    }
  }

  return { circuit: c, probes: { source, ampNode, channels: channelProbes, radiators, drivers, ports, prs, leakReference } }
}

// ---------------------------------------------------------------------------
// 응답
// ---------------------------------------------------------------------------

/** 회로 풀이 결과의 방사체 하나 (청취 위치와 무관): 기하 + 체적속도 */
export interface SolvedRadiator {
  readonly connectorId: string
  /** 웨이 id: 보통 connectorId, 동축 HF 는 hfWayId(connectorId) */
  readonly wayId: string
  readonly kind: Connector['kind']
  readonly side: 'A' | 'B'
  /** 음원 위치 [m] (SceneRadiator.position) */
  readonly position: Vec3
  /** 장착면 좌표계 (SceneRadiator.baffle) */
  readonly baffle: Frame | null
  /** 지향성 축 (SceneRadiator.axis) */
  readonly axis: Vec3
  /** 방사 개구 (SceneRadiator.aperture) */
  readonly aperture: Aperture
  /** 이 방사체를 덮는 붙은 그릴 (grille.radiatorGrille). 없으면 키 자체가 없다 */
  readonly grille?: RadiatorGrille
  /** 바깥으로 나가는 체적속도 U [m³/s RMS] 실수/허수 (주파수별) */
  readonly uRe: Float64Array
  readonly uIm: Float64Array
}

/**
 * 회로 풀이 결과 (청취 위치와 무관) — 한 번 풀고 여러 점의 음장을 계산할 때 (지향성, 방 반사).
 * 전기·기계 출력은 SceneResponse 의 같은 이름 필드와 같다.
 */
export interface SceneSolution {
  readonly freqs: Float64Array
  readonly air: Air
  /** 방사체 (buildSceneCircuit probes.radiators 순서) */
  readonly radiators: readonly SolvedRadiator[]
  readonly impedanceMag: Float64Array
  readonly impedancePhase: Float64Array
  readonly drivers: Readonly<Record<string, DriverResponse>>
  readonly channels: Readonly<Record<string, ChannelResponse>>
  readonly ports: Readonly<Record<string, { readonly velocityPeak: Float64Array }>>
  readonly prs: Readonly<Record<string, { readonly excursionPeak: Float64Array }>>
}

/** 한 점의 음장 */
export interface SceneField {
  /** 위상 기준 거리 d_ref [m] — 모든 방사체 기여에서 e^{−jk·d_ref} 를 뺐다 */
  readonly referenceDistance: number
  /** 방사체별 복소 기여 (SceneSolution.radiators 순서). 합 = re/im */
  readonly radiators: readonly RadiatorContribution[]
  /** 합산 음압 [Pa RMS] 실수/허수 */
  readonly re: Float64Array
  readonly im: Float64Array
}

/** 회로를 주파수마다 한 번 풀어 방사체 체적속도와 전기·기계 출력을 모은다 */
export function solveScene(
  scene: SpeakerScene,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  options: SceneCircuitOptions = {},
): SceneSolution {
  const { circuit, probes } = buildSceneCircuit(scene, air, options)
  const nf = freqs.length

  const radiators: SolvedRadiator[] = probes.radiators.map((r) => {
    // 그릴: 붙은 그릴이 있을 때만 키를 넣는다 (없으면 이전과 같은 객체 모양)
    const con = scene.grilles ? scene.connectors.find((c) => c.id === r.connectorId) : undefined
    const grille = con ? radiatorGrille(scene, con, r.side) : undefined
    return {
      connectorId: r.connectorId,
      wayId: r.wayId ?? r.connectorId,
      kind: r.kind,
      side: r.side,
      position: r.position,
      baffle: r.baffle,
      axis: r.axis,
      aperture: r.aperture,
      ...(grille ? { grille } : {}),
      uRe: new Float64Array(nf),
      uIm: new Float64Array(nf),
    }
  })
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
  const channels: Record<string, ChannelResponse> = {}
  for (const ch of probes.channels)
    channels[ch.id] = {
      impedanceMag: new Float64Array(nf),
      impedancePhase: new Float64Array(nf),
      outputVoltage: new Float64Array(nf),
      outputPhase: new Float64Array(nf),
    }

  for (let i = 0; i < nf; i++) {
    const w = 2 * Math.PI * freqs[i]
    const sol = circuit.solve(w)

    const iIn = sol.current(probes.source).neg()
    const z = sol.voltage(probes.ampNode).div(iIn)
    impedanceMag[i] = z.abs()
    impedancePhase[i] = z.arg()
    for (const ch of probes.channels) {
      const v = sol.voltage(ch.node)
      const zc = v.div(sol.current(ch.source).neg())
      const out = channels[ch.id]
      out.impedanceMag[i] = zc.abs()
      out.impedancePhase[i] = zc.arg()
      out.outputVoltage[i] = v.abs()
      out.outputPhase[i] = v.arg()
    }

    for (const d of probes.drivers) {
      const v = sol.voltage(d.plus).sub(sol.voltage(d.minus))
      const out = drivers[d.id]
      out.terminalVoltage[i] = v.abs()
      out.terminalPhase[i] = v.arg()
      out.excursionPeak[i] = (Math.SQRT2 * sol.current(d.cone).abs()) / w
    }
    for (const p of probes.ports) {
      const u = Math.max(sol.current(p.ends[0]).abs(), sol.current(p.ends[1]).abs())
      ports[p.id].velocityPeak[i] = (Math.SQRT2 * u) / p.area
    }
    for (const p of probes.prs) prs[p.id].excursionPeak[i] = (Math.SQRT2 * sol.current(p.branch).abs()) / (p.Sd * w)

    probes.radiators.forEach((r, j) => {
      const U = sol.current(r.branch)
      radiators[j].uRe[i] = U.re
      radiators[j].uIm[i] = U.im
    })
  }

  return { freqs, air, radiators, impedanceMag, impedancePhase, drivers, channels, ports, prs }
}

/**
 * 한 점의 음압 (원거리 피스톤 합): p = Σ jωρ·U_i·D_i(θ_i)·e^{−jk·d_i} / (Ω·d_i)
 *   D_i: 피스톤 지향성 (directivity.ts, 축 = radiator.axis, 개구 = radiator.aperture, 축상 1).
 *   halfSpace: Ω = 2π (무한 배플). 장착면 뒤쪽 점은 θ = 90° 로 고정 (directivity.BackHalf 'baffle' 근거).
 *   freeSpace: Ω = 4π, D(θ) 는 앞뒤 대칭 (배플 없는 피스톤 근사).
 *   freeSpace + diffraction: 상자 바깥면 방사체는 직접음 Ω = 2π × D(θ) (장착면 = 국소 배플) + 그 면 가장자리 회절음
 *   (diffraction.ts, 입사 세기 × D(θ_edge)) → 저주파에서 4π, 고주파에서 2π 로 가는 배플 스텝.
 *   바깥면에 붙지 않은 방사체 (baffle null) 는 4π 단극 × D(θ).
 *   그릴 (radiator.grille, grille.ts): [위 합 + 프레임 안쪽 윤곽 회절] × 막·틈 투과 T(θ), θ = 축과 이 점 방향 사이 각.
 *   그릴이 없으면 이 단계는 통째로 건너뛴다 (이전과 비트 단위 같음).
 * 위상은 e^{−jk·d_ref} 를 뺀다 (dRef 를 안 주면 이 점에서 가장 가까운 방사체 거리) — 방사체끼리의 상대 지연은 남는다.
 * 여러 점을 같은 시간 기준으로 비교하려면 (방 반사 = 거울상 점) 같은 dRef 를 넘긴다.
 */
export function sceneField(sol: SceneSolution, point: Vec3, options: FieldOptions = {}, dRef?: number): SceneField {
  const space = options.space ?? 'halfSpace'
  const diffraction = options.diffraction ?? false
  if (diffraction && space !== 'freeSpace') throw new Error('diffraction 은 space: freeSpace 에서만')
  const { freqs, air } = sol
  const nf = freqs.length
  const nr = sol.radiators.length

  // 방사체별 기하 (주파수 무관)
  const dist = sol.radiators.map((r) =>
    length([point[0] - r.position[0], point[1] - r.position[1], point[2] - r.position[2]]),
  )
  const ref = dRef ?? (nr > 0 ? Math.min(...dist) : 0)
  const edges: (EdgePaths | null)[] = sol.radiators.map((r) =>
    diffraction && r.baffle ? baffleEdgePaths(r.baffle, r.position, point, options.edges, r) : null,
  )
  // 직접음 지향성 기하 인자 (회절 경로가 있으면 transfer 가 직접 처리)
  const back = space === 'halfSpace' ? 'baffle' : 'sphere'
  const factors = sol.radiators.map((r) =>
    pistonFactors(r, [point[0] - r.position[0], point[1] - r.position[1], point[2] - r.position[2]], back),
  )
  // 그릴 (grille.ts): 방향 cosθ 와 프레임 회절 경로 (주파수 무관)
  const grilleCos = sol.radiators.map((r, j) => {
    if (!r.grille) return 1
    const d = dist[j]
    if (!(d > 0)) return 1
    return ((point[0] - r.position[0]) * r.axis[0] + (point[1] - r.position[1]) * r.axis[1] + (point[2] - r.position[2]) * r.axis[2]) / d
  })
  const frames: (FramePaths | null)[] = sol.radiators.map((r) =>
    r.grille?.frame ? frameEdgePaths(r.grille.frame, r.position, point, r, options.edges) : null,
  )

  const contrib = sol.radiators.map((r) => ({
    connectorId: r.connectorId,
    wayId: r.wayId,
    kind: r.kind,
    side: r.side,
    re: new Float64Array(nf),
    im: new Float64Array(nf),
    splDb: new Float64Array(nf),
  }))
  const re = new Float64Array(nf)
  const im = new Float64Array(nf)

  for (let i = 0; i < nf; i++) {
    const w = 2 * Math.PI * freqs[i]
    const k = w / air.c
    let pr = 0
    let pi = 0
    for (let j = 0; j < nr; j++) {
      const r = sol.radiators[j]
      // jωρU (Ω 와 거리는 아래 전달 함수 g 에)
      const sr = -w * air.rho * r.uIm[i]
      const si = w * air.rho * r.uRe[i]
      let gr: number
      let gi: number
      const e = edges[j]
      if (e) {
        // 직접음 (2π, 그림자면 0) + 가장자리 회절음
        const g = e.transfer(k, ref)
        gr = g.re
        gi = g.im
      } else {
        const omega = space === 'halfSpace' ? 2 * Math.PI : 4 * Math.PI
        const ph = -k * (dist[j] - ref)
        const f = factors[j]
        const D = aperturePattern(r.aperture, f[0], f[1], k)
        gr = (D * Math.cos(ph)) / (omega * dist[j])
        gi = (D * Math.sin(ph)) / (omega * dist[j])
      }
      const gl = r.grille
      if (gl) {
        // 프레임 회절 (입사 세기는 직접음과 같은 입체각) 을 더하고 전체에 막 투과 T(θ) 를 곱한다
        const fp = frames[j]
        if (fp) {
          const omega = e || space === 'halfSpace' ? 2 * Math.PI : 4 * Math.PI
          const g = fp.transfer(k, ref, omega)
          gr += g.re
          gi += g.im
        }
        const T = grilleTransmission(gl.layer, freqs[i], grilleCos[j], gl.standoff, air, gl.reflectors)
        const tr = T.re * gr - T.im * gi
        gi = T.re * gi + T.im * gr
        gr = tr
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
    re[i] = pr
    im[i] = pi
  }
  return { referenceDistance: ref, radiators: contrib, re, im }
}

/**
 * 지향성을 끈 풀이: 모든 개구를 반지름 0 인 원으로 (D ≡ 1 정확히 → 점음원, 지향성 도입 전과 비트 단위 같음).
 * 축상 점음원 해석해 (simulateVented 등) 와 회로만 비교할 때 쓴다.
 */
export function withPointSources(sol: SceneSolution): SceneSolution {
  return { ...sol, radiators: sol.radiators.map((r) => ({ ...r, aperture: { kind: 'circle' as const, radius: 0 } })) }
}

/** 음장 → SPL [dB re 20 µPa] */
export function fieldSpl(field: Pick<SceneField, 're' | 'im'>): Float64Array {
  return field.re.map((re, i) => 20 * Math.log10(Math.hypot(re, field.im[i]) / P_REF))
}

/**
 * 장면 주파수 응답 = solveScene + 청취 위치 sceneField (식은 sceneField 참고).
 * 위상은 e^{−jk·d_ref} (d_ref = 가장 가까운 방사체 거리) 를 뺀다 — 방사체끼리의 상대 지연은 남는다.
 */
export function simulateScene(
  scene: SpeakerScene,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  options: SceneOptions = {},
): SceneResponse {
  if ((options.diffraction ?? false) && (options.space ?? 'halfSpace') !== 'freeSpace')
    throw new Error('diffraction 은 space: freeSpace 에서만')
  const sol = solveScene(scene, freqs, air, options)
  const field = sceneField(sol, options.listener ?? scene.listening.position, options)
  const nf = freqs.length
  const splDb = new Float64Array(nf)
  const splPhase = new Float64Array(nf)
  for (let i = 0; i < nf; i++) {
    splDb[i] = 20 * Math.log10(Math.hypot(field.re[i], field.im[i]) / P_REF)
    splPhase[i] = Math.atan2(field.im[i], field.re[i])
  }
  return {
    freqs,
    splDb,
    splPhase,
    referenceDistance: field.referenceDistance,
    radiators: field.radiators,
    impedanceMag: sol.impedanceMag,
    impedancePhase: sol.impedancePhase,
    drivers: sol.drivers,
    channels: sol.channels,
    ports: sol.ports,
    prs: sol.prs,
  }
}
