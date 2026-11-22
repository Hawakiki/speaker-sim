/**
 * 유닛 설계 → DriverModel (물리 부품에서 T/S·Xmax·비선형 곡선·열 회로·서라운드 마디·형상).
 *
 * 순서
 *   1. 코일 (motor.coilBuild): 감은 수·선 길이·Re·질량
 *   2. 틈·자기 회로 (motor.gapGeometry / magnetCircuit): 틈 너비 = 보빈 + 감은 두께 + 양쪽 여유, B_gap (퍼미언스 법 + 누설 + 철 포화)
 *   3. 진동계 질량 Mmd = 진동판 (sim/materials diaphragmMass — 브레이크업 모델과 같은 면적 계수) + 코일 + 보빈
 *      + 서스펜션 움직이는 몫 (서라운드·스파이더 질량의 1/3 — 안쪽 끝 속도 u, 바깥 끝 0 의 선형 속도 분포에서
 *      운동 에너지가 같은 등가 질량, Rayleigh 법) + 더스트 캡·접착제.
 *      Mms = Mmd + 2·(8ρa³/3) (양면 공기 부하, sim/driver movingMassWithoutAir 와 같은 정의) → driverFromTS(model.ts) 가
 *      Mms·Cms·Bl·Rms 를 그대로 재현한다 (왕복 테스트).
 *   4. Bl(x) = B_gap·(선 길이/감은 높이)·∫_코일 b(z) dz (틈 자기장 모양 = 판 균일 + 앞뒤 가장자리 꼬리, motor.fieldIntegral).
 *      Xmax 는 프로젝트 비선형 기본값과 같은 Klippel 정의: Bl(±Xmax) ≥ 0.82·Bl₀ 그리고 Cms(±Xmax) ≥ 0.75·Cms₀ 인
 *      가장 큰 변위 (sim/nonlinear/curves KLIPPEL_*). 기하 행정 |H_vc − H_g|/2 는 derived.XmaxGeometric — 가장자리 자속이
 *      코일에 걸려 있는 만큼 Klippel Xmax 가 보통 10–30 % 크다 (언더행은 코일 높이의 몇 십 % 까지 더해짐).
 *   5. Kms = 입력 서스펜션 강성 + 뒤 밀폐 공기 스프링 ρc²Sd²/V (단열). Kms(x) 는 행정 Xmech 로 갈수록 단단해지는 4차 곡선
 *      (parts.KMS_CURVE) + 서라운드 모양별 홀수 항 (parts.SURROUND_PROFILE.odd).
 *   6. Rms = 서스펜션 구조 감쇠 η·K/ω (스파이더·서라운드 손실계수, 공진에서 평가) + 알루미늄 보빈 맴돌이 σB²V
 *      + 자성유체 점성 η_ff·A/δ (양쪽 틈) + 양면 방사 저항 2·ρc·Sd·R₁(ka) at Fs (T/S Qms 는 측정값처럼 방사 손실을 포함 —
 *      sim/driver suspensionResistance 가 회로에서 이것을 다시 뺀다).
 *   7. Le = Wheeler 공심 인덕턴스 × (1 + k_Fe·φ) (φ = 철에 둘러싸인 코일 몫, motor.ironWeightIntegral).
 *      k_Fe = 0.6: 철심 코일의 1 kHz 실효 인덕턴스가 공심값의 1.2–1.7 배 정도라는 측정 자릿수 — 극 맴돌이 전류로 실효 투자율이
 *      낮다 (Vanderkooy 1989 "A model of loudspeaker driver impedance incorporating eddy currents in the pole structure",
 *      JAES 37). 쇼팅 링은 철을 가려 Le × 0.7·(1 + 0.15φ)/(1 + 0.6φ) 꼴 (보통 30–50 % 감소, Le(x) 거의 평평),
 *      알루미늄 보빈은 단락 권선이라 × 0.85, k_Fe × 0.8.
 *      Le(x): 코일이 앞으로 나가면 φ 가 줄어 Le ↓, 안으로 들어가면 ↑ (sim/nonlinear 기본 곡선과 같은 방향).
 *   8. 열: 코일 열용량 = Σ m·c (선·피복·보빈), 코일 → 자석 열저항 = 틈 전도 (공기 또는 자성유체) ∥ 틈 밖 코일 면 대류,
 *      자석 → 주위 = 모터·프레임 면 대류·복사 (parts.HEAT_TRANSFER), 자석 열용량 = 자석 + 철 + 프레임 절반.
 *      정격 입력 = 허용 코일 상승 (보빈·접착제 등급, parts.FORMER.allowedRise) / (Rv + Rm) — sim/nonlinear/thermal 의
 *      2차 열 회로가 정격에서 정상 상태로 그 상승에 닿는다. 코일 사망 온도 = 보빈·접착 단기 한계와 선재 녹는점 중 낮은 것
 *      (parts.designCoilFailC → nonlinear.coilFailC).
 *   9. 서라운드 마디 (model.surround → sim/materials withBreakup): 움직이는 몫 질량 m_s/3, 방사 면적 π·a·w (Sd 에 들어 있는
 *      서라운드 절반), 자체 공진 = 굽은 띠 굽힘 공진 (양끝 고정 보 × 곡률 배수, parts.SURROUND_PROFILE) → 굽힘 강성.
 */
