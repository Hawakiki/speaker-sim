import type { Air } from './air'
import { Complex } from './complex'
import { movingMassWithoutAir, type BreakupParams, type Driver } from './driver'

/**
 * 진동판 재질 표와 분할 진동(브레이크업) 2질량 모델 설계.
 *
 * 모델 (driverCircuit.addDriver 의 breakup 분기)
 *   코일 쪽 질량 m1 = Mmd − m2 ─ 결합 스프링 k(1 + jη) ─ 바깥 질량 m2.  방사 = S1·u1 + S2·u2.
 *   저주파에서는 강체 피스톤, f_bu = (1/2π)·√(k(m1 + m2)/(m1·m2)) 에서 봉우리, 그 위로 m2 가 분리.
 *
 * 질량·면적 나누기
 *   진동판 질량 m_d = ρ·h·A, A = (면적 계수)·Sd (콘 1.13: 반꼭지각 ≈ 62° 원뿔 옆면 / 바닥, 돔 1.0: 구면 캡
 *   면적 ≈ 1.16 × 돔 바닥인데 Sd 에는 서라운드 몫이 있어 상쇄). 첫 축대칭 모드의 마디원이 면적 절반쯤
 *   (r ≈ 0.7a) 에 있다고 보고, 코일에서 먼 쪽 절반이 분리된다: m2 = ½·m_d, S2 = ½·Sd.
 *   나머지 (코일·보빈·안쪽 절반·서스펜션 몫) 가 m1. T/S Mmd 보다 진동판이 무거우면 모순 → 오류.
 *
 * 결합 강성 (m1 을 고정했을 때 m2 의 각주파수 ω_c, k = m2·ω_c²)
 *   ω_c = (c_p/a)·√(κ_m² + (κ_b·h/a)²),  c_p = √(E/(ρ(1 − ν²))) (판 위상 속도), a = √(Sd/π)
 *   콘: 원뿔 껍질의 막(면내) 강성이 지배 → κ_m 을 기준점으로 보정, 굽힘 항 κ_b = λ²/√12 (고정 원판 첫 모드
 *       λ² = 10.2158, √(D/ρh) = h·c_p/√12) 은 교과서 값 그대로 (6.5" 콘에서 1 % 미만 기여).
 *   돔: 얕은 돔의 첫 분할 진동은 코일 접합부 근처 테두리 굽힘이 지배한다고 보는 근사 → κ_m = 0, κ_b 를 보정.
 *       (막 강성 지배라면 두께와 무관하게 c_p 에 비례해 베릴륨 = 알루미늄의 2.3배가 되는데, 공개 자료의
 *       베릴륨 ≈ 1.4배·다이아몬드 ≈ 2.6배 경향은 두께 차까지 넣은 굽힘 스케일 h·c_p 와 더 잘 맞는다.)
 *   리본: 진동판 전체가 직접 구동돼 코일 → 진동판 강성 경로가 없음 → 강체로 둔다.
 *
 * 감쇠: η = η_재질 + η_테두리, η_테두리 = Z_t / (ρ·h·c_p)
 *   재질 η 만이면 금속 진동판 Q ≈ 300 (봉우리 +40 dB 이상) 인데 실제 첫 봉우리는 +8~15 dB → 테두리(서라운드·접착부)
 *   종단 손실이 지배. 진동판 파동이 테두리에서 흡수되는 비율은 부정합이 클 때 ≈ 4·Z_t/Z_진동판 (Z = ρ·h·c, 길이당
 *   파동 임피던스) → 무르고 가벼운 진동판 (종이·PP·실크) 은 잘 흡수돼 봉우리가 낮고, 단단한 금속·세라믹·다이아몬드는
 *   반사돼 날카롭다 (흔히 말하는 "종단 정합"). 형태별 등가 테두리 임피던스 Z_t 하나를 봉우리 기준점으로 정한다.
 *
 * 기준점 (보정에 쓴 값, 출처 성격: 공개 데이터시트·측정 그래프에서 흔히 보이는 대표값, 특정 제품 아님)
 *   콘: 알루미늄 6.5" (Sd 132 cm², 0.2 mm, Mmd 22 g) 첫 봉우리 5.5 kHz, +10 dB
 *   돔: 알루미늄 1" (Sd 8.5 cm², 40 µm, Mmd 0.176 g) 첫 봉우리 25 kHz, +10 dB
 *   봉우리 높이 = 자유 2질량계 (공기·서스펜션 없음, 힘 구동) 에서 max |U/U_강체| (breakupPeak).
 */

