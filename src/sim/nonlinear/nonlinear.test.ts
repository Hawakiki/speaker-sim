import { describe, expect, it } from 'vitest'
import { dspBlockResponse, dspDenominator } from '../../scene/dsp'
import { dspSections } from '../../scene/timeDomain'
import type { DspBlock } from '../../scene/types'
import { STANDARD_AIR } from '../air'
import { Circuit, GND } from '../mna'
import { besselJ } from '../special'
import {
  ALPHA_CU,
  Curve,
  defaultThermal,
  KLIPPEL_BL_AT_XMAX,
  KLIPPEL_CMS_AT_XMAX,
  resolveNonlinearity,
  wallForce,
  type DriverNonlinearity,
  type NonlinearInput,
  type ThermalParams,
} from './curves'
import { NonlinearEngine, type EngineSpec } from './engine'
import { lowpassFactors } from './iir'
import { TdNetwork, type TdProbe } from './netlist'
import { thermalStep, thermalSteadyState } from './thermal'

// ---------------------------------------------------------------------------
// 시험 장치: 드라이버 하나 (전기 + 기계 + 앞면 음향 저항 부하, 뒤는 압력 0)
// ---------------------------------------------------------------------------

interface RigParams {
  readonly Re: number
  readonly Le: number
  readonly Bl: number
  readonly M: number
  readonly Rms: number
  readonly Cms: number
  readonly Sd: number
  /** 앞면 음향 저항 [Pa·s/m³] */
  readonly Rac: number
  readonly Xmax: number
}

/** 6.5" 우퍼 비슷한 값 (Fs ≈ 1/(2π√(M·Cms)) = 45 Hz) */
const WOOFER: RigParams = { Re: 5.6, Le: 0.45e-3, Bl: 6, M: 0.015, Rms: 1, Cms: 8.3e-4, Sd: 0.0132, Rac: 0, Xmax: 0.005 }

function rig(p: RigParams, nl: NonlinearInput | DriverNonlinearity = {}, opts: { fs?: number; thermal?: boolean; doppler?: number } = {}) {
  const fs = opts.fs ?? 48000
  const net = new TdNetwork()
  net.source('in', GND)
  net.resistor('in', 'e1', p.Re)
  let e = 'e1'
  if (p.Le > 0) {
    net.inductor('e1', 'e2', p.Le)
    e = 'e2'
  }
  const qe = net.nonlinear(e, 'e4')
  net.gyrator('e4', GND, 'm0', GND, p.Bl)
  const qm = net.nonlinear('m0', 'm0q')
  net.inductor('m0q', 'm1', p.M)
  net.resistor('m1', 'm2', p.Rms)
  net.capacitor('m2', 'm3', p.Cms)
  net.transformer('m3', GND, 'f', 'r', p.Sd)
  const front = net.resistor('f', GND, p.Rac)
  net.resistor('r', GND, 0)
  const probes: TdProbe[] = [
    { kind: 'current', branch: qe.branch },
    { kind: 'current', branch: qm.branch },
    { kind: 'voltage', a: 'm2', b: 'm3', scale: p.Cms },
    { kind: 'current', branch: front },
  ]
  const resolved = 'bl' in nl && nl.bl instanceof Curve ? (nl as DriverNonlinearity) : resolveNonlinearity(nl as NonlinearInput, { Xmax: p.Xmax, Sd: p.Sd })
  const spec: EngineSpec = {
    net,
    probes,
    inputs: [{ sections: [], gain: 1 }],
    drivers: [{ id: 'd', qe: qe.slot, qm: qm.slot, pI: 0, pU: 1, pX: 2, Re: p.Re, Bl: p.Bl, Kms: 1 / p.Cms, Le: p.Le, nl: resolved }],
    ports: [],
    springs: [],
    outputs: [{ id: 'U', probe: 3, ...(opts.doppler !== undefined ? { motion: { driver: 0, samplesPerMetre: (opts.doppler * fs) / STANDARD_AIR.c } } : {}) }],
  }
  return new NonlinearEngine(spec, { fs, thermal: opts.thermal ?? false })
}

/** 모든 곡선 상수 1 (선형) */
const LINEAR: NonlinearInput = { bl: [1], kms: [1], le: [1], xmech: 1 }