import { STANDARD_AIR, type Air } from '../sim/air'
import { thieleSmall, type Driver } from '../sim/driver'
import { DIAPHRAGM_MATERIALS, diaphragmMass } from '../sim/materials'
import { estimatePowerRating, KLIPPEL_BL_AT_XMAX, KLIPPEL_CMS_AT_XMAX, POLY_ARG_LIMIT } from '../sim/nonlinear/curves'
import { pistonAirMassMechanical, pistonR1X1 } from '../sim/radiation'
import { thicknessRange } from '../realism/rules'
import type { DriverDesign, DriverModel, DriverRole, SurroundSim } from '../scene/types'
import {
  coilBuild,
  fieldIntegral,
  gapGeometry,
  ironBehind,
  ironWeightIntegral,
  magnetCircuit,
  wheelerInductance,
} from './motor'
import {
  AIR_CONDUCTIVITY,
  CLAMPED_BEAM_LAMBDA2,
  COIL_POLYMER,
  designCoilFailC,
  FERROFLUID,
  FORMER,
  FRAME,
  GLUE,
  HEAT_TRANSFER,
  KMS_CURVE,
  MAGNET,
  SPIDER,
  STEEL,
  SURROUND,
  SURROUND_PROFILE,
  SURROUND_STIFFNESS_SHARE,
  WIRE,
} from './parts'
import { evalPoly, fitNormalized, type FitPoint } from './polyfit'
import type { DesignDerived, DesignDrawing, DesignedDriver, DesignIssue, DesignPresets, DesignRanges } from './types'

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

/**
 * 시작 설계 (현실성 판정 "현실적", T/S 는 같은 크기 흔한 제품 자릿수).
 *   우퍼 6.5": 1" 코일 2층 오버행 (14 / 6 mm), 페라이트 0.55 kg (≈ 100×45×17 링), PP 콘, 고무 반원 엣지
 *   미드 4": 1" 코일 2층 (8 / 4 mm), 페라이트 0.25 kg, 종이 콘, 고무 반원 엣지, 쇼팅 링
 *   트위터 1": 1" 코일 2층 CCAW 언더행 (1.8 / 2.5 mm), 네오디뮴 원판 10 g, 실크 돔 0.12 mm, 자성유체, 뒤 밀폐 20 cm³
 */
export const DESIGN_PRESETS: DesignPresets = {
  woofer: {
    version: 1,
    role: 'woofer',
    diaphragm: { shape: 'cone', effectiveDiameter: 0.13, material: 'polypropylene', thickness: 0.5e-3 },
    suspension: { surround: 'rubber', surroundProfile: 'halfRoll', surroundWidth: 0.012, surroundThickness: 1e-3, stiffness: 1000, travel: 0.01 },
    coil: { diameter: 0.0254, windingHeight: 0.014, layers: 2, wire: 'copper', wireDiameter: 0.198e-3, former: 'kapton' },
    motor: { magnet: 'ferrite', magnetMass: 0.55, gapHeight: 0.006, shortingRing: false, ferrofluid: false },
  },
  midrange: {
    version: 1,
    role: 'midrange',
    diaphragm: { shape: 'cone', effectiveDiameter: 0.085, material: 'paper', thickness: 0.3e-3 },
    suspension: { surround: 'rubber', surroundProfile: 'halfRoll', surroundWidth: 0.008, surroundThickness: 0.6e-3, stiffness: 1500, travel: 0.005 },
    coil: { diameter: 0.0254, windingHeight: 0.008, layers: 2, wire: 'copper', wireDiameter: 0.16e-3, former: 'kapton' },
    motor: { magnet: 'ferrite', magnetMass: 0.25, gapHeight: 0.004, shortingRing: true, ferrofluid: false },
  },
  tweeter: {
    version: 1,
    role: 'tweeter',
    diaphragm: { shape: 'dome', effectiveDiameter: 0.03, material: 'silk', thickness: 0.12e-3 },
    suspension: { surround: 'integral', surroundProfile: 'halfRoll', surroundWidth: 0.0035, surroundThickness: 0.12e-3, stiffness: 1900, travel: 1e-3 },
    coil: { diameter: 0.0254, windingHeight: 0.0018, layers: 2, wire: 'ccaw', wireDiameter: 0.115e-3, former: 'kapton' },
    motor: { magnet: 'neodymium', magnetMass: 0.01, gapHeight: 0.0025, shortingRing: false, ferrofluid: true },
    rearChamber: 2e-5,
  },
}

