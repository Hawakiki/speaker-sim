/**
 * 유닛 설계 → DriverModel.
 *
 * ⚠ 임시 구현 (코디네이터 뼈대): 창 (D2) 이 먼저 돌 수 있게 교과서 공식 몇 개만 넣은 것.
 *   물리 워커 (D1) 가 자기 회로·코일 인덕턴스·서스펜션 손실·비선형 곡선·열·형상을 제대로 바꾼다.
 *   함수 이름·인자·반환 모양 (./types.ts) 은 계약이라 그대로 둔다.
 */
import { STANDARD_AIR, type Air } from '../sim/air'
import { diaphragmMass } from '../sim/materials'
import { pistonAirMassMechanical } from '../sim/radiation'
import type { DriverDesign, DriverModel } from '../scene/types'
import type { DesignDerived, DesignedDriver, DesignIssue, DesignPresets, DesignRanges } from './types'

const MU0 = 4e-7 * Math.PI

/** 선재: 밀도 [kg/m³], 비저항 [Ω·m] */
const WIRE = {
  copper: { rho: 8960, resistivity: 1.72e-8 },
  ccaw: { rho: 3630, resistivity: 2.65e-8 },
  aluminum: { rho: 2700, resistivity: 2.82e-8 },
} as const

/** 자석: 밀도 [kg/m³], 동작점 에너지 밀도 (BH)_op [J/m³] (임시 대표값) */
const MAGNET = {
  ferrite: { rho: 4900, bh: 25e3 },
  neodymium: { rho: 7500, bh: 280e3 },
  alnico: { rho: 7300, bh: 40e3 },
} as const

/** 서라운드별 기계 Q (임시) */
const SURROUND_Q = { rubber: 4, foam: 3, cloth: 2.5, integral: 2 } as const

export const DESIGN_RANGES: DesignRanges = {
  'diaphragm.effectiveDiameter': [0.01, 0.5],
  'diaphragm.thickness': [1e-6, 0.01],
  'suspension.surroundWidth': [5e-4, 0.08],
  'suspension.surroundThickness': [1e-5, 0.01],
  'suspension.stiffness': [10, 1e6],
  'suspension.travel': [1e-4, 0.1],
  'coil.diameter': [0.005, 0.2],
  'coil.windingHeight': [5e-4, 0.08],
  'coil.layers': [1, 8],
  'coil.wireDiameter': [3e-5, 2e-3],
  'motor.magnetMass': [1e-3, 20],
  'motor.gapHeight': [5e-4, 0.03],
  rearChamber: [1e-7, 0.01],
}

/** 시작 설계 (임시 값 — D1 이 T/S 가 현실 범위에 오도록 다시 맞춤) */
export const DESIGN_PRESETS: DesignPresets = {
  woofer: {
    version: 1,
    role: 'woofer',
    diaphragm: { shape: 'cone', effectiveDiameter: 0.13, material: 'polypropylene', thickness: 0.5e-3 },
    suspension: { surround: 'rubber', surroundProfile: 'halfRoll', surroundWidth: 0.012, surroundThickness: 1e-3, stiffness: 1000, travel: 0.01 },
    coil: { diameter: 0.0254, windingHeight: 0.012, layers: 2, wire: 'copper', wireDiameter: 0.18e-3, former: 'kapton' },
    motor: { magnet: 'ferrite', magnetMass: 0.45, gapHeight: 0.006, shortingRing: false, ferrofluid: false },
  },
  midrange: {
    version: 1,
    role: 'midrange',
    diaphragm: { shape: 'cone', effectiveDiameter: 0.085, material: 'paper', thickness: 0.3e-3 },
    suspension: { surround: 'rubber', surroundProfile: 'halfRoll', surroundWidth: 0.008, surroundThickness: 0.6e-3, stiffness: 1500, travel: 0.004 },
    coil: { diameter: 0.025, windingHeight: 0.006, layers: 2, wire: 'copper', wireDiameter: 0.15e-3, former: 'kapton' },
    motor: { magnet: 'ferrite', magnetMass: 0.25, gapHeight: 0.004, shortingRing: false, ferrofluid: false },
  },
  tweeter: {
    version: 1,
    role: 'tweeter',
    diaphragm: { shape: 'dome', effectiveDiameter: 0.032, material: 'silk', thickness: 0.2e-3 },
    suspension: { surround: 'integral', surroundProfile: 'halfRoll', surroundWidth: 0.003, surroundThickness: 0.2e-3, stiffness: 6000, travel: 0.6e-3 },
    coil: { diameter: 0.0254, windingHeight: 0.002, layers: 2, wire: 'ccaw', wireDiameter: 0.1e-3, former: 'kapton' },
    motor: { magnet: 'neodymium', magnetMass: 0.03, gapHeight: 0.0025, shortingRing: false, ferrofluid: true },
    rearChamber: 4e-6,
  },
}

