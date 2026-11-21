import { STANDARD_AIR, type Air } from '../air'
import { filledBoxImpedance, type BoxFill } from '../boxFill'
import { Complex } from '../complex'
import { coneRadius, type Driver } from '../driver'
import { Circuit, GND, type Branch, type ImpedanceFn } from '../mna'
import {
  pistonAirMassAcoustic,
  pistonRadiationImpedance,
  rectPistonEndCorrection,
  rectPistonRadiationImpedance,
} from '../radiation'
import { addDriver } from './driverCircuit'
import { addAmplifier, computeResponse, DEFAULT_DRIVE, type DriveConditions, type FrequencyResponse, type Probes } from './response'

/**
 * 포트 안쪽 끝 보정 계수 (Δ = k·a).
 *   free    : 비플랜지 관 끝 0.6133a (Levine & Schwinger 1948) — 박스 안으로 튀어나온 관
 *   flanged : 플랜지 0.8488a (= 8/(3π), 배플 피스톤 저주파 공기 질량) — 벽에 붙은 구멍
 * 바깥 끝은 배플면이므로 항상 플랜지 (방사 임피던스가 자동으로 넣음).
 * 사각 단면은 portInnerEndCorrection / portOuterEndCorrection 참고 (a 대신 사각 피스톤 해석).
 */
export const PORT_END_CORRECTION = { free: 0.6133, flanged: 8 / (3 * Math.PI) } as const

export type PortInnerEnd = keyof typeof PORT_END_CORRECTION

interface PortCommon {
  /** 같은 포트 개수 (병렬, 상호 결합 무시). 기본 1 */
  readonly count?: number
  /** 안쪽 끝 모양. 기본 'free' (흔한 "한쪽 플랜지" 관례: 바깥 0.85a + 안쪽 0.61a) */
  readonly innerEnd?: PortInnerEnd
}

/** 포트 단면 (길이 제외) [m] */
export type PortCrossSection =
  | (PortCommon & { readonly shape: 'round'; readonly diameter: number })
  | (PortCommon & { readonly shape: 'rect'; readonly width: number; readonly height: number })

/** 포트 형상 [m]. length = 관 물리 길이 (끝단 보정 제외) */
export type PortGeometry = PortCrossSection & { readonly length: number }

export interface VentedBoxDesign {
  readonly driver: Driver
  /** 박스 내부 순용적 [m³] */
  readonly Vb: number
  readonly port: PortGeometry
  /** 누설 손실 Q (fb 기준, Small 정의). 기본 7, Infinity = 누설 없음 */
  readonly QL?: number
  /** 흡음 손실 Q. 기본 Infinity (없음) */
  readonly Qa?: number
  /** 포트 손실 Q. 기본 Infinity (없음) */
  readonly Qp?: number
  /**
   * 포트 벽 점성 경계층 손실 (portWallImpedance) 을 관에 직렬로 넣는다. 기본 false (기존 결과 유지).
   * 켜면 경계층 질량만큼 실제 튜닝이 fb 보다 아주 조금 내려간다 (fb·Q 기준은 무손실 값 그대로).
   */
  readonly wallLoss?: boolean
  /** 흡음재 (없으면 빈 박스). 튜닝 fb 와 Q 기준은 빈 박스 값 그대로 — 충전하면 실제 튜닝이 조금 내려간다 */
  readonly fill?: BoxFill
}

/** 벤트형 응답: 공통 응답 + 포트 공기 속도 */
export interface VentedResponse extends FrequencyResponse {
  /** 포트 안 공기 속도 peak [m/s] = √2·|U_port| / (총 포트 면적) */
  readonly portVelocityPeak: Float64Array
}

/**
 * 포트 면적 등가 반경 [m]. 사각은 √(w·h/π).
 * 끝단 보정·방사에는 쓰지 않는다 (사각은 portEndCorrection / portRadiationImpedance 가 사각 피스톤 해석을 씀).
 */
export function portEquivalentRadius(port: PortCrossSection): number {
  return port.shape === 'round' ? port.diameter / 2 : Math.sqrt((port.width * port.height) / Math.PI)
}

/** 포트 1개 단면적 [m²] */
export function portArea(port: PortCrossSection): number {
  return port.shape === 'round' ? (Math.PI * port.diameter * port.diameter) / 4 : port.width * port.height
}

