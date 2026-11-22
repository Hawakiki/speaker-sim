import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from './air'
import { Complex } from './complex'
import {
  compressionAbcd,
  conicalSegmentAbcd,
  DEFAULT_HORN_SEGMENTS,
  hornAbcd,
  hornAcousticMass,
  hornArea,
  hornCutoffFrequency,
  hornEndArea,
  hornMouthImpedance,
  hornSectionSize,
  hornSegments,
  hornThroatArea,
  hornVolume,
  losslessMedium,
  lossyMedium,
  unflangedPipeRadiationImpedance,
  type HornShape,
} from './horn'
import { cascadeAbcd, seriesAbcd, uniformLineAbcd, type Abcd } from './mna'
import { pistonRadiationImpedance } from './radiation'
import { portInnerEndCorrection, portLineConstants, portTubeAbcd, type PortGeometry } from './systems/vented'

const rc = air.rho * air.c
const J = new Complex(0, 1)

/** 부하 ZL 을 단 2단자쌍의 입력 임피던스 Z_in = (A·ZL + B)/(C·ZL + D) */
const zin = (m: Abcd, zl: Complex) => m.A.mul(zl).add(m.B).div(m.C.mul(zl).add(m.D))
const relErr = (a: Complex, b: Complex) => a.sub(b).abs() / b.abs()

/** 무한 지수 혼 (S = S0·e^{mx}) 이 넓이 S 자리에서 보이는 임피던스: (ρc/S)(√(1 − (fc/f)²) + j·fc/f), 차단 아래는 순허수 */
function infiniteExpZ(S: number, m: number, w: number): Complex {
  const k = w / air.c
  const a = m / (2 * k)
  if (a < 1) return new Complex(Math.sqrt(1 - a * a), a).scale(rc / S)
  return new Complex(0, a - Math.sqrt(a * a - 1)).scale(rc / S)
}

/** 무한 원뿔 혼 (꼭짓점 거리 x) 의 임피던스: (ρc/S)·jkx/(1 + jkx) */
function infiniteConeZ(S: number, x: number, w: number): Complex {
  const jkx = new Complex(0, (w / air.c) * x)
  return jkx.div(jkx.add(1)).scale(rc / S)
}

/** 2×2 복소 행렬 곱·역 (해석 ABCD 를 두 끝 상태 행렬 M(0)·M(L)⁻¹ 로 — 구현과 독립) */
type M2 = readonly [Complex, Complex, Complex, Complex]
const mul2 = (a: M2, b: M2): M2 => [
  a[0].mul(b[0]).add(a[1].mul(b[2])),
  a[0].mul(b[1]).add(a[1].mul(b[3])),
  a[2].mul(b[0]).add(a[3].mul(b[2])),
  a[2].mul(b[1]).add(a[3].mul(b[3])),
]
const inv2 = (a: M2): M2 => {
  const d = a[0].mul(a[3]).sub(a[1].mul(a[2]))
  return [a[3].div(d), a[1].neg().div(d), a[2].neg().div(d), a[0].div(d)]
}
const ccos = (z: Complex) => new Complex(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im))
const csin = (z: Complex) => new Complex(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im))

/**
 * 유한 지수 혼 해석 ABCD (Webster 정확해): p = e^{−mx/2}(C1·cos bx + C2·sin bx), b = √(k² − m²/4) (차단 아래는 허수),
 * U = −S/(jωρ)·dp/dx. 상태 행렬 M(x): (C1, C2) → (p, U), ABCD = M(0)·M(L)⁻¹.
 */
function exactExponentialAbcd(S0: number, m: number, L: number, w: number): Abcd {
  const k = w / air.c
  const b2 = k * k - (m * m) / 4
  const b = b2 >= 0 ? new Complex(Math.sqrt(b2), 0) : new Complex(0, Math.sqrt(-b2))
  const state = (x: number): M2 => {
    const e = Math.exp((-m * x) / 2)
    const c = ccos(b.scale(x))
    const s = csin(b.scale(x))
    const S = S0 * Math.exp(m * x)
    // dp/dx = e·[−(m/2)(C1 c + C2 s) + b(−C1 s + C2 c)]
    const g = new Complex(0, 1 / (w * air.rho)).scale(S) // −S/(jωρ) = jS/(ωρ)
    const d1 = c.scale(-m / 2).sub(b.mul(s)).scale(e)
    const d2 = s.scale(-m / 2).add(b.mul(c)).scale(e)
    return [c.scale(e), s.scale(e), g.mul(d1), g.mul(d2)]
  }
  const t = mul2(state(0), inv2(state(L)))
  return { A: t[0], B: t[1], C: t[2], D: t[3] }
}

