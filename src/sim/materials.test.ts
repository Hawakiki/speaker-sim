import { describe, expect, it } from 'vitest'
import {
  BREAKUP_ANCHORS,
  BREAKUP_COEFFICIENTS,
  DIAPHRAGM_MATERIALS,
  breakupFrequency,
  breakupGain,
  breakupPeak,
  diaphragmMass,
  diaphragmWaveImpedance,
  platePhaseVelocity,
  ringChainFor,
  ringCoefficients,
  ringGain,
  ringModeFrequencies,
  ringPeak,
  twoMassFor,
  type DiaphragmMaterialId,
  type RingChain,
} from './materials'

const IDS = Object.keys(DIAPHRAGM_MATERIALS) as DiaphragmMaterialId[]
const cp = (id: DiaphragmMaterialId) => platePhaseVelocity(DIAPHRAGM_MATERIALS[id])

describe('재질 표', () => {
  it('11종, 물성 범위가 물리적 (E, ρ > 0, 0 ≤ ν < 0.5, 0 < η < 1, 비고 있음)', () => {
    expect(IDS).toHaveLength(11)
    for (const id of IDS) {
      const m = DIAPHRAGM_MATERIALS[id]
      expect(m.E).toBeGreaterThan(0)
      expect(m.rho).toBeGreaterThan(0)
      expect(m.nu).toBeGreaterThanOrEqual(0)
      expect(m.nu).toBeLessThan(0.5)
      expect(m.eta).toBeGreaterThan(0)
      expect(m.eta).toBeLessThan(1)
      expect(m.note.length).toBeGreaterThan(5)
    }
  })

  it('판 위상 속도 c_p = √(E/(ρ(1 − ν²))): 알루미늄 ≈ 5.36 km/s (교과서 판 속도), 순서', () => {
    // 알루미늄 E 69 GPa, ρ 2700, ν 0.33 → √(69e9/(2700·0.8911)) = 5355 m/s
    expect(cp('aluminum')).toBeCloseTo(Math.sqrt(69e9 / (2700 * (1 - 0.33 ** 2))), 9)
    const order: DiaphragmMaterialId[] = ['diamond', 'beryllium', 'ceramic', 'carbon', 'aluminum', 'kevlar', 'paper', 'polypropylene', 'silk']
    for (let i = 1; i < order.length; i++) expect(cp(order[i - 1])).toBeGreaterThan(cp(order[i]))
    // 알루미늄 ≈ 마그네슘 ≈ 티타늄 (±3 %) — "가벼운 금속도 무거운 금속도 결국 c 는 비슷" 의 근거
    for (const id of ['magnesium', 'titanium'] as const) expect(Math.abs(cp(id) / cp('aluminum') - 1)).toBeLessThan(0.03)
  })
})

describe('보정 기준점', () => {
  for (const shape of ['cone', 'dome'] as const) {
    it(`${shape}: 기준점 f_bu·봉우리 높이를 정확히 재현 (1e-9, 0.01 dB)`, () => {
      const A = BREAKUP_ANCHORS[shape]
      const t = twoMassFor({ material: A.material, thickness: A.thickness, shape }, A.Sd, A.Mmd)!
      expect(breakupFrequency(t) / A.fBu).toBeCloseTo(1, 9)
      // 봉우리 높이: η_테두리 이분법 수렴 (1e-30) + 황금분할 격자 → 0.01 dB
      expect(Math.abs(breakupPeak(t).db - A.peakDb)).toBeLessThan(0.01)
    })
  }

  it('계수 크기: 콘 굽힘 항 = 고정 원판 λ²/√12 (교과서), 돔은 막 항 0', () => {
    expect(BREAKUP_COEFFICIENTS.cone.kappaB).toBeCloseTo(10.2158 / Math.sqrt(12), 12)
    expect(BREAKUP_COEFFICIENTS.dome.kappaM).toBe(0)
    expect(BREAKUP_COEFFICIENTS.cone.kappaM).toBeGreaterThan(0)
    expect(BREAKUP_COEFFICIENTS.cone.edgeImpedance).toBeGreaterThan(0)
    expect(BREAKUP_COEFFICIENTS.dome.edgeImpedance).toBeGreaterThan(0)
  })
})

