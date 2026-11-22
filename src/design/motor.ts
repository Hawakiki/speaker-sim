/**
 * 모터 (코일 + 자기 회로) 물리.
 *
 * 코일
 *   정렬 권선 (orthocyclic): 한 층 감은 수 = 감은 높이 / 절연 선 지름, 층마다 반지름 방향 두께 d_o·√3/2 (둘째 층부터 홈에 앉음).
 *   선 길이 = N·2π·r_mean (r_mean = 안 반지름 + 감은 두께/2), Re = ρ_e·L/A (20 °C). 질량 = 금속 + 피복 + 빈틈 접착제.
 *
 * 자기 회로 — 퍼미언스 (부하선) 법 (Moskowitz "Permanent Magnet Design and Application Handbook" 2판 4–5장,
 * Borwick 편 "Loudspeaker and Headphone Handbook" 3판 2장)
 *   자석 자속 Φ_m = B_m·A_m = σ·Φ_g (σ = 누설 계수 = 전체 퍼미언스 / 틈 퍼미언스),
 *   기자력 H_m·L_m = r·B_g·g/μ0 (r = 철 자기 저항 계수 1.15) → 퍼미언스 계수 P = B_m/(μ0·H_m) = (σ/r)(A_g/A_m)(L_m/g).
 *   P 와 감자 곡선의 교점이 동작점. 이 둘을 같이 풀면 에너지 식 B_g²·V_g/μ0 = (B_m·H_m)·V_m/(σ·r) 도 자동으로 성립한다.
 *   누설 퍼미언스는 Roters ("Electromagnetic Devices", 1941) 식 자속 경로 근사:
 *     틈 앞·뒤 가장자리 2·r_g·ln(1 + x/g) (판 모서리 ↔ 극 면, x = 극이 닿는 길이: 앞은 극이 판과 같은 높이라 g, 뒤는 자석 높이),
 *     페라이트 링 안쪽 (판 아래 ↔ 극, 동축 원통) π·L_m/ln(r_mi/r_p) (기자력이 아래로 갈수록 0 이라 ½),
 *     링 바깥 (윗판 ↔ 뒤판 테두리) 2·r_mo·[ln(1 + 2(t₁ + t₂)/L_m) + 0.8],
 *     네오디뮴·알니코 극 안 원판은 자석 옆 ↔ 컵 벽 (언더컷) π·L_m/ln(r_cup/r_m).
 *   2차원 경로 근사는 3차원으로 퍼지는 페라이트 링 바깥 누설을 다 못 잡아서 그 몫에 LEAKAGE_SCALE 을 곱해 문헌 대표 누설 계수
 *   (페라이트 바깥 링 σ ≈ 2–4, 극 안 네오디뮴 σ ≈ 1.3–2.5) 자릿수에 맞춘다. 극 안 원판이 최적 두께보다 길면 넘는 몫은
 *   일하지 않는 무게로 본다 (MagnetCircuit.workingHeight).
 *   철 포화: 윗판 안쪽 끝·극 (또는 극판 옆면) 의 최대 자속 밀도 B_fe 가 무릎 1.6 T 를 넘으면 부드럽게 꺾어
 *   B_fe' = 1.6 + 0.5·tanh((B_fe − 1.6)/0.5) (→ 2.1 T) 로 보고 틈 자속을 같은 비율로 줄인다 (철 구간 자기 저항이 커져
 *   기자력이 철에서 떨어지는 효과의 근사 — 자석 동작점 이동은 무시).
 *
 * 자석 모양 (입력은 질량뿐이라 흔한 비례로 정함)
 *   페라이트: 바깥 링, 두께 L_m = 0.34·V^(1/3) (카탈로그 링 100×45×17, 120×60×20, 156×80×20 등의 비례), 안지름 = 윗판
 *   안쪽 + 0.6·코일 반지름 + 1 mm (극 쪽 누설을 줄이는 빈틈), 바깥지름은 부피에서.
 *   네오디뮴·알니코: 극 안 원판 (지름 = 극 지름), 두께는 부피에서. 컵 벽은 설계 자속 밀도 1.5 T 로 두께를 정한다.
 *
 * 틈 자기장 모양 (Bl(x)·Le(x) 용): 축 z (뒤 +), 윗판 = [0, h_g] 에서 B_g 균일, 앞·뒤로 지수 꼬리 B_g·e^(−s/ℓ).
 *   ℓ_앞·ℓ_뒤 = h_g × (가장자리 퍼미언스 / 틈 퍼미언스) → 꼬리 자속이 위 누설 경로의 가장자리 자속과 같다.
 *   극이 판보다 뒤로 길어서 뒤 꼬리가 더 길다 → Bl(x) 는 코일이 안으로 (−x) 갈 때 덜 떨어진다 (흔한 측정 모양).
 */