/** 정수 주기 구간 DFT: 칸 k 의 복소 피크 진폭 */
function dft(x: ArrayLike<number>, start: number, N: number, k: number) {
  let re = 0
  let im = 0
  for (let n = 0; n < N; n++) {
    const ph = (2 * Math.PI * k * n) / N
    re += x[start + n] * Math.cos(ph)
    im -= x[start + n] * Math.sin(ph)
  }
  return { re: (2 * re) / N, im: (2 * im) / N, abs: (2 * Math.hypot(re, im)) / N }
}

function runSine(eng: NonlinearEngine, amp: number, P: number, settle: number, cycles: number) {
  const N = (settle + cycles) * P
  const x = new Float64Array(N).map((_, n) => amp * Math.sin((2 * Math.PI * n) / P))
  const buf = eng.createBuffers(N, 64)
  eng.process(x, buf)
  return { buf, start: settle * P, L: cycles * P }
}

// ---------------------------------------------------------------------------

describe('이산화 (사다리꼴)', () => {
  it('선형 부분 = 아날로그 회로를 워핑 주파수 Ω = 2fs·tan(ωT/2) 에서 푼 값 (mna.ts, 상대 1e-9)', () => {
    const p = { ...WOOFER, Rac: 300 }
    const fs = 8000
    const eng = rig(p, LINEAR, { fs })
    const c = new Circuit()
    c.voltageSource('in', GND, 1)
    c.resistor('in', 'e1', p.Re)
    c.inductor('e1', 'e2', p.Le)
    c.resistor('e2', 'e4', 0)
    c.gyrator('e4', GND, 'm0', GND, p.Bl)
    const u = c.resistor('m0', 'm0q', 0)
    c.inductor('m0q', 'm1', p.M)
    c.resistor('m1', 'm2', p.Rms)
    c.capacitor('m2', 'm3', p.Cms)
    c.transformer('m3', GND, 'f', 'r', p.Sd)
    const U = c.resistor('f', GND, p.Rac)
    c.resistor('r', GND, 0)
    const freqs = [10, 45, 300, 2000, 3900]
    const lin = eng.linearResponse(freqs)
    freqs.forEach((f, i) => {
      const W = 2 * fs * Math.tan((Math.PI * f) / fs)
      const sol = c.solve(W)
      for (const [probe, br] of [[1, u], [3, U]] as const) {
        const ref = sol.current(br)
        const got = { re: lin.probes[probe].re[i], im: lin.probes[probe].im[i] }
        expect(Math.hypot(got.re - ref.re, got.im - ref.im) / ref.abs(), `${f} Hz`).toBeLessThan(1e-9)
      }
    })
  })

  it('process 의 사인 정상 상태 = linearResponse (상대 1e-7)', () => {
    const p = { ...WOOFER, Rac: 300 }
    for (const [f, P] of [[50, 960], [1000, 48]] as const) {
      const eng = rig(p, LINEAR)
      const { buf, start, L } = runSine(eng, 1, P, Math.ceil(1.2 * f), 4)
      const got = dft(buf.outputs[0], start, L, 4)
      const H = eng.linearResponse([f]).outputs[0]
      // 입력 sin → 복소 진폭 −j
      const er = H.im[0]
      const ei = -H.re[0]
      expect(Math.hypot(got.re - er, got.im - ei) / Math.hypot(er, ei), `${f} Hz`).toBeLessThan(1e-7)
    }
  })

  it('상수 곡선은 선형 값을 바꾼 것과 같다: Bl c₀ = 0.5, Kms c₀ = 2, Le c₀ = 1.5 (부호 규약 확인)', () => {
    const p = { ...WOOFER, Rac: 300 }
    const fs = 48000
    const cases: [NonlinearInput, RigParams][] = [
      [{ ...LINEAR, bl: [0.5] }, { ...p, Bl: p.Bl * 0.5 }],
      [{ ...LINEAR, kms: [2] }, { ...p, Cms: p.Cms / 2 }],
    ]
    for (const [nl, eq] of cases) {
      const a = rig(p, nl, { fs })
      const b = rig(eq, LINEAR, { fs })
      // 시간 영역 (뉴턴) 결과
      const ra = runSine(a, 1, 480, 60, 4)
      const rb = runSine(b, 1, 480, 60, 4)
      const ua = dft(ra.buf.outputs[0], ra.start, ra.L, 4)
      const ub = dft(rb.buf.outputs[0], rb.start, rb.L, 4)
      expect(Math.hypot(ua.re - ub.re, ua.im - ub.im) / ub.abs).toBeLessThan(1e-7)
      // 선형화 전달
      const la = a.linearResponse([100]).outputs[0]
      const lb = b.linearResponse([100]).outputs[0]
      expect(Math.hypot(la.re[0] - lb.re[0], la.im[0] - lb.im[0]) / Math.hypot(lb.re[0], lb.im[0])).toBeLessThan(1e-9)
    }
    // Le 는 후진 오일러 미분이라 (사다리꼴 Le 와) 워핑만 다르다: 저주파에서 같고 선형화가 시간 영역과 같다
    const a = rig(p, { ...LINEAR, le: [1.5] }, { fs })
    const b = rig({ ...p, Le: p.Le * 1.5 }, LINEAR, { fs })
    const la = a.linearResponse([200]).outputs[0]
    const lb = b.linearResponse([200]).outputs[0]
    expect(Math.hypot(la.re[0] - lb.re[0], la.im[0] - lb.im[0]) / Math.hypot(lb.re[0], lb.im[0])).toBeLessThan(1e-3)
    const ra = runSine(a, 1, 240, 200, 4)
    const ua = dft(ra.buf.outputs[0], ra.start, ra.L, 4)
    expect(Math.hypot(ua.re - la.im[0], ua.im + la.re[0]) / Math.hypot(la.re[0], la.im[0])).toBeLessThan(1e-7)
  })
})

