import type { Air } from './air'
import { Complex } from './complex'
import { movingMassWithoutAir, type BreakupParams, type Driver, type SurroundNode } from './driver'

/**
 * 진동판 재질 표와 분할 진동(브레이크업) 모델 설계: 2질량 (보정·기준) → 동심 N 링 사다리 (회로에 쓰는 것).
 *
 * 2질량 (twoMassFor, 보정 기준)
 *   코일 쪽 질량 m1 = Mmd − m2 ─ 결합 스프링 k(1 + jη) ─ 바깥 질량 m2.  방사 = S1·u1 + S2·u2.
 *   저주파에서는 강체 피스톤, f_bu = (1/2π)·√(k(m1 + m2)/(m1·m2)) 에서 봉우리, 그 위로 m2 가 분리.
 *   모드가 하나뿐이라 봉우리 위에서 S1·u1 과 S2·u2 의 상쇄가 한 주파수에 몰려 깊은 반공진 딥 + 회복이 생긴다
 *   (AL-165: 7.2 kHz −14 dB 뒤 10 kHz 회복). 실제 콘은 모드가 겹치고 위치마다 위상이 퍼져 "봉우리 뒤 하락" 이 된다.
 *
 * 동심 N 링 (ringChainFor / withBreakup, 회로: driverCircuit 의 2포트 축약)
 *   면적 좌표 x (콘 r²/a², 돔 1 − r²/a²; 코일 0 → 먼 끝 1) 를 N − 1 등분해 마디마다 집중 질량·방사 면적
 *   (양 끝 반 칸), 링 0 에 코일·보빈 (Mmd − m_d) 을 더한다. 이웃 링은 같은 구간 강성 (N − 1)·K0 (x 에 대해 균일한 현
 *   = 원주 변형으로 반경이 작을수록 단단한 콘 막 강성의 근사). K0 의 크기·재질 의존은 아래 2질량 강성 ω_c 그대로,
 *   N 마다 첫 모드가 같은 기준점에 오도록 배율 하나만 보정 → 고차 모드는 이 현 모델이 예측. N = 2 면 2질량과 같다.
 *   서스펜션 30 % (서라운드 몫) 는 콘의 마지막 링에, 나머지는 코일 링 (driverCircuit).
 *
 * 테두리 손실의 위치 (링 모델)
 *   2질량의 η_테두리 를 링 스프링에 가중 w(x) (평균 1) 로 나눠 준다. 콘: w = 3x² — 바깥으로 가는 굽힘·막 파동을
 *   고무 서라운드·접착부가 감쇠 종단으로 흡수 (흡수층처럼 손실을 서서히 키워야 손실 경계 자체의 반사가 작다).
 *   그래서 금속 콘은 바깥 링들이 고차 모드에서 위상이 퍼진 채 흡수돼 단일 딥 없이 하락한다. 대신 첫 모드의 변형은
 *   (무거운 코일 쪽 끝) 코일 근처에 몰려 있어 거의 재질 η 만 받는다 → 종이·PP 처럼 η_테두리 가 큰 재질도 첫 봉우리는
 *   2질량보다 높다 (PB-165: 회로 +1.1 → +3.9 dB @ 2.3 kHz) — 실제 종이 콘에도 흔한 브레이크업 혹. 균일 손실을 섞으면
 *   종이는 완만해지지만 금속 딥이 10 kHz 로 옮겨 가 되살아나서 쓰지 않는다. 돔: 서라운드가 코일 테두리 → w = 3(1 − x)².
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
 *   봉우리 높이 = 자유 2질량계·링 사다리 (공기·서스펜션 없음, 힘 구동) 에서 max |U/U_강체| (breakupPeak, ringPeak).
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
  return peakSearch((f) => breakupGain(t, f).abs(), breakupFrequency(t))
}

/**
 * f0·10^(−0.5 … 0.5) 로그 격자 (600 칸, fMax 위는 건너뜀) 에서 최대 g 를 찾고 황금분할로 다듬는다.
 * 반환: 주파수 [Hz], 20·log10(최대) [dB].
 */
