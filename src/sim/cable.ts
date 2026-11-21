import type { Air } from './air'
import { Complex } from './complex'
import type { ImpedanceFn } from './mna'

/**
 * 스피커 케이블 물리 모델 (왕복 2선, SI 단위).
 *
 * 다루는 것: 재질·순도·온도에 따른 비저항, 표피효과(정확한 Bessel 해), 리츠선(가닥별 표피효과),
 * 평행 2선 외부/내부 인덕턴스, 선간 정전용량.
 * 다루지 않는 것: 근접효과(두 도체·가닥 사이 전류 몰림), 유전 손실, 전송선 효과(오디오 대역 λ ≫ 케이블 길이).
 */

/** 진공 투자율 μ0 [H/m] (CODATA 2018) */
export const MU0 = 1.25663706212e-6
/** 진공 유전율 ε0 [F/m] (CODATA 2018) */
export const EPS0 = 8.8541878128e-12

export type ConductorMaterialId = 'copper' | 'ofc' | 'silver' | 'gold' | 'aluminum'

export interface ConductorMaterial {
  readonly id: ConductorMaterialId
  readonly name: string
  /** 표준 등급 비저항 @20 °C [Ω·m] (순도 미지정 시 사용) */
  readonly rho20: number
  /** 비저항 온도계수 α @20 °C [1/K] */
  readonly alpha: number
  /** 고순도 극한(포논 항) 비저항 @0 °C, @20 °C [Ω·m] — 순도 등급 계산용 */
  readonly phonon0: number
  readonly phonon20: number
  /** 비투자율 (이 금속들은 |μr − 1| < 1e-4 → 1) */
  readonly muR: number
}

/*
 * 값 출처 / 근사 수준
 * - copper: 국제 어닐드 구리 표준(IACS 100 %) 1/58 Ω·mm²/m = 1.7241e-8, α = 0.00393 (정의값).
 * - ofc: 무산소동 C10200 최소 101 % IACS → 1.7241e-8 / 1.01. α 는 구리와 동일 취급.
 * - silver / gold / aluminum: CRC Handbook "Electrical resistivity of pure metals" 의 20 °C 값.
 *   α 는 흔히 인용되는 표값 (±5 % 수준).
 * - phonon0/phonon20: 같은 CRC 표의 273 K / 293 K 고순도 값 (포논 지배, 3 자리 정도).
 *   ofc 와 copper 는 같은 금속이라 포논 항이 같다.
 */
export const MATERIALS: Readonly<Record<ConductorMaterialId, ConductorMaterial>> = {
  copper: {
    id: 'copper',
    name: '구리 (IACS 어닐드)',
    rho20: 1.7241e-8,
    alpha: 0.00393,
    phonon0: 1.543e-8,
    phonon20: 1.678e-8,
    muR: 1,
  },
  ofc: {
    id: 'ofc',
    name: '무산소동 (OFC)',
    rho20: 1.7241e-8 / 1.01,
    alpha: 0.00393,
    phonon0: 1.543e-8,
    phonon20: 1.678e-8,
    muR: 1,
  },
  silver: { id: 'silver', name: '은', rho20: 1.587e-8, alpha: 0.0038, phonon0: 1.467e-8, phonon20: 1.587e-8, muR: 1 },
  gold: { id: 'gold', name: '금', rho20: 2.214e-8, alpha: 0.0034, phonon0: 2.051e-8, phonon20: 2.214e-8, muR: 1 },
  aluminum: {
    id: 'aluminum',
    name: '알루미늄',
    rho20: 2.65e-8,
    alpha: 0.00429,
    phonon0: 2.417e-8,
    phonon20: 2.65e-8,
    muR: 1,
  },
}

export type PurityGrade = '4N' | '5N' | '6N' | '7N'

