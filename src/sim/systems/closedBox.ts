import { STANDARD_AIR, type Air } from '../air'
import { Complex } from '../complex'
import { coneRadius, type Driver } from '../driver'
import { Circuit, GND } from '../mna'
import { pistonAirMassAcoustic, pistonRadiationImpedance } from '../radiation'
import { addDriver } from './driverCircuit'
import { computeResponse, DEFAULT_DRIVE, type DriveConditions, type FrequencyResponse, type Probes } from './response'

export interface ClosedBoxDesign {
  readonly driver: Driver
  /** 박스 내부 순용적 [m³]. null = 무한 배플 */
  readonly Vb: number | null
  /** 박스 손실 직렬 음향 저항 [Pa·s/m³] (기본 0) */
  readonly Rab?: number
}

/**
 * 밀폐형 / 무한 배플 회로.
 *   앞면: 피스톤 방사 임피던스
 *   뒷면: 밀폐 → Mab(공기 질량) + Rab + Cab(= Vb/ρc², 단열)
 *         무한 배플 → 피스톤 방사 임피던스 (반대편 반공간, 청취 위치엔 안 들림)
 * Mab 는 배플 피스톤 저주파 공기 질량으로 근사 → 저주파에서 총 질량 = T/S 의 Mms.
 */
export function buildClosedBox(
  design: ClosedBoxDesign,
  air: Air = STANDARD_AIR,
  drive: DriveConditions = DEFAULT_DRIVE,
): { circuit: Circuit; probes: Probes } {
  const d = design.driver
  const c = new Circuit()
  const source = c.voltageSource('amp', GND, drive.Vg, 'Vg')
  c.resistor('amp', 'spk+', drive.Rg, 'Rg')
  const { coneVelocity } = addDriver(c, d, air, { elecPlus: 'spk+', front: 'front', rear: 'rear' }, 'drv')

  const a = coneRadius(d)
  const front = c.impedance('front', GND, pistonRadiationImpedance(a, air), 'Zrad.front')

  if (design.Vb === null) {
    c.impedance('rear', GND, pistonRadiationImpedance(a, air), 'Zrad.rear')
  } else {
    const Cab = design.Vb / (air.rho * air.c * air.c)
    const Mab = pistonAirMassAcoustic(a, air)
    const Rab = design.Rab ?? 0
    c.impedance('rear', GND, (w) => new Complex(Rab, w * Mab - 1 / (w * Cab)), 'Zbox')
  }

  return {
    circuit: c,
    probes: { source, terminal: 'spk+', coneVelocity, radiators: [{ branch: front, label: 'front' }] },
  }
}

export function simulateClosedBox(
  design: ClosedBoxDesign,
  freqs: Float64Array,
  air: Air = STANDARD_AIR,
  drive: DriveConditions = DEFAULT_DRIVE,
): FrequencyResponse {
  const { circuit, probes } = buildClosedBox(design, air, drive)
  return computeResponse(circuit, probes, freqs, air, drive)
}
