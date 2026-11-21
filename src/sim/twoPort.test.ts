import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from './air'
import { Complex } from './complex'
import { cascadeAbcd, Circuit, GND, parallelCopiesAbcd, seriesAbcd, shuntAbcd, uniformLineAbcd, type Abcd } from './mna'
import { airViscosity, AIR_PRANDTL, portLineConstants, portTubeAbcd } from './systems/vented'

/** 1 V 전압원 → (Rg) → 2단자쌍 → 부하 ZL 회로의 입력 임피던스와 부하 전류 */
function drive(abcd: Abcd, zl: Complex, omega = 1, rg = 0): { zin: Complex; iLoad: Complex; v2: Complex } {
  const c = new Circuit()
  const src = c.voltageSource('s', GND, 1)
  c.resistor('s', 'in', rg)
  const t = c.twoPort('in', GND, 'out', GND, abcd)
  const load = c.impedance('out', GND, zl)
  const sol = c.solve(omega)
  const i1 = sol.current(src).neg()
  expect(sol.current(t.port1).sub(i1).abs()).toBeLessThan(1e-12 * i1.abs() + 1e-300)
  expect(sol.current(t.port2).sub(sol.current(load)).abs()).toBeLessThan(1e-12 * sol.current(load).abs() + 1e-300)
  return { zin: sol.voltage('in').div(sol.current(t.port1)), iLoad: sol.current(load), v2: sol.voltage('out') }
}

const close = (a: Complex, b: Complex, rel: number) => expect(a.sub(b).abs()).toBeLessThan(rel * b.abs())

describe('Circuit.twoPort (ABCD)', () => {
  it('길이 0 선 = 단위 행렬 → 투명 (단락 연결과 같은 전류·전압, 1e-12)', () => {
    const m = uniformLineAbcd(new Complex(0.3, 5), new Complex(0.01, 2), 0)
    expect(m).toEqual({ A: new Complex(1), B: new Complex(0), C: new Complex(0), D: new Complex(1) })
    const r = drive(m, new Complex(8, 3), 1, 2)
    close(r.iLoad, new Complex(1).div(new Complex(10, 3)), 1e-12)
    close(r.v2, new Complex(8, 3).div(new Complex(10, 3)), 1e-12)
  })

  it('직렬 Z 만 ([1 Z; 0 1]) = impedance 소자 (1e-12)', () => {
    const z = (w: number) => new Complex(3, w * 0.02)
    for (const w of [1, 100, 1e4]) {
      const ref = new Circuit()
      ref.voltageSource('s', GND, 1)
      const zb = ref.impedance('s', 'out', z(w))
      ref.impedance('out', GND, new Complex(4, -2))
      const iRef = ref.solve(w).current(zb)
      close(drive(seriesAbcd(z(w)), new Complex(4, -2), w).iLoad, iRef, 1e-12)
    }
  })

  it('분로 Y 만 ([1 0; Y 1]) = 노드에서 GND 로 가는 1/Y 소자', () => {
    const y = new Complex(0.2, 0.5)
    const zl = new Complex(4, 1)
    // Zin = ZL ‖ (1/Y)
    close(drive(shuntAbcd(y), zl).zin, zl.mul(y.inv()).div(zl.add(y.inv())), 1e-12)
  })

  it('균일 무손실 선: Z_in = Z0·(Z_L + jZ0·tan kL)/(Z0 + jZ_L·tan kL) (kL = π/2, π 특이점 포함, 1e-9)', () => {
    // 무손실 z = jωL', y = jωC' → Z0 = √(L'/C'), k = ω√(L'C'). tan 식은 kL = π/2 에서 cos 를 곱한 꼴로 비교
    // (Z_in = Z0·(Z_L·cos + jZ0·sin)/(Z0·cos + jZ_L·sin), 같은 식). kL = π 는 Y 파라미터라면 sin kL = 0 특이점.
    const Lp = 2e-3
    const Cp = 5e-6
    const Z0 = Math.sqrt(Lp / Cp)
    const len = 1.3
    const zl = new Complex(7, -12)
    for (const kL of [0.3, 1, Math.PI / 2, Math.PI, 2 * Math.PI + 0.7]) {
      const w = kL / (len * Math.sqrt(Lp * Cp))
      const m = uniformLineAbcd(new Complex(0, w * Lp), new Complex(0, w * Cp), len)
      close(m.A, new Complex(Math.cos(kL)), 1e-9)
      close(m.B, new Complex(0, Z0 * Math.sin(kL)), 1e-9 * Math.max(Math.abs(Math.sin(kL)), 1e-3))
      const cs = Math.cos(kL)
      const sn = Math.sin(kL)
      const ref = new Complex(Z0)
        .mul(zl.scale(cs).add(new Complex(0, Z0 * sn)))
        .div(new Complex(Z0 * cs).add(zl.mul(new Complex(0, sn))))
      close(drive(m, zl, w).zin, ref, 1e-9)
    }
  })

  it('상호성 AD − BC = 1: 손실 선, 질량·선·질량 종속, n개 병렬 (1e-12)', () => {
    const port = { shape: 'rect', width: 0.15, height: 0.012, length: 0.3 } as const
    const ms: Abcd[] = []
    for (const f of [20, 300, 1500, 4000]) {
      const w = 2 * Math.PI * f
      const { z, y } = portLineConstants(port, air, w, true)
      ms.push(uniformLineAbcd(z, y, port.length))
      ms.push(portTubeAbcd(port, air, { wallLoss: true, innerEnds: 2 })(w))
      ms.push(parallelCopiesAbcd(cascadeAbcd(seriesAbcd(new Complex(5, w)), ms[ms.length - 1]), 3))
    }
    for (const m of ms) {
      const det = m.A.mul(m.D).sub(m.B.mul(m.C))
      expect(det.sub(1).abs()).toBeLessThan(1e-12 * (m.A.mul(m.D).abs() + 1))
    }
  })
})

describe('포트 관 전송선 상수', () => {
  it('무손실: Z0 = ρc/S, k = ω/c (z/y, z·y 로 확인)', () => {
    const port = { shape: 'round', diameter: 0.05 } as const
    const S = Math.PI * 0.025 ** 2
    const w = 2 * Math.PI * 500
    const { z, y } = portLineConstants(port, air, w, false)
    expect(Math.sqrt(z.div(y).re) / ((air.rho * air.c) / S)).toBeCloseTo(1, 12)
    expect(z.mul(y).re / -((w / air.c) ** 2)).toBeCloseTo(1, 12)
  })

  it('wallLoss: 원형 관 감쇠 Re γ = (1/(a·c))·√(ων/2)·(1 + (γ−1)/√Pr) (Kirchhoff 넓은 관, ±1%)', () => {
    // 소손실 전개 α ≈ R'/(2Z0) + G'Z0/2. 남는 차이는 (α/k) 차수 (여기 1e-3 수준)
    const a = 0.025
    const port = { shape: 'round', diameter: 2 * a } as const
    const nu = airViscosity(air) / air.rho
    for (const f of [100, 700, 2000]) {
      const w = 2 * Math.PI * f
      const { z, y } = portLineConstants(port, air, w, true)
      const g2 = z.mul(y)
      const g = Complex.polar(Math.sqrt(g2.abs()), g2.arg() / 2)
      const ref = (1 / (a * air.c)) * Math.sqrt((w * nu) / 2) * (1 + (air.gamma - 1) / Math.sqrt(AIR_PRANDTL))
      expect(Math.abs(g.re / ref - 1)).toBeLessThan(0.01)
    }
  })
})