/*
 * 순도 등급별 대표 RRR (ρ_273K / ρ_4.2K).
 * 잔류 저항은 불순물 농도에 대략 비례(Linde/Nordheim) → 한 등급(N)마다 RRR 약 10배가 이상적이지만,
 * 실제 인발 선재는 격자 결함·결정립계가 바닥을 만들어 고순도 쪽에서 포화된다.
 * 아래 값은 어닐드 구리 문헌 범위(4N ~100–300, 5N ~10³, 6N 이상 수천~10⁴)의 대표값이며,
 * 다른 금속에도 같은 표를 쓴다 (불순물 종류에 따라 2~3 배 달라질 수 있는 1차 근사).
 */
export const PURITY_RRR: Readonly<Record<PurityGrade, number>> = {
  '4N': 150,
  '5N': 1000,
  '6N': 3000,
  '7N': 8000,
}

/**
 * 도체 비저항 [Ω·m].
 * - 순도 미지정: ρ20·(1 + α·(T − 20)).
 * - 순도 지정 (Matthiessen 규칙): ρ = ρ_ph(T) + ρ_res, ρ_res = ρ_ph(0 °C)/(RRR − 1),
 *   ρ_ph(T) 는 0 °C·20 °C 값을 잇는 직선 (−50~150 °C 정도에서 유효).
 */
export function resistivity(material: ConductorMaterial, purity?: PurityGrade, tempC = 20): number {
  if (purity === undefined) return material.rho20 * (1 + material.alpha * (tempC - 20))
  const slope = (material.phonon20 - material.phonon0) / 20
  const phonon = material.phonon20 + slope * (tempC - 20)
  const residual = material.phonon0 / (PURITY_RRR[purity] - 1)
  return phonon + residual
}

/** AWG 번호 → 도체 지름 [m]: d = 0.127 mm · 92^((36 − n)/39). 0000 은 −3. */
export function awgDiameter(awg: number): number {
  return 0.127e-3 * 92 ** ((36 - awg) / 39)
}

/** AWG 번호 → 단면적 [m²] */
export function awgToArea(awg: number): number {
  const d = awgDiameter(awg)
  return (Math.PI * d * d) / 4
}

/** mm² → m² */
export function mm2(area: number): number {
  return area * 1e-6
}

/**
 * 도체 구성.
 * - solid: 단선.
 * - stranded: 일반 연선 (가닥 사이 절연 없음) → 전류가 가닥을 넘나들므로 같은 금속 단면적의 단선으로 근사.
 * - litz: 가닥별 절연 + 이상적 꼬임 → 가닥마다 전류가 균등하게 나뉜다고 보고 가닥 단위로 표피효과 계산.
 *   전류가 묶음 전체에 고르게 퍼지므로 내부 인덕턴스는 단선 저주파 값 μ0/8π 가 유지된다 (고주파에서 줄지 않음).
 */
export type Stranding =
  | { readonly kind: 'solid' }
  | { readonly kind: 'stranded'; readonly strands: number }
  | { readonly kind: 'litz'; readonly strands: number }

export interface CableSpec {
  readonly material: ConductorMaterialId
  /** 순도 등급 (생략 시 재질 표준값) */
  readonly purity?: PurityGrade
  /**
   * 극저온(동결) 처리 여부. 비저항에 영향 없음 — 의도적.
   * 상온 비저항은 포논 산란이 지배하고, 동결 처리가 바꾼다고 주장되는 결정립 크기(µm~mm)는
   * 전자 평균 자유 행로(구리 ~40 nm)보다 수십 배 이상 커서 결정립계 기여가 ~1e-4 미만이다.
   * 처리 전후 측정 차이는 보고된 측정 불확도 이하 → 모델은 0 으로 둔다.
   */
  readonly cryoTreated?: boolean
  /** 한쪽 길이 [m] (루프 전체 도체 길이는 2배) */
  readonly length: number
  /** 도체 1가닥(한쪽 선)의 금속 단면적 [m²] */
  readonly area: number
  /** 두 도체 중심 간 거리 [m] (> 도체 지름) */
  readonly spacing: number
  readonly stranding: Stranding
  /** 선간 유효 비유전율 (기본 2.3 ≈ PE. 절연체가 공간을 일부만 채우면 실제로는 1~εr 사이) */
  readonly dielectricConstant?: number
  /** 도체 온도 [°C] (생략 시 air.tempC, 그것도 없으면 20) */
  readonly tempC?: number
}