import type { DriverDesign } from '../scene/types'
import { COIL_ADHESIVE_FILL, COIL_POLYMER, FORMER, insulatedDiameter, MAGNET, MU0, STEEL, WIRE } from './parts'

/** 철 자기 저항 계수 r (기자력 중 틈이 쓰는 몫의 역수, 포화 전 1.1–1.3) */
export const IRON_RELUCTANCE = 1.15
/** 틈 밖 누설 퍼미언스 배율 (위 주석) */
export const LEAKAGE_SCALE = 2.5
/** 페라이트 링 두께 / V^(1/3) */
export const FERRITE_THICKNESS_RATIO = 0.34

export interface CoilBuild {
  readonly layers: number
  /** 절연 선 지름 [m] */
  readonly dOut: number
  readonly turnsPerLayer: number
  readonly turns: number
  /** 감은 두께 (반지름 방향) [m] */
  readonly build: number
  /** 감은 안 반지름 (= 보빈 바깥) [m] */
  readonly rIn: number
  readonly rMean: number
  readonly wireLength: number
  readonly wireArea: number
  readonly Re: number
  readonly metalMass: number
  readonly polymerMass: number
  readonly mass: number
  /** 보빈 두께 [m] */
  readonly formerThickness: number
}

export function coilBuild(c: DriverDesign['coil']): CoilBuild {
  const layers = Math.max(1, Math.round(c.layers))
  const dOut = insulatedDiameter(c.wireDiameter)
  const turnsPerLayer = c.windingHeight / dOut
  const turns = layers * turnsPerLayer
  const build = dOut * (1 + ((layers - 1) * Math.sqrt(3)) / 2)
  const rIn = c.diameter / 2
  const rMean = rIn + build / 2
  const wireLength = turns * 2 * Math.PI * rMean
  const wireArea = (Math.PI * c.wireDiameter * c.wireDiameter) / 4
  const w = WIRE[c.wire]
  const Re = (w.resistivity * wireLength) / wireArea
  const metalMass = w.rho * wireArea * wireLength
  // 피복 (π/4·(d_o² − d²)) + 육방 칸 (√3/2·d_o²) 중 원 밖 빈틈의 접착제
  const insulation = (Math.PI / 4) * (dOut * dOut - c.wireDiameter * c.wireDiameter)
  const voids = (Math.sqrt(3) / 2 - Math.PI / 4) * dOut * dOut
  const polymerMass = COIL_POLYMER.rho * (insulation + COIL_ADHESIVE_FILL * voids) * wireLength
  const f = FORMER[c.former]
  const formerThickness = f.thickness * Math.min(2, Math.max(0.6, rIn / 0.0127))
  return {
    layers,
    dOut,
    turnsPerLayer,
    turns,
    build,
    rIn,
    rMean,
    wireLength,
    wireArea,
    Re,
    metalMass,
    polymerMass,
    mass: metalMass + polymerMass,
    formerThickness,
  }
}

/** 틈 한쪽 여유 [m]: 0.1 mm + 0.8 % 코일 반지름 + 1 % Xmech (큰 행정·큰 코일은 흔들림 여유가 더 필요) */
export function gapClearance(rIn: number, xmech: number): number {
  return 1e-4 + 0.008 * rIn + 0.01 * xmech
}

export interface GapGeometry {
  readonly clearance: number
  readonly rPole: number
  /** 윗판 (또는 컵 테두리) 안 반지름 [m] */
  readonly rPlate: number
  readonly width: number
  readonly rMid: number
  readonly height: number
}

export function gapGeometry(coil: CoilBuild, gapHeight: number, xmech: number): GapGeometry {
  const clearance = gapClearance(coil.rIn, xmech)
  const rPole = coil.rIn - coil.formerThickness - clearance
  const rPlate = coil.rIn + coil.build + clearance
  return { clearance, rPole, rPlate, width: rPlate - rPole, rMid: (rPole + rPlate) / 2, height: gapHeight }
}

/** 감자 곡선과 퍼미언스 계수 P 의 교점: h = H/Hc (작은 근, a = 0 이면 1/(β + 1)) */
export function operatingPoint(magnet: keyof typeof MAGNET, P: number): { B: number; H: number } {
  const m = MAGNET[magnet]
  const beta = (P * MU0 * m.Hc) / m.Br
  const b = beta + 1
  const h = 2 / (b + Math.sqrt(Math.max(0, b * b - 4 * m.a * beta)))
  return { B: m.Br * (1 - h) / (1 - m.a * h), H: h * m.Hc }
}

/** 부드러운 철 포화 B → B' (무릎 위 tanh 로 포화값에 다가감) */
export function ironSaturation(b: number): number {
  const k = STEEL.knee
  const w = STEEL.saturation - STEEL.knee
  return b <= k ? b : k + w * Math.tanh((b - k) / w)
}