function portCount(port: PortCrossSection): number {
  const n = port.count ?? 1
  if (!(Number.isInteger(n) && n >= 1)) throw new Error(`port.count 는 1 이상 정수: ${n}`)
  return n
}

/**
 * 바깥(배플면, 플랜지) 끝단 보정 [m] (저주파 극한).
 *   원형: 8a/(3π).  사각: 무한 배플 사각 피스톤 Δ = I(w,h)/(2πwh) (rectPistonEndCorrection, 정확한 저주파 극한)
 */
export function portOuterEndCorrection(port: PortCrossSection): number {
  if (port.shape === 'round') return PORT_END_CORRECTION.flanged * (port.diameter / 2)
  return rectPistonEndCorrection(port.width, port.height)
}

/**
 * 안쪽(챔버 쪽) 끝단 보정 [m] (저주파 극한).
 *   원형: k·a (k = PORT_END_CORRECTION[innerEnd]).
 *   사각 flanged: 사각 피스톤 Δ_rect (바깥과 같은 해석).
 *   사각 free: Δ_rect·(0.6133/0.8488) — 비플랜지 사각관의 닫힌 해가 없어 원형의 비플랜지/플랜지 비를 빌린 근사.
 *     (정사각 근처는 원형과 거의 같고, 납작한 슬롯은 근거가 약하다 — 한계)
 */
export function portInnerEndCorrection(port: PortCrossSection): number {
  const k = PORT_END_CORRECTION[port.innerEnd ?? 'free']
  if (port.shape === 'round') return k * (port.diameter / 2)
  return (k / PORT_END_CORRECTION.flanged) * rectPistonEndCorrection(port.width, port.height)
}

/**
 * 끝단 보정 길이 합 [m] (저주파 극한): 안쪽 + 바깥 플랜지.
 * 원형 (k + 8/(3π))·a — 기존과 비트 단위 동일. 사각은 사각 피스톤 해석 (portInnerEndCorrection 참고).
 */
export function portEndCorrection(port: PortCrossSection): number {
  if (port.shape === 'round') {
    return (PORT_END_CORRECTION[port.innerEnd ?? 'free'] + PORT_END_CORRECTION.flanged) * (port.diameter / 2)
  }
  return portInnerEndCorrection(port) + portOuterEndCorrection(port)
}

/**
 * 포트 1개 바깥 끝 방사 임피던스 [Pa·s/m³] (무한 배플).
 *   원형: pistonRadiationImpedance(a) (기존과 동일).  사각: rectPistonRadiationImpedance (저주파 질량·저항 정확, 중간 대역 근사)
 */
export function portRadiationImpedance(port: PortCrossSection, air: Air): ImpedanceFn {
  if (port.shape === 'round') return pistonRadiationImpedance(port.diameter / 2, air)
  return rectPistonRadiationImpedance(port.width, port.height, air)
}

/** 포트 단면 둘레 [m] */
export function portPerimeter(port: PortCrossSection): number {
  return port.shape === 'round' ? Math.PI * port.diameter : 2 * (port.width + port.height)
}

/** 공기 점성 [Pa·s], Sutherland 식 μ = 1.458e-6·T^1.5/(T + 110.4) (20 °C ≈ 1.81e-5) */
export function airViscosity(air: Air): number {
  const T = air.tempC + 273.15
  return (1.458e-6 * T ** 1.5) / (T + 110.4)
}

/**
 * 포트 1개 벽 점성 경계층 직렬 임피던스 [Pa·s/m³] (넓은 관 근사, Kirchhoff/Crandall).
 *   Z = (1 + j)·L·(P/S²)·√(ωρμ/2)   (P 둘레, S 단면적)
 * 경계층 두께 δ = √(2μ/(ρω)) ≪ 가장 짧은 단면 치수일 때 성립 (20 Hz 에서 δ ≈ 0.5 mm).
 * 같은 면적이면 납작할수록 P 가 커져 손실 ∝ P. 열 경계층 손실 (관 안 압축성 쪽) 과 모서리 효과, 끝단 와류
 * (비선형, 속도 의존) 는 뺐다.
 */