/** 표피 깊이 δ = √(ρ / (π f μ0 μr)) [m] */
export function skinDepth(rho: number, freq: number, muR = 1): number {
  return Math.sqrt(rho / (Math.PI * freq * MU0 * muR))
}

/**
 * 원형 단선의 단위 길이 내부 임피던스 [Ω/m] (정확 해).
 *   Z = (γ ρ / 2π a) · I0(γa) / I1(γa),  γ = (1 + j)/δ
 * 실수부 = AC 저항, 허수부/ω = 내부 인덕턴스 (저주파 μ0μr/8π, 고주파에서 ∝ δ 로 감소).
 * ber/bei 정의와 동치. I0/I1 은 |γa| < 25 에서 거듭제곱 급수 (상쇄 손실 e^{|z|−Re z} ≲ 1e3 → ~1e-13),
 * 그 이상은 Hankel 점근 급수 (무시한 e^{−z} 쪽 항이 e^{−2·Re z} ≲ 2e-16).
 */
export function roundWireInternalImpedance(radius: number, rho: number, omega: number, muR = 1): Complex {
  const rdc = rho / (Math.PI * radius * radius)
  if (omega <= 0) return new Complex(rdc, 0)
  const x = radius / Math.sqrt((2 * rho) / (omega * MU0 * muR)) // a/δ
  const z = new Complex(x, x) // γa
  const ratio = besselI0OverI1(z)
  // γρ/(2πa) = z·ρ/(2πa²) = z·Rdc/2
  return z.mul(ratio).scale(rdc / 2)
}

/** 복소수 z (Re z > 0) 에서 I0(z)/I1(z). */
export function besselI0OverI1(z: Complex): Complex {
  const az = z.abs()
  if (az < 25) {
    const t = z.mul(z).scale(0.25)
    let a0 = new Complex(1)
    let a1 = new Complex(1)
    let s0 = a0
    let s1 = a1
    for (let k = 0; k < 200; k++) {
      a0 = a0.mul(t).scale(1 / ((k + 1) * (k + 1)))
      a1 = a1.mul(t).scale(1 / ((k + 1) * (k + 2)))
      s0 = s0.add(a0)
      s1 = s1.add(a1)
      if (k > az && a0.abs() < 1e-17 * s0.abs() && a1.abs() < 1e-17 * s1.abs()) break
    }
    return s0.div(s1.mul(z.scale(0.5)))
  }
  // I_ν(z) ~ e^z/√(2πz) · Σ (−1)^k a_k(ν)/z^k. 비율이라 앞 인자는 약분된다.
  const series = (nu: number): Complex => {
    const mu = 4 * nu * nu
    let term = new Complex(1)
    let sum = term
    let prev = Infinity
    for (let k = 1; k < 60; k++) {
      term = term.scale(-(mu - (2 * k - 1) ** 2) / (8 * k)).div(z)
      const m = term.abs()
      if (m > prev) break // 점근 급수: 항이 커지기 시작하면 중단
      sum = sum.add(term)
      prev = m
      if (m < 1e-17) break
    }
    return sum
  }
  return series(0).div(series(1))
}

/** 선 1가닥(한쪽 도체)의 외경 근사 반지름 [m] (충전율 무시, 금속 단면적 기준). */
export function conductorRadius(spec: CableSpec): number {
  return Math.sqrt(spec.area / Math.PI)
}

function specResistivity(spec: CableSpec, air?: Air): number {
  // cryoTreated 는 의도적으로 무시 (CableSpec.cryoTreated 주석 참고)
  return resistivity(MATERIALS[spec.material], spec.purity, spec.tempC ?? air?.tempC ?? 20)
}

