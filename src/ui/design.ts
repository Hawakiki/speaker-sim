import {
  STANDARD_AIR,
  amplifierOutputResistance,
  cableDcResistance,
  driverFromTS,
  logFrequencies,
  portLengthForTuning,
  portTuningFrequency,
  prFreeResonance,
  prTuningFrequency,
  simulateClosedBox,
  simulatePassiveRadiator,
  simulateVented,
  sourceImpedance,
  thieleSmall,
  type Air,
  type BoxFill,
  type CableSpec,
  type ConductorMaterialId,
  type DriveConditions,
  type Driver,
  type FillMaterial,
  type FrequencyResponse,
  type PassiveRadiatorParams,
  type PortCrossSection,
  type PortGeometry,
  type PortInnerEnd,
  type PurityGrade,
  type ThieleSmall,
} from '../sim'

export type BoxType = 'sealed' | 'vented' | 'pr' | 'ib'
export type PortShape = 'round' | 'rect'
export type FillChoice = 'none' | FillMaterial
export type PurityChoice = 'standard' | PurityGrade
export type StrandingKind = 'solid' | 'stranded' | 'litz'

/** UI 입력값 (사람이 읽는 단위). sim 으로 넘길 때 SI 로 변환. */
export interface DesignParams {
  readonly driverName: string
  readonly Re: number
  /** mH */
  readonly LeMH: number
  readonly Fs: number
  readonly Qms: number
  readonly Qes: number
  /** L */
  readonly VasL: number
  /** cm² */
  readonly SdCm2: number
  /** mm */
  readonly XmaxMm: number
  readonly box: BoxType
  /** L */
  readonly VbL: number

  // ---- 벤트형 ----
  readonly portShape: PortShape
  /** mm (원형) */
  readonly portDiameterMm: number
  /** mm (사각) */
  readonly portWidthMm: number
  /** mm (사각) */
  readonly portHeightMm: number
  readonly portCount: number
  /** cm (관 물리 길이, 끝단 보정 제외) */
  readonly portLengthCm: number
  readonly portInnerEnd: PortInnerEnd
  /** 누설 Q (벤트형·PR 공통) */
  readonly QL: number

  // ---- 패시브 라디에이터 ----
  /** cm² */
  readonly prSdCm2: number
  /** g (공기 제외) */
  readonly prMmdG: number
  /** mm/N */
  readonly prCmsMmPerN: number
  readonly prQms: number
  /** g */
  readonly prAddedMassG: number
  readonly prCount: number
  /** mm */
  readonly prXmaxMm: number

  // ---- 흡음재 ----
  readonly fill: FillChoice
  /** kg/m³ */
  readonly fillDensity: number
  /** % */
  readonly fillPercent: number

  // ---- 앰프 · 케이블 ----
  /** V RMS */
  readonly Vg: number
  /** 8 Ω 기준 댐핑 팩터 */
  readonly dampingFactor: number
  readonly cableMaterial: ConductorMaterialId
  readonly cablePurity: PurityChoice
  readonly cableCryo: boolean
  /** mm² (한쪽 도체) */
  readonly cableAreaMm2: number
  /** m (한쪽) */
  readonly cableLengthM: number
  readonly cableStranding: StrandingKind
  readonly cableStrands: number
  /** mm (도체 중심 간) */
  readonly cableSpacingMm: number
}

export type DriverFields = Pick<
  DesignParams,
  'driverName' | 'Re' | 'LeMH' | 'Fs' | 'Qms' | 'Qes' | 'VasL' | 'SdCm2' | 'XmaxMm'
>

export type PrFields = Pick<
  DesignParams,
  'prSdCm2' | 'prMmdG' | 'prCmsMmPerN' | 'prQms' | 'prAddedMassG' | 'prXmaxMm'
>

/** 1 kHz, 20 kHz 에서의 SPL 차이 [dB] */
export interface SplDelta {
  readonly f1k: number
  readonly f20k: number
}

export interface Evaluation {
  readonly driver: Driver
  readonly ts: ThieleSmall
  readonly response: FrequencyResponse
  /** 벤트형: 포트 공기 속도 peak [m/s] */
  readonly portVelocityPeak: Float64Array | null
  /** PR: PR 1개 편심 peak [m] */
  readonly prExcursionPeak: Float64Array | null
  /** 밀폐형 교과서 값 (빈 박스, 참고 표시용) */
  readonly closed: { readonly alpha: number; readonly fc: number; readonly Qtc: number } | null
  readonly vented: { readonly fb: number } | null
  readonly pr: { readonly fsPr: number; readonly fp: number } | null
  readonly cable: {
    /** 앰프 출력 저항 [Ω] = 8/DF */
    readonly ampRout: number
    /** 케이블 루프 DC 저항 [Ω] */
    readonly loopRdc: number
    /** 이 앰프+케이블 SPL − 이상 소스(0 Ω) SPL */
    readonly vsIdeal: SplDelta
    /** 이 케이블 SPL − 같은 굵기·길이·간격 표준 구리 단선 SPL (앰프는 같음) */
    readonly vsCopper: SplDelta
  }
}

