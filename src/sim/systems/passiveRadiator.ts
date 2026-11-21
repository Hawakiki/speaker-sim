import { STANDARD_AIR, type Air } from '../air'
import { filledBoxImpedance, type BoxFill } from '../boxFill'
import { Complex } from '../complex'
import { coneRadius, type Driver } from '../driver'
import { Circuit, GND, type Branch } from '../mna'
import { pistonAirMassAcoustic, pistonAirMassMechanical, pistonR1X1, pistonRadiationImpedance } from '../radiation'
import { addDriver } from './driverCircuit'
import { addBoxAir, boxCompliance, branchSeries } from './vented'
import { addAmplifier, computeResponse, DEFAULT_DRIVE, type DriveConditions, type FrequencyResponse, type Probes } from './response'

interface PassiveRadiatorCommon {
  /** 유효 진동판 면적 [m²] */
  readonly Sd: number
  /** 공기 부하를 뺀 진동 질량 [kg] */
  readonly Mmd: number
  /** 서스펜션 컴플라이언스 [m/N] */
  readonly Cms: number
  /** 추가 질량 [kg] (기본 0) */
  readonly addedMass?: number
}

/**
 * 패시브 라디에이터 (SI). 손실은 Rms(서스펜션 기계 저항 [N·s/m]) 또는 Qms 중 하나.
 * 관례는 드라이버와 같음: Qms 는 자유 공진(양면 공기 부하 포함, 무한 배플)에서의 값이고 방사 손실이 섞여 있음.
 * 회로는 공기 부하를 뺀 Mmd + 안쪽 공기 질량 + 바깥 방사 임피던스로 공기 부하를 다시 더한다.
 */
export type PassiveRadiatorParams = PassiveRadiatorCommon &
  ({ readonly Rms: number; readonly Qms?: undefined } | { readonly Qms: number; readonly Rms?: undefined })

export interface PassiveRadiatorDesign {
  readonly driver: Driver
  /** 박스 내부 순용적 [m³] */
  readonly Vb: number
  readonly pr: PassiveRadiatorParams
  /** 같은 PR 개수 (병렬, 상호 결합 무시). 기본 1 */
  readonly count?: number
  /** 누설 손실 Q (fp 기준, Small 정의와 같은 꼴). 기본 7, Infinity = 없음 */
  readonly QL?: number
  /** 흡음 손실 Q. 기본 Infinity */
  readonly Qa?: number
  /** 흡음재 (없으면 빈 박스). 튜닝·Q 기준은 빈 박스 값 */
  readonly fill?: BoxFill
}

/** PR 응답: 공통 응답 + PR 편심 */
export interface PassiveRadiatorResponse extends FrequencyResponse {
  /** PR 진동판 편심 peak [m] (PR 1개) */
  readonly prExcursionPeak: Float64Array
}

/** PR 유효 반경 [m] */
function prRadius(pr: PassiveRadiatorParams): number {
  return Math.sqrt(pr.Sd / Math.PI)
}

/** PR 총 진동 질량 [kg] (양면 공기 부하 포함): Mmp = Mmd + addedMass + 2·(8ρa³/3) */
export function prMovingMass(pr: PassiveRadiatorParams, air: Air = STANDARD_AIR): number {
  return pr.Mmd + (pr.addedMass ?? 0) + 2 * pistonAirMassMechanical(prRadius(pr), air)
}

/** PR 자유 공진(자체 공진) 주파수 [Hz]: fs,pr = 1 / (2π·√(Mmp·Cms)). 박스 안에서 SPL 노치가 생기는 곳 */
export function prFreeResonance(pr: PassiveRadiatorParams, air: Air = STANDARD_AIR): number {
  return 1 / (2 * Math.PI * Math.sqrt(prMovingMass(pr, air) * pr.Cms))
}

/** PR 서스펜션 컴플라이언스의 등가 공기 부피 [m³]: Vap = ρc²·Sd²·Cms */
export function prEquivalentVolume(pr: PassiveRadiatorParams, air: Air = STANDARD_AIR): number {
  return air.rho * air.c * air.c * pr.Sd * pr.Sd * pr.Cms
}

/**
 * PR 시스템 튜닝 주파수 [Hz] (박스 노드에서 본 병렬 공진 = 임피던스 최소점).
 * 유도 (무손실, n개 병렬): 음향 Map = Mmp/(n·Sd²), Cap = n·Sd²·Cms.
 *   박스 노드 어드미턴스 Y = jωCab + 1/(jωMap + 1/(jωCap)) = 0
 *   → ω²·Cab·Map = 1 + Cab/Cap → ωp² = (1 + Cap/Cab) / (Map·Cap)
 *   → fp = fs,pr · √(1 + n·Vap/Vb)
 */