describe('기본 곡선 (Klippel Xmax 정의)', () => {
  const nl = resolveNonlinearity(undefined, { Xmax: 0.005, Sd: 0.0132 })
  it('Bl(±Xmax) = 0.82·Bl₀, Cms(±Xmax) = 0.75·Cms₀, 기본 xmech = 2·Xmax', () => {
    for (const u of [1, -1]) {
      nl.bl.at(u)
      expect(nl.bl.v).toBeCloseTo(KLIPPEL_BL_AT_XMAX, 12)
      nl.kms.at(u)
      expect(1 / nl.kms.v).toBeCloseTo(KLIPPEL_CMS_AT_XMAX, 12)
    }
    nl.le.at(1)
    expect(nl.le.v).toBeCloseTo(0.7, 12)
    nl.le.at(-1)
    expect(nl.le.v).toBeCloseTo(1.2, 12)
    expect(nl.xmech).toBeCloseTo(0.01, 12)
    // 큰 변위에서도 Bl 양수
    nl.bl.at(5)
    expect(nl.bl.v).toBeGreaterThan(0)
  })

  it('도함수 = 중앙 차분 (다항식·유리식, 상대 1e-6)', () => {
    const curves = [nl.bl, nl.kms, nl.le, new Curve([1, 0.1, -0.2, 0.05, 0.01], 0, 10, 0)]
    for (const c of curves)
      for (const u of [-1.3, -0.4, 0.2, 0.9, 1.7]) {
        const h = 1e-5
        c.at(u + h)
        const vp = c.v
        const dp = c.d1
        c.at(u - h)
        const vm = c.v
        const dm = c.d1
        c.at(u)
        expect(c.d1).toBeCloseTo((vp - vm) / (2 * h), 6)
        expect(c.d2).toBeCloseTo((dp - dm) / (2 * h), 5)
      }
  })

  it('벽 힘은 xmech 에서 0 으로 시작하고 C¹ 연속 (힘·강성 이어짐)', () => {
    const out = new Float64Array(2)
    const xm = 0.01
    const k0 = 1000
    wallForce(xm, xm, k0, out)
    expect(out[0]).toBe(0)
    const ds = 0.05 * xm
    wallForce(xm + ds * (1 - 1e-9), xm, k0, out)
    const [f1, s1] = [out[0], out[1]]
    wallForce(xm + ds * (1 + 1e-9), xm, k0, out)
    expect(out[0]).toBeCloseTo(f1, 6)
    expect(out[1]).toBeCloseTo(s1, 3)
    wallForce(-2 * xm, xm, k0, out)
    expect(out[0]).toBeLessThan(0)
  })
})