/** 공칭 임피던스 등급 */
const NOMINAL = [2, 4, 6, 8, 16] as const
/**
 * IEC 60268-5: 정격 대역의 최소 임피던스가 정격의 80 % 이상. 최소 임피던스 ≈ 1.08·Re (Fs 위 Le 가 올리기 전 바닥) 로 보고
 * Z_nom = 1.08·Re/0.8 이하인 가장 큰 등급 (없으면 가장 작은 등급).
 */
export function nominalImpedance(Re: number): number {
  const lim = (1.08 * Re) / 0.8
  let best: number = NOMINAL[0]
  for (const z of NOMINAL) if (z <= lim) best = z
  return best
}

/** 역할별 Fs 흔한 범위 [Hz] (밖이면 minor — 그 역할로 쓰기 어려움) */
const ROLE_FS: Readonly<Record<DriverRole, readonly [number, number]>> = {
  subwoofer: [12, 50],
  woofer: [18, 90],
  midrange: [30, 300],
  tweeter: [300, 1600],
  fullrange: [30, 200],
}
const ROLE_LABEL: Readonly<Record<DriverRole, string>> = {
  subwoofer: '서브우퍼',
  woofer: '우퍼',
  midrange: '미드레인지',
  tweeter: '트위터',
  fullrange: '풀레인지',
}

/** 콘 반꼭지각: 면적 계수 1.13 (sim/materials DIAPHRAGM_AREA_FACTOR) = 옆면/바닥 = 1/sin θ → tan θ */
const CONE_TAN = Math.tan(Math.asin(1 / 1.13))
/** 돔 높이 / 돔 반지름 (구면 캡 면적 ≈ 1.16 × 바닥 → h = 0.4·r) */
const DOME_HEIGHT = 0.4

const mm = (x: number) => (x * 1e3).toFixed(x < 0.01 ? 2 : 1)

/** f 가 r 배 아래로 떨어지는 첫 x (dir 방향, 0 부터 훑고 이분법). 끝까지 안 떨어지면 Infinity */
function firstDrop(f: (x: number) => number, r: number, dir: 1 | -1, step: number, limit: number): number {
  const f0 = f(0)
  let prev = 0
  for (let x = step; x <= limit; x += step) {
    if (f(dir * x) < r * f0) {
      let lo = prev
      let hi = x
      for (let i = 0; i < 60; i++) {
        const m = (lo + hi) / 2
        if (f(dir * m) < r * f0) hi = m
        else lo = m
      }
      return (lo + hi) / 2
    }
    prev = x
  }
  return Infinity
}

/** g 가 r 배 위로 오르는 첫 x (firstDrop 의 거울) */
function firstRise(g: (x: number) => number, r: number, dir: 1 | -1, step: number, limit: number): number {
  return firstDrop((x) => 1 / g(x), 1 / r, dir, step, limit)
}

/**
 * 정규화 곡선 맞추기: 정의 범위 [−U, U] (U = 엔진이 다항식 인자를 자르는 1.2·xmech/Xmax, 최소 1.5) 에 고르게 + u = ±1 에 큰 가중.
 * |c| ≤ 1e3 (persist nlPoly) 을 못 지키면 차수를 2 씩 낮춘다.
 */
function fitCurve(f: (u: number) => number, degree: number, U: number): number[] {
  const pts: FitPoint[] = []
  const n = 160
  for (let i = 0; i <= n; i++) {
    const u = -U + (2 * U * i) / n
    pts.push({ u, v: f(u), w: 1 })
  }
  pts.push({ u: 1, v: f(1), w: 300 }, { u: -1, v: f(-1), w: 300 }, { u: 0, v: 1, w: 50 })
  for (let deg = degree; deg >= 2; deg -= 2) {
    const c = fitNormalized(pts, deg, U)
    if (c.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e3)) return c
  }
  return [1]
}