export function prTuningFrequency(
  Vb: number,
  pr: PassiveRadiatorParams,
  count = 1,
  air: Air = STANDARD_AIR,
): number {
  return prFreeResonance(pr, air) * Math.sqrt(1 + (count * prEquivalentVolume(pr, air)) / Vb)
}

/**
 * 회로용 서스펜션 저항 [N·s/m]. Rms 가 주어지면 그대로.
 * Qms 면 Rms = ωs·Mmp/Qms 에서 자유 공진의 양면 방사 저항을 뺀다 (driver.suspensionResistance 와 같은 관례).
 */
export function prSuspensionResistance(pr: PassiveRadiatorParams, air: Air = STANDARD_AIR): number {
  if (pr.Rms !== undefined) return pr.Rms
  const ws = 2 * Math.PI * prFreeResonance(pr, air)
  const ka = (ws / air.c) * prRadius(pr)
  const rrad = air.rho * air.c * pr.Sd * pistonR1X1(ka).R1
  return Math.max(0, (ws * prMovingMass(pr, air)) / pr.Qms - 2 * rrad)
}

/**
 * 패시브 라디에이터 회로.
 *   드라이버 뒷면 ─ Mab ─ box,  box ─ 박스 공기(Cab + 손실) ─ GND
 *   box ─ [Ma,in + (Rms + jω(Mmd+Madd) + 1/(jωCms))/Sd²] / n ─ pr.out ─ Zrad(a_pr)/n ─ GND
 * Ma,in = 안쪽 공기 질량 (배플 피스톤 저주파 극한 8ρ/(3π²a)), 바깥은 방사 임피던스 → 저주파 총 질량 = Mmp.
 * 방사체: 진동판 앞면 + PR 바깥 (같은 위치 가정).
 */
export function buildPassiveRadiator(
  design: PassiveRadiatorDesign,
  air: Air = STANDARD_AIR,
  drive: DriveConditions = DEFAULT_DRIVE,
): { circuit: Circuit; probes: Probes; pr: Branch } {
  const d = design.driver
  const { pr } = design
  const n = design.count ?? 1
  if (!(Number.isInteger(n) && n >= 1)) throw new Error(`PR count 는 1 이상 정수: ${n}`)
  if (!(pr.Sd > 0 && pr.Mmd > 0 && pr.Cms > 0)) throw new Error('PR Sd, Mmd, Cms 는 양수')

  const c = new Circuit()
  const source = addAmplifier(c, drive)
  const { coneVelocity } = addDriver(c, d, air, { elecPlus: 'spk+', front: 'front', rear: 'rear' }, 'drv')

  const a = coneRadius(d)
  const front = c.impedance('front', GND, pistonRadiationImpedance(a, air), 'Zrad.front')
  c.inductor('rear', 'box', pistonAirMassAcoustic(a, air), 'Mab')

  const Cab = boxCompliance(design.Vb, air)
  const wp = 2 * Math.PI * prTuningFrequency(design.Vb, pr, n, air)
  const airZ = design.fill ? filledBoxImpedance(design.Vb, design.fill, air) : undefined
  addBoxAir(c, 'box', Cab, wp, design.QL ?? 7, design.Qa ?? Infinity, 'box', airZ)

  const ap = prRadius(pr)
  const S2 = pr.Sd * pr.Sd
  const M = (pr.Mmd + (pr.addedMass ?? 0)) / S2 + pistonAirMassAcoustic(ap, air)
  const R = prSuspensionResistance(pr, air) / S2
  const C = pr.Cms * S2
  c.impedance('box', 'pr.out', (w) => new Complex(R / n, (w * M - 1 / (w * C)) / n), 'pr.mech')
  const zrad = pistonRadiationImpedance(ap, air)
  const prBranch = c.impedance('pr.out', GND, (w) => zrad(w).scale(1 / n), 'Zrad.pr')

  return {
    circuit: c,
    probes: {
      source,
      terminal: 'spk+',
      coneVelocity,
      radiators: [
        { branch: front, label: 'front' },
        { branch: prBranch, label: 'pr' },
      ],
    },
    pr: prBranch,
  }
}

export function simulatePassiveRadiator(
  design: PassiveRadiatorDesign,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  drive: DriveConditions = DEFAULT_DRIVE,
): PassiveRadiatorResponse {
  const { circuit, probes, pr } = buildPassiveRadiator(design, air, drive)
  const base = computeResponse(circuit, probes, freqs, air, drive)
  // 총 체적속도 / (n·Sd) = PR 1개 속도, 편심 = √2·u/ω
  const nSd = (design.count ?? 1) * design.pr.Sd
  const prExcursionPeak = branchSeries(circuit, pr, freqs, (w) => Math.SQRT2 / (nSd * w))
  return { ...base, prExcursionPeak }
}