export function portWallImpedance(port: PortGeometry, air: Air): ImpedanceFn {
  const S = portArea(port)
  const coef = (port.length * portPerimeter(port)) / (S * S)
  const mu = airViscosity(air)
  return (omega) => {
    const r = coef * Math.sqrt((omega * air.rho * mu) / 2)
    return new Complex(r, r)
  }
}

/** 포트 전체 음향 질량 [kg/m⁴] (n개 병렬, 저주파): Map = ρ·(L + Δ) / (n·Sp) */
export function portAcousticMass(port: PortGeometry, air: Air): number {
  return (air.rho * (port.length + portEndCorrection(port))) / (portCount(port) * portArea(port))
}

/** 박스 음향 컴플라이언스 [m⁵/N] (단열): Cab = Vb/(ρc²) */
export function boxCompliance(Vb: number, air: Air): number {
  return Vb / (air.rho * air.c * air.c)
}

/** 포트 튜닝 주파수 [Hz]: fb = 1 / (2π·√(Map·Cab)), 끝단 보정 포함 */
export function portTuningFrequency(Vb: number, port: PortGeometry, air: Air = STANDARD_AIR): number {
  return 1 / (2 * Math.PI * Math.sqrt(portAcousticMass(port, air) * boxCompliance(Vb, air)))
}

/**
 * 튜닝 fb 를 주는 포트 물리 길이 [m] (portTuningFrequency 의 역함수).
 *   L = n·Sp / (ρ·ωb²·Cab) − Δ
 * 음수면 그 단면·개수로는 fb 를 만들 수 없음. 첫 항은 단면적(∝a²), 끝단 보정은 반경(∝a)에 비례하므로
 * 가는 포트에서 음수가 된다 → 포트를 굵게, 개수를 늘리거나, fb 를 낮추거나, 박스를 줄여야 함.
 */
export function portLengthForTuning(
  fb: number,
  Vb: number,
  port: PortCrossSection,
  air: Air = STANDARD_AIR,
): number {
  const wb = 2 * Math.PI * fb
  const Map = 1 / (wb * wb * boxCompliance(Vb, air))
  return (Map * portCount(port) * portArea(port)) / air.rho - portEndCorrection(port)
}

/**
 * 박스 공기(컴플라이언스 + 누설·흡음 손실)를 node ↔ GND 에 추가.
 * Small (1973) "Vented-Box Loudspeaker Systems, Part I" 의 Q 정의 (튜닝 ωb 기준):
 *   QL = ωb·Cab·RaL       (누설, Cab 와 병렬 저항)  → RaL = QL / (ωb·Cab)
 *   QA = 1 / (ωb·Cab·RaB)  (흡음, Cab 와 직렬 저항)  → RaB = 1 / (ωb·Cab·QA)
 * Q = ∞ 는 소자를 빼거나 (누설) 저항 0 (흡음) 으로 처리해 특이 행렬을 피한다.
 * airZ 를 주면 (흡음재 boxFill 복소 컴플라이언스) 1/(jωCab) 대신 쓴다. Q→R 변환은 빈 박스 Cab 기준 그대로.
 */
export function addBoxAir(
  c: Circuit,
  node: string,
  Cab: number,
  wb: number,
  QL: number,
  Qa: number,
  prefix: string,
  airZ?: ImpedanceFn,
): void {
  if (!(QL > 0) || !(Qa > 0)) throw new Error(`QL, Qa 는 양수 (Infinity 허용): QL=${QL}, Qa=${Qa}`)
  const RaB = Number.isFinite(Qa) ? 1 / (wb * Cab * Qa) : 0
  const zAir: ImpedanceFn = airZ ?? ((w) => new Complex(0, -1 / (w * Cab)))
  c.impedance(node, GND, (w) => zAir(w).add(RaB), `${prefix}.Cab`)
  if (Number.isFinite(QL)) c.resistor(node, GND, QL / (wb * Cab), `${prefix}.RaL`)
}