const NOMINAL = [2, 4, 6, 8, 16]

export function designDriver(d: DriverDesign, meta: { readonly id: string; readonly name: string }, air: Air = STANDARD_AIR): DesignedDriver {
  const issues: DesignIssue[] = []
  const a = d.diaphragm.effectiveDiameter / 2
  const Sd = Math.PI * a * a
  const shape = d.diaphragm.shape

  // 코일
  const wire = WIRE[d.coil.wire]
  const pitch = d.coil.wireDiameter * 1.1
  const turns = Math.max(1, Math.round(d.coil.layers)) * (d.coil.windingHeight / pitch)
  const wireLength = turns * Math.PI * d.coil.diameter
  const wireArea = Math.PI * (d.coil.wireDiameter / 2) ** 2
  const Re = (wire.resistivity * wireLength) / wireArea
  const coilMass = wire.rho * wireArea * wireLength * 1.15
  const formerMass = 1400 * Math.PI * d.coil.diameter * (d.coil.windingHeight + 0.005) * 0.1e-3

  // 진동계 질량
  const mDiaphragm = diaphragmMass({ material: d.diaphragm.material, thickness: d.diaphragm.thickness, shape }, Sd)
  const mSusp = 0.15 * mDiaphragm
  const mOther = 0.05 * (mDiaphragm + coilMass)
  const Mmd = mDiaphragm + coilMass + formerMass + mSusp + mOther
  const Mms = Mmd + 2 * pistonAirMassMechanical(a, air)

  // 자기 회로: 자석 에너지 ≈ 틈 에너지 / 누설 (B² V_g / μ0 = σ (BH) V_m)
  const mag = MAGNET[d.motor.magnet]
  const gapWidth = Math.max(1, Math.round(d.coil.layers)) * pitch + 0.6e-3
  const Vg = Math.PI * d.coil.diameter * gapWidth * d.motor.gapHeight
  const Bgap = Math.min(2.0, Math.sqrt((MU0 * 0.35 * mag.bh * (d.motor.magnetMass / mag.rho)) / Vg))
  const inGap = Math.min(1, d.motor.gapHeight / d.coil.windingHeight)
  const Bl = Bgap * wireLength * inGap
  const Le = ((MU0 * turns * turns * Math.PI * (d.coil.diameter / 2) ** 2) / d.coil.windingHeight) * 3 * (d.motor.shortingRing ? 0.4 : 1)

  const diff = d.coil.windingHeight - d.motor.gapHeight
  const hang = Math.abs(diff) < 1e-5 ? 'equal' : diff > 0 ? 'overhung' : 'underhung'
  const Xmax = Math.max(Math.abs(diff) / 2, 0.15 * Math.min(d.coil.windingHeight, d.motor.gapHeight))
  const Xmech = d.suspension.travel

  // T/S (뒤 밀폐면 뒤 공기 스프링을 서스펜션에 더함)
  const Krear = d.rearChamber ? (air.rho * air.c * air.c * Sd * Sd) / d.rearChamber : 0
  const Kms = d.suspension.stiffness + Krear
  const Cms = 1 / Kms
  const ws = 1 / Math.sqrt(Mms * Cms)
  const Fs = ws / (2 * Math.PI)
  const Qms = SURROUND_Q[d.suspension.surround] * (d.motor.ferrofluid ? 0.5 : 1) * (d.coil.former === 'aluminum' ? 0.6 : 1)
  const Rms = (ws * Mms) / Qms
  const Qes = (ws * Mms * Re) / (Bl * Bl)
  const Qts = (Qms * Qes) / (Qms + Qes)
  const Vas = air.rho * air.c * air.c * Sd * Sd * Cms
  const eta0 = ((4 * Math.PI * Math.PI) / air.c ** 3) * (Fs ** 3 * Vas) / Qes
  const sensitivity1W = 112.1 + 10 * Math.log10(eta0)
  const sensitivity2V83 = sensitivity1W + 10 * Math.log10(8 / Re)
  const nominalImpedance = NOMINAL.reduce((b, z) => (Math.abs(z - Re * 1.25) < Math.abs(b - Re * 1.25) ? z : b), 8)
  const powerRating = Math.max(1, 400 * coilMass * 1e3 * 0.1)

  if (d.coil.diameter / 2 > a) issues.push({ severity: 'impossible', text: '코일이 진동판보다 큽니다.', field: 'coil.diameter' })
  if (Xmech < Xmax) issues.push({ severity: 'major', text: '서스펜션 행정이 선형 행정 (Xmax) 보다 짧습니다.', field: 'suspension.travel' })

  // 형상 (임시 비례)
  const frameRadius = a * 1.15 + 0.005
  const surroundWidth = d.suspension.surroundWidth
  const rollSign = d.suspension.surroundProfile === 'invertedRoll' ? -1 : 1
  const surroundRollHeight = d.suspension.surroundProfile === 'flat' ? 0 : rollSign * (d.suspension.surroundProfile === 'multiRoll' ? 0.2 : 0.5) * surroundWidth
  const diaphragmDepth = shape === 'cone' ? a * 0.45 : a * 0.35
  const magnetInside = d.motor.magnet === 'neodymium'
  const magnetVolume = d.motor.magnetMass / mag.rho
  const mh = Math.max(0.003, d.motor.gapHeight * 1.5)
  const poleRadius = d.coil.diameter / 2 - gapWidth / 2
  const magnetOuter = magnetInside ? poleRadius : Math.sqrt(magnetVolume / (Math.PI * mh) + (d.coil.diameter / 2 + 0.004) ** 2)
  const magnetInner = magnetInside ? 0 : d.coil.diameter / 2 + 0.004
  const motorDepth = mh + 2 * d.motor.gapHeight
  const drawing = {
    frameRadius,
    diaphragmRadius: a - surroundWidth / 2,
    surroundWidth,
    diaphragmDepth,
    coilRadius: d.coil.diameter / 2,
    coilHeight: d.coil.windingHeight,
    gapWidth,
    gapHeight: d.motor.gapHeight,
    magnet: { outerRadius: magnetOuter, innerRadius: magnetInner, height: mh, inside: magnetInside },
    topPlateThickness: d.motor.gapHeight,
    backPlateThickness: d.motor.gapHeight,
    poleRadius,
    totalDepth: (shape === 'cone' ? diaphragmDepth : 0) + motorDepth + 0.005,
    surroundRollHeight,
  }
  const motorMass = d.motor.magnetMass * (magnetInside ? 3 : 2)
  const totalMass = motorMass + Mmd + 0.5 * Math.PI * frameRadius * frameRadius * 0.002 * 2700

  const derived: DesignDerived = {
    Sd,
    Mmd,
    Mms,
    masses: { diaphragm: mDiaphragm, coil: coilMass, former: formerMass, suspension: mSusp, other: mOther },
    Kms,
    Cms,
    Rms,
    Bgap,
    Bl,
    turns,
    wireLength,
    Re,
    Le,
    Xmax,
    Xmech,
    hang,
    Fs,
    Qms,
    Qes,
    Qts,
    Vas,
    sensitivity1W,
    sensitivity2V83,
    nominalImpedance,
    Vd: Sd * Xmax,
    powerRating,
    totalMass,
    // 임시: 서라운드 공진은 D1 이 서라운드 질량·강성 모델로 계산 (지금 장면 물리에 서라운드 모드 없음)
    surroundResonance: Number.NaN,
    drawing,
  }

  const model: DriverModel = {
    id: meta.id,
    name: meta.name,
    role: d.role,
    ts: { Re, Le, Fs, Qms, Qes, Vas, Sd, Xmax },
    geometry: {
      frameDiameter: 2 * frameRadius,
      cutoutDiameter: 2 * frameRadius - 0.01,
      depth: drawing.totalDepth,
      displacement: Math.PI * Math.max(magnetOuter, poleRadius + 0.005) ** 2 * motorDepth,
      acousticCenterDepth: shape === 'cone' ? diaphragmDepth * 0.6 : 0,
      diaphragm: shape,
    },
    ...(d.rearChamber ? { sealedRear: true } : {}),
    material: { material: d.diaphragm.material, thickness: d.diaphragm.thickness },
    nonlinear: { xmech: Xmech, powerRating },
    design: d,
  }
  return { model, derived, issues }
}