/** 원뿔 조각 해석 ABCD (구면파 일반해, 상태 행렬로 — conicalSegmentAbcd 닫힌식과 독립) */
function exactConeAbcd(x1: number, l: number, S1: number, w: number): Abcd {
  const k = w / air.c
  const Om = S1 / (x1 * x1)
  const state = (r: number): M2 => {
    const ph = k * (r - x1)
    const c = new Complex(Math.cos(ph))
    const s = new Complex(Math.sin(ph))
    const g = new Complex(0, (Om * r * r) / (w * air.rho)) // −S/(jωρ)
    // p = (C1 c + C2 s)/r, dp/dx = k(−C1 s + C2 c)/r − (C1 c + C2 s)/r²
    const d1 = s.scale(-k / r).sub(c.scale(1 / (r * r)))
    const d2 = c.scale(k / r).sub(s.scale(1 / (r * r)))
    return [c.scale(1 / r), s.scale(1 / r), g.mul(d1), g.mul(d2)]
  }
  const t = mul2(state(x1), inv2(state(x1 + l)))
  return { A: t[0], B: t[1], C: t[2], D: t[3] }
}

const expHorn: HornShape = { profile: 'exponential', throatDiameter: 0.0254, mouthWidth: 0.3, mouthHeight: 0.3, length: 0.4 }

describe('원뿔 조각 ABCD', () => {
  it('닫힌식 = 구면파 상태 행렬 해석해 (넓어짐·좁아짐, 1e-9)', () => {
    for (const [S1, S2, l] of [
      [5e-4, 2e-3, 0.05],
      [2e-3, 5e-4, 0.05],
      [1e-3, 0.08, 0.3],
    ] as const) {
      const r1 = Math.sqrt(S1)
      const r2 = Math.sqrt(S2)
      const x1 = (l * r1) / (r2 - r1)
      for (const f of [5, 300, 4000, 19000]) {
        const w = 2 * Math.PI * f
        const a = conicalSegmentAbcd(S1, S2, l, losslessMedium(air, w))
        const b = exactConeAbcd(x1, l, S1, w)
        for (const key of ['A', 'B', 'C', 'D'] as const) {
          const scale = Math.max(b[key].abs(), 1e-12 * (key === 'B' ? rc / S1 : key === 'C' ? S1 / rc : 1))
          expect(a[key].sub(b[key]).abs() / scale, `${key} ${f} Hz`).toBeLessThan(1e-9)
        }
        // 상호성 AD − BC = 1
        expect(a.A.mul(a.D).sub(a.B.mul(a.C)).sub(1).abs()).toBeLessThan(1e-9)
      }
    }
  })

  it('곧은 관 극한 = portTubeAbcd (안쪽 끝단 질량을 뺀 관) — 무손실·벽 손실 모두 (1e-12 / 넓이 1e-6 차 원뿔 2e-5)', () => {
    const port: PortGeometry = { shape: 'round', diameter: 0.05, length: 0.2 }
    const S = (Math.PI * 0.05 * 0.05) / 4
    const Min = (air.rho * portInnerEndCorrection(port)) / S
    for (const wallLoss of [false, true]) {
      const tube = portTubeAbcd(port, air, { wallLoss })
      for (const f of [20, 400, 3000]) {
        const w = 2 * Math.PI * f
        const ref = cascadeAbcd(seriesAbcd(new Complex(0, -w * Min)), tube(w))
        const med = wallLoss ? lossyMedium(port, air, w) : losslessMedium(air, w)
        const same = conicalSegmentAbcd(S, S, 0.2, med)
        // 아주 조금 넓어지는 원뿔 → 원뿔 식 경로 (x1 ≈ 4e5 m). 차이는 넓이 차 1e-6 만큼
        const cone = conicalSegmentAbcd(S, S * (1 + 1e-6), 0.2, med)
        for (const key of ['A', 'B', 'C', 'D'] as const) {
          expect(relErr(same[key], ref[key]), `${key} ${f} 곧은`).toBeLessThan(1e-12)
          expect(relErr(cone[key], ref[key]), `${key} ${f} 원뿔`).toBeLessThan(2e-5)
        }
      }
    }
  })

  it('벽 손실 매질: 무손실 극한·감쇠 부호 (Im k < 0, Re ρc > 0)', () => {
    const cs = { shape: 'round', diameter: 0.03 } as const
    const w = 2 * Math.PI * 1000
    const m = lossyMedium(cs, air, w)
    expect(m.k.im).toBeLessThan(0)
    expect(m.k.re).toBeGreaterThan(w / air.c)
    expect(Math.abs(m.rhoC.re / rc - 1)).toBeLessThan(0.02)
    const { z, y } = portLineConstants(cs, air, w, false)
    expect(z.im).toBeGreaterThan(0)
    expect(y.im).toBeGreaterThan(0)
  })
})