/** 진동판 재질 id (scene/types.ts DiaphragmMaterialId 와 같아야 함) */
export type DiaphragmMaterialId =
  | 'paper'
  | 'polypropylene'
  | 'kevlar'
  | 'carbon'
  | 'aluminum'
  | 'magnesium'
  | 'titanium'
  | 'beryllium'
  | 'ceramic'
  | 'diamond'
  | 'silk'

export interface DiaphragmMaterial {
  readonly name: string
  /** 영률 [Pa] */
  readonly E: number
  /** 밀도 [kg/m³] */
  readonly rho: number
  /** 푸아송비 */
  readonly nu: number
  /** 손실계수 η (= tan δ, 내부 댐핑) */
  readonly eta: number
  /** 대표값의 근거 성격·편차 */
  readonly note: string
}

/**
 * 재질 표 (대표값, 상온). 출처 성격: 재료 핸드북 범위 + 스피커 진동판 문헌에 흔히 인용되는 값의 중간.
 * 복합재·종이·직물은 제조법에 따라 2~3배 차이 → note 참고.
 */
export const DIAPHRAGM_MATERIALS: Readonly<Record<DiaphragmMaterialId, DiaphragmMaterial>> = {
  paper: {
    name: '종이 (펄프 콘)',
    E: 2.5e9,
    rho: 600,
    nu: 0.3,
    eta: 0.06,
    note: '펄프 배합·코팅에 따라 E 1~5 GPa, ρ 400~800, η 0.03~0.1 (편차 큼)',
  },
  polypropylene: {
    name: '폴리프로필렌',
    E: 1.6e9,
    rho: 905,
    nu: 0.42,
    eta: 0.09,
    note: '단일 PP 1.3~1.8 GPa. 광물 충전 PP 는 E 가 2배 가까이, η 0.06~0.12',
  },
  kevlar: {
    name: '케블라 (아라미드 복합)',
    E: 20e9,
    rho: 1350,
    nu: 0.3,
    eta: 0.03,
    note: '직물 + 수지 복합재의 면내 값. 직조·수지 비율에 따라 E 15~35 GPa, η 0.02~0.05',
  },
  carbon: {
    name: '카본 복합',
    E: 60e9,
    rho: 1550,
    nu: 0.3,
    eta: 0.015,
    note: '직조 CFRP 면내 값 (단방향 섬유 방향은 100 GPa 이상). E 40~70 GPa, η 0.01~0.02',
  },
  aluminum: {
    name: '알루미늄',
    E: 69e9,
    rho: 2700,
    nu: 0.33,
    eta: 0.003,
    note: '합금 차이 작음 (E 68~72 GPa). 순수 η ~1e-3, 아노다이징·코팅 진동판 0.002~0.005',
  },
  magnesium: {
    name: '마그네슘 합금',
    E: 45e9,
    rho: 1770,
    nu: 0.29,
    eta: 0.01,
    note: 'AZ 계열 합금. c 는 알루미늄과 비슷하고 η 가 몇 배 큼 (0.005~0.02, 합금·열처리 의존)',
  },
  titanium: {
    name: '티타늄',
    E: 110e9,
    rho: 4500,
    nu: 0.32,
    eta: 0.002,
    note: '상업용 순 티타늄 E 105~120 GPa. 무거워서 c 는 알루미늄 수준',
  },
  beryllium: {
    name: '베릴륨',
    E: 287e9,
    rho: 1850,
    nu: 0.032,
    eta: 0.004,
    note: 'E 287~303 GPa, ν 0.03~0.08 (아주 작음). η 는 자료마다 0.002~0.01',
  },
  ceramic: {
    name: '세라믹 (알루미나)',
    E: 370e9,
    rho: 3900,
    nu: 0.22,
    eta: 0.0015,
    note: '순도 96~99.5 % 알루미나 E 300~390 GPa. 내부 손실 아주 작음 (1e-4~3e-3)',
  },
  diamond: {
    name: '다이아몬드 (CVD)',
    E: 1050e9,
    rho: 3510,
    nu: 0.07,
    eta: 0.001,
    note: '다결정 CVD 막 E 1000~1140 GPa, ν 0.07~0.1. η 는 측정 자료가 드묾 (≲ 1e-3 으로 봄)',
  },
  silk: {
    name: '실크 (도프 처리 직물)',
    E: 1.0e9,
    rho: 1100,
    nu: 0.35,
    eta: 0.25,
    note: '직물 + 코팅(도프) 의 겉보기 값. 도프 양에 따라 E 0.3~3 GPa, η 0.15~0.4 (편차 아주 큼)',
  },
}

