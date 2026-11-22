import type { Air } from '../air'
import { Complex, ZERO } from '../complex'
import { movingMassWithoutAir, suspensionResistance, type Driver } from '../driver'
import { driverRingChain, solveRingChain, surroundAttachment } from '../materials'
import { GND, type Branch, type Circuit, type Solution } from '../mna'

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
 * d.breakup 이 있으면 진동판이 동심 링 사다리 (분할 진동, 링 0 = 코일 링, 링 1..N−1 = breakup.rings):
 *   링 i 힘 평형:  F_i − F_{i+1} = jω·m_i·u_i + S_i·Δp (+ 서라운드 Z_s·u_{N−1}),  F_i = Zk_i·(u_{i−1} − u_i)
 *   Zk_i = k_i(1 + jη_i)/(jω), Δp = p_앞 − p_뒤, 방사 체적속도 U = Σ S_i·u_i (방사 임피던스는 전체 피스톤 기준 —
 *   링별 위상·위치 차에 따른 상호 방사 변화는 무시하는 근사).
 *   행렬로 Z·u = F₀·e₀ − Δp·S. 링 사다리를 회로에 링마다 소자로 넣으면 미지수가 링당 5 개 늘어 (밀집 LU ∝ n³)
 *   스윕이 몇 배 느려지므로, 정확한 2포트로 줄여 넣는다 (슈어 보수, 주파수마다 O(N) 삼중대각 풀이):
 *     y = Z⁻¹e₀, w = Z⁻¹S,  a = y₀, b = Sᵀy/Sd (= w₀/Sd, 대칭), c = Sᵀw/Sd²
 *     포트 1 (힘 F₀, 코일 속도 u₀) · 포트 2 (힘 Sd·Δp, 등가 속도 U/Sd → 트랜스포머 Sd 로 음향):
 *       u₀ = a·F₀ − b·(Sd·Δp),   U/Sd = b·F₀ − c·(Sd·Δp)
 *     → π 회로: 직렬 1/b (포트 1 ─ 포트 2), 병렬 1/(a − b) (포트 1 ─ GND), 1/(c − b) (포트 2 ─ GND).
 *     저주파 (강체) 에서 a ≈ b ≈ c ≈ 1/(jωM) 라 병렬 가지는 사실상 열림 (T 회로와 달리 상쇄로 발산하지 않음).
 *   기계: ┌ Rms·(1 − s) ─ Cms/(1 − s) ─[π]─ T(Sd) ┐,  서라운드 몫 s = outerSuspensionShare 는 Z_s = s·Rms + s/(jωCms)
 *   로 마지막 링 (Z 안). 저주파에서 링이 같이 움직이면 합 = Rms, 1/Cms (강체와 같음).
 *   coneVelocity = u₀ (코일 속도 → 편심), ringVelocities(sol, ω) = [u₀ … u_{N−1}] (풀이 뒤 복원).
 *   breakup.surround (서라운드 마디) 가 있으면 붙음 마디에 슈어 보수 요소 (materials.surroundAttachment) 를 더하고
 *   a·b·c 에 마디 몫을 넣는다 (c 에 S_n²/D 추가). ringVelocities 끝에 서라운드 마디 속도를 덧붙인다. 없으면 예전과 같은 계산.
 */
