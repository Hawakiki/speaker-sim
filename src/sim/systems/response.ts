import { P_REF, type Air } from '../air'
import { Complex } from '../complex'
import { GND, type Branch, type Circuit, type ImpedanceFn } from '../mna'

/** 청취 위치로 방사하는 체적속도 분기 (분기 전류 = 바깥으로 나가는 U). */
export interface Radiator {
  readonly branch: Branch
  readonly label: string
}

export interface Probes {
  /** 앰프 전압원 */
  readonly source: Branch
  /** 드라이버 + 단자 노드 (Rg 뒤) */
  readonly terminal: string
  /** 진동판 속도 분기 */
  readonly coneVelocity: Branch
  readonly radiators: readonly Radiator[]
}

export interface DriveConditions {
  /** 앰프 출력 전압 [V RMS] */
  readonly Vg: number
  /** 앰프 출력 임피던스 + 케이블 저항 [Ω] (sourceImpedance 가 없을 때) */
  readonly Rg: number
  /** 주파수 의존 소스 임피던스 (앰프 + 케이블, cable.sourceImpedance 등). 있으면 Rg 대신 사용 */
  readonly sourceImpedance?: ImpedanceFn
  /** 측정 거리 [m] */
  readonly distance: number
}

export const DEFAULT_DRIVE: DriveConditions = { Vg: 2.83, Rg: 0, distance: 1 }

/** 앰프(전압원 Vg) ─ 소스 임피던스 ─ 'spk+' 를 회로에 추가. 반환: 전압원 분기. */
export function addAmplifier(c: Circuit, drive: DriveConditions): Branch {
  const source = c.voltageSource('amp', GND, drive.Vg, 'Vg')
  c.impedance('amp', 'spk+', drive.sourceImpedance ?? drive.Rg, 'Zsource')
  return source
}

export interface FrequencyResponse {
  readonly freqs: Float64Array
  /** 반공간(무한 배플) 축상 SPL [dB re 20 µPa] */
  readonly splDb: Float64Array
  /** 음압 위상 [rad] (전파 지연 제외) */
  readonly splPhase: Float64Array
  /** 드라이버 단자 임피던스 크기 [Ω] */
  readonly impedanceMag: Float64Array
  /** 드라이버 단자 임피던스 위상 [rad] */
  readonly impedancePhase: Float64Array
  /** 진동판 편심 peak [m] */
  readonly excursionPeak: Float64Array
}

/**
 * 주파수마다 회로를 풀어 응답 계산.
 * 음압: 반공간 원거리 축상 p = jωρ·ΣU / (2πr). (회절·지향성은 이후 단계)
 */
export function computeResponse(
  c: Circuit,
  probes: Probes,
  freqs: Float64Array,
  air: Air,
  drive: DriveConditions,
): FrequencyResponse {
  const n = freqs.length
  const splDb = new Float64Array(n)
  const splPhase = new Float64Array(n)
  const impedanceMag = new Float64Array(n)
  const impedancePhase = new Float64Array(n)
  const excursionPeak = new Float64Array(n)

  for (let i = 0; i < n; i++) {
    const w = 2 * Math.PI * freqs[i]
    const sol = c.solve(w)

    const iIn = sol.current(probes.source).neg()
    const z = sol.voltage(probes.terminal).div(iIn)
    impedanceMag[i] = z.abs()
    impedancePhase[i] = z.arg()

    excursionPeak[i] = (Math.SQRT2 * sol.current(probes.coneVelocity).abs()) / w

    let U = new Complex(0, 0)
    for (const r of probes.radiators) U = U.add(sol.current(r.branch))
    const p = U.mul(new Complex(0, (w * air.rho) / (2 * Math.PI * drive.distance)))
    splDb[i] = 20 * Math.log10(p.abs() / P_REF)
    splPhase[i] = p.arg()
  }

  return { freqs, splDb, splPhase, impedanceMag, impedancePhase, excursionPeak }
}