export type DiaphragmShape = 'cone' | 'dome' | 'ribbon'

/** 진동판 설계 (scene DiaphragmSpec + geometry.diaphragm) */
export interface DiaphragmDesign {
  readonly material: DiaphragmMaterialId
  /** 두께 [m] */
  readonly thickness: number
  readonly shape: DiaphragmShape
}

/** 판 위상 속도 c_p = √(E/(ρ(1 − ν²))) [m/s] (얇은 판의 굽힘·면내 강성에 공통으로 들어가는 속도) */
export function platePhaseVelocity(m: DiaphragmMaterial): number {
  return Math.sqrt(m.E / (m.rho * (1 - m.nu * m.nu)))
}

/** 분리되는 바깥 몫 (질량·면적 공통, 모델 설명 참고) */
export const BREAKUP_OUTER_FRACTION = 0.5
/** 진동판 실제 면적 / Sd */
export const DIAPHRAGM_AREA_FACTOR: Readonly<Record<'cone' | 'dome', number>> = { cone: 1.13, dome: 1.0 }
/** 고정 원판 첫 축대칭 모드 λ² (Leissa, Vibration of Plates) */
export const CLAMPED_PLATE_LAMBDA2 = 10.2158

/** 보정 기준점 하나 */
export interface BreakupAnchor {
  readonly material: DiaphragmMaterialId
  readonly thickness: number
  readonly Sd: number
  /** 공기 제외 진동 질량 [kg] */
  readonly Mmd: number
  /** 첫 브레이크업 주파수 [Hz] */
  readonly fBu: number
  /** 자유 2질량계 봉우리 높이 [dB] */
  readonly peakDb: number
}

export const BREAKUP_ANCHORS: Readonly<Record<'cone' | 'dome', BreakupAnchor>> = {
  cone: { material: 'aluminum', thickness: 0.2e-3, Sd: 0.0132, Mmd: 0.022, fBu: 5500, peakDb: 10 },
  dome: { material: 'aluminum', thickness: 40e-6, Sd: 8.5e-4, Mmd: 0.176e-3, fBu: 25000, peakDb: 10 },
}

/** 형태별 계수: ω_c = (c_p/a)·√(κ_m² + (κ_b·h/a)²), η = η_재질 + edgeImpedance/(ρ·h·c_p) */
export interface BreakupCoefficients {
  readonly kappaM: number
  readonly kappaB: number
  /** 등가 테두리 임피던스 Z_t [kg/(m·s)] */
  readonly edgeImpedance: number
}

/** 진동판 파동 임피던스 ρ·h·c_p [kg/(m·s)] (길이당) */
export function diaphragmWaveImpedance(material: DiaphragmMaterialId, thickness: number): number {
  const m = DIAPHRAGM_MATERIALS[material]
  return m.rho * thickness * platePhaseVelocity(m)
}

/** 결합 손실계수 η = η_재질 + Z_t/(ρ·h·c_p) */
export function breakupLossFactor(design: DiaphragmDesign): number {
  if (design.shape === 'ribbon') return 0
  const z = diaphragmWaveImpedance(design.material, design.thickness)
  return DIAPHRAGM_MATERIALS[design.material].eta + BREAKUP_COEFFICIENTS[design.shape].edgeImpedance / z
}