export interface MagnetCircuit {
  /** 철 포화 뒤 틈 자속 밀도 [T] */
  readonly Bgap: number
  /** 포화 전 */
  readonly BgapLinear: number
  /** 철 최대 자속 밀도 (포화 전 값 — 무릎 판정용) [T] */
  readonly ironB: number
  readonly leakage: number
  readonly permeance: number
  readonly magnetB: number
  readonly magnetH: number
  /** 앞·뒤 가장자리 꼬리 길이 [m] */
  readonly fringeFront: number
  readonly fringeRear: number
  /** 자석 모양 */
  readonly inside: boolean
  readonly magnetHeight: number
  /** 자속을 내는 데 쓰이는 두께 (극 안 원판이 최적보다 두꺼우면 그 최적, 아니면 magnetHeight) [m] */
  readonly workingHeight: number
  readonly magnetOuter: number
  readonly magnetInner: number
  /** 뒤판 (또는 컵 바닥) 두께 [m] */
  readonly backPlate: number
  /** 모터 바깥 반지름 (판·컵) [m] */
  readonly outerRadius: number
  /** 컵 벽 안 반지름 (극 안 자석) [m] */
  readonly cupInner: number
  /** 철 질량 [kg] */
  readonly ironMass: number
}

export function magnetCircuit(d: DriverDesign['motor'], gap: GapGeometry, rIn: number): MagnetCircuit {
  const mag = MAGNET[d.magnet]
  const V = d.magnetMass / mag.rho
  const hg = gap.height
  const g = gap.width
  const Ag = 2 * Math.PI * gap.rMid * hg
  const Pg = Ag / g
  const inside = d.magnet !== 'ferrite'

  let Lm: number
  let Am: number
  let rMi = 0
  let rMo: number
  let cupInner = 0
  // 자석 두께 L 에서 누설 퍼미언스 (틈 밖, 가장자리 제외)
  let leakOf: (L: number) => number
  if (!inside) {
    Lm = FERRITE_THICKNESS_RATIO * Math.cbrt(V)
    Am = V / Lm
    rMi = gap.rPlate + 0.6 * rIn + 1e-3
    const ro = Math.sqrt(Am / Math.PI + rMi * rMi)
    rMo = ro
    // 안쪽 (동축 원통) 은 2차원 근사가 잘 맞아 배율 없이, 바깥 (3차원으로 퍼짐) 만 배율
    leakOf = (L) => (Math.PI * L) / Math.log(rMi / gap.rPole) + LEAKAGE_SCALE * 2 * ro * (Math.log(1 + (4 * hg) / L) + 0.8)
  } else {
    rMo = gap.rPole
    Am = Math.PI * rMo * rMo
    Lm = V / Am
    // 컵 벽은 자석 옆을 비워 둠 (언더컷 — 자석 옆 누설을 줄이는 흔한 형상)
    cupInner = gap.rPlate + Math.max(2e-3, 0.3 * rIn)
    leakOf = (L) => (Math.PI * L) / Math.log(cupInner / rMo)
  }
  const pFront = 2 * gap.rMid * Math.log(2)
  const solveAt = (L: number) => {
    const pRear = 2 * gap.rMid * Math.log(1 + L / g)
    const sigma = (Pg + pFront + pRear + leakOf(L)) / Pg
    const P = (sigma / IRON_RELUCTANCE) * (Ag / Am) * (L / g)
    const op = operatingPoint(d.magnet, P)
    return { L, pRear, sigma, P, op, phiG: (op.B * Am) / sigma }
  }
  // 극 안 원판: 이 근사에서는 최적 두께를 넘으면 옆면 누설이 늘어 틈 자속이 오히려 준다. 실제로는 긴 자석의 아래쪽이
  // 거의 일을 안 할 뿐이라 (틈 자속이 줄지 않음) 최적 두께를 넘는 몫은 쓸모없는 무게로 본다 (일하는 두께 = 그 이하 최댓값).
  let s = solveAt(Lm)
  if (inside)
    for (let k = 1; k < 48; k++) {
      const t = solveAt((Lm * k) / 48)
      if (t.phiG > s.phiG) s = t
    }
  const { pRear, sigma, P, op } = s
  const workingHeight = s.L
  const phiM = op.B * Am
  const phiG = s.phiG
  const BgapLinear = phiG / Ag
  const phiGF = phiG * (1 + (pFront + pRear) / Pg)

  // 철 최대 자속 밀도: 윗판 (컵 테두리) 안쪽 끝, 극 (페라이트: 단면 πr_p², 안쪽 누설 포함) 또는 극판 옆면 (극 안 자석)
  let ironB: number
  let backPlate: number
  let outerRadius: number
  if (!inside) {
    const phiPole = phiGF + (phiG * ((Math.PI * workingHeight) / Math.log(rMi / gap.rPole))) / Pg
    ironB = Math.max(phiGF / (2 * Math.PI * gap.rPlate * hg), phiPole / (Math.PI * gap.rPole * gap.rPole))
    backPlate = Math.max(0.7 * hg, phiPole / (2 * Math.PI * gap.rPole * STEEL.design))
    outerRadius = rMo
  } else {
    ironB = Math.max(phiGF / (2 * Math.PI * gap.rPole * hg), phiGF / (2 * Math.PI * gap.rPlate * hg))
    backPlate = Math.max(0.7 * hg, phiM / (2 * Math.PI * rMo * STEEL.design))
    // 컵 벽: 자석 자속 전체가 축 방향으로 지나감
    outerRadius = Math.sqrt(phiM / (Math.PI * STEEL.design) + cupInner * cupInner)
    outerRadius = Math.max(outerRadius, gap.rPlate + 1.5e-3)
  }
  const sat = ironB > 0 ? ironSaturation(ironB) / ironB : 1
  const Bgap = BgapLinear * sat

  // 철 질량
  let ironVolume: number
  if (!inside) {
    const top = Math.PI * (rMo * rMo - gap.rPlate * gap.rPlate) * hg
    const back = Math.PI * rMo * rMo * backPlate
    const pole = Math.PI * gap.rPole * gap.rPole * (hg + Lm)
    ironVolume = top + back + pole
  } else {
    const polePlate = Math.PI * gap.rPole * gap.rPole * hg
    const bottom = Math.PI * outerRadius * outerRadius * backPlate
    const wall = Math.PI * (outerRadius * outerRadius - cupInner * cupInner) * Lm
    const rim = Math.PI * (outerRadius * outerRadius - gap.rPlate * gap.rPlate) * hg
    ironVolume = polePlate + bottom + wall + rim
  }

  return {
    Bgap,
    BgapLinear,
    ironB,
    leakage: sigma,
    permeance: P,
    magnetB: op.B,
    magnetH: op.H,
    fringeFront: (hg * pFront) / Pg,
    fringeRear: (hg * pRear) / Pg,
    inside,
    magnetHeight: Lm,
    workingHeight,
    magnetOuter: rMo,
    magnetInner: rMi,
    backPlate,
    outerRadius,
    cupInner,
    ironMass: STEEL.rho * ironVolume,
  }
}