/** 한쪽 도체의 단위 길이 내부 임피던스 [Ω/m] (표피효과 포함, 근접효과 무시). */
export function conductorImpedancePerLength(spec: CableSpec, omega: number, air?: Air): Complex {
  const rho = specResistivity(spec, air)
  const muR = MATERIALS[spec.material].muR
  if (spec.stranding.kind === 'litz') {
    const n = spec.stranding.strands
    const rs = Math.sqrt(spec.area / (n * Math.PI))
    // 가닥 n개 병렬 (가닥 표피효과 포함) + 묶음 내부 인덕턴스 μ0μr/8π.
    // 가닥별 절연이 전류를 묶음 단면 전체에 고르게 나누므로, 묶음 안의 자기장은 저주파 단선과 같다.
    // (가닥 자체 내부 인덕턴스만 1/n 로 두면 이 몫이 빠져 리츠선이 부당하게 유리해진다)
    const bundle = new Complex(0, (omega * MU0 * muR) / (8 * Math.PI))
    return roundWireInternalImpedance(rs, rho, omega, muR).scale(1 / n).add(bundle)
  }
  return roundWireInternalImpedance(conductorRadius(spec), rho, omega, muR)
}

function assertGeometry(spec: CableSpec): number {
  const r = conductorRadius(spec)
  if (!(spec.spacing > 2 * r)) throw new Error('cable spacing must exceed conductor diameter')
  return r
}

/** 평행 2선 루프 외부 인덕턴스 [H/m] (정확식): L' = (μ0/π)·acosh(D/2r) */
export function externalInductancePerLength(spec: CableSpec): number {
  const r = assertGeometry(spec)
  return (MU0 / Math.PI) * Math.acosh(spec.spacing / (2 * r))
}

/** 평행 2선 선간 정전용량 [F/m] (정확식): C' = π ε0 εr / acosh(D/2r) */
export function capacitancePerLength(spec: CableSpec): number {
  const r = assertGeometry(spec)
  return (Math.PI * EPS0 * (spec.dielectricConstant ?? 2.3)) / Math.acosh(spec.spacing / (2 * r))
}

/** 케이블 전체 선간 정전용량 [F] (앰프 쪽 또는 스피커 쪽 병렬 소자로 쓸 것) */
export function cableCapacitance(spec: CableSpec): number {
  return capacitancePerLength(spec) * spec.length
}

/** 루프 전체 DC 저항 [Ω] = 2·l·ρ/A */
export function cableDcResistance(spec: CableSpec, air?: Air): number {
  return (2 * spec.length * specResistivity(spec, air)) / spec.area
}

/**
 * 루프 전체(왕복) 직렬 임피던스 [Ω]:
 *   Z(ω) = l · [2·Z_int(ω) + jω·L'_ext]
 * 선간 정전용량은 포함하지 않음 (`cableCapacitance` 별도).
 */
export function cableSeriesImpedance(spec: CableSpec, air?: Air): ImpedanceFn {
  const lExt = externalInductancePerLength(spec)
  const len = spec.length
  return (w) => {
    const zi = conductorImpedancePerLength(spec, w, air)
    return new Complex(2 * zi.re * len, (2 * zi.im + w * lExt) * len)
  }
}

/** 댐핑 팩터 → 앰프 출력 저항 [Ω]: R_out = R_nominal / DF */
export function amplifierOutputResistance(dampingFactor: number, nominalLoad = 8): number {
  return nominalLoad / dampingFactor
}

/** 앰프 출력 저항 + 케이블 직렬 임피던스 = 스피커 단자에서 본 소스 임피던스 [Ω] */
export function sourceImpedance(
  cable: CableSpec,
  amp: { readonly dampingFactor: number; readonly nominalLoad?: number },
  air?: Air,
): ImpedanceFn {
  const rOut = amplifierOutputResistance(amp.dampingFactor, amp.nominalLoad)
  const zc = cableSeriesImpedance(cable, air)
  return (w) => zc(w).add(rOut)
}