/** 2질량계 전체 값 (회로에 들어가는 그대로) */
export interface TwoMass {
  /** 코일 쪽 질량 [kg] */
  readonly m1: number
  /** 바깥 질량 [kg] */
  readonly m2: number
  /** 코일 쪽 / 바깥 방사 면적 [m²] */
  readonly S1: number
  readonly S2: number
  /** 결합 강성 [N/m] */
  readonly k: number
  /** 결합 손실계수 */
  readonly eta: number
}

/** 진동판 질량 m_d = ρ·h·(면적 계수)·Sd [kg] (리본은 계수 1) */
export function diaphragmMass(design: DiaphragmDesign, Sd: number): number {
  const m = DIAPHRAGM_MATERIALS[design.material]
  const af = design.shape === 'ribbon' ? 1 : DIAPHRAGM_AREA_FACTOR[design.shape]
  return m.rho * design.thickness * af * Sd
}

/** m1 고정 시 m2 의 각주파수 ω_c [rad/s] */
function clampedOmega(mat: DiaphragmMaterial, h: number, a: number, kappaM: number, kappaB: number): number {
  return (platePhaseVelocity(mat) / a) * Math.hypot(kappaM, (kappaB * h) / a)
}

/** 질량·면적만 (강성은 아직) */
function splitMasses(design: DiaphragmDesign, Sd: number, Mmd: number, label: string) {
  const md = diaphragmMass(design, Sd)
  if (!(md < Mmd)) throw new Error(`${label}: 진동판 질량 ${md} kg 이 공기 제외 진동 질량 Mmd ${Mmd} kg 이상`)
  const m2 = BREAKUP_OUTER_FRACTION * md
  const S2 = BREAKUP_OUTER_FRACTION * Sd
  return { m1: Mmd - m2, m2, S1: Sd - S2, S2 }
}

/** f_bu = (1/2π)·√(k(m1 + m2)/(m1·m2)) [Hz] */
export function breakupFrequency(t: TwoMass): number {
  return Math.sqrt((t.k * (t.m1 + t.m2)) / (t.m1 * t.m2)) / (2 * Math.PI)
}

/**
 * 자유 2질량계 (공기·서스펜션 없음, 같은 힘) 의 체적속도 비 G = U/U_강체 (U_강체 = Sd·F/(jω(m1 + m2))).
 *   G = σ/φ + H·(φ − σ)/φ,  H = u2/u_cm = k(1 + jη)/(k(1 + jη) − ω²μ)
 *   φ = m1/M, σ = S1/Sd, μ = m1·m2/M (환산 질량).  ω → 0: G → 1,  ω → ∞: G → σ/φ.
 */
export function breakupGain(t: TwoMass, f: number): Complex {
  const M = t.m1 + t.m2
  const phi = t.m1 / M
  const sigma = t.S1 / (t.S1 + t.S2)
  const mu = (t.m1 * t.m2) / M
  const w = 2 * Math.PI * f
  const kc = new Complex(t.k, t.k * t.eta)
  const H = kc.div(kc.sub(w * w * mu))
  return H.scale((phi - sigma) / phi).add(sigma / phi)
}

/** 자유 2질량계 봉우리: max |G| 의 주파수 [Hz] 와 높이 [dB] (0.3~3 f_bu 격자 + 황금분할) */
export function breakupPeak(t: TwoMass): { f: number; db: number } {
  const f0 = breakupFrequency(t)
  const g = (f: number) => breakupGain(t, f).abs()
  const N = 600
  let best = 0
  let bestF = f0
  for (let i = 0; i <= N; i++) {
    const f = f0 * 10 ** (-0.5 + i / N)
    const v = g(f)
    if (v > best) {
      best = v
      bestF = f
    }
  }
  const r = 10 ** (1 / N)
  let lo = bestF / r
  let hi = bestF * r
  const gr = (Math.sqrt(5) - 1) / 2
  for (let i = 0; i < 80; i++) {
    const x1 = hi - gr * (hi - lo)
    const x2 = lo + gr * (hi - lo)
    if (g(x1) > g(x2)) hi = x2
    else lo = x1
  }
  const f = (lo + hi) / 2
  return { f, db: 20 * Math.log10(Math.max(best, g(f))) }
}