describe('2질량 해석식', () => {
  const t = { m1: 0.015, m2: 0.004, S1: 0.0066, S2: 0.0066, k: 4e6, eta: 0.05 }

  it('f_bu = (1/2π)·√(k(m1 + m2)/(m1·m2))', () => {
    expect(breakupFrequency(t)).toBeCloseTo(Math.sqrt((4e6 * 0.019) / (0.015 * 0.004)) / (2 * Math.PI), 9)
  })

  it('G = U/U_강체: 저주파 → 1 (오차 ∝ (f/f_bu)²), 고주파 → σ/φ = (S1/Sd)/(m1/M)', () => {
    const f0 = breakupFrequency(t)
    expect(Math.abs(breakupGain(t, f0 * 1e-3).abs() - 1)).toBeLessThan(1e-5)
    const hfLimit = 0.5 / (0.015 / 0.019)
    expect(breakupGain(t, f0 * 1e4).abs() / hfLimit).toBeCloseTo(1, 6)
  })

  it('질량비례 면적 (σ = φ) 이면 브레이크업이 방사에 안 보인다 (G ≡ 1: 무게중심 속도만 방사)', () => {
    const cm = { ...t, S1: 0.015, S2: 0.004 }
    for (const x of [0.3, 1, 3]) expect(breakupGain(cm, x * breakupFrequency(cm)).sub(1).abs()).toBeLessThan(1e-12)
  })
})

describe('재질 순서 (같은 형상·두께·크기)', () => {
  const Sd = 0.0132
  const h = 0.2e-3

  it('코일이 아주 무거우면 (m2/m1 → 0) f_bu ∝ c_p (비율 0.1 % 이내)', () => {
    const Mmd = 10 // 10 kg: √(1 + m2/m1) − 1 < 1e-3
    const r = IDS.map((id) => breakupFrequency(twoMassFor({ material: id, thickness: h, shape: 'cone' }, Sd, Mmd)!) / cp(id))
    for (const x of r) expect(Math.abs(x / r[0] - 1)).toBeLessThan(1e-3)
  })

  it('실제 질량 (Mmd 25 g): 다이아몬드 > 베릴륨 > 세라믹 > 카본 > 알루미늄 ≈ 티타늄 ≈ 마그네슘 > 케블라 > 종이 > PP > 실크', () => {
    const f = (id: DiaphragmMaterialId) => breakupFrequency(twoMassFor({ material: id, thickness: h, shape: 'cone' }, Sd, 0.025)!)
    const order: DiaphragmMaterialId[] = ['diamond', 'beryllium', 'ceramic', 'carbon', 'aluminum', 'kevlar', 'paper', 'polypropylene', 'silk']
    for (let i = 1; i < order.length; i++) expect(f(order[i - 1])).toBeGreaterThan(f(order[i]))
    // 같은 두께면 무거운 티타늄 진동판의 m2/m1 이 커서 조금 높아짐 (√(1 + m2/m1) 차) → ±10 %
    for (const id of ['magnesium', 'titanium'] as const) expect(Math.abs(f(id) / f('aluminum') - 1)).toBeLessThan(0.1)
  })

  it('댐핑 큰 재질 (종이·PP·실크) 은 봉우리가 낮다: 모든 금속·세라믹·다이아몬드보다 3 dB 이상 낮음', () => {
    const pk = (id: DiaphragmMaterialId) => breakupPeak(twoMassFor({ material: id, thickness: h, shape: 'cone' }, Sd, 0.025)!).db
    const soft = (['paper', 'polypropylene', 'silk'] as const).map(pk)
    const hard = (['aluminum', 'magnesium', 'titanium', 'beryllium', 'ceramic', 'diamond'] as const).map(pk)
    expect(Math.max(...soft) + 3).toBeLessThan(Math.min(...hard))
  })

  it('리본은 강체 (null), 진동판이 Mmd 보다 무거우면 오류', () => {
    expect(twoMassFor({ material: 'aluminum', thickness: 10e-6, shape: 'ribbon' }, 0.002, 0.001)).toBeNull()
    const md = diaphragmMass({ material: 'titanium', thickness: 1e-3, shape: 'cone' }, Sd)
    expect(() => twoMassFor({ material: 'titanium', thickness: 1e-3, shape: 'cone' }, Sd, md * 0.99)).toThrow(/진동판 질량/)
  })
})