export const FREQS = logFrequencies(10, 20000, 48)
/** 케이블 효과를 보여 주는 주파수 [Hz] */
export const CABLE_FREQS = new Float64Array([1000, 20000])
/** 포트 바람 소리 경험칙 [m/s] (대략 음속의 5 %) */
export const PORT_NOISE_VELOCITY = 17

/** evaluate 를 감싸 에러를 메시지로 돌려준다. */
export function tryEvaluate(p: DesignParams): { evaluation: Evaluation | null; error: string | null } {
  try {
    return { evaluation: evaluate(p), error: null }
  } catch (e) {
    return { evaluation: null, error: e instanceof Error ? e.message : String(e) }
  }
}

function requirePositive(values: Record<string, number>): void {
  for (const [k, v] of Object.entries(values)) {
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`${k} 는 0 보다 커야 함`)
  }
}

function requireCount(name: string, v: number): void {
  if (!(Number.isInteger(v) && v >= 1)) throw new Error(`${name} 는 1 이상 정수여야 함`)
}

/** 포트 단면 (SI) */
export function portSection(p: DesignParams): PortCrossSection {
  const common = { count: p.portCount, innerEnd: p.portInnerEnd }
  return p.portShape === 'round'
    ? { ...common, shape: 'round', diameter: p.portDiameterMm * 1e-3 }
    : { ...common, shape: 'rect', width: p.portWidthMm * 1e-3, height: p.portHeightMm * 1e-3 }
}

/** 포트 형상 (SI) */
export function portGeometry(p: DesignParams): PortGeometry {
  return { ...portSection(p), length: p.portLengthCm * 1e-2 }
}

/** PR 파라미터 (SI) */
export function prParams(p: DesignParams): PassiveRadiatorParams {
  return {
    Sd: p.prSdCm2 * 1e-4,
    Mmd: p.prMmdG * 1e-3,
    Cms: p.prCmsMmPerN * 1e-3,
    Qms: p.prQms,
    addedMass: p.prAddedMassG * 1e-3,
  }
}

/** 흡음재 (SI). 없음 → undefined */
export function boxFill(p: DesignParams): BoxFill | undefined {
  if (p.fill === 'none' || p.fillPercent === 0) return undefined
  return { material: p.fill, packingDensity: p.fillDensity, fraction: p.fillPercent / 100 }
}

/** 케이블 사양 (SI) */
export function cableSpec(p: DesignParams): CableSpec {
  const stranding: CableSpec['stranding'] =
    p.cableStranding === 'solid' ? { kind: 'solid' } : { kind: p.cableStranding, strands: p.cableStrands }
  return {
    material: p.cableMaterial,
    purity: p.cablePurity === 'standard' ? undefined : p.cablePurity,
    cryoTreated: p.cableCryo,
    length: p.cableLengthM,
    area: p.cableAreaMm2 * 1e-6,
    spacing: p.cableSpacingMm * 1e-3,
    stranding,
  }
}

/**
 * 목표 fb 를 주는 포트 길이 [cm] (sim portLengthForTuning).
 * 음수면 지금 단면·개수로는 그 fb 를 만들 수 없음.
 */
export function portLengthForTarget(p: DesignParams, fb: number, air: Air = STANDARD_AIR): number {
  requirePositive({ fb, Vb: p.VbL })
  return portLengthForTuning(fb, p.VbL * 1e-3, portSection(p), air) * 100
}

function validate(p: DesignParams): void {
  requirePositive({
    Re: p.Re,
    Fs: p.Fs,
    Qms: p.Qms,
    Qes: p.Qes,
    Vas: p.VasL,
    Sd: p.SdCm2,
    Vg: p.Vg,
    DF: p.dampingFactor,
    '케이블 단면적': p.cableAreaMm2,
    '케이블 길이': p.cableLengthM,
    '선간 거리': p.cableSpacingMm,
  })
  if (!(p.LeMH >= 0)) throw new Error('Le 는 0 이상이어야 함')
  if (p.cableStranding !== 'solid') requireCount('가닥 수', p.cableStrands)
  const dia = 2 * Math.sqrt((p.cableAreaMm2 * 1e-6) / Math.PI)
  if (!(p.cableSpacingMm * 1e-3 > dia)) {
    throw new Error(`선간 거리는 도체 지름 ${(dia * 1e3).toFixed(2)} mm 보다 커야 함`)
  }
  if (p.box === 'ib') return
  requirePositive({ Vb: p.VbL })
  if (p.fill !== 'none') {
    requirePositive({ '충전 밀도': p.fillDensity })
    if (!(p.fillPercent >= 0 && p.fillPercent <= 100)) throw new Error('충전 비율은 0~100 % 여야 함')
  }
  if (p.box === 'vented') {
    if (p.portShape === 'round') requirePositive({ '포트 지름': p.portDiameterMm })
    else requirePositive({ '포트 폭': p.portWidthMm, '포트 높이': p.portHeightMm })
    requireCount('포트 개수', p.portCount)
    if (!(p.portLengthCm >= 0)) throw new Error('포트 길이는 0 이상이어야 함')
    requirePositive({ QL: p.QL })
  }
  if (p.box === 'pr') {
    requirePositive({ 'PR Sd': p.prSdCm2, 'PR Mmd': p.prMmdG, 'PR Cms': p.prCmsMmPerN, 'PR Qms': p.prQms, QL: p.QL })
    if (!(p.prAddedMassG >= 0)) throw new Error('PR 추가 질량은 0 이상이어야 함')
    requireCount('PR 개수', p.prCount)
  }
}