describe('비선형 물리', () => {
  it('대칭 Bl(x) → 홀수 고조파만, 비대칭 → 짝수 고조파 (사인 정상 상태)', () => {
    const p = { ...WOOFER, Le: 0, Rac: 0 }
    const harm = (bl: number[]) => {
      const eng = rig(p, { ...LINEAR, bl, xmech: 1 })
      const { buf, start, L } = runSine(eng, 20, 960, 60, 4) // 50 Hz, 20 V 피크
      const h = [1, 2, 3].map((k) => dft(buf.excursion[0], start, L, 4 * k).abs)
      return { h2: h[1] / h[0], h3: h[2] / h[0] }
    }
    const sym = harm([1, 0, -0.18])
    expect(sym.h3).toBeGreaterThan(1e-3)
    expect(sym.h2).toBeLessThan(1e-7 * sym.h3 + 1e-9)
    const asym = harm([1, 0.15, -0.18])
    expect(asym.h2).toBeGreaterThan(1e-3)
  })

  it('Kms 경화 → 진폭이 클수록 공진이 오른다 (자유 감쇠 주기 = Duffing 정확 주기, 0.3 %)', () => {
    // 전기 감쇠를 없애려고 Bl 을 작게, 기계 손실도 작게 (Q ≈ 200 → 감쇠에 의한 주기 변화 1e-5)
    const p: RigParams = { ...WOOFER, Le: 0, Bl: 0.05, Rms: 0.02, Rac: 0 }
    const b = 0.3 // Kms(u) = 1 + 0.3u²
    const eng = rig(p, { ...LINEAR, kms: [1, 0, b], xmech: 1 })
    const fs = 48000
    const f0 = 1 / (2 * Math.PI * Math.sqrt(p.M * p.Cms))
    // 공진 근처 사인으로 흔들고 끈 뒤 자유 진동
    const Nd = Math.round((fs / f0) * 40)
    const N = Nd + Math.round(fs * 0.5)
    const x = new Float64Array(N).map((_, n) => (n < Nd ? 60 * Math.sin((2 * Math.PI * f0 * n) / fs) : 0))
    const buf = eng.createBuffers(N, 64)
    eng.process(x, buf)
    const xs = buf.excursion[0]
    // 상향 영교차 (선형 보간)
    const cross: number[] = []
    for (let n = Nd + 1; n < N; n++) if (xs[n - 1] < 0 && xs[n] >= 0) cross.push(n - 1 + -xs[n - 1] / (xs[n] - xs[n - 1]))
    const k0 = 1 / p.Cms
    const X = p.Xmax
    const exactFreq = (A: number) => {
      // T = 4∫₀^{π/2} A cosθ dθ / √((2/m)(V(A) − V(A sinθ))),  V = ½k₀x² + ¼k₀b x⁴/X²
      const V = (s: number) => 0.5 * k0 * s * s + (0.25 * k0 * b * s ** 4) / (X * X)
      const n = 2000
      let T = 0
      for (let i = 0; i < n; i++) {
        const th = ((i + 0.5) / n) * (Math.PI / 2)
        T += (A * Math.cos(th)) / Math.sqrt((2 / p.M) * (V(A) - V(A * Math.sin(th))))
      }
      return 1 / ((4 * T * (Math.PI / 2)) / n)
    }
    let checked = 0
    let firstRatio = 0
    for (let c = 1; c + 1 < cross.length; c += 4) {
      const a = Math.floor(cross[c])
      const e = Math.ceil(cross[c + 1])
      let A = 0
      for (let n = a; n <= e; n++) A = Math.max(A, Math.abs(xs[n]))
      const fMeas = fs / (cross[c + 1] - cross[c])
      const fExact = exactFreq(A)
      expect(Math.abs(fMeas / fExact - 1), `A = ${(A * 1e3).toFixed(2)} mm`).toBeLessThan(3e-3)
      if (checked === 0) firstRatio = fMeas / f0
      checked++
    }
    expect(checked).toBeGreaterThan(3)
    // 큰 진폭 첫 주기는 작은 신호 Fs 보다 확실히 높음
    expect(firstRatio).toBeGreaterThan(1.02)
  })

  it('열: 코일 온도 = 2차 열 회로 해석해, Re 증가 출력 감소 = −20·log10(1 + α·ΔT)', () => {
    // 빠른 열 시정수 (시험용): τ_v ≈ 0.02 s
    const th: ThermalParams = { rthVc: 4, cthVc: 0.005, rthMag: 2, cthMag: 0.05 }
    // 운동 임피던스가 거의 없는 코일 (Bl 작음) → 코일 ≈ Re(T) 순저항
    const p: RigParams = { ...WOOFER, Le: 0, Bl: 0.02, Rac: 0 }
    const fs = 8000
    const eng = rig(p, { ...LINEAR, thermal: th }, { fs, thermal: true })
    const amp = 10 // 1 kHz 피크 10 V → 차가울 때 P₀ = V²/(2Re)
    const P = 8
    const N = Math.round(fs * 1.5)
    const x = new Float64Array(N).map((_, n) => amp * Math.sin((2 * Math.PI * n) / P))
    const buf = eng.createBuffers(N, 64)
    eng.process(x, buf)
    // 정상 상태 닫힌식: T = R·V²/(2Re₀(1 + αT)) → αT² + T − R·P₀ = 0
    const R = th.rthVc + th.rthMag
    const P0 = (amp * amp) / (2 * p.Re)
    const Tss = (-1 + Math.sqrt(1 + 4 * ALPHA_CU * R * P0)) / (2 * ALPHA_CU)
    const Tend = buf.coilTemp[0][N - 1]
    expect(Math.abs(Tend / Tss - 1)).toBeLessThan(0.005)
    // 출력 (진동판 속도 ∝ 전류 ∝ 1/Re) 비: 같은 입력, 열을 끈 엔진의 같은 구간과 비교 (시작 과도가 같아 상쇄)
    const cold = rig(p, { ...LINEAR, thermal: th }, { fs, thermal: false })
    const bc = cold.createBuffers(N, 64)
    cold.process(x, bc)
    const L = P * 100
    const hot = dft(buf.outputs[0], N - L, L, 100).abs
    const ref = dft(bc.outputs[0], N - L, L, 100).abs
    expect(20 * Math.log10(hot / ref)).toBeCloseTo(-20 * Math.log10(1 + ALPHA_CU * Tend), 2)
  })

  it('열 회로 이산화 = 잘게 쪼갠 오일러 적분 (일정 입력, 상대 1e-4)', () => {
    const th = defaultThermal(60, 0.0132)
    const P = 30
    const T = 0.5
    const st = thermalStep(th, T)
    let a = 0
    let b = 0
    let ra = 0
    let rb = 0
    const sub = 200000
    const dt = T / sub
    for (let k = 0; k < 40; k++) {
      ;[a, b] = [st.f11 * a + st.f12 * b + st.g1 * P, st.f21 * a + st.f22 * b + st.g2 * P]
      for (let s = 0; s < sub / 40; s++) {
        const dA = (P - (ra - rb) / th.rthVc) / th.cthVc
        const dB = ((ra - rb) / th.rthVc - rb / th.rthMag) / th.cthMag
        ra += dA * dt * 40
        rb += dB * dt * 40
      }
    }
    expect(Math.abs(a / ra - 1)).toBeLessThan(1e-4)
    expect(Math.abs(b / rb - 1)).toBeLessThan(1e-3)
    // 정상 상태
    expect(thermalSteadyState(th, 1).coil).toBeCloseTo(150 / 60, 10)
  })

  it('포트 난류 손실: 큰 진폭에서 흐름이 눌림 — 기술 함수 해 (Δp = ½ρk v², 기본파 등가 저항 8c|U|/(3π)) 와 1 %', () => {
    // 음향 압력원 → 포트 질량 M → 난류 q → 방사 저항 R → GND
    const rho = STANDARD_AIR.rho
    const S = Math.PI * 0.025 ** 2
    const Lp = 0.15
    const M = (rho * Lp) / S
    const R = 2000
    const kLoss = 1.5
    const coef = (rho * kLoss) / (2 * S * S)
    const fs = 48000
    const f = 40
    const net = new TdNetwork()
    net.source('p', GND)
    const br = net.resistor('p', 'a', 0)
    net.inductor('a', 'b', M)
    const q = net.nonlinear('b', 'c')
    net.resistor('c', GND, R)
    const eng = new NonlinearEngine(
      { net, probes: [{ kind: 'current', branch: br }], inputs: [{ sections: [], gain: 1 }], drivers: [], springs: [], ports: [{ id: 'p', q: q.slot, pU: 0, coefficient: coef }], outputs: [{ id: 'U', probe: 0 }] },
      { fs },
    )
    const w = 2 * Math.PI * f
    for (const Pamp of [5, 300, 3000]) {
      eng.reset()
      const { buf, start, L } = runSine(eng, Pamp, fs / f, 40, 4)
      const U1 = dft(buf.outputs[0], start, L, 4).abs
      // |P| = U·|R + 8cU/(3π) + jωM| 를 U 에 대해 풂 (이분법)
      let lo = 0
      let hi = Pamp / R
      for (let k = 0; k < 200; k++) {
        const m = 0.5 * (lo + hi)
        if (m * Math.hypot(R + (8 * coef * m) / (3 * Math.PI), w * M) > Pamp) hi = m
        else lo = m
      }
      const Udf = 0.5 * (lo + hi)
      // 허용오차 2 %: 기술 함수는 기본파만 본다 (|sin|·sin 의 3차 성분 = 기본파의 1/5, 질량이 3ω 에서 3 배로 눌러 흐름에는 수 %)
      expect(Math.abs(U1 / Udf - 1), `${Pamp} Pa`).toBeLessThan(0.02)
      // 3000 Pa (v ≈ 50 m/s) 에서 확실히 눌림 (선형 대비)
      if (Pamp === 3000) expect(U1).toBeLessThan(0.8 * (Pamp / Math.hypot(R, w * M)))
    }
  })

  it('도플러: 두 톤 → f₂ ± f₁ 옆띠 = J₁(β)/J₀(β), β = 2π f₂ X₁/c (2 %)', () => {
    // 곡선 선형, 진동판 앞이 청취 방향 (cos = 1). x 는 저역 f₁ 이 지배
    const p: RigParams = { ...WOOFER, Rac: 500 }
    const fs = 48000
    const f1 = 50
    const f2 = 3025 // (60 + ½)·f₁ → 옆띠가 f₁ 고조파와 안 겹침
    const eng = rig(p, LINEAR, { fs, doppler: 1 })
    const df = f1 / 2
    const P = fs / df
    const periods = 4
    const settle = 30
    const N = (settle + periods) * P
    const x = new Float64Array(N).map((_, n) => 30 * Math.sin((2 * Math.PI * f1 * n) / fs) + 1 * Math.sin((2 * Math.PI * f2 * n) / fs))
    const buf = eng.createBuffers(N, 64)
    eng.process(x, buf)
    const start = settle * P
    const L = periods * P
    const bin = (f: number) => Math.round((f / df) * periods)
    const X1 = dft(buf.excursion[0], start, L, bin(f1)).abs
    const beta = (2 * Math.PI * f2 * X1) / STANDARD_AIR.c
    const c = dft(buf.outputs[0], start, L, bin(f2)).abs
    const up = dft(buf.outputs[0], start, L, bin(f2 + f1)).abs
    const dn = dft(buf.outputs[0], start, L, bin(f2 - f1)).abs
    const expected = besselJ(1, beta) / besselJ(0, beta)
    expect(beta).toBeGreaterThan(0.05)
    expect(Math.abs(up / c / expected - 1)).toBeLessThan(0.02)
    expect(Math.abs(dn / c / expected - 1)).toBeLessThan(0.02)
    // 도플러를 끄면 옆띠 없음 (곡선이 선형)
    const off = new NonlinearEngine(eng.spec, { fs, doppler: false, thermal: false })
    const b2 = off.createBuffers(N, 64)
    off.process(x, b2)
    expect(dft(b2.outputs[0], start, L, bin(f2 + f1)).abs / c).toBeLessThan(1e-7)
  })

  it('안정성: 기본 곡선 + 벽, 아주 큰 입력·잡음에서도 NaN 없음, 변위는 벽 근처에서 멈춤', () => {
    const p = { ...WOOFER, Rac: 300 }
    const eng = rig(p, {}, { thermal: true })
    const N = 48000
    let seed = 1
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
    const x = new Float64Array(N).map((_, n) => (n < N / 2 ? 400 * Math.sin((2 * Math.PI * 30 * n) / 48000) : 400 * rnd()))
    const buf = eng.createBuffers(N, 32)
    eng.process(x, buf)
    let xm = 0
    for (let n = 0; n < N; n++) {
      expect(Number.isFinite(buf.outputs[0][n])).toBe(true)
      xm = Math.max(xm, Math.abs(buf.excursion[0][n]))
    }
    const xmech = 2 * p.Xmax
    expect(xm).toBeGreaterThan(xmech)
    expect(xm).toBeLessThan(1.6 * xmech)
    expect(eng.stats.failures).toBe(0)
    // 입력을 끊으면 가라앉음 (에너지가 늘지 않음)
    const z = new Float64Array(N)
    eng.process(z, buf)
    let tail = 0
    for (let n = N - 4800; n < N; n++) tail = Math.max(tail, Math.abs(buf.excursion[0][n]))
    expect(tail).toBeLessThan(1e-6)
  })
})

