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
 *
 * d.breakup 이 있으면 기계 부분이 2질량 (분할 진동):
 *   기계: ┌ M1 ─ Rms ─ Cms ─ T(S1) ─ k ─ M2 ─ T(S2) ┐   (k 노드 ─ Zk ─ GND)
 *   M1 = Mmd − m2 (코일 쪽, 속도 u1), M2 = m2 (바깥, 속도 u2). Zk 의 전류 = u1 − u2, 전압 = 결합 힘.
 *   두 트랜스포머가 같은 앞/뒤 음향 노드로 S1·u1 + S2·u2 를 흘린다 (면적 가중 방사).
 *   coneVelocity = u1 (코일 속도 → 편심), outerVelocity = u2.
 */
export function addDriver(
  c: Circuit,
  d: Driver,
  air: Air,
  ports: DriverPorts,
  prefix: string,
): { coneVelocity: Branch; outerVelocity?: Branch } {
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

  const bu = d.breakup
  if (!bu) {
    const mass = c.inductor(n('m0'), n('m1'), movingMassWithoutAir(d, air), n('Mmd'))
    c.resistor(n('m1'), n('m2'), suspensionResistance(d, air), n('Rms'))
    c.capacitor(n('m2'), n('m3'), d.Cms, n('Cms'))
    c.transformer(n('m3'), GND, ports.front, ports.rear, d.Sd, n('Sd'))
    return { coneVelocity: mass }
  }

  const m1 = movingMassWithoutAir(d, air) - bu.m2
  const S1 = d.Sd - bu.S2
  if (!(m1 > 0 && bu.m2 > 0)) throw new Error(`${d.name}: 브레이크업 질량 m2(${bu.m2}) 가 Mmd 보다 큼`)
  if (!(S1 >= 0 && bu.S2 > 0)) throw new Error(`${d.name}: 브레이크업 면적 S2(${bu.S2}) 가 Sd 밖`)
  const { k, eta } = bu
  const mass = c.inductor(n('m0'), n('m1'), m1, n('M1'))
  c.resistor(n('m1'), n('m2'), suspensionResistance(d, air), n('Rms'))
  c.capacitor(n('m2'), n('m3'), d.Cms, n('Cms'))
  c.transformer(n('m3'), n('k'), ports.front, ports.rear, S1, n('S1'))
  // 결합 스프링: Zk = k(1 + jη)/(jω) = ηk/ω − j·k/ω
  c.impedance(n('k'), GND, (w) => new Complex((eta * k) / w, -k / w), n('Kbu'))
  const outer = c.inductor(n('k'), n('o1'), bu.m2, n('M2'))
  c.transformer(n('o1'), GND, ports.front, ports.rear, bu.S2, n('S2'))
  return { coneVelocity: mass, outerVelocity: outer }
}
