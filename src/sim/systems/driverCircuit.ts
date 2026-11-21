import type { Air } from '../air'
import { Complex } from '../complex'
import { movingMassWithoutAir, suspensionResistance, type Driver } from '../driver'
import { GND, type Branch, type Circuit } from '../mna'

export interface DriverPorts {
  /** 전기 + 단자 노드 */
  readonly elecPlus: string
  /** 전기 − 단자 노드 (기본 GND). 극성 반전 배선은 + / − 노드를 바꿔 넣는다 */
  readonly elecMinus?: string
  /** 음향: 진동판 앞면 노드 */
  readonly front: string
  /** 음향: 진동판 뒷면 노드 */
  readonly rear: string
}

/**
 * 드라이버 1개를 회로에 추가.
 *
 *   전기: + ─ Re ─ Le ─ (L2‖R2) ─┐ 자이레이터(Bl)
 *   기계: ┌ Mmd ─ Rms ─ Cms ─┐ 트랜스포머(Sd)
 *   음향: front ─[ ]─ rear  (외부에서 방사/박스 부하 연결)
 *
 * 반환: 진동판 속도 u [m/s] 분기 (앞으로 + 방향).
 */
export function addDriver(
  c: Circuit,
  d: Driver,
  air: Air,
  ports: DriverPorts,
  prefix: string,
): { coneVelocity: Branch } {
  const n = (s: string) => `${prefix}.${s}`

  c.resistor(ports.elecPlus, n('e1'), d.Re, n('Re'))
  c.inductor(n('e1'), n('e2'), d.Le, n('Le'))
  let coilEnd = n('e2')
  if (d.L2 > 0 && d.R2 > 0) {
    const { L2, R2 } = d
    c.impedance(
      n('e2'),
      n('e3'),
      (w) => {
        const zl = new Complex(0, w * L2)
        return zl.mul(R2).div(zl.add(R2))
      },
      n('LR2'),
    )
    coilEnd = n('e3')
  }
  c.gyrator(coilEnd, ports.elecMinus ?? GND, n('m0'), GND, d.Bl, n('motor'))

  const mass = c.inductor(n('m0'), n('m1'), movingMassWithoutAir(d, air), n('Mmd'))
  c.resistor(n('m1'), n('m2'), suspensionResistance(d, air), n('Rms'))
  c.capacitor(n('m2'), n('m3'), d.Cms, n('Cms'))
  c.transformer(n('m3'), GND, ports.front, ports.rear, d.Sd, n('Sd'))

  return { coneVelocity: mass }
}