describe('DSP 구간 (쌍선형 + 사전 워핑)', () => {
  it('lowpassFactors 곱 = dspDenominator', () => {
    const cases = [
      ['butterworth', 1], ['butterworth', 2], ['butterworth', 3], ['butterworth', 5], ['butterworth', 8],
      ['linkwitz-riley', 2], ['linkwitz-riley', 4], ['linkwitz-riley', 8], ['bessel', 2],
    ] as const
    for (const [al, n] of cases) {
      let prod = [1]
      for (const f of lowpassFactors(al, n)) {
        const g = f[2] === 0 ? [f[0], f[1]] : [...f]
        const r = new Array<number>(prod.length + g.length - 1).fill(0)
        prod.forEach((a, i) => g.forEach((b, j) => (r[i + j] += a * b)))
        prod = r
      }
      const ref = dspDenominator(al, n)
      expect(prod.length).toBe(ref.length)
      prod.forEach((v, i) => expect(v).toBeCloseTo(ref[i], 12))
    }
  })

  it('디지털 구간 = 아날로그 원형을 사전 워핑 주파수 Ω = ω₀·tan(ωT/2)/tan(ω₀T/2) 에서 본 값 (상대 1e-9)', () => {
    const fs = 48000
    const blocks: DspBlock[] = [
      { kind: 'highpass', alignment: 'linkwitz-riley', order: 4, freq: 3300 },
      { kind: 'lowpass', alignment: 'butterworth', order: 3, freq: 165 },
      { kind: 'peak', freq: 270, gainDb: -8.5, q: 2.4 },
      { kind: 'lowshelf', freq: 100, gainDb: 6, q: 0.7 },
      { kind: 'highshelf', freq: 7000, gainDb: 8.5, q: 0.7 },
      { kind: 'allpass', freq: 1000, q: 0.5 },
      { kind: 'highpass', alignment: 'bessel', order: 1, freq: 40 },
      { kind: 'linkwitz', freq: 70, q: 1.1, targetFreq: 35, targetQ: 0.707 },
    ]
    for (const b of blocks) {
      const { sections, gain } = dspSections([b], fs)
      const resp = (f: number) => {
        let re = gain
        let im = 0
        for (const s of sections) {
          const t = (2 * Math.PI * f) / fs
          const nr = s.b0 + s.b1 * Math.cos(t) + s.b2 * Math.cos(2 * t)
          const ni = -s.b1 * Math.sin(t) - s.b2 * Math.sin(2 * t)
          const dr = 1 + s.a1 * Math.cos(t) + s.a2 * Math.cos(2 * t)
          const di = -s.a1 * Math.sin(t) - s.a2 * Math.sin(2 * t)
          const hr = (nr * dr + ni * di) / (dr * dr + di * di)
          const hi = (ni * dr - nr * di) / (dr * dr + di * di)
          ;[re, im] = [re * hr - im * hi, re * hi + im * hr]
        }
        return { re, im }
      }
      for (const r of [0.1, 0.5, 1, 2, 4]) {
        const f = b.freq * r
        if (f >= 0.45 * fs) continue
        const got = resp(f)
        const W = (2 * Math.PI * b.freq * Math.tan((Math.PI * f) / fs)) / Math.tan((Math.PI * b.freq) / fs)
        const ref = dspBlockResponse(b, W)
        expect(Math.hypot(got.re - ref.re, got.im - ref.im) / ref.abs(), `${b.kind} ${f}`).toBeLessThan(1e-9)
      }
      // 블록 주파수에서는 아날로그 값 그대로 (사전 워핑)
      const at = resp(b.freq)
      expect(Math.hypot(at.re, at.im)).toBeCloseTo(dspBlockResponse(b, 2 * Math.PI * b.freq).abs(), 9)
    }
  })
})