export function addDriver(
  c: Circuit,
  d: Driver,
  air: Air,
  ports: DriverPorts,
  prefix: string,
): { coneVelocity: Branch; ringVelocities?: (sol: Solution, omega: number) => Complex[] } {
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

  const chain = driverRingChain(d, air)!
  for (const r of bu.rings)
    if (!(r.m > 0 && r.S >= 0 && r.k > 0 && r.eta >= 0)) throw new Error(`${d.name}: 브레이크업 링 값이 물리적이지 않음`)
  if (!(chain.m[0] > 0)) throw new Error(`${d.name}: 브레이크업 링 질량 합이 Mmd 이상`)
  if (!(chain.S[0] >= 0 && chain.S[0] < d.Sd)) throw new Error(`${d.name}: 브레이크업 링 면적 합이 Sd 밖`)
  const share = bu.outerSuspensionShare ?? 0
  if (!(share >= 0 && share < 1)) throw new Error(`${d.name}: outerSuspensionShare 는 0 이상 1 미만`)
  const rms = suspensionResistance(d, air)
  const { Sd, Cms } = d
  const ground = (w: number) => (share > 0 ? new Complex(share * rms, -share / (w * Cms)) : undefined)

  // 주파수마다 한 번만 풀기 (π 의 세 소자가 같은 ω 로 연달아 부름)
  let lastW = NaN
  let a = ZERO
  let b = ZERO
  let cc = ZERO
  const sur = bu.surround
  if (sur && !(sur.m > 0 && sur.S > 0 && sur.k > 0 && sur.eta >= 0)) throw new Error(`${d.name}: 서라운드 마디 값이 물리적이지 않음`)
  const update = (w: number) => {
    if (w === lastW) return
    const at = sur ? surroundAttachment(sur, chain.m.length, w) : undefined
    const { yRe, yIm, wRe, wIm } = solveRingChain(chain, w, ground(w), true, at)
    let syRe = 0
    let syIm = 0
    let swRe = 0
    let swIm = 0
    for (let i = 0; i < chain.S.length; i++) {
      syRe += chain.S[i] * yRe[i]
      syIm += chain.S[i] * yIm[i]
      swRe += chain.S[i] * wRe![i]
      swIm += chain.S[i] * wIm![i]
    }
    if (at) {
      // 서라운드 마디 면적 몫 s (복소) 와 마디 자체의 압력 응답 S_n²/D (체적속도 = S_effᵀu − S_n²/D·Δp)
      const j = at.node
      const sy = at.s.mul(new Complex(yRe[j], yIm[j]))
      const sw = at.s.mul(new Complex(wRe![j], wIm![j])).add(new Complex(sur!.S * sur!.S, 0).div(at.D))
      syRe += sy.re
      syIm += sy.im
      swRe += sw.re
      swIm += sw.im
    }
    a = new Complex(yRe[0], yIm[0])
    b = new Complex(syRe / Sd, syIm / Sd)
    cc = new Complex(swRe / (Sd * Sd), swIm / (Sd * Sd))
    lastW = w
  }
  const inv = (z: Complex) => new Complex(1, 0).div(z)

  const coil = c.resistor(n('m0'), n('m1'), rms * (1 - share), n('Rms'))
  c.capacitor(n('m1'), n('p'), Cms / (1 - share), n('Cms'))
  c.impedance(
    n('p'),
    n('q'),
    (w) => {
      update(w)
      return inv(b)
    },
    n('BUser'),
  )
  c.impedance(
    n('p'),
    GND,
    (w) => {
      update(w)
      return inv(a.sub(b))
    },
    n('BUp'),
  )
  c.impedance(
    n('q'),
    GND,
    (w) => {
      update(w)
      return inv(cc.sub(b))
    },
    n('BUq'),
  )
  c.transformer(n('q'), GND, ports.front, ports.rear, Sd, n('Sd'))

  // u = y·F₀ − w·Δp (F₀ = 포트 1 힘 = V(p), Δp = 앞 − 뒤 압력)
  const ringVelocities = (sol: Solution, w: number): Complex[] => {
    const at = sur ? surroundAttachment(sur, chain.m.length, w) : undefined
    const { yRe, yIm, wRe, wIm } = solveRingChain(chain, w, ground(w), true, at)
    const F = sol.voltage(n('p'))
    const dp = sol.voltage(ports.front).sub(sol.voltage(ports.rear))
    const u = Array.from(yRe, (_, i) => new Complex(yRe[i], yIm[i]).mul(F).sub(new Complex(wRe![i], wIm![i]).mul(dp)))
    // 서라운드 마디 속도 u_n = (Zk·u_j − S_n·Δp)/D (마지막 원소로 덧붙임)
    if (at) u.push(at.Zk.mul(u[at.node]).sub(dp.mul(sur!.S)).div(at.D))
    return u
  }
  return { coneVelocity: coil, ringVelocities }
}