/** 같은 회로를 다시 풀어 분기 전류 크기 × 계수(ω) 배열을 만든다 (computeResponse 결과에 덧붙일 값). */
export function branchSeries(
  c: Circuit,
  br: Branch,
  freqs: Float64Array,
  scale: (omega: number) => number,
): Float64Array {
  const out = new Float64Array(freqs.length)
  for (let i = 0; i < freqs.length; i++) {
    const w = 2 * Math.PI * freqs[i]
    out[i] = c.solve(w).current(br).abs() * scale(w)
  }
  return out
}

/**
 * 벤트형(베이스 리플렉스) 회로. 박스 노드 하나에 세 갈래:
 *   드라이버 뒷면 ─ Mab(뒷면 공기 질량) ─ box
 *   box ─ (RaB + Cab) ─ GND,  box ─ RaL ─ GND   (박스 공기 + 손실)
 *   box ─ Rap + ρ(L + Δin)/(nSp) [+ 벽 손실/n] ─ mouth ─ Zrad/n ─ GND   (포트)
 * 포트 바깥 끝은 배플 피스톤 방사 임피던스 → 저주파에서 바깥 끝단 질량 (원형 0.85a, 사각은 사각 피스톤) +
 * 방사 저항이 자동으로 들어감.
 * Mab 는 밀폐형과 같이 배플 피스톤 저주파 공기 질량 → 저주파 총 질량 = T/S 의 Mms.
 * 포트 손실 (Small): QP = 1/(ωb·Cab·Rap) → Rap = 1/(ωb·Cab·QP).
 * 방사체: 진동판 앞면 + 포트 바깥 (같은 위치 가정).
 */
export function buildVented(
  design: VentedBoxDesign,
  air: Air = STANDARD_AIR,
  drive: DriveConditions = DEFAULT_DRIVE,
): { circuit: Circuit; probes: Probes; port: Branch } {
  const d = design.driver
  const { port } = design
  const QL = design.QL ?? 7
  const Qa = design.Qa ?? Infinity
  const Qp = design.Qp ?? Infinity
  if (!(Qp > 0)) throw new Error(`Qp 는 양수 (Infinity 허용): ${Qp}`)

  const c = new Circuit()
  const source = addAmplifier(c, drive)
  const { coneVelocity } = addDriver(c, d, air, { elecPlus: 'spk+', front: 'front', rear: 'rear' }, 'drv')

  const a = coneRadius(d)
  const front = c.impedance('front', GND, pistonRadiationImpedance(a, air), 'Zrad.front')
  c.inductor('rear', 'box', pistonAirMassAcoustic(a, air), 'Mab')

  const Cab = boxCompliance(design.Vb, air)
  const wb = 2 * Math.PI * portTuningFrequency(design.Vb, port, air)
  const airZ = design.fill ? filledBoxImpedance(design.Vb, design.fill, air) : undefined
  addBoxAir(c, 'box', Cab, wb, QL, Qa, 'box', airZ)

  const n = portCount(port)
  const Sp = portArea(port)
  const Mtube = (air.rho * (port.length + portInnerEndCorrection(port))) / (n * Sp)
  const Rap = Number.isFinite(Qp) ? 1 / (wb * Cab * Qp) : 0
  const zWall = design.wallLoss ? portWallImpedance(port, air) : undefined
  c.impedance(
    'box',
    'port.mouth',
    zWall ? (w) => zWall(w).scale(1 / n).add(new Complex(Rap, w * Mtube)) : (w) => new Complex(Rap, w * Mtube),
    'port.tube',
  )
  const zrad = portRadiationImpedance(port, air)
  const portBranch = c.impedance('port.mouth', GND, (w) => zrad(w).scale(1 / n), 'Zrad.port')

  return {
    circuit: c,
    probes: {
      source,
      terminal: 'spk+',
      coneVelocity,
      radiators: [
        { branch: front, label: 'front' },
        { branch: portBranch, label: 'port' },
      ],
    },
    port: portBranch,
  }
}

export function simulateVented(
  design: VentedBoxDesign,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  drive: DriveConditions = DEFAULT_DRIVE,
): VentedResponse {
  const { circuit, probes, port } = buildVented(design, air, drive)
  const base = computeResponse(circuit, probes, freqs, air, drive)
  const Stotal = portCount(design.port) * portArea(design.port)
  const portVelocityPeak = branchSeries(circuit, port, freqs, () => Math.SQRT2 / Stotal)
  return { ...base, portVelocityPeak }
}