/** 기준점에서 형태별 계수 계산 (κ: 닫힌식, Z_t: 봉우리 높이 이분법) */
function calibrate(shape: 'cone' | 'dome'): BreakupCoefficients {
  const A = BREAKUP_ANCHORS[shape]
  const mat = DIAPHRAGM_MATERIALS[A.material]
  const a = Math.sqrt(A.Sd / Math.PI)
  const h = A.thickness
  const cp = platePhaseVelocity(mat)
  const s = splitMasses({ material: A.material, thickness: h, shape }, A.Sd, A.Mmd, `기준점 ${shape}`)
  // f_bu = ω_c·√(1 + m2/m1)/2π
  const wc = (2 * Math.PI * A.fBu) / Math.sqrt(1 + s.m2 / s.m1)
  let kappaM = 0
  let kappaB: number
  if (shape === 'cone') {
    kappaB = CLAMPED_PLATE_LAMBDA2 / Math.sqrt(12)
    const total = (wc * a) / cp
    const bend = (kappaB * h) / a
    if (!(total > bend)) throw new Error('기준점 콘: 굽힘 항만으로 기준 주파수를 넘음')
    kappaM = Math.sqrt(total * total - bend * bend)
  } else {
    kappaB = (wc * a * a) / (h * cp)
  }
  const k = s.m2 * wc * wc
  const zc = diaphragmWaveImpedance(A.material, h)
  const peak = (eta: number) => breakupPeak({ ...s, k, eta: mat.eta + eta }).db
  // η_테두리 이분법 (봉우리는 η 에 대해 단조 감소)
  let lo = 0
  let hi = 2
  if (peak(lo) <= A.peakDb) throw new Error(`기준점 ${shape}: 재질 감쇠만으로 봉우리가 기준보다 낮음`)
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2
    if (peak(mid) > A.peakDb) lo = mid
    else hi = mid
  }
  return { kappaM, kappaB, edgeImpedance: ((lo + hi) / 2) * zc }
}

/** 형태별 보정 계수 (모듈 로드 때 기준점에서 계산) */
export const BREAKUP_COEFFICIENTS: Readonly<Record<'cone' | 'dome', BreakupCoefficients>> = {
  cone: calibrate('cone'),
  dome: calibrate('dome'),
}

/**
 * 진동판 설계 + 진동판 반경·Sd·Mmd → 2질량계. 리본이면 null (강체).
 * @param Mmd 공기 제외 진동 질량 [kg]
 */
export function twoMassFor(design: DiaphragmDesign, Sd: number, Mmd: number, label = 'driver'): TwoMass | null {
  if (design.shape === 'ribbon') return null
  if (!(design.thickness > 0)) throw new Error(`${label}: 진동판 두께는 양수`)
  const mat = DIAPHRAGM_MATERIALS[design.material]
  const co = BREAKUP_COEFFICIENTS[design.shape]
  const s = splitMasses(design, Sd, Mmd, label)
  const wc = clampedOmega(mat, design.thickness, Math.sqrt(Sd / Math.PI), co.kappaM, co.kappaB)
  return { ...s, k: s.m2 * wc * wc, eta: breakupLossFactor(design) }
}

/** 드라이버의 2질량계 (breakup 없으면 null) — 회로와 같은 m1 = Mmd − m2, S1 = Sd − S2 */
export function driverTwoMass(d: Driver, air: Air): TwoMass | null {
  const bu = d.breakup
  if (!bu) return null
  return { m1: movingMassWithoutAir(d, air) - bu.m2, m2: bu.m2, S1: d.Sd - bu.S2, S2: bu.S2, k: bu.k, eta: bu.eta }
}

/**
 * 드라이버에 진동판 재질을 입힌다 (T/S 는 그대로 — 이 재질로 만든 상태의 측정값으로 본다).
 * 리본이면 그대로 반환 (강체).
 */
export function withBreakup(d: Driver, design: DiaphragmDesign, air: Air): Driver {
  const t = twoMassFor(design, d.Sd, movingMassWithoutAir(d, air), d.name)
  if (!t) return d
  const breakup: BreakupParams = { m2: t.m2, S2: t.S2, k: t.k, eta: t.eta }
  return { ...d, breakup }
}