/**
 * 틈 자기장 축 분포의 적분 ∫B dz / B_g (z 는 윗판 앞면 기준, 뒤 +).
 * 판 [0, h] 균일, 앞 z < 0 은 e^(z/ℓf), 뒤 z > h 는 e^(−(z − h)/ℓr).
 */
export function fieldIntegral(z1: number, z2: number, h: number, lf: number, lr: number): number {
  const F = (z: number) => {
    if (z <= 0) return lf * Math.exp(z / lf)
    if (z <= h) return lf + z
    return lf + h + lr * (1 - Math.exp(-(z - h) / lr))
  }
  return F(z2) - F(z1)
}

/**
 * Le(x) 용 철 가중 ∫w dz (z 는 윗판 앞면 기준): 극 앞 (z < 0, 극이 판과 같은 높이) 은 공기 0, 판 높이 1,
 * 판 뒤는 극이 이어지면 (페라이트) 1, 극 안 자석이면 자석이 공기처럼 투자율 ≈ 1 (네오디뮴) 이라 컵 벽만 0.5, 알니코 (회복 μ ≈ 4) 0.8.
 */
export function ironWeightIntegral(z1: number, z2: number, h: number, behind: number): number {
  const seg = (a: number, b: number, w: number) => Math.max(0, Math.min(z2, b) - Math.max(z1, a)) * w
  return seg(0, h, 1) + seg(h, Infinity, behind)
}

/** 판 뒤 철 가중 (ironWeightIntegral 의 behind) */
export function ironBehind(magnet: keyof typeof MAGNET): number {
  return magnet === 'ferrite' ? 1 : magnet === 'neodymium' ? 0.5 : 0.8
}

/**
 * Wheeler (1928) 다층 공심 코일 인덕턴스 [H]: L = 31.5e-6·N²·r²/(6r + 9l + 10b) (r 평균 반지름, l 길이, b 두께 [m]).
 * 짧고 두꺼운 코일에서도 몇 % 안 (Wheeler, "Simple inductance formulas for radio coils", Proc. IRE 16).
 */
export function wheelerInductance(turns: number, rMean: number, length: number, build: number): number {
  return (31.5e-6 * turns * turns * rMean * rMean) / (6 * rMean + 9 * length + 10 * build)
}