describe('혼 형상', () => {
  it('목·입 넓이, 단조 증가, 모든 형상', () => {
    for (const profile of ['conical', 'exponential', 'hyperbolic', 'tractrix', 'oblateSpheroidal', 'constantDirectivity'] as const) {
      for (const [W, H] of [
        [0.3, 0.3],
        [0.32, 0.18],
      ]) {
        const h: HornShape = { profile, throatDiameter: 0.0254, mouthWidth: W, mouthHeight: H, length: 0.2 }
        const St = (Math.PI * 0.0254 ** 2) / 4
        const Sm = W === H ? (Math.PI * W * W) / 4 : W * H
        expect(Math.abs(hornThroatArea(h) / St - 1), profile).toBeLessThan(1e-12)
        expect(Math.abs(hornEndArea(h) / Sm - 1), profile).toBeLessThan(1e-9)
        let prev = 0
        for (let i = 0; i <= 200; i++) {
          const S = hornArea(h, (0.2 * i) / 200)
          expect(S, `${profile} ${i}`).toBeGreaterThanOrEqual(prev * (1 - 1e-12))
          prev = S
        }
      }
    }
  })

  it('지수 혼 넓이 = S_t·e^{mx} (사각 입도 넓이는 정확히 지수), 부피 = S_t(e^{mL} − 1)/m', () => {
    const h: HornShape = { ...expHorn, mouthWidth: 0.32, mouthHeight: 0.18 }
    const St = hornThroatArea(h)
    const m = Math.log((0.32 * 0.18) / St) / 0.4
    for (const x of [0, 0.1, 0.25, 0.4]) expect(Math.abs(hornArea(h, x) / (St * Math.exp(m * x)) - 1)).toBeLessThan(1e-12)
    // Simpson 64 칸: 지수 함수 오차 ≈ (mL)⁴/(180·64⁴) 수준 → 1e-6
    expect(Math.abs(hornVolume(h) / ((St * (Math.exp(m * 0.4) - 1)) / m) - 1)).toBeLessThan(1e-6)
    // ∫ρ/S dx = ρ(1 − e^{−mL})/(m·S_t)
    expect(Math.abs(hornAcousticMass(h, air) / ((air.rho * (1 - Math.exp(-m * 0.4))) / (m * St)) - 1)).toBeLessThan(1e-6)
    expect(Math.abs(hornCutoffFrequency(h, air) / ((air.c * m) / (4 * Math.PI)) - 1)).toBeLessThan(1e-12)
  })

  it('화면용 단면 크기 hornSectionSize: 목 = 지름, 입 = 가로·세로, 둥근 혼은 넓이와 일치', () => {
    for (const profile of ['exponential', 'tractrix', 'spherical', 'constantDirectivity'] as const) {
      const rect: HornShape = { profile, throatDiameter: 0.0254, mouthWidth: 0.32, mouthHeight: 0.18, length: 0.2 }
      const [w0, h0] = hornSectionSize(rect, 0)
      const [w1, h1] = hornSectionSize(rect, 0.2)
      expect([w0, h0].map((x) => +x.toFixed(12))).toEqual([0.0254, 0.0254])
      expect([w1, h1].map((x) => +x.toFixed(12))).toEqual([0.32, 0.18])
    }
    const round: HornShape = { ...expHorn }
    for (const x of [0, 0.1, 0.3]) {
      const [w, h] = hornSectionSize(round, x)
      expect(w).toBe(h)
      expect(Math.abs((Math.PI * w * w) / 4 / hornArea(round, x) - 1)).toBeLessThan(1e-12)
    }
    // 구간: 계단 뒤 크기
    const sec: HornShape = {
      ...expHorn,
      sections: [
        { profile: 'straight', length: 0.1, endWidth: 0.0254, endHeight: 0.0254 },
        { profile: 'conical', length: 0.3, endWidth: 0.3, endHeight: 0.2, startWidth: 0.05, startHeight: 0.04 },
      ],
    }
    expect(hornSectionSize(sec, 0.1).map((x) => +x.toFixed(12))).toEqual([0.05, 0.04])
  })

  it('쌍곡 T = 1 은 지수와 같음', () => {
    const a: HornShape = { ...expHorn, profile: 'hyperbolic', hyperbolicT: 1 }
    for (const x of [0.05, 0.2, 0.35]) expect(Math.abs(hornArea(a, x) / hornArea(expHorn, x) - 1)).toBeLessThan(1e-12)
  })
})