describe('링 모델: N = 2 는 2질량과 같다', () => {
  for (const shape of ['cone', 'dome'] as const) {
    const A = BREAKUP_ANCHORS[shape]
    const design = { material: A.material, thickness: A.thickness, shape }
    // 기준점과 다른 크기·질량에서도 (보정 계수만 같으면 식이 같음)
    const Sd = A.Sd * 1.7
    const Mmd = A.Mmd * 2.5
    const t = twoMassFor(design, Sd, Mmd)!
    const c = ringChainFor(design, Sd, Mmd, 2)!

    it(`${shape}: 질량·면적·강성·η (1e-12), 고유진동수·G·봉우리 (1e-9)`, () => {
      const rel = (x: number, y: number) => Math.abs(x / y - 1)
      expect(ringCoefficients(shape, 2).stiffnessScale).toBeCloseTo(1, 12)
      expect(rel(ringCoefficients(shape, 2).edgeImpedance, BREAKUP_COEFFICIENTS[shape].edgeImpedance)).toBeLessThan(1e-9)
      expect(rel(c.m[0], t.m1)).toBeLessThan(1e-12)
      expect(rel(c.m[1], t.m2)).toBeLessThan(1e-12)
      expect(rel(c.S[0], t.S1)).toBeLessThan(1e-12)
      expect(rel(c.S[1], t.S2)).toBeLessThan(1e-12)
      expect(rel(c.k[0], t.k)).toBeLessThan(1e-12)
      expect(rel(c.eta[0], t.eta)).toBeLessThan(1e-9)
      const f0 = breakupFrequency(t)
      expect(rel(ringModeFrequencies(c, 1)[0], f0)).toBeLessThan(1e-12)
      for (const x of [0.01, 0.5, 1, 1.3, 3, 30]) expect(ringGain(c, x * f0).sub(breakupGain(t, x * f0)).abs()).toBeLessThan(1e-9)
      const p = ringPeak(c)
      const q = breakupPeak(t)
      expect(rel(p.f, q.f)).toBeLessThan(1e-6)
      expect(Math.abs(p.db - q.db)).toBeLessThan(1e-6)
    })
  }
})

describe('링 모델: 고유진동수 해석해', () => {
  it('균일 자유-자유 사슬 (같은 질량 m, 스프링 k): ω_j = 2√(k/m)·sin(jπ/2N) (1e-12)', () => {
    // 교과서 (단원자 사슬, 양 끝 자유): K = k·(라플라시안), 고유값 4k/m·sin²(jπ/2N), j = 0 … N−1
    for (const N of [2, 5, 17]) {
      const c: RingChain = { m: Array(N).fill(0.003), S: Array(N).fill(1), k: Array(N - 1).fill(2e6), eta: Array(N - 1).fill(0) }
      const f = ringModeFrequencies(c, N)
      expect(f).toHaveLength(N - 1)
      for (let j = 1; j < N; j++) {
        const ref = (2 * Math.sqrt(2e6 / 0.003) * Math.sin((j * Math.PI) / (2 * N))) / (2 * Math.PI)
        expect(f[j - 1] / ref).toBeCloseTo(1, 12)
      }
    }
  })

  it('연속 극한: 끝 질량 M_c 달린 균일 현 (면적 좌표, 먼 끝 자유) tan β = −(M_c/μ)·β, ω = β√(K0/μ) — N = 200 에서 1e-4', () => {
    // 현: μ = 진동판 질량 (x 당), K0 = 장력, x = 0 에 코일 질량 M_c (= 링 0 − 반 칸), x = 1 자유.
    // 모드 w = cos β(1 − x) → x = 0 힘 평형 −M_c·ω²·w(0) = K0·w′(0) → tan β = −(M_c/μ)β.
    // 집중 질량 이산화 오차 ≈ β²/(12(N−1)²) (셋째 모드 β ≈ 8: 1.4e-4 → 허용 4e-4)
    const A = BREAKUP_ANCHORS.cone
    const N = 200
    const c = ringChainFor({ material: A.material, thickness: A.thickness, shape: 'cone' }, A.Sd, A.Mmd, N)!
    const mu = c.m[1] * (N - 1)
    const Mc = c.m[0] - mu / (2 * (N - 1))
    const K0 = c.k[0] / (N - 1)
    const f = ringModeFrequencies(c, 3)
    for (let j = 1; j <= 3; j++) {
      // β ∈ ((j − ½)π, jπ) 에서 tan β + (M_c/μ)β = 0 이분법
      let lo = (j - 0.5) * Math.PI + 1e-12
      let hi = j * Math.PI
      const g = (b: number) => Math.tan(b) + (Mc / mu) * b
      for (let i = 0; i < 200; i++) {
        const mid = (lo + hi) / 2
        if (g(mid) < 0) lo = mid
        else hi = mid
      }
      const ref = (((lo + hi) / 2) * Math.sqrt(K0 / mu)) / (2 * Math.PI)
      expect(Math.abs(f[j - 1] / ref - 1), `mode ${j}`).toBeLessThan(j === 3 ? 4e-4 : 1e-4)
    }
  })

  it('보정 강성 배율이 N 에 대해 수렴 (N = 48 vs 96: 1e-3, 오차 ∝ 1/N²)', () => {
    for (const shape of ['cone', 'dome'] as const) {
      const s = (N: number) => ringCoefficients(shape, N).stiffnessScale
      expect(Math.abs(s(48) / s(96) - 1)).toBeLessThan(1e-3)
      // 2차 수렴: 오차 비 (24 → 48) / (48 → 96) ≈ 4
      const r = (s(24) - s(48)) / (s(48) - s(96))
      expect(r).toBeGreaterThan(3)
      expect(r).toBeLessThan(5)
    }
  })
})