function peakSearch(g: (f: number) => number, f0: number, fMax = Infinity): { f: number; db: number } {
  const N = 600
  let best = 0
  let bestF = f0
  for (let i = 0; i <= N; i++) {
    const f = f0 * 10 ** (-0.5 + i / N)
    if (f > fMax) break
    const v = g(f)
    if (v > best) {
      best = v
      bestF = f
    }
  }
  const r = 10 ** (1 / N)
  let lo = bestF / r
  let hi = Math.min(bestF * r, fMax)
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

// ── 동심 링 모델 ──────────────────────────────────────────────────────────────

/**
 * 기본 링 개수 N (코일 링 포함). 근거: N = 128 대비 라이브러리 전체 20 Hz–20 kHz 에서 강체 −20 dB 위 ≤ 0.2 dB
 * (N = 24 는 종이·PP 대형 우퍼에서 ~0.9 dB). 회로는 2포트로 줄여 넣어 스윕 시간은 N 과 거의 무관 (scene/breakup.test).
 */
export const BREAKUP_RING_COUNT = 48

/**
 * 서스펜션 (1/Cms, Rms) 중 서라운드 몫. 콘: 마지막 링 (스파이더가 복원력 60~80 % 인 경우가 흔해 대표값 0.3),
 * 돔: 서라운드가 코일 테두리에 붙어 링 0 → 0.
 */
export const SURROUND_SUSPENSION_SHARE: Readonly<Record<'cone' | 'dome', number>> = { cone: 0.3, dome: 0 }

/** 링 사다리 전체 (링 0 = 코일 링 포함). m, S 는 N 개, k, eta 는 N − 1 개 (k[i] = 링 i ↔ i + 1) */
export interface RingChain {
  readonly m: readonly number[]
  readonly S: readonly number[]
  readonly k: readonly number[]
  readonly eta: readonly number[]
}

/** 링 수별 보정 계수: 결합 강성 배율 (2질량 k 기준), 등가 테두리 임피던스 Z_t [kg/(m·s)] */
export interface RingCoefficients {
  readonly stiffnessScale: number
  readonly edgeImpedance: number
}

/**
 * 테두리 손실 가중 w(x) (∫₀¹ w dx = 1) 의 구간 [xa, xb] 평균. x = 코일에서 잰 면적 좌표.
 *   콘: w = 3x² (서라운드·접착부가 있는 바깥 끝 x = 1 에 몰림), 돔: w = 3(1 − x)² (서라운드가 코일 테두리 x = 0)
 */
function edgeLossWeight(shape: 'cone' | 'dome', xa: number, xb: number): number {
  return shape === 'cone' ? (xb ** 3 - xa ** 3) / (xb - xa) : ((1 - xa) ** 3 - (1 - xb) ** 3) / (xb - xa)
}

type ShapedDesign = DiaphragmDesign & { readonly shape: 'cone' | 'dome' }

/** 링 사다리 만들기 (보정 계수를 직접 받음) */
function buildRingChain(
  design: ShapedDesign,
  Sd: number,
  Mmd: number,
  N: number,
  co: RingCoefficients,
  label: string,
): RingChain {
  if (!(Number.isInteger(N) && N >= 2)) throw new Error(`${label}: 링 개수 N 은 2 이상 정수`)
  if (!(design.thickness > 0)) throw new Error(`${label}: 진동판 두께는 양수`)
  const mat = DIAPHRAGM_MATERIALS[design.material]
  const md = diaphragmMass(design, Sd)
  if (!(md < Mmd)) throw new Error(`${label}: 진동판 질량 ${md} kg 이 공기 제외 진동 질량 Mmd ${Mmd} kg 이상`)
  const b = BREAKUP_COEFFICIENTS[design.shape]
  const wc = clampedOmega(mat, design.thickness, Math.sqrt(Sd / Math.PI), b.kappaM, b.kappaB)
  // 2질량 결합 강성 k₂ = ½m_d·ω_c² 를 연속 현 장력 K0 = s·k₂ 로 보고, N − 1 등분 구간 강성 = (N − 1)·K0
  const kSeg = co.stiffnessScale * (N - 1) * BREAKUP_OUTER_FRACTION * md * wc * wc
  const etaEdge = co.edgeImpedance / diaphragmWaveImpedance(design.material, design.thickness)
  const seg = 1 / (N - 1)
  const m = [0]
  const S = [0]
  const k: number[] = []
  const eta: number[] = []
  for (let i = 1; i < N; i++) {
    const w = i === N - 1 ? seg / 2 : seg
    m.push(md * w)
    S.push(Sd * w)
    k.push(kSeg)
    eta.push(mat.eta + etaEdge * edgeLossWeight(design.shape, (i - 1) * seg, i * seg))
  }
  // 링 0 = 나머지 (회로와 같은 계산: Mmd − Σ, Sd − Σ)
  m[0] = Mmd - m.reduce((a, x) => a + x, 0)
  S[0] = Sd - S.reduce((a, x) => a + x, 0)
  return { m, S, k, eta }
}

/**
 * 비감쇠 자유 사다리 (공기·서스펜션 없음) 의 강체 모드 위 고유진동수 [Hz] 를 낮은 것부터 count 개.
 * K·v = ω²·M·v → 대칭 삼중대각 M^(−½)·K·M^(−½) 의 Sturm 수열 + 이분법 (기계 정밀도까지).
 */
export function ringModeFrequencies(c: RingChain, count: number): number[] {
  const N = c.m.length
  const a = c.m.map((mi, i) => ((i > 0 ? c.k[i - 1] : 0) + (i < N - 1 ? c.k[i] : 0)) / mi)
  const b2 = c.k.map((ki, i) => (ki * ki) / (c.m[i] * c.m[i + 1]))
  // λ 보다 작은 고유값 개수 (LDLᵀ 피벗 부호)
  const below = (lam: number) => {
    let n = 0
    let d = 1
    for (let i = 0; i < N; i++) {
      d = a[i] - lam - (i > 0 ? b2[i - 1] / d : 0)
      if (d === 0) d = -Number.MIN_VALUE
      if (d < 0) n++
    }
    return n
  }
  // Gershgorin 위 한계
  let top = 0
  for (let i = 0; i < N; i++)
    top = Math.max(top, a[i] + (i > 0 ? Math.sqrt(b2[i - 1]) : 0) + (i < N - 1 ? Math.sqrt(b2[i]) : 0))
  const out: number[] = []
  for (let j = 1; j <= Math.min(count, N - 1); j++) {
    let lo = 0
    let hi = top
    for (;;) {
      const mid = (lo + hi) / 2
      if (mid <= lo || mid >= hi) break
      if (below(mid) >= j + 1) hi = mid
      else lo = mid
    }
    out.push(Math.sqrt(hi) / (2 * Math.PI))
  }
  return out
}

/**
 * 사다리 한 마디에 덧붙는 요소 (서라운드 마디를 슈어 보수로 지운 것): 대각 += z, 그 마디의 압력 면적 += s (복소).
 */
export interface RingAttachment {
  readonly node: number
  readonly z: Complex
  readonly s: Complex
}

/**
 * 서라운드 마디 (SurroundNode) 를 지운 붙음 마디 요소. 마디 식 (jωm + Zk)·u_n − Zk·u_j = −S_n·Δp 에서
 *   u_n = (Zk·u_j − S_n·Δp)/D,  D = jωm + Zk,  Zk = k(1 + jη)/(jω)
 * → 붙음 마디 대각 += Zk·jωm/D, 압력 면적 += Zk·S_n/D, 체적속도에 u_n·S_n (= 같은 면적 × u_j − S_n²/D·Δp).
 * 저주파 (Zk → ∞) 에서 z → jωm, s → S_n (같이 움직이는 질량·면적), 자체 공진 위에서 s 의 부호가 바뀜 (반대 위상).
 */
export function surroundAttachment(
  sur: SurroundNode,
  rings: number,
  omega: number,
): RingAttachment & { readonly Zk: Complex; readonly D: Complex } {
  const Zk = new Complex((sur.k * sur.eta) / omega, -sur.k / omega)
  const jwm = new Complex(0, omega * sur.m)
  const D = jwm.add(Zk)
  return { node: sur.atCoil ? 0 : rings - 1, z: Zk.mul(jwm).div(D), s: Zk.mul(sur.S).div(D), Zk, D }
}

/** 링 사다리 기본 해 (실수·허수 따로): y = Z⁻¹·e₀, w = Z⁻¹·S (w 는 요청했을 때만) */
export interface RingSolution {
  readonly yRe: Float64Array
  readonly yIm: Float64Array
  readonly wRe?: Float64Array
  readonly wIm?: Float64Array
}

/**
 * 링 사다리 기계 임피던스 (속도 기준) Z·u = F·e₀ − Δp·S 의 기본 해 y = Z⁻¹e₀ (코일 힘), w = Z⁻¹S (압력).
 *   Z_ii = jω·m_i + Zk_i + Zk_{i+1} (+ ground: 마지막 링 → 땅 임피던스), Z_{i,i+1} = −Zk_{i+1}, Zk = k(1 + jη)/(jω)
 * 대칭 삼중대각 Thomas (피벗 없음). Re Z = 손실 라플라시안 (η > 0) 이라 앞쪽 부분행렬은 접지 스프링으로 실수부가
 * 양정치 → 피벗이 0 이 되지 않는다. 전체 행렬은 강체 모드 jω·M (+ ground) 로 정칙 (ω > 0).
 */
export function solveRingChain(
  c: RingChain,
  omega: number,
  ground?: Complex,
  withArea = false,
  attach?: RingAttachment,
): RingSolution {
  const N = c.m.length
  const iw = 1 / omega
  const cRe = new Float64Array(N)
  const cIm = new Float64Array(N)
  const yRe = new Float64Array(N)
  const yIm = new Float64Array(N)
  const wRe = withArea ? new Float64Array(N) : undefined
  const wIm = withArea ? new Float64Array(N) : undefined
  let pRe = 0
  let pIm = 0
  for (let i = 0; i < N; i++) {
    // 비대각 o_i = −Zk_{i+1} = −(η·k/ω − j·k/ω)
    const oRe = i < N - 1 ? -c.eta[i] * c.k[i] * iw : 0
    const oIm = i < N - 1 ? c.k[i] * iw : 0
    let dRe = -pRe - oRe
    let dIm = omega * c.m[i] - pIm - oIm
    if (i === N - 1 && ground) {
      dRe += ground.re
      dIm += ground.im
    }
    const at = attach !== undefined && i === attach.node
    if (at) {
      dRe += attach.z.re
      dIm += attach.z.im
    }
    let rRe = i === 0 ? 1 : 0
    let rIm = 0
    let sRe = at ? c.S[i] + attach.s.re : c.S[i]
    let sIm = at ? attach.s.im : 0
    if (i > 0) {
      // d −= o_{i−1}·c'_{i−1},  r −= o_{i−1}·r'_{i−1}
      dRe -= pRe * cRe[i - 1] - pIm * cIm[i - 1]
      dIm -= pRe * cIm[i - 1] + pIm * cRe[i - 1]
      rRe -= pRe * yRe[i - 1] - pIm * yIm[i - 1]
      rIm -= pRe * yIm[i - 1] + pIm * yRe[i - 1]
      if (wRe && wIm) {
        sRe -= pRe * wRe[i - 1] - pIm * wIm[i - 1]
        sIm -= pRe * wIm[i - 1] + pIm * wRe[i - 1]
      }
    }
    const den = dRe * dRe + dIm * dIm
    cRe[i] = (oRe * dRe + oIm * dIm) / den
    cIm[i] = (oIm * dRe - oRe * dIm) / den
    yRe[i] = (rRe * dRe + rIm * dIm) / den
    yIm[i] = (rIm * dRe - rRe * dIm) / den
    if (wRe && wIm) {
      wRe[i] = (sRe * dRe + sIm * dIm) / den
      wIm[i] = (sIm * dRe - sRe * dIm) / den
    }
    pRe = oRe
    pIm = oIm
  }
  for (let i = N - 2; i >= 0; i--) {
    const re = yRe[i] - (cRe[i] * yRe[i + 1] - cIm[i] * yIm[i + 1])
    yIm[i] -= cRe[i] * yIm[i + 1] + cIm[i] * yRe[i + 1]
    yRe[i] = re
    if (wRe && wIm) {
      const wr = wRe[i] - (cRe[i] * wRe[i + 1] - cIm[i] * wIm[i + 1])
      wIm[i] -= cRe[i] * wIm[i + 1] + cIm[i] * wRe[i + 1]
      wRe[i] = wr
    }
  }
  return { yRe, yIm, wRe, wIm }
}

/**
 * 자유 사다리 (공기·서스펜션 없음, 코일 링에 힘 F) 의 체적속도 비 G = U/U_강체.
 *   u = Z⁻¹·e₀·F,  U = Σ S_i·u_i,  U_강체 = Sd·F/(jω·M)  →  G = jω·M·(Sᵀy)/Sd
 * 링 1개 (N = 2) 면 breakupGain 과 같다.
 */
export function ringGain(c: RingChain, f: number): Complex {
  const w = 2 * Math.PI * f
  const { yRe, yIm } = solveRingChain(c, w)
  let M = 0
  let Sd = 0
  let uRe = 0
  let uIm = 0
  for (let i = 0; i < c.m.length; i++) {
    M += c.m[i]
    Sd += c.S[i]
    uRe += c.S[i] * yRe[i]
    uIm += c.S[i] * yIm[i]
  }
  // jω·M/Sd·(uRe + j·uIm)
  const g = (w * M) / Sd
  return new Complex(-g * uIm, g * uRe)
}

/** 자유 사다리 첫 봉우리: 첫 모드 f1 둘레 max |G| (f1·10^±0.5, 둘째 모드가 있으면 √(f1·f2) 아래만) */
export function ringPeak(c: RingChain): { f: number; db: number } {
  const [f1, f2] = ringModeFrequencies(c, 2)
  return peakSearch((f) => ringGain(c, f).abs(), f1, f2 === undefined ? Infinity : Math.sqrt(f1 * f2))
}

const RING_COEFFICIENTS = new Map<string, RingCoefficients>()

/**
 * 링 수 N 별 보정 (2질량과 같은 기준점): 첫 모드 = 기준 f_bu 가 되도록 강성 배율 (모든 스프링 비례 → ω² ∝ 배율,
 * 닫힌식), 첫 봉우리 = 기준 높이가 되도록 Z_t (이분법). N = 2 는 2질량 보정과 같은 값 (배율 1, 같은 Z_t).
 */
export function ringCoefficients(shape: 'cone' | 'dome', N: number): RingCoefficients {
  const key = `${shape}:${N}`
  const hit = RING_COEFFICIENTS.get(key)
  if (hit) return hit
  const A = BREAKUP_ANCHORS[shape]
  const design = { material: A.material, thickness: A.thickness, shape }
  const label = `기준점 ${shape}`
  const unit = buildRingChain(design, A.Sd, A.Mmd, N, { stiffnessScale: 1, edgeImpedance: 0 }, label)
  const stiffnessScale = (A.fBu / ringModeFrequencies(unit, 1)[0]) ** 2
  const zc = diaphragmWaveImpedance(A.material, A.thickness)
  const peak = (etaEdge: number) =>
    ringPeak(buildRingChain(design, A.Sd, A.Mmd, N, { stiffnessScale, edgeImpedance: etaEdge * zc }, label)).db
  // 평균 테두리 η 범위 (봉우리는 η 에 대해 단조 감소)
  let lo = 0
  let hi = 4
  if (peak(lo) <= A.peakDb) throw new Error(`${label}: 재질 감쇠만으로 봉우리가 기준보다 낮음 (N = ${N})`)
  if (peak(hi) > A.peakDb) throw new Error(`${label}: 테두리 손실 범위 안에서 기준 봉우리까지 못 낮춤 (N = ${N})`)
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (peak(mid) > A.peakDb) lo = mid
    else hi = mid
  }
  const co = { stiffnessScale, edgeImpedance: ((lo + hi) / 2) * zc }
  RING_COEFFICIENTS.set(key, co)
  return co
}