/** 유한 지수 혼 (조각 근사) 을 무한 지수 혼 입 임피던스로 끝맺으면 목은 무한 혼과 같아야 한다 */
function terminatedExpError(segments: number, f: number): number {
  const St = hornThroatArea(expHorn)
  const Se = hornEndArea(expHorn)
  const m = Math.log(Se / St) / expHorn.length
  const w = 2 * Math.PI * f
  const z = zin(hornAbcd(expHorn, air, { segments })(w), infiniteExpZ(Se, m, w))
  return relErr(z, infiniteExpZ(St, m, w))
}

describe('Webster 혼 해석해', () => {
  it('무한 원뿔 혼 목 Z = (ρc/S_t)·jkx₀/(1 + jkx₀) — 원뿔 조각은 정확 (1e-10)', () => {
    const h: HornShape = { profile: 'conical', throatDiameter: 0.0254, mouthWidth: 0.3, mouthHeight: 0.3, length: 0.4 }
    expect(hornSegments(h).length).toBe(1)
    const rt = 0.0127
    const x0 = (0.4 * rt) / (0.15 - rt)
    for (const f of [30, 200, 1000, 8000]) {
      const w = 2 * Math.PI * f
      const z = zin(hornAbcd(h, air)(w), infiniteConeZ(hornEndArea(h), x0 + 0.4, w))
      expect(relErr(z, infiniteConeZ(hornThroatArea(h), x0, w)), `${f}`).toBeLessThan(1e-10)
    }
  })

  it('무한 지수 혼 목 Z = (ρc/S_t)(√(1 − (fc/f)²) + j·fc/f) — 기본 조각 수 오차 < 1 % (차단 0.9–20배)', () => {
    const m = Math.log(hornEndArea(expHorn) / hornThroatArea(expHorn)) / expHorn.length
    const fc = (air.c * m) / (4 * Math.PI)
    for (const r of [0.9, 1.05, 1.5, 3, 20]) expect(terminatedExpError(DEFAULT_HORN_SEGMENTS, r * fc), `${r}·fc`).toBeLessThan(0.01)
  })

  it('수렴: 조각 수 2배마다 오차 ≈ 1/4 (2차 수렴) → 기본 조각 수 근거', () => {
    const m = Math.log(hornEndArea(expHorn) / hornThroatArea(expHorn)) / expHorn.length
    const fc = (air.c * m) / (4 * Math.PI)
    for (const r of [1.2, 4]) {
      const e = [12, 24, 48, 96].map((n) => terminatedExpError(n, r * fc))
      for (let i = 1; i < e.length; i++) expect(e[i] / e[i - 1], `${r} ${i}`).toBeLessThan(0.3)
    }
  })

  it('유한 지수 혼 ABCD = Webster 정확해 (차단 아래·위, 기본 조각 수 0.5 %)', () => {
    const St = hornThroatArea(expHorn)
    const m = Math.log(hornEndArea(expHorn) / St) / expHorn.length
    const zl = pistonRadiationImpedance(0.15, air)
    for (const f of [50, 200, 500, 1500, 6000]) {
      const w = 2 * Math.PI * f
      const a = hornAbcd(expHorn, air)(w)
      const b = exactExponentialAbcd(St, m, expHorn.length, w)
      expect(relErr(zin(a, zl(w)), zin(b, zl(w))), `${f} Hz`).toBeLessThan(0.005)
    }
  })

  it('무손실 에너지 보존: 목 입력 파워 = 입 방사 파워 (모든 형상, 1e-9)', () => {
    for (const profile of ['conical', 'exponential', 'hyperbolic', 'tractrix', 'oblateSpheroidal', 'constantDirectivity', 'spherical'] as const) {
      const h: HornShape = { profile, throatDiameter: 0.0254, mouthWidth: 0.32, mouthHeight: 0.18, length: 0.18 }
      const abcd = hornAbcd(h, air)
      const zl = hornMouthImpedance(h, true, air)
      for (const f of [100, 900, 5000, 16000]) {
        const w = 2 * Math.PI * f
        const t = abcd(w)
        // 입 전류 I2 = 1 → V2 = ZL, 목 V1 = A·V2 + B, I1 = C·V2 + D
        const V2 = zl(w)
        const V1 = t.A.mul(V2).add(t.B)
        const I1 = t.C.mul(V2).add(t.D)
        const pIn = V1.mul(I1.conj()).re
        const pOut = V2.re
        expect(Math.abs(pIn / pOut - 1), `${profile} ${f}`).toBeLessThan(1e-9)
      }
    }
  })

  it('벽 손실을 켜면 목 입력 파워 > 입 방사 파워 (손실은 양수, 차단 위에서는 몇 % 수준)', () => {
    const abcd = hornAbcd(expHorn, air, { wallLoss: true })
    const zl = hornMouthImpedance(expHorn, true, air)
    for (const f of [100, 1000, 10000]) {
      const w = 2 * Math.PI * f
      const t = abcd(w)
      const V2 = zl(w)
      const pIn = t.A.mul(V2).add(t.B).mul(t.C.mul(V2).add(t.D).conj()).re
      expect(pIn).toBeGreaterThan(V2.re)
      // 차단 (≈ 340 Hz) 아래는 저장 에너지가 커서 손실 비율이 크다. 위에서는 경계층 손실 ≪ 방사
      if (f > 500) expect(pIn).toBeLessThan(V2.re * 1.1)
    }
  })
})