describe('링 모델 보정 기준점 (N 마다)', () => {
  for (const shape of ['cone', 'dome'] as const)
    for (const N of [3, 6, 12, 48])
      it(`${shape} N = ${N}: 첫 모드 = 기준 f_bu (1e-9), 첫 봉우리 = 기준 높이 (0.01 dB)`, () => {
        const A = BREAKUP_ANCHORS[shape]
        const c = ringChainFor({ material: A.material, thickness: A.thickness, shape }, A.Sd, A.Mmd, N)!
        expect(ringModeFrequencies(c, 1)[0] / A.fBu).toBeCloseTo(1, 9)
        expect(Math.abs(ringPeak(c).db - A.peakDb)).toBeLessThan(0.01)
      })

  it('질량·면적 합 = Mmd·Sd, 테두리 손실 가중: 평균 1 (Σ(η − η_재질)/(N−1) = Z_t/(ρhc_p)), 콘은 바깥으로 / 돔은 코일 쪽으로 커짐', () => {
    for (const shape of ['cone', 'dome'] as const) {
      const A = BREAKUP_ANCHORS[shape]
      const N = 24
      const c = ringChainFor({ material: A.material, thickness: A.thickness, shape }, A.Sd, A.Mmd, N)!
      expect(c.m.reduce((a, x) => a + x, 0) / A.Mmd).toBeCloseTo(1, 12)
      expect(c.S.reduce((a, x) => a + x, 0) / A.Sd).toBeCloseTo(1, 12)
      const e0 = DIAPHRAGM_MATERIALS[A.material].eta
      const mean = c.eta.reduce((a, x) => a + (x - e0), 0) / (N - 1)
      expect(mean / (ringCoefficients(shape, N).edgeImpedance / diaphragmWaveImpedance(A.material, A.thickness))).toBeCloseTo(1, 12)
      for (let i = 1; i < c.eta.length; i++)
        if (shape === 'cone') expect(c.eta[i]).toBeGreaterThan(c.eta[i - 1])
        else expect(c.eta[i]).toBeLessThan(c.eta[i - 1])
    }
  })
})

describe('재질 순서 (링 모델, 같은 형상·두께·크기)', () => {
  const Sd = 0.0132
  const h = 0.2e-3
  const chain = (id: DiaphragmMaterialId) => ringChainFor({ material: id, thickness: h, shape: 'cone' }, Sd, 0.025)!

  it('첫 모드: 다이아몬드 > 베릴륨 > 세라믹 > 카본 > 알루미늄 > 케블라 > 종이 > PP > 실크 (2질량과 같은 순서)', () => {
    const order: DiaphragmMaterialId[] = ['diamond', 'beryllium', 'ceramic', 'carbon', 'aluminum', 'kevlar', 'paper', 'polypropylene', 'silk']
    const f = order.map((id) => ringModeFrequencies(chain(id), 1)[0])
    for (let i = 1; i < f.length; i++) expect(f[i - 1]).toBeGreaterThan(f[i])
  })

  it('댐핑 큰 재질 (종이·PP·실크) 첫 봉우리가 모든 금속·세라믹·다이아몬드보다 3 dB 이상 낮음', () => {
    const pk = (id: DiaphragmMaterialId) => ringPeak(chain(id)).db
    const soft = (['paper', 'polypropylene', 'silk'] as const).map(pk)
    const hard = (['aluminum', 'magnesium', 'titanium', 'beryllium', 'ceramic', 'diamond'] as const).map(pk)
    expect(Math.max(...soft) + 3).toBeLessThan(Math.min(...hard))
  })

  it('리본은 강체 (null), 진동판이 Mmd 보다 무거우면 오류, N < 2 오류', () => {
    expect(ringChainFor({ material: 'aluminum', thickness: 10e-6, shape: 'ribbon' }, 0.002, 0.001)).toBeNull()
    const md = diaphragmMass({ material: 'titanium', thickness: 1e-3, shape: 'cone' }, Sd)
    expect(() => ringChainFor({ material: 'titanium', thickness: 1e-3, shape: 'cone' }, Sd, md * 0.99)).toThrow(/진동판 질량/)
    expect(() => ringChainFor({ material: 'paper', thickness: h, shape: 'cone' }, Sd, 0.025, 1)).toThrow(/링 개수/)
  })
})