/**
 * 진동판 설계 + Sd·Mmd → N 링 사다리 (리본이면 null = 강체).
 * 링 나누기: 면적 좌표 x (콘 x = r²/a², 돔 x = 1 − r²/a²: 둘 다 코일에서 0) 를 N − 1 등분한 마디에 집중 질량
 * (양 끝 마디는 반 칸) → 링 0 = 코일·보빈 + 첫 반 칸. 결합은 x 에 대해 균일한 현 (구간 강성 같음), 손실은
 * 재질 η + 테두리 가중 η (edgeLossWeight). N = 2 면 m2 = ½m_d, S2 = ½Sd, 2질량 k·η 그대로 (twoMassFor 와 같음).
 * @param Mmd 공기 제외 진동 질량 [kg]
 */
export function ringChainFor(
  design: DiaphragmDesign,
  Sd: number,
  Mmd: number,
  N = BREAKUP_RING_COUNT,
  label = 'driver',
): RingChain | null {
  const { shape } = design
  if (shape === 'ribbon') return null
  return buildRingChain({ ...design, shape }, Sd, Mmd, N, ringCoefficients(shape, N), label)
}

/** 드라이버의 링 사다리 (breakup 없으면 null) — 회로와 같은 링 0 = Mmd − Σm, Sd − ΣS */
export function driverRingChain(d: Driver, air: Air): RingChain | null {
  const bu = d.breakup
  if (!bu) return null
  const r = bu.rings
  // 서라운드 마디가 있으면 그 질량·면적도 링 0 에서 뺀다 (저주파에서 같이 움직여 Mmd·Sd 에 들어 있음)
  const mo = r.reduce((a, x) => a + x.m, 0) + (bu.surround?.m ?? 0)
  const So = r.reduce((a, x) => a + x.S, 0) + (bu.surround?.S ?? 0)
  return {
    m: [movingMassWithoutAir(d, air) - mo, ...r.map((x) => x.m)],
    S: [d.Sd - So, ...r.map((x) => x.S)],
    k: r.map((x) => x.k),
    eta: r.map((x) => x.eta),
  }
}