interface Simulated {
  readonly response: FrequencyResponse
  readonly portVelocityPeak: Float64Array | null
  readonly prExcursionPeak: Float64Array | null
}

/** 형식별 sim 호출 (입력은 validate 를 통과했다고 가정) */
function simulate(p: DesignParams, driver: Driver, freqs: Float64Array, air: Air, drive: DriveConditions): Simulated {
  const Vb = p.VbL * 1e-3
  const fill = boxFill(p)
  switch (p.box) {
    case 'ib':
      return { response: simulateClosedBox({ driver, Vb: null }, freqs, air, drive), portVelocityPeak: null, prExcursionPeak: null }
    case 'sealed':
      return { response: simulateClosedBox({ driver, Vb, fill }, freqs, air, drive), portVelocityPeak: null, prExcursionPeak: null }
    case 'vented': {
      const r = simulateVented({ driver, Vb, port: portGeometry(p), QL: p.QL, fill }, freqs, air, drive)
      return { response: r, portVelocityPeak: r.portVelocityPeak, prExcursionPeak: null }
    }
    case 'pr': {
      const r = simulatePassiveRadiator(
        { driver, Vb, pr: prParams(p), count: p.prCount, QL: p.QL, fill },
        freqs,
        air,
        drive,
      )
      return { response: r, portVelocityPeak: null, prExcursionPeak: r.prExcursionPeak }
    }
  }
}

function delta(a: FrequencyResponse, b: FrequencyResponse): SplDelta {
  return { f1k: a.splDb[0] - b.splDb[0], f20k: a.splDb[1] - b.splDb[1] }
}

/** 입력 → 시뮬레이션. 물리적으로 불가능한 조합이면 throw. */
export function evaluate(p: DesignParams): Evaluation {
  validate(p)
  const air = STANDARD_AIR
  const driver = driverFromTS(
    {
      name: p.driverName,
      Re: p.Re,
      Le: p.LeMH * 1e-3,
      Fs: p.Fs,
      Qms: p.Qms,
      Qes: p.Qes,
      Vas: p.VasL * 1e-3,
      Sd: p.SdCm2 * 1e-4,
      Xmax: p.XmaxMm * 1e-3,
    },
    air,
  )
  const ts = thieleSmall(driver, air)

  const amp = { dampingFactor: p.dampingFactor }
  const cable = cableSpec(p)
  const drive: DriveConditions = { Vg: p.Vg, Rg: 0, distance: 1, sourceImpedance: sourceImpedance(cable, amp, air) }
  const sim = simulate(p, driver, FREQS, air, drive)

  // 케이블 효과: 같은 설계를 1 kHz·20 kHz 에서만 다시 푼다
  const ideal: DriveConditions = { Vg: p.Vg, Rg: 0, distance: 1 }
  const copper: CableSpec = { ...cable, material: 'copper', purity: undefined, cryoTreated: false, stranding: { kind: 'solid' } }
  const here = simulate(p, driver, CABLE_FREQS, air, drive).response
  const atIdeal = simulate(p, driver, CABLE_FREQS, air, ideal).response
  const atCopper = simulate(p, driver, CABLE_FREQS, air, { ...drive, sourceImpedance: sourceImpedance(copper, amp, air) })
    .response

  const Vb = p.VbL * 1e-3
  let closed: Evaluation['closed'] = null
  if (p.box === 'sealed') {
    const alpha = ts.Vas / Vb
    closed = { alpha, fc: ts.Fs * Math.sqrt(1 + alpha), Qtc: ts.Qts * Math.sqrt(1 + alpha) }
  }
  const vented = p.box === 'vented' ? { fb: portTuningFrequency(Vb, portGeometry(p), air) } : null
  const pr =
    p.box === 'pr'
      ? { fsPr: prFreeResonance(prParams(p), air), fp: prTuningFrequency(Vb, prParams(p), p.prCount, air) }
      : null

  return {
    driver,
    ts,
    ...sim,
    closed,
    vented,
    pr,
    cable: {
      ampRout: amplifierOutputResistance(p.dampingFactor),
      loopRdc: cableDcResistance(cable, air),
      vsIdeal: delta(here, atIdeal),
      vsCopper: delta(here, atCopper),
    },
  }
}