export function designDriver(d: DriverDesign, meta: { readonly id: string; readonly name: string }, air: Air = STANDARD_AIR): DesignedDriver {
  const issues: DesignIssue[] = []
  const issue = (severity: DesignIssue['severity'], text: string, field?: DesignIssue['field']) =>
    issues.push(field ? { severity, text, field } : { severity, text })

  const shape = d.diaphragm.shape
  const isCone = shape === 'cone'
  const a = d.diaphragm.effectiveDiameter / 2
  const Sd = Math.PI * a * a
  const w = d.suspension.surroundWidth
  const Xmech = d.suspension.travel
  const hg = d.motor.gapHeight
  const hw = d.coil.windingHeight

  // --- 코일·틈 -------------------------------------------------------------
  const coil = coilBuild(d.coil)
  const gap = gapGeometry(coil, hg, Xmech)
  const former = FORMER[d.coil.former]
  const rIn = coil.rIn
  const rOut = rIn + coil.build

  // 진동판 (서라운드 안쪽 끝) 반지름: 유효 지름 = 진동판 + 서라운드 절반
  const rD = a - w / 2

  // --- z 위치 (장착면 0, 뒤 +) ---------------------------------------------
  const flange = 2e-3 + 0.02 * a
  const rimZ = 0
  const coneDepth = isCone ? Math.max(0, rD - rIn) / CONE_TAN : DOME_HEIGHT * rD
  const neckZ = isCone ? rimZ + coneDepth : rimZ
  const neckMargin = isCone ? Math.max(2e-3, 0.03 * a) : 0.3e-3
  const topPlateZ = neckZ + Math.max(Xmech + neckMargin, (hw - hg) / 2 + 0.5e-3)
  const gapCenterZ = topPlateZ + hg / 2
  const coilZ = gapCenterZ - hw / 2
  const formerLength = gapCenterZ + hw / 2 + 0.5e-3 - neckZ

  // --- 자기 회로 ------------------------------------------------------------
  const mc = magnetCircuit(d.motor, gap, rIn)
  const Bg = mc.Bgap
  const lf = mc.fringeFront
  const lr = mc.fringeRear
  // Bl(x): 코일 구간 [c − hw/2, c + hw/2] (윗판 앞면 기준 z), c = hg/2 − x (앞 + 이면 코일이 앞으로 = z 감소)
  const blAt = (x: number) => ((Bg * coil.wireLength) / hw) * fieldIntegral(hg / 2 - x - hw / 2, hg / 2 - x + hw / 2, hg, lf, lr)
  const Bl = blAt(0)

  // --- 질량 ----------------------------------------------------------------
  const mDiaphragm = diaphragmMass({ material: d.diaphragm.material, thickness: d.diaphragm.thickness, shape }, Sd)
  const mFormer = FORMER[d.coil.former].rho * 2 * Math.PI * (rIn - coil.formerThickness / 2) * coil.formerThickness * formerLength
  const profile = SURROUND_PROFILE[d.suspension.surroundProfile]
  const surMat =
    d.suspension.surround === 'integral'
      ? (() => {
          const m = DIAPHRAGM_MATERIALS[d.diaphragm.material]
          return { rho: m.rho, E: m.E, eta: m.eta }
        })()
      : SURROUND[d.suspension.surround]
  const tSur = d.suspension.surroundThickness
  const surroundMass = surMat.rho * tSur * profile.developed * w * 2 * Math.PI * a
  const spiderOuter = isCone ? rIn + SPIDER.reach * Math.max(0, rD - rIn) : 0
  const spiderMass = isCone ? SPIDER.areal * Math.PI * (spiderOuter * spiderOuter - rIn * rIn) : 0
  const mSuspension = surroundMass / 3 + spiderMass / 3
  const dm = DIAPHRAGM_MATERIALS[d.diaphragm.material]
  const capRadius = isCone ? Math.min(1.3 * rIn, 0.8 * rD) : 0
  const mDustCap = isCone ? 0.5 * dm.rho * d.diaphragm.thickness * 1.16 * Math.PI * capRadius * capRadius : 0
  const glueLength = isCone ? 2 * Math.PI * (2 * rIn + capRadius + rD) : 2 * Math.PI * (rIn + Math.max(rD, rIn))
  const mGlue = (isCone ? GLUE.cone : GLUE.dome) * glueLength
  const mOther = mDustCap + mGlue
  const Mmd = mDiaphragm + coil.mass + mFormer + mSuspension + mOther
  const Mms = Mmd + 2 * pistonAirMassMechanical(a, air)

  // --- 서스펜션 ------------------------------------------------------------
  const Ks = d.suspension.stiffness
  const Krear = d.rearChamber ? (air.rho * air.c * air.c * Sd * Sd) / d.rearChamber : 0
  const Kms = Ks + Krear
  const Cms = 1 / Kms
  const ws = Math.sqrt(Kms / Mms)
  const Fs = ws / (2 * Math.PI)

  // Kms(x)/K₀ (s = x/Xmech): 서스펜션 몫만 경화, 뒤 공기 스프링은 선형
  const share = SURROUND_STIFFNESS_SHARE[shape]
  const evenScale = 1 - share + share * profile.even
  const oddScale = share * profile.odd
  const kc = KMS_CURVE
  const susp = [oddScale * kc.k1, evenScale * kc.k2, oddScale * kc.k3, evenScale * kc.k4]
  const kRel = (x: number) => {
    const s = x / Xmech
    return 1 + (Ks / Kms) * (susp[0] * s + susp[1] * s * s + susp[2] * s ** 3 + susp[3] * s ** 4)
  }

  // --- Xmax (Klippel 정의) --------------------------------------------------
  const span = Math.max(hw, hg)
  const xBlFwd = firstDrop(blAt, KLIPPEL_BL_AT_XMAX, 1, span / 400, 4 * span)
  const xBlBack = firstDrop(blAt, KLIPPEL_BL_AT_XMAX, -1, span / 400, 4 * span)
  const xBl = Math.min(xBlFwd, xBlBack)
  const xC = Math.min(
    firstRise(kRel, 1 / KLIPPEL_CMS_AT_XMAX, 1, Xmech / 400, 1.5 * Xmech),
    firstRise(kRel, 1 / KLIPPEL_CMS_AT_XMAX, -1, Xmech / 400, 1.5 * Xmech),
  )
  const Xmax = Math.min(xBl, xC)
  const XmaxGeometric = Math.abs(hw - hg) / 2
  const diff = hw - hg
  const hang: DesignDerived['hang'] = Math.abs(diff) < 1e-5 ? 'equal' : diff > 0 ? 'overhung' : 'underhung'

  // --- Le ------------------------------------------------------------------
  const behind = ironBehind(d.motor.magnet)
  const phiAt = (x: number) => ironWeightIntegral(hg / 2 - x - hw / 2, hg / 2 - x + hw / 2, hg, behind) / hw
  const alFormer = d.coil.former === 'aluminum'
  const kFe = (d.motor.shortingRing ? 0.15 : 0.6) * (alFormer ? 0.8 : 1)
  const lScale = (d.motor.shortingRing ? 0.7 : 1) * (alFormer ? 0.85 : 1)
  const Lair = wheelerInductance(coil.turns, coil.rMean, hw, coil.build)
  const leAt = (x: number) => Lair * lScale * (1 + kFe * phiAt(x))
  const Le = leAt(0)

  // --- 손실 ----------------------------------------------------------------
  const etaSusp = isCone ? (1 - share) * SPIDER.eta + share * surMat.eta : surMat.eta
  const rSusp = (etaSusp * Ks) / ws
  // 알루미늄 보빈 맴돌이: 힘 = σ·B²·v·V (원주 방향 유도 전류), V = 틈 자기장 안 보빈 부피 (∫b² dz = h + (ℓf + ℓr)/2)
  const rEddy = alFormer
    ? former.sigma * Bg * Bg * 2 * Math.PI * (rIn - coil.formerThickness / 2) * coil.formerThickness * (hg + (lf + lr) / 2)
    : 0
  // 자성유체: 양쪽 틈 (보빈 ↔ 극, 코일 ↔ 판) 의 점성 전단, 유체는 판 높이만큼 붙잡혀 있음
  const rFerro = d.motor.ferrofluid ? FERROFLUID.viscosity * 2 * Math.PI * gap.rMid * hg * (2 / gap.clearance) : 0
  const ka = (ws / air.c) * a
  const rRad = 2 * air.rho * air.c * Sd * pistonR1X1(ka).R1
  const Rms = rSusp + rEddy + rFerro + rRad

  // --- T/S -----------------------------------------------------------------
  const Re = coil.Re
  const Qms = (ws * Mms) / Rms
  const Qes = (ws * Mms * Re) / (Bl * Bl)
  const Qts = (Qms * Qes) / (Qms + Qes)
  const Vas = air.rho * air.c * air.c * Sd * Sd * Cms
  const drv: Driver = { name: meta.name, Re, Le, L2: 0, R2: 0, Bl, Mms, Cms, Rms, Sd, Xmax }
  const ts = thieleSmall(drv, air)

  // --- 서라운드 마디 ----------------------------------------------------------
  const segment = (profile.developed * w) / profile.rolls
  const fBend = (CLAMPED_BEAM_LAMBDA2 / (2 * Math.PI * segment * segment)) * Math.sqrt((surMat.E * tSur * tSur) / (12 * surMat.rho))
  const surroundResonance = profile.arch * fBend
  const surroundNode: SurroundSim = {
    mass: surroundMass / 3,
    area: Math.min(Math.PI * a * w, 0.5 * Sd),
    stiffness: (surroundMass / 3) * (2 * Math.PI * surroundResonance) ** 2,
    loss: surMat.eta,
  }

  // --- 모터 형상·질량 ----------------------------------------------------------
  const motorRadius = mc.outerRadius
  const motorBackZ = topPlateZ + hg + mc.magnetHeight + mc.backPlate
  // 돔 앞판: 작은 돔 (트위터) 은 테두리 지름의 2.2 배쯤 되는 넓은 앞판, 큰 돔 (3" 미드·돔 우퍼) 은 여유가 크기에
  // 비례하지 않고 몇 cm 로 머문다 → 테두리 바깥 여유 = 1.2·테두리 반지름을 6–30 mm 로 자름 (1" 트위터는 예전과 같음)
  const rim = a + w / 2
  // 진동판만 보고 정한 프레임 (모터가 작을 때). 모터가 더 크면 프레임·앞판이 모터를 감싸도록 커진다
  const naturalFrame = isCone ? rim + 2e-3 + 0.06 * a : rim + Math.min(30e-3, Math.max(6e-3, 1.2 * rim))
  const frameRadius = Math.max(naturalFrame, motorRadius + (isCone ? 3e-3 : 5e-3))
  // 뒤 공기 방: 모터 뒤 원통 (지름 = 모터와 프레임 절반 중 큰 것 — 트위터 뒤 캔)
  const chamber = d.rearChamber
    ? (() => {
        const radius = Math.max(motorRadius, 0.5 * frameRadius)
        return { radius, depth: d.rearChamber / (Math.PI * radius * radius) }
      })()
    : undefined
  // 그림 totalDepth = 모터 뒤끝 (계약), 장착 깊이 geometry.depth 는 뒤 공기 방까지
  const totalDepth = motorBackZ
  const mountDepth = motorBackZ + (chamber ? chamber.depth + 1e-3 : 0)
  const frameMass = isCone
    ? FRAME.cone.rho * (0.8e-3 + 0.008 * frameRadius) * FRAME.cone.coverage * Math.PI * frameRadius * frameRadius
    : FRAME.dome.rho * FRAME.dome.thickness * Math.PI * frameRadius * frameRadius
  const magnetMass = d.motor.magnetMass
  const ferroMass = d.motor.ferrofluid ? FERROFLUID.rho * 2 * Math.PI * gap.rMid * hg * 2 * gap.clearance : 0
  const totalMass = magnetMass + mc.ironMass + frameMass + Mmd + (surroundMass * 2) / 3 + (spiderMass * 2) / 3 + ferroMass

  // --- 열 ------------------------------------------------------------------
  const wire = WIRE[d.coil.wire]
  const cthVc = coil.metalMass * wire.heat + coil.polymerMass * COIL_POLYMER.heat + mFormer * former.heat
  const hOv = Math.min(hw, hg)
  const kGap = d.motor.ferrofluid ? FERROFLUID.conductivity : AIR_CONDUCTIVITY
  const gIn = (2 * Math.PI * rIn * hOv) / (coil.formerThickness / former.conductivity + gap.clearance / kGap)
  const gOut = (2 * Math.PI * rOut * hOv * kGap) / gap.clearance
  const exposed =
    2 * Math.PI * rOut * (hw - hOv) +
    2 * Math.PI * rIn * (hw - hOv) * (alFormer ? 1 : 0.3) +
    (alFormer ? 0.5 * 2 * Math.PI * rIn * Math.max(0, formerLength - hw) : 0)
  const rthVc = 1 / (gIn + gOut + HEAT_TRANSFER.coilConvection * exposed)
  const motorArea =
    2 * Math.PI * motorRadius * (motorBackZ - topPlateZ) +
    1.5 * Math.PI * motorRadius * motorRadius +
    (isCone ? 0.3 : 1) * 0.5 * Math.PI * frameRadius * frameRadius
  const rthMag = 1 / (HEAT_TRANSFER.motor * motorArea)
  const frameHeat = isCone ? FRAME.cone.heat : FRAME.dome.heat
  const cthMag = magnetMass * MAGNET[d.motor.magnet].heat + mc.ironMass * STEEL.heat + 0.5 * frameMass * frameHeat
  const powerRating = former.allowedRise / (rthVc + rthMag)

  // --- 비선형 곡선 ------------------------------------------------------------
  const okX = Xmax > 0 && Number.isFinite(Xmax)
  const U = okX ? Math.max(1.5, (POLY_ARG_LIMIT * Xmech) / Xmax) : 1.5
  const bl = okX ? fitCurve((u) => blAt(u * Xmax) / Bl, 8, U) : [1]
  const le = okX ? fitCurve((u) => leAt(u * Xmax) / Le, 4, U) : [1]
  const q = okX ? Xmax / Xmech : 0
  const kr = Ks / Kms
  const kms = [1, kr * susp[0] * q, kr * susp[1] * q * q, kr * susp[2] * q ** 3, kr * susp[3] * q ** 4]

  // --- 문제 ----------------------------------------------------------------
  if (isCone ? rOut + 1e-3 > rD : rIn > rD + 0.5e-3)
    issue('impossible', isCone ? '코일이 진동판보다 커서 콘을 만들 수 없습니다. 코일 지름을 줄이거나 진동판을 키워 주세요.' : '코일이 돔보다 커서 돔 테두리에 붙일 수 없습니다. 코일 지름을 줄여 주세요.', 'coil.diameter')
  if (rD <= 0) issue('impossible', '서라운드 폭이 유효 지름의 절반보다 커서 진동판이 남지 않습니다.', 'suspension.surroundWidth')
  if (gap.rPole < Math.max(1e-3, 0.25 * rIn))
    issue('impossible', '코일이 너무 가늘어서 보빈과 흔들림 여유를 두면 안쪽에 극이 들어갈 자리가 없습니다. 코일 지름을 키워 주세요.', 'coil.diameter')
  else if (coil.build > rIn)
    issue('major', '코일을 반지름보다 두껍게 감아서 틈이 아주 넓어지고 자속이 크게 약해집니다. 층 수나 선 지름을 줄여 주세요.', 'coil.layers')
  if (coil.turnsPerLayer < 1) issue('impossible', '감은 높이가 선 지름보다 작아서 한 바퀴도 감을 수 없습니다.', 'coil.windingHeight')
  if (!isCone && rD > 1.3 * rIn + 1e-3)
    issue('minor', '돔이 코일보다 훨씬 커서 돔 가장자리가 받쳐지지 않습니다. 보통 돔 지름 ≈ 코일 지름입니다.', 'coil.diameter')
  if (Xmech < xBl)
    issue(
      'major',
      `서스펜션 행정 (${mm(Xmech)} mm) 이 코일의 선형 행정 (${mm(xBl)} mm) 보다 짧아서, 코일보다 서스펜션이 먼저 끝에 닿습니다.`,
      'suspension.travel',
    )
  if (Re < 1) issue('major', `코일 저항이 ${Re.toFixed(2)} Ω 로 너무 낮아 보통 앰프가 감당하지 못합니다. 선을 가늘게 하거나 더 감아 주세요.`, 'coil.wireDiameter')
  else if (Re < 2) issue('minor', `코일 저항이 ${Re.toFixed(2)} Ω 로 낮습니다. 2 Ω 아래는 카오디오용 앰프 정도만 버팁니다.`, 'coil.wireDiameter')
  else if (Re > 40) issue('minor', `코일 저항이 ${Re.toFixed(0)} Ω 로 높아 같은 전압에서 소리가 작아집니다.`, 'coil.wireDiameter')
  // 콘: 앞에서 끼우는 유닛이라 모터가 진동판 크기로 정한 프레임 (컷아웃) 을 지나가야 함.
  // 돔: 앞판이 모터 윗판을 겸해 모터만큼 커지는 게 흔함 (3" 돔 미드·큰 자석 트위터) → 테두리 반지름의 3 배를 넘을 때만 터무니없음.
  //   (예전에는 모터로 이미 키운 프레임과 비교해서, 모터가 프레임을 정하면 늘 걸리는 잘못된 경고였다)
  if (!mc.inside && isCone && motorRadius > 0.85 * naturalFrame && motorRadius > a)
    issue('major', '자석 링이 프레임만큼 커서 이 크기 유닛에 넣을 수 없습니다. 자석을 줄이거나 네오디뮴을 써 보세요.', 'motor.magnetMass')
  else if (!mc.inside && !isCone && motorRadius > 3 * rim)
    issue('major', `자석 링 (⌀${mm(2 * motorRadius)} mm) 이 돔에 비해 터무니없이 큽니다. 자석을 줄이거나 네오디뮴을 써 보세요.`, 'motor.magnetMass')
  else if (!isCone && frameRadius > naturalFrame + 1e-4)
    issue('info', `모터가 커서 앞판이 ⌀${mm(2 * frameRadius)} mm 로 커집니다. 큰 돔 미드에서는 흔한 모양입니다.`, 'motor.magnetMass')
  if (mc.inside && mc.magnetHeight > 3 * 2 * mc.magnetOuter)
    issue('major', '자석이 극 지름의 세 배 넘게 길어 터무니없이 큽니다. 자석을 줄이거나 코일 지름을 키워 주세요.', 'motor.magnetMass')
  if (mc.workingHeight < 0.9 * mc.magnetHeight)
    issue('info', '극 안 자석이 최적 두께보다 길어서 더 길게 해도 자속이 늘지 않습니다 (옆으로 새는 자속이 늘 뿐). 코일 지름을 키우면 자석도 넓힐 수 있습니다.', 'motor.magnetMass')
  if (mc.magnetHeight < 1e-3)
    issue('minor', '자석이 1 mm 보다 얇아 만들기 어렵고 쉽게 감자됩니다. 자석 질량을 늘려 주세요.', 'motor.magnetMass')
  if (mc.ironB > 1.6)
    issue('info', `철판이 포화되기 시작했습니다 (${mc.ironB.toFixed(2)} T). 자석을 더 키워도 자속이 조금밖에 늘지 않습니다.`, 'motor.magnetMass')
  // 정격 = 코일 연속 소비 전력 (i²Re) 기준이라 제조사 분홍 잡음 정격 (임피던스 상승·진동 냉각 덕에 보통 2–3 배) 보다 작게 나옴
  // → sim 의 크기별 추정값 (분홍 잡음 정격 자릿수) 의 1/4 아래만 문제로
  const typicalPower = estimatePowerRating(Sd)
  if (powerRating < 0.25 * typicalPower)
    issue('minor', `코일이 작고 가늘어 정격 입력이 ${powerRating.toFixed(0)} W 로 이 크기 유닛치고 낮습니다 (흔히 ${typicalPower.toFixed(0)} W 안팎).`, 'coil.wireDiameter')
  const [fsLo, fsHi] = ROLE_FS[d.role]
  if (Fs < fsLo || Fs > fsHi)
    issue('minor', `공진 주파수 ${Fs.toFixed(0)} Hz 는 ${ROLE_LABEL[d.role]} 로는 흔치 않습니다 (흔히 ${fsLo}–${fsHi} Hz). 서스펜션 강성이나 진동판 무게를 바꿔 보세요.`, 'suspension.stiffness')
  const th = thicknessRange(d.diaphragm.material, shape, Sd)
  const t = d.diaphragm.thickness
  if (t < th.plausible[0] || t > th.plausible[1])
    issue('major', `이 재질의 ${isCone ? '콘' : '돔'} 두께로는 아주 드문 값입니다 (만들 수 있는 범위 ${mm(th.plausible[0])}–${mm(th.plausible[1])} mm).`, 'diaphragm.thickness')
  else if (t < th.common[0] || t > th.common[1])
    issue('minor', `이 재질의 ${isCone ? '콘' : '돔'} 두께로는 흔치 않습니다 (흔히 ${mm(th.common[0])}–${mm(th.common[1])} mm).`, 'diaphragm.thickness')
  if (d.motor.ferrofluid && Xmax > 2e-3)
    issue('minor', '행정이 큰 유닛에 자성유체를 넣으면 코일이 틈을 드나들며 유체가 튀어 나갈 수 있습니다.', 'motor.gapHeight')
  if (hang === 'overhung' && hw > 4 * hg)
    issue('minor', '코일이 틈보다 네 배 넘게 길어 대부분이 자기장 밖에 있습니다. 무겁고 효율이 낮아집니다.', 'coil.windingHeight')
  if (w < Xmech)
    issue('minor', `서라운드 폭 (${mm(w)} mm) 이 행정 (${mm(Xmech)} mm) 보다 좁아 끝까지 움직이면 엣지가 팽팽하게 당겨집니다.`, 'suspension.surroundWidth')

  // --- 형상 ----------------------------------------------------------------
  const drawing: DesignDrawing = {
    frameRadius,
    diaphragmRadius: rD,
    surroundWidth: w,
    diaphragmDepth: coneDepth,
    coilRadius: coil.rMean,
    coilHeight: hw,
    gapWidth: gap.width,
    gapHeight: hg,
    magnet: { outerRadius: mc.magnetOuter, innerRadius: mc.magnetInner, height: mc.magnetHeight, inside: mc.inside },
    topPlateThickness: hg,
    backPlateThickness: mc.backPlate,
    poleRadius: gap.rPole,
    totalDepth,
    surroundRollHeight: profile.rollHeight * w,
    flangeThickness: flange,
    rimZ,
    neckZ,
    topPlateZ,
    coilZ,
    windingBuild: coil.build,
    formerThickness: coil.formerThickness,
    formerLength,
    motorRadius,
    ...(mc.inside ? { cupInnerRadius: mc.cupInner } : {}),
    ...(isCone ? { spiderRadius: spiderOuter } : {}),
    ...(chamber ? { rearChamber: chamber } : {}),
  }
  const frustum = isCone ? (Math.PI * coneDepth * (rD * rD + rD * rIn + rIn * rIn)) / 3 : 0
  const displacement =
    frustum +
    Math.PI * motorRadius * motorRadius * (motorBackZ - topPlateZ) +
    frameMass / (isCone ? FRAME.cone.rho : FRAME.dome.rho) +
    (chamber ? Math.PI * (chamber.radius + 1e-3) ** 2 * (chamber.depth + 1e-3) : 0)

  const derived: DesignDerived = {
    Sd,
    Mmd,
    Mms,
    masses: { diaphragm: mDiaphragm, coil: coil.mass, former: mFormer, suspension: mSuspension, other: mOther },
    Kms,
    Cms,
    Rms,
    Bgap: Bg,
    Bl,
    turns: coil.turns,
    wireLength: coil.wireLength,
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
    sensitivity1W: ts.sensitivity1W,
    sensitivity2V83: ts.sensitivity2V83,
    nominalImpedance: nominalImpedance(Re),
    Vd: Sd * Xmax,
    powerRating,
    totalMass,
    surroundResonance,
    drawing,
    XmaxGeometric,
    ironPeakB: mc.ironB,
    leakageFactor: mc.leakage,
    magnetB: mc.magnetB,
    rthVc,
  }

  const model: DriverModel = {
    id: meta.id,
    name: meta.name,
    role: d.role,
    ts: { Re, Le, Fs, Qms, Qes, Vas, Sd, Xmax },
    geometry: {
      frameDiameter: 2 * frameRadius,
      cutoutDiameter: isCone ? 2 * Math.max(a + w / 2 + 1e-3, motorRadius + 1e-3) : 2 * (motorRadius + 1.5e-3),
      depth: mountDepth,
      displacement,
      acousticCenterDepth: isCone ? 0.6 * coneDepth : 0,
      diaphragm: shape,
    },
    ...(d.rearChamber ? { sealedRear: true } : {}),
    material: { material: d.diaphragm.material, thickness: d.diaphragm.thickness },
    surround: surroundNode,
    nonlinear: { bl, kms, le, xmech: Xmech, powerRating, thermal: { rthVc, cthVc, rthMag, cthMag }, coilFailC: designCoilFailC(d.coil) },
    design: d,
  }
  return { model, derived, issues }
}

/** 시험·창 표시용: 비선형 다항식 값 (u = x/Xmax) */
export function nonlinearValue(coeffs: readonly number[], u: number): number {
  return evalPoly(coeffs, u)
}