describe('구간 이어 붙이기 (sections)', () => {
  it('곧은 관 + 원뿔 구간 = 해석 ABCD 의 곱 (1e-10)', () => {
    const h: HornShape = {
      profile: 'conical',
      throatDiameter: 0.03,
      mouthWidth: 0.2,
      mouthHeight: 0.2,
      length: 0.35,
      sections: [
        { profile: 'straight', length: 0.1, endWidth: 0.03, endHeight: 0.03 },
        { profile: 'conical', length: 0.25, endWidth: 0.2, endHeight: 0.2 },
      ],
    }
    const S1 = (Math.PI * 0.03 ** 2) / 4
    const S2 = (Math.PI * 0.2 ** 2) / 4
    const x1 = (0.25 * 0.015) / (0.1 - 0.015)
    for (const f of [40, 700, 5000]) {
      const w = 2 * Math.PI * f
      const k = w / air.c
      const tube = uniformLineAbcd(new Complex(0, (w * air.rho) / S1), new Complex(0, (w * S1) / (air.rho * air.c ** 2)), 0.1)
      const ref = cascadeAbcd(tube, exactConeAbcd(x1, 0.25, S1, w))
      const got = hornAbcd(h, air)(w)
      void k
      for (const key of ['A', 'B', 'C', 'D'] as const) expect(relErr(got[key], ref[key]), `${key} ${f}`).toBeLessThan(1e-10)
      void S2
    }
  })

  it('지수 구간 하나 = profile exponential (같은 조각 수에서 비트 단위에 가깝게, 1e-12)', () => {
    const sec: HornShape = {
      ...expHorn,
      sections: [{ profile: 'exponential', length: 0.4, endWidth: 0.3, endHeight: 0.3 }],
    }
    for (const f of [80, 900, 7000]) {
      const w = 2 * Math.PI * f
      const a = hornAbcd(expHorn, air)(w)
      const b = hornAbcd(sec, air)(w)
      for (const key of ['A', 'B', 'C', 'D'] as const) expect(relErr(b[key], a[key]), key).toBeLessThan(1e-12)
    }
  })

  it('확장실 머플러 투과 손실 TL = 10·log₁₀[1 + ¼(m − 1/m)²·sin²kL] (계단 = 체적속도 연속, 1e-9 dB)', () => {
    const d1 = 0.04
    const d2 = 0.12
    const L = 0.3
    const h: HornShape = {
      profile: 'conical',
      throatDiameter: d1,
      mouthWidth: d1,
      mouthHeight: d1,
      length: 0.5,
      sections: [
        { profile: 'straight', length: 0.1, endWidth: d1, endHeight: d1 },
        { profile: 'straight', length: L, endWidth: d2, endHeight: d2, startWidth: d2, startHeight: d2 },
        { profile: 'straight', length: 0.1, endWidth: d1, endHeight: d1, startWidth: d1, startHeight: d1 },
      ],
    }
    const S1 = (Math.PI * d1 * d1) / 4
    const mr = (d2 / d1) ** 2
    const Z0 = rc / S1
    for (const f of [100, 300, 571.9, 800, 1500]) {
      const w = 2 * Math.PI * f
      const t = hornAbcd(h, air)(w)
      // 무반사 끝 (Z0) 에서 TL = 20·log₁₀|A + B/Z0 + C·Z0 + D|/2
      const tl = 20 * Math.log10(t.A.add(t.B.scale(1 / Z0)).add(t.C.scale(Z0)).add(t.D).abs() / 2)
      const kL = (w / air.c) * L
      const ref = 10 * Math.log10(1 + 0.25 * (mr - 1 / mr) ** 2 * Math.sin(kL) ** 2)
      expect(Math.abs(tl - ref), `${f}`).toBeLessThan(1e-9)
    }
  })
})