/**
 * 드라이버에 진동판 재질을 입힌다 (T/S 는 그대로 — 이 재질로 만든 상태의 측정값으로 본다).
 * 리본이면 그대로 반환 (강체). N = 링 개수 (코일 링 포함, 기본 BREAKUP_RING_COUNT).
 */
export function withBreakup(
  d: Driver,
  design: DiaphragmDesign,
  air: Air,
  N = BREAKUP_RING_COUNT,
  surround?: SurroundInput,
): Driver {
  const { shape } = design
  if (shape === 'ribbon') return d
  const c = buildRingChain({ ...design, shape }, d.Sd, movingMassWithoutAir(d, air), N, ringCoefficients(shape, N), d.name)
  const share = SURROUND_SUSPENSION_SHARE[shape]
  if (!surround) {
    const rings = c.k.map((k, i) => ({ m: c.m[i + 1], S: c.S[i + 1], k, eta: c.eta[i] }))
    const breakup: BreakupParams = share > 0 ? { rings, outerSuspensionShare: share } : { rings }
    return { ...d, breakup }
  }
  // 서라운드 마디가 Sd 의 S_n 을 가져가므로 진동판 링 면적을 (Sd − S_n)/Sd 로 줄인다 (링 0 이 음수가 되지 않게)
  const { mass, area, stiffness, loss } = surround
  if (!(mass > 0 && area > 0 && area < d.Sd && stiffness > 0 && loss >= 0)) throw new Error(`${d.name}: 서라운드 마디 값이 물리적이지 않음`)
  const scale = (d.Sd - area) / d.Sd
  const rings = c.k.map((k, i) => ({ m: c.m[i + 1], S: c.S[i + 1] * scale, k, eta: c.eta[i] }))
  const node: SurroundNode = { m: mass, S: area, k: stiffness, eta: loss, atCoil: shape === 'dome' }
  const breakup: BreakupParams = share > 0 ? { rings, outerSuspensionShare: share, surround: node } : { rings, surround: node }
  return { ...d, breakup }
}

/** 장면 DriverModel.surround 와 같은 모양 (sim 은 scene 을 import 하지 않음) */
export interface SurroundInput {
  readonly mass: number
  readonly area: number
  readonly stiffness: number
  readonly loss: number
}