describe('입 방사', () => {
  it('플랜지 없는 관 끝: 저주파 R = (ρc/S)(ka)²/4, 끝단 보정 0.6133a (Levine–Schwinger), 고주파 → ρc/S', () => {
    const a = 0.05
    const S = Math.PI * a * a
    const z = unflangedPipeRadiationImpedance(a, air)
    const w = 2 * Math.PI * 20
    const ka = (w / air.c) * a
    // ka = 0.018: 다음 항 (ka)² 차수 → 1 %
    expect(Math.abs(z(w).re / ((rc / S) * (ka * ka) / 4) - 1)).toBeLessThan(0.01)
    expect(Math.abs(z(w).im / ((w * air.rho * 0.6133 * a) / S) - 1)).toBeLessThan(0.01)
    // ka = 8: |R| = 0 으로 잘림 → 정확히 ρc/S
    const zh = z((8 * air.c) / a)
    expect(Math.abs(zh.re / (rc / S) - 1)).toBeLessThan(1e-12)
    // 모든 대역에서 수동 (Re > 0)
    for (let f = 10; f < 40000; f *= 1.1) expect(z(2 * Math.PI * f).re).toBeGreaterThan(0)
  })

  it('입 방사: flush 둥근 입 = 배플 피스톤, 돌출 = 관 끝 (저주파 저항 절반)', () => {
    const w = 2 * Math.PI * 50
    const flush = hornMouthImpedance(expHorn, true, air)(w)
    expect(relErr(flush, pistonRadiationImpedance(0.15, air)(w))).toBeLessThan(1e-14)
    const free = hornMouthImpedance(expHorn, false, air)(w)
    expect(Math.abs(free.re / flush.re - 0.5)).toBeLessThan(0.01)
  })
})

describe('압축 드라이버 앞부분', () => {
  it('저주파 = 위상 플러그 질량 ρl/S_e, 챔버 컴플라이언스 분로 Vc/(ρc²)', () => {
    const c = { exitDiameter: 0.0254, chamberVolume: 0.6e-6, phasePlugLength: 0.012 }
    const Se = (Math.PI * 0.0254 ** 2) / 4
    const w = 2 * Math.PI * 10
    const t = compressionAbcd(c, air)(w)
    expect(Math.abs(t.B.im / ((w * air.rho * 0.012) / Se) - 1)).toBeLessThan(1e-4)
    // C ≈ jω(Vc + Se·l)/(ρc²) (챔버 + 플러그 관 공기)
    expect(Math.abs(t.C.im / ((w * (0.6e-6 + Se * 0.012)) / (air.rho * air.c ** 2)) - 1)).toBeLessThan(1e-3)
    // 무손실 → 상호성
    expect(t.A.mul(t.D).sub(t.B.mul(t.C)).sub(1).abs()).toBeLessThan(1e-12)
    void J
  })
})
