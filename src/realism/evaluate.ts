import { STANDARD_AIR, type Air } from '../sim/air'
import { FIBERS } from '../sim/boxFill'
import { conductorRadius } from '../sim/cable'
import { hornCutoffFrequency, hornThroatArea } from '../sim/horn'
import { breakupGain, breakupPeak, DIAPHRAGM_MATERIALS, diaphragmMass, twoMassFor } from '../sim/materials'
import { pistonAirMassMechanical } from '../sim/radiation'
import { portArea, portEndCorrection, portEquivalentRadius } from '../sim/systems/vented'
import {
  DIAPHRAGM_THICKNESS,
  GRADE_LIMITS,
  PENALTY,
  RIBBON_THICKNESS,
  RULES,
  SIZE_CLASS_LABEL,
  SIZE_CLASS_LIMITS,
  type Range,
  type SizeClass,
} from './rules'
import type {
  AnyFinding,
  DiaphragmFinding,
  DiaphragmRuleKind,
  DiaphragmTarget,
  Finding,
  Grade,
  HornFinding,
  HornRuleKind,
  HornTarget,
  MountAxis,
  RealismHornInput,
  RealismDiaphragm,
  RealismInput,
  RealismInputWithDiaphragm,
  RealismReport,
  RealismTarget,
  RuleKind,
  Severity,
} from './types'

/** 중력 가속도 [m/s²] (표준) */
const G = 9.80665

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { impossible: 0, major: 1, minor: 2, info: 3 }

/** 유효 지름 d = 2√(Sd/π) [m] */
export function effectiveDiameter(Sd: number): number {
  return 2 * Math.sqrt(Sd / Math.PI)
}

/** 유효 지름으로 정한 크기 등급 */
export function sizeClass(Sd: number): SizeClass {
  const d = effectiveDiameter(Sd)
  for (const [k, limit] of SIZE_CLASS_LIMITS) if (d < limit) return k
  return 'subwoofer'
}

/** 감점 합으로 점수 (0~100) */
export function realismScore(findings: readonly Pick<Finding, 'severity'>[]): number {
  const total = findings.reduce((s, f) => s + PENALTY[f.severity], 0)
  return Math.min(100, Math.max(0, 100 - total))
}

/** 점수 등급에 최악 심각도 상한을 씌운 등급 (rules.ts GRADE_LIMITS 주석) */
export function realismGrade(score: number, findings: readonly Pick<Finding, 'severity'>[] = []): Grade {
  if (findings.some((f) => f.severity === 'impossible')) return '불가능'
  let g: Grade =
    score >= GRADE_LIMITS.realistic
      ? '현실적'
      : score >= GRADE_LIMITS.doubtful
        ? '조금 의심'
        : score >= GRADE_LIMITS.unrealistic
          ? '비현실적'
          : '불가능'
  if (g !== '불가능' && findings.some((f) => f.severity === 'major') && g !== '비현실적') g = '비현실적'
  return g
}

/** 범위 판정: plausible 밖 → major, common 밖 → minor, 안 → null */
export function rangeSeverity(v: number, r: Range): Severity | null {
  if (v < r.plausible[0] || v > r.plausible[1]) return 'major'
  if (v < r.common[0] || v > r.common[1]) return 'minor'
  return null
}

/** 유효숫자 3자리, 꼬리 0 제거 */
export function fmt(v: number): string {
  if (!Number.isFinite(v)) return String(v)
  const a = Math.abs(v)
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(2)
  return String(Number(v.toPrecision(3)))
}

const ok = (...vs: (number | undefined)[]) => vs.every((v) => v !== undefined && Number.isFinite(v) && v > 0)

/**
 * 관 공명 봉우리의 실제 레벨: f1 의 ±10 % 안에서 포트 소리 (portSplDb) 가 가장 큰 주파수와,
 * 그 주파수에서 포트 소리가 우퍼 앞면 소리 (frontSplDb) 보다 몇 dB 작은지 (음수면 포트가 더 큼).
 * 응답이 없거나 그 대역의 봉우리를 못 찾으면 null. 계산 모델의 첫 봉우리는 f1 보다 0~2 % 위 (방사 리액턴스).
 */
export function pipePeakLevel(input: RealismInput, f1: number): { f: number; belowDb: number } | null {
  const r = input.response
  const port = r?.portSplDb
  const front = r?.frontSplDb
  if (!r || !port || !front || port.length !== r.freqs.length || front.length !== r.freqs.length) return null
  let best = -1
  for (let i = 0; i < r.freqs.length; i++) {
    const f = r.freqs[i]
    if (f < 0.9 * f1 || f > 1.1 * f1 || !Number.isFinite(port[i]) || !Number.isFinite(front[i])) continue
    if (best < 0 || port[i] > port[best]) best = i
  }
  // 대역 끝에 걸린 최대는 봉우리가 아니다 (격자가 너무 성기거나 대역을 못 덮음)
  if (best <= 0 || best >= r.freqs.length - 1 || !(port[best] > port[best - 1] && port[best] > port[best + 1])) return null
  return { f: r.freqs[best], belowDb: front[best] - port[best] }
}

interface Draft<R extends string = RuleKind, T extends string = RealismTarget> {
  readonly id: string
  readonly rule: R
  readonly target: T
  readonly inputs?: readonly T[]
  readonly severity: Severity
  readonly value: number
  readonly unit: string
  readonly typicalRange?: readonly [number, number] | null
  readonly message: string
  readonly detail: string
}

function finding<R extends string = RuleKind, T extends string = RealismTarget>(d: Draft<R, T>): Finding<R, T> {
  return {
    ...d,
    inputs: d.inputs ?? [d.target],
    typicalRange: d.typicalRange ?? null,
  }
}

/** 범위 규칙 하나: 값이 common 밖이면 finding. scale 은 SI → 표시 단위 */
function rangeFinding<R extends string = RuleKind, T extends string = RealismTarget>(
  v: number,
  r: Range,
  base: Omit<Draft<R, T>, 'severity' | 'value' | 'typicalRange' | 'message'>,
  scale: number,
  low: string,
  high: string,
): Finding<R, T> | null {
  const sev = rangeSeverity(v, r)
  if (!sev) return null
  const tooHigh = v > r.common[1]
  return finding({
    ...base,
    id: `${base.id}.${tooHigh ? 'high' : 'low'}`,
    severity: sev,
    value: v * scale,
    typicalRange: [r.common[0] * scale, r.common[1] * scale],
    message: tooHigh ? high : low,
  })
}

function sagFindings(
  prefix: 'driver' | 'pr',
  label: string,
  mass: number,
  Cms: number,
  Xmax: number,
  axis: MountAxis | undefined,
): Finding[] {
  if (!ok(mass, Cms, Xmax) || axis === 'horizontal') return []
  const x = mass * G * Cms
  const ratio = x / Xmax
  const lim = RULES.sag
  const target: RealismTarget = prefix === 'pr' ? 'pr.Cms' : 'driver.Vas'
  const inputs: RealismTarget[] =
    prefix === 'pr' ? ['pr.Cms', 'pr.Mmd', 'pr.addedMass', 'pr.Xmax'] : ['driver.Vas', 'driver.Fs', 'driver.Xmax']
  const detail = `x = m·g·Cms = ${fmt(mass * 1e3)} g × 9.81 × ${fmt(Cms * 1e3)} mm/N = ${fmt(x * 1e3)} mm, Xmax ${fmt(Xmax * 1e3)} mm 의 ${fmt(ratio * 100)} %`
  const base = { rule: 'sag' as const, target, inputs, value: x * 1e3, unit: 'mm', typicalRange: [0, lim.minor * Xmax * 1e3] as const, detail }
  if (axis === undefined) {
    if (ratio < lim.info) return []
    return [
      finding({
        ...base,
        id: `${prefix}.sag.unknown`,
        severity: 'info',
        message: `${label}를 윗면이나 아랫면에 달면 자기 무게로 ${fmt(x * 1e3)} mm 처집니다 (Xmax 의 ${fmt(ratio * 100)} %). 앞면 장착이면 괜찮습니다.`,
      }),
    ]
  }
  const sev: Severity | null =
    ratio >= lim.impossible ? 'impossible' : ratio >= lim.major ? 'major' : ratio >= lim.minor ? 'minor' : null
  if (!sev) return []
  return [
    finding({
      ...base,
      id: `${prefix}.sag.vertical`,
      severity: sev,
      message:
        sev === 'impossible'
          ? `${label}가 자기 무게만으로 ${fmt(x * 1e3)} mm 처져 가만히 있어도 Xmax 를 넘습니다. 세로로 달 수 없습니다.`
          : `세로로 단 ${label}가 자기 무게로 ${fmt(x * 1e3)} mm 처집니다. 한쪽으로 움직일 여유가 그만큼 줄어듭니다.`,
    }),
  ]
}

function xmaxFindings(prefix: 'driver' | 'pr', label: string, Sd: number, Xmax: number): Finding[] {
  if (!ok(Sd, Xmax)) return []
  const d = effectiveDiameter(Sd)
  const r = Xmax / d
  const lim = prefix === 'pr' ? RULES.prXmax : RULES.driverXmax
  const sev: Severity | null =
    r > lim.impossible ? 'impossible' : r > lim.major ? 'major' : r > lim.minor ? 'minor' : null
  if (!sev) return []
  const target: RealismTarget = prefix === 'pr' ? 'pr.Xmax' : 'driver.Xmax'
  return [
    finding({
      id: `${prefix}.xmax.ratio`,
      rule: 'xmaxRatio',
      target,
      inputs: [target, prefix === 'pr' ? 'pr.Sd' : 'driver.Sd'],
      severity: sev,
      value: r,
      unit: '',
      typicalRange: [0, lim.minor],
      message:
        sev === 'impossible'
          ? `${label}가 지름에 비해 너무 멀리 움직입니다. 이만큼 늘어나는 테두리는 진동판보다 커야 해서 만들 수 없습니다.`
          : `${label} 크기에 비해 Xmax 가 아주 깁니다. 특수한 롱스트로크 제품에서나 봅니다.`,
      detail: `Xmax/d = ${fmt(Xmax * 1e3)} mm / ${fmt(d * 1e3)} mm = ${fmt(r)} (흔함 ≤ ${lim.minor}, 불가능 > ${lim.impossible})`,
    }),
  ]
}

function frameFindings(prefix: 'driver' | 'pr', label: string, Sd: number, frame: number | undefined): Finding[] {
  if (!ok(Sd, frame) || frame === undefined) return []
  const r = effectiveDiameter(Sd) / frame
  const lim = RULES.frameFit
  const sev: Severity | null = r >= lim.impossible ? 'impossible' : r > lim.major ? 'major' : null
  if (!sev) return []
  const target: RealismTarget = prefix === 'pr' ? 'pr.frameDiameter' : 'driver.frameDiameter'
  return [
    finding({
      id: `${prefix}.frame.fit`,
      rule: 'frameFit',
      target,
      inputs: [target, prefix === 'pr' ? 'pr.Sd' : 'driver.Sd'],
      severity: sev,
      value: r,
      unit: '',
      typicalRange: [0.6, 0.85],
      message:
        sev === 'impossible'
          ? `${label}의 진동판이 프레임보다 큽니다. 들어갈 수 없습니다.`
          : `${label}의 진동판이 프레임을 거의 다 차지합니다. 테두리와 몸통을 둘 자리가 없습니다.`,
      detail: `d/프레임 = ${fmt(effectiveDiameter(Sd) * 1e3)} mm / ${fmt(frame * 1e3)} mm = ${fmt(r)}`,
    }),
  ]
}

function excursionFinding(
  id: string,
  label: string,
  freqs: Float64Array,
  x: Float64Array | undefined,
  Xmax: number,
  xmaxTarget: RealismTarget,
  Vg: number | undefined,
): Finding[] {
  if (!x || !ok(Xmax) || x.length !== freqs.length) return []
  const lim = RULES.excursion
  let worst = 0
  let at = 0
  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] < lim.fromHz || !Number.isFinite(x[i])) continue
    if (x[i] > worst) {
      worst = x[i]
      at = freqs[i]
    }
  }
  const r = worst / Xmax
  const sev: Severity | null = r > lim.major ? 'major' : r > lim.minor ? 'minor' : r > lim.info ? 'info' : null
  if (!sev) return []
  const v = Vg !== undefined ? `${fmt(Vg)} V 에서 ` : ''
  return [
    finding({
      id,
      rule: 'excursion',
      target: 'amp.Vg',
      inputs: ['amp.Vg', xmaxTarget],
      severity: sev,
      value: r,
      unit: '× Xmax',
      typicalRange: [0, 1],
      message:
        sev === 'info'
          ? `${v}${label}가 Xmax 를 넘습니다. 실제로는 소리가 일그러지지만 이 계산은 그대로 둡니다.`
          : `${v}${label}가 Xmax 의 ${fmt(r)}배나 움직여야 합니다. 실제로는 부딪히거나 크게 일그러져 이 소리가 안 납니다.`,
      detail: `최대 편심 ${fmt(worst * 1e3)} mm @ ${fmt(at)} Hz (${lim.fromHz} Hz 이상), Xmax ${fmt(Xmax * 1e3)} mm`,
    }),
  ]
}

function driverFindings(input: RealismInput, air: Air): Finding[] {
  const d = input.driver
  if (!d || !ok(d.Re, d.Fs, d.Qms, d.Qes, d.Vas, d.Sd)) return []
  const out: (Finding | null)[] = []
  const cls = sizeClass(d.Sd)
  const clsLabel = SIZE_CLASS_LABEL[cls]
  const diam = effectiveDiameter(d.Sd)
  const ws = 2 * Math.PI * d.Fs
  const Cms = d.Vas / (air.rho * air.c * air.c * d.Sd * d.Sd)
  const Mms = 1 / (ws * ws * Cms)
  const airLoad = 2 * pistonAirMassMechanical(diam / 2, air)
  const ribbon = d.diaphragm === 'ribbon'
  const sizeNote = ribbon ? `리본·AMT 범위 (유효 지름 ${fmt(diam * 100)} cm)` : `${clsLabel} 크기 (유효 지름 ${fmt(diam * 100)} cm)`
  // 리본·AMT: 크기 등급 대신 리본 범위 (rules.ts RULES.ribbon 근거)
  const massRange = ribbon ? RULES.ribbon.mass : RULES.driverMass[cls]
  const fsRange = ribbon ? RULES.ribbon.Fs : RULES.driverFs[cls]
  const qmsRange = ribbon ? RULES.ribbon.Qms : RULES.driverQms[cls]
  const qesRange = ribbon ? RULES.ribbon.Qes : RULES.driverQes

  // 진동계 질량: 공기 부하보다 가벼우면 진동판 자체 질량이 음수
  const massInputs: RealismTarget[] = ['driver.Vas', 'driver.Fs', 'driver.Sd']
  const massDetail = `Mms = 1/(ωs²·Cms), Cms = Vas/(ρc²·Sd²) = ${fmt(Cms * 1e3)} mm/N → Mms = ${fmt(Mms * 1e3)} g, 공기 부하 2·8ρa³/3 = ${fmt(airLoad * 1e3)} g`
  if (!(Mms > airLoad)) {
    out.push(
      finding({
        id: 'driver.mass.air',
        rule: 'driverMass',
        target: 'driver.Vas',
        inputs: massInputs,
        severity: 'impossible',
        value: Mms * 1e3,
        unit: 'g',
        typicalRange: [airLoad * 1e3, Infinity],
        message: 'Fs·Vas·Sd 로 계산한 진동 질량이 함께 움직이는 공기보다 가볍습니다. 진동판 무게가 0 보다 작아야 하는 값입니다.',
        detail: massDetail,
      }),
    )
  } else {
    out.push(
      rangeFinding(
        Mms / d.Sd,
        massRange,
        { id: 'driver.mass', rule: 'driverMass', target: 'driver.Vas', inputs: massInputs, unit: 'kg/m²', detail: `${massDetail}, 면밀도 Mms/Sd (${sizeNote})` },
        1,
        `이 크기 진동판치고 너무 가볍습니다 (Fs·Vas·Sd 로 계산). 이만큼 가벼우면 휘어서 피스톤처럼 못 움직입니다.`,
        `이 크기 진동판치고 너무 무겁습니다 (Fs·Vas·Sd 로 계산). 효율이 아주 낮아집니다.`,
      ),
    )
  }

  out.push(
    rangeFinding(
      d.Fs,
      fsRange,
      { id: 'driver.fs', rule: 'driverFs', target: 'driver.Fs', unit: 'Hz', detail: `Fs = ${fmt(d.Fs)} Hz, ${sizeNote}` },
      1,
      `이 크기 유닛치고 Fs 가 아주 낮습니다. 서스펜션이 아주 말랑하거나 진동판이 아주 무거워야 합니다.`,
      `이 크기 유닛치고 Fs 가 아주 높습니다. 서스펜션이 아주 단단해야 합니다.`,
    ),
  )
  out.push(
    rangeFinding(
      d.Qms,
      qmsRange,
      { id: 'driver.qms', rule: 'driverQms', target: 'driver.Qms', unit: '', detail: `Qms = ${fmt(d.Qms)}, ${sizeNote}` },
      1,
      `Qms 가 아주 낮습니다. 서스펜션이 떨림을 거의 다 열로 버립니다.`,
      `Qms 가 아주 높습니다. 손실이 거의 없는 서스펜션은 드뭅니다.`,
    ),
  )
  out.push(
    rangeFinding(
      d.Qes,
      qesRange,
      { id: 'driver.qes', rule: 'driverQes', target: 'driver.Qes', unit: '', detail: `Qes = ωs·Mms·Re/Bl² = ${fmt(d.Qes)}` },
      1,
      `Qes 가 아주 낮습니다. 이만큼 붙잡으려면 자석이 비현실적으로 커야 합니다.`,
      `Qes 가 아주 높습니다. 자석이 아주 약한 유닛입니다.`,
    ),
  )

  const eta0 = ((4 * Math.PI * Math.PI) / air.c ** 3) * ((d.Fs ** 3 * d.Vas) / d.Qes)
  out.push(
    rangeFinding(
      eta0 * 100,
      RULES.driverEfficiency,
      {
        id: 'driver.eta0',
        rule: 'driverEfficiency',
        target: 'driver.Qes',
        inputs: ['driver.Qes', 'driver.Fs', 'driver.Vas'],
        unit: '%',
        detail: `η₀ = 4π²·Fs³·Vas/(c³·Qes) = ${fmt(eta0 * 100)} %`,
      },
      1,
      `효율 η₀ 가 아주 낮습니다. 전기를 거의 다 열로 바꾸는 유닛입니다.`,
      `효율 η₀ 가 너무 높습니다. 콘을 직접 울리는 스피커는 보통 3 % 를 넘지 못합니다.`,
    ),
  )

  out.push(...xmaxFindings('driver', '진동판', d.Sd, d.Xmax))

  if (d.Le > 0 && Number.isFinite(d.Le)) {
    const tau = d.Le / d.Re
    out.push(
      rangeFinding(
        tau,
        RULES.driverCoil.tau,
        {
          id: 'driver.le',
          rule: 'driverCoil',
          target: 'driver.Le',
          inputs: ['driver.Le', 'driver.Re'],
          unit: 'µs',
          detail: `τ = Le/Re = ${fmt(d.Le * 1e3)} mH / ${fmt(d.Re)} Ω = ${fmt(tau * 1e6)} µs`,
        },
        1e6,
        `코일 크기에 비해 Le 가 거의 없습니다. 큰 코일은 인덕턴스도 큽니다.`,
        `Le 가 아주 큽니다. 고음이 일찍 줄어드는 아주 긴 코일입니다.`,
      ),
    )
  }
  out.push(
    rangeFinding(
      d.Re,
      RULES.driverCoil.Re,
      { id: 'driver.re', rule: 'driverCoil', target: 'driver.Re', unit: 'Ω', detail: `Re = ${fmt(d.Re)} Ω` },
      1,
      `Re 가 아주 낮습니다. 앰프가 버티기 힘든 저항입니다.`,
      `Re 가 아주 높습니다. 스피커 유닛으로는 드문 값입니다.`,
    ),
  )
  out.push(...frameFindings('driver', '드라이버', d.Sd, d.frameDiameter))
  if (Mms > airLoad) out.push(...sagFindings('driver', '드라이버', Mms - airLoad, Cms, d.Xmax, d.axis))
  return out.filter((f): f is Finding => f !== null)
}

function prFindings(input: RealismInput, air: Air): Finding[] {
  const p = input.pr
  if (!p || !ok(p.Sd, p.Mmd, p.Cms, p.Qms)) return []
  const out: (Finding | null)[] = []
  const n = Number.isInteger(p.count) && p.count >= 1 ? p.count : 1
  const mass = p.Mmd + Math.max(0, p.addedMass)

  out.push(
    rangeFinding(
      p.Cms,
      RULES.prCms,
      { id: 'pr.cms', rule: 'prCms', target: 'pr.Cms', unit: 'mm/N', detail: `Cms = ${fmt(p.Cms * 1e3)} mm/N` },
      1e3,
      `PR 테두리가 아주 단단합니다. fp 를 낮추려면 아주 무거운 진동판이 필요합니다.`,
      `PR 테두리가 너무 말랑합니다. 만들 수는 있지만 처지고 흔들려서 실제 제품은 이렇게 만들지 않습니다.`,
    ),
  )
  out.push(
    rangeFinding(
      p.Qms,
      RULES.prQms,
      { id: 'pr.qms', rule: 'prQms', target: 'pr.Qms', unit: '', detail: `Qms = ${fmt(p.Qms)}` },
      1,
      `PR 의 Qms 가 낮습니다. 손실이 큰 고무로 만들 수는 있지만, 튜닝 부근 저음을 열로 버립니다.`,
      `PR 의 Qms 가 아주 높습니다. 손실이 거의 없는 테두리는 드뭅니다.`,
    ),
  )
  out.push(
    rangeFinding(
      mass / p.Sd,
      RULES.prMass,
      {
        id: 'pr.mass',
        rule: 'prMass',
        target: 'pr.Mmd',
        inputs: ['pr.Mmd', 'pr.addedMass', 'pr.Sd'],
        unit: 'kg/m²',
        detail: `(Mmd + 추가 질량)/Sd = ${fmt(mass * 1e3)} g / ${fmt(p.Sd * 1e4)} cm²`,
      },
      1,
      `이 크기 PR 치고 아주 가볍습니다. 보통 PR 은 일부러 무겁게 만듭니다.`,
      `이 크기 PR 치고 너무 무겁습니다. 테두리가 이 무게를 버티기 힘듭니다.`,
    ),
  )

  // 이득 포화: fs,pr/fp = 1/√(1 + n·Vap/Vb)
  const Vb = input.box?.Vb
  if (ok(Vb) && Vb !== undefined) {
    const Vap = air.rho * air.c * air.c * p.Sd * p.Sd * p.Cms
    const k = (n * Vap) / Vb
    if (k > RULES.prVolume.info) {
      // 노치(PR 자체 공진)와 튜닝 fp 를 실제 주파수로: Cms 를 절반으로 줄여도 노치가 fp 한참 아래면 소리 차이 거의 없음
      const Mmp = mass + 2 * pistonAirMassMechanical(Math.sqrt(p.Sd / Math.PI), air)
      const tune = (cms: number) => {
        const fs = 1 / (2 * Math.PI * Math.sqrt(Mmp * cms))
        return { fs, fp: fs * Math.sqrt(1 + (n * air.rho * air.c * air.c * p.Sd * p.Sd * cms) / Vb) }
      }
      const now = tune(p.Cms)
      const half = tune(p.Cms / 2)
      const hz = (f: number) => f.toFixed(1)
      out.push(
        finding({
          id: 'pr.vap.saturated',
          rule: 'prVolume',
          target: 'pr.Cms',
          inputs: ['pr.Cms', 'pr.Sd', 'box.Vb'],
          severity: 'info',
          value: k,
          unit: '× Vb',
          typicalRange: [0, RULES.prVolume.info],
          message: `PR 이 박스 공기보다 훨씬 말랑합니다. 지금 노치는 ${hz(now.fs)} Hz, 튜닝 fp 는 ${hz(now.fp)} Hz 입니다. Cms 를 절반으로 줄여도 노치 ${hz(half.fs)} Hz, fp ${hz(half.fp)} Hz 라 노치가 여전히 fp 보다 한참 아래 — 소리 차이는 거의 없습니다.`,
          detail: `n·Vap/Vb = ${n} × ${fmt(Vap * 1e3)} L / ${fmt(Vb * 1e3)} L = ${fmt(k)}, fs,pr/fp = 1/√(1 + n·Vap/Vb)`,
        }),
      )
    }
  }

  // 배제량: PR 이 드라이버보다 공기를 더 밀 수 있어야 함
  const dr = input.driver
  if (dr && ok(dr.Sd, dr.Xmax, p.Xmax)) {
    const ratio = (n * p.Sd * p.Xmax) / (dr.Sd * dr.Xmax)
    const lim = RULES.prDisplacement
    const sev: Severity | null = ratio < lim.major ? 'major' : ratio < lim.minor ? 'minor' : null
    if (sev) {
      out.push(
        finding({
          id: 'pr.displacement',
          rule: 'prDisplacement',
          target: 'pr.Xmax',
          inputs: ['pr.Xmax', 'pr.Sd', 'pr.count', 'driver.Xmax', 'driver.Sd'],
          severity: sev,
          value: ratio,
          unit: '×',
          typicalRange: [lim.minor, Infinity],
          message:
            sev === 'major'
              ? 'PR 이 밀 수 있는 공기가 드라이버보다 적습니다. 큰 소리에서 PR 이 먼저 끝까지 밀립니다.'
              : 'PR 이 밀 수 있는 공기가 드라이버의 1.5배보다 적습니다. 여유가 부족합니다.',
          detail: `n·Sd,pr·Xmax,pr / (Sd·Xmax) = ${n}·${fmt(p.Sd * 1e4)} cm²·${fmt(p.Xmax * 1e3)} mm / (${fmt(dr.Sd * 1e4)} cm²·${fmt(dr.Xmax * 1e3)} mm) = ${fmt(ratio)}`,
        }),
      )
    }
  }

  out.push(...xmaxFindings('pr', 'PR', p.Sd, p.Xmax))
  out.push(...frameFindings('pr', 'PR', p.Sd, p.frameDiameter))
  out.push(...sagFindings('pr', 'PR', mass, p.Cms, p.Xmax, p.axis))
  return out.filter((f): f is Finding => f !== null)
}

function portFindings(input: RealismInput, air: Air): Finding[] {
  const port = input.port
  const Vb = input.box?.Vb
  if (!port || !ok(Vb) || Vb === undefined || !(port.length >= 0)) return []
  const out: Finding[] = []
  const n = port.count ?? 1
  const Sp = portArea(port)
  const De = 2 * portEquivalentRadius(port)
  const L = port.length
  if (!ok(Sp, De)) return []
  const lim = RULES.portFit

  const vol = n * Sp * L
  const vr = vol / Vb
  if (vr > lim.volumeMajor) {
    out.push(
      finding({
        id: 'port.volume',
        rule: 'portFit',
        target: 'port.length',
        inputs: ['port.length', 'port.diameter', 'port.count', 'box.Vb'],
        severity: vr >= lim.volumeImpossible ? 'impossible' : 'major',
        value: vr * 100,
        unit: '% of Vb',
        typicalRange: [0, lim.volumeMajor * 100],
        message:
          vr >= lim.volumeImpossible
            ? '포트 관이 상자보다 큽니다. 상자 안에 넣을 수 없습니다.'
            : '포트 관이 상자 공간의 큰 몫을 차지합니다. 실제 상자는 그만큼 더 커야 합니다.',
        detail: `관 부피 n·Sp·L = ${fmt(vol * 1e3)} L, Vb ${fmt(Vb * 1e3)} L 의 ${fmt(vr * 100)} %`,
      }),
    )
  }

  // 직관이 들어가는지: 관 + 안쪽 여유 (등가 지름) ≤ 최대 내부 치수
  const known = input.box?.innerSize
  let maxDim: number
  if (known && known.every((x) => x > 0)) maxDim = Math.max(...known)
  else {
    const [a, b, c] = lim.estimatedAspect
    maxDim = c * Math.cbrt(Vb / (a * b * c))
  }
  const need = L + De
  if (vr < lim.volumeImpossible && need > maxDim) {
    const bends = need / maxDim
    const sev: Severity = known ? (bends > lim.bendMajor ? 'major' : 'minor') : bends > lim.bendMajor ? 'minor' : 'info'
    out.push(
      finding({
        id: 'port.fit',
        rule: 'portFit',
        target: 'port.length',
        inputs: ['port.length', 'port.diameter', 'box.Vb'],
        severity: sev,
        value: L * 100,
        unit: 'cm',
        typicalRange: [0, Math.max(0, maxDim - De) * 100],
        message:
          bends > lim.bendMajor
            ? '포트가 상자에 비해 아주 깁니다. 여러 번 꺾어야 들어갑니다.'
            : '포트가 곧게는 안 들어갑니다. 한 번 꺾은 관(L자)이 필요합니다.',
        detail: `관 ${fmt(L * 100)} cm + 안쪽 여유 ${fmt(De * 100)} cm > ${known ? '' : '추정 '}최대 내부 치수 ${fmt(maxDim * 100)} cm${known ? '' : ' (황금비 상자 가정)'}`,
      }),
    )
  }

  // 관 파이프 공명 f1 ≈ c/(2·Leff). 계산 모델의 포트는 전송선이라 이 공명이 응답 (포트 소리) 에 실제로 나온다
  const Leff = L + portEndCorrection(port)
  if (Leff > 0) {
    const f1 = air.c / (2 * Leff)
    const sub = input.driver ? sizeClass(input.driver.Sd) === 'subwoofer' : false
    const pl = RULES.portPipe
    const sev: Severity | null = !sub && f1 < pl.minorBelowHz ? 'minor' : f1 < pl.infoBelowHz ? 'info' : null
    if (sev) {
      const peak = pipePeakLevel(input, f1)
      const formula = `f1 ≈ c/(2·Leff) = ${fmt(air.c)} / (2 × ${fmt(Leff * 100)} cm)`
      const level = peak
        ? peak.belowDb >= 0
          ? `계산된 봉우리 ${fmt(peak.f)} Hz: 포트 소리가 우퍼 소리보다 ${fmt(peak.belowDb)} dB 작습니다`
          : `계산된 봉우리 ${fmt(peak.f)} Hz: 포트 소리가 우퍼 소리보다 ${fmt(-peak.belowDb)} dB 큽니다`
        : '그래프의 포트 소리에 이 공명이 봉우리로 보입니다'
      out.push(
        finding({
          id: 'port.pipe',
          rule: 'portPipe',
          target: 'port.length',
          severity: sev,
          value: f1,
          unit: 'Hz',
          typicalRange: [pl.minorBelowHz, Infinity],
          message:
            sev === 'minor'
              ? `포트 관이 ${fmt(f1)} Hz 에서 피리처럼 울립니다. 유닛이 아직 소리를 내는 대역이라 포트로 샙니다. 그래프의 포트 소리에 이 봉우리가 보입니다.`
              : `포트 관이 ${fmt(f1)} Hz 에서 피리처럼 울립니다. 흔한 일이라 감점은 없습니다. 그래프의 포트 소리에 이 봉우리가 보입니다.`,
          detail: `${formula}. ${level}. 상자 안 정재파와 흡음재 위치는 계산에 없어서 실제 크기는 달라질 수 있습니다`,
        }),
      )
    }
  }

  // 포트 속도
  const v = input.response?.portVelocityPeak
  if (v && v.length > 0) {
    let worst = 0
    let at = 0
    const freqs = input.response?.freqs
    for (let i = 0; i < v.length; i++) {
      if (Number.isFinite(v[i]) && v[i] > worst) {
        worst = v[i]
        at = freqs?.[i] ?? 0
      }
    }
    const pv = RULES.portVelocity
    const sev: Severity | null = worst > pv.major ? 'major' : worst > pv.minor ? 'minor' : null
    if (sev) {
      const vg = input.Vg !== undefined ? `${fmt(input.Vg)} V 에서 ` : ''
      out.push(
        finding({
          id: 'port.velocity',
          rule: 'portVelocity',
          target: 'port.diameter',
          inputs: ['port.diameter', 'port.count', 'amp.Vg'],
          severity: sev,
          value: worst,
          unit: 'm/s',
          typicalRange: [0, pv.minor],
          message:
            sev === 'major'
              ? `${vg}포트 바람이 너무 빨라 실제로는 이 소리가 나지 않습니다. 바람 소리와 압축이 생깁니다.`
              : `${vg}포트 바람이 빨라 "후욱" 하는 바람 소리가 납니다.`,
          detail: `최대 포트 속도 ${fmt(worst)} m/s @ ${fmt(at)} Hz (경험칙 ${pv.minor} m/s ≈ 음속 5 %)`,
        }),
      )
    }
  }
  return out
}

function fillFindings(input: RealismInput): Finding[] {
  const f = input.fill
  if (!f || !ok(f.packingDensity)) return []
  const out: (Finding | null)[] = []
  const t = RULES.fillDensity
  const fv = f.packingDensity / FIBERS[f.material].density
  if (fv > t.impossibleFiberFraction) {
    out.push(
      finding({
        id: 'fill.density.impossible',
        rule: 'fillDensity',
        target: 'fill.density',
        inputs: ['fill.density', 'fill.material'],
        severity: 'impossible',
        value: f.packingDensity,
        unit: 'kg/m³',
        typicalRange: t[f.material].common,
        message: '흡음재를 이만큼 채우려면 섬유가 서로 겹쳐야 합니다. 거의 덩어리 플라스틱입니다.',
        detail: `섬유 부피 비율 = ${fmt(f.packingDensity)} / ${FIBERS[f.material].density} kg/m³ = ${fmt(fv)} (> ${t.impossibleFiberFraction})`,
      }),
    )
  } else {
    out.push(
      rangeFinding(
        f.packingDensity,
        t[f.material],
        {
          id: 'fill.density',
          rule: 'fillDensity',
          target: 'fill.density',
          inputs: ['fill.density', 'fill.material'],
          unit: 'kg/m³',
          detail: `충전 밀도 ${fmt(f.packingDensity)} kg/m³, 섬유 부피 비율 ${fmt(fv * 100)} %`,
        },
        1,
        '흡음재가 너무 성깁니다. 거의 빈 상자와 같습니다.',
        '흡음재를 너무 꽉 눌러 담았습니다. 손으로 이만큼 채우기 어렵습니다.',
      ),
    )
  }
  if (input.port && f.fraction > t.ventedFractionMinor) {
    out.push(
      finding({
        id: 'fill.fraction.port',
        rule: 'fillDensity',
        target: 'fill.fraction',
        severity: 'minor',
        value: f.fraction * 100,
        unit: '%',
        typicalRange: [0, t.ventedFractionMinor * 100],
        message: '벤트형을 거의 다 채웠습니다. 실제로는 포트 입구가 막혀 튜닝이 흐트러집니다.',
        detail: `충전 비율 ${fmt(f.fraction * 100)} % > ${t.ventedFractionMinor * 100} % (이 모델은 포트 막힘을 계산하지 않음)`,
      }),
    )
  }
  return out.filter((x): x is Finding => x !== null)
}

function cableFindings(input: RealismInput): Finding[] {
  const c = input.cable
  if (!c || !ok(c.area, c.length, c.spacing)) return []
  const t = RULES.cableSize
  const out: (Finding | null)[] = []
  out.push(
    rangeFinding(
      c.area,
      t.area,
      { id: 'cable.area', rule: 'cableSize', target: 'cable.area', unit: 'mm²', detail: `단면적 ${fmt(c.area * 1e6)} mm² (한쪽 선)` },
      1e6,
      '스피커 선치고 아주 가늡니다. 전화선 정도 굵기입니다.',
      '스피커 선치고 아주 굵습니다. 구부리기도 힘든 굵기입니다.',
    ),
  )
  out.push(
    rangeFinding(
      c.length,
      t.length,
      { id: 'cable.length', rule: 'cableSize', target: 'cable.length', unit: 'm', detail: `길이 ${fmt(c.length)} m (한쪽)` },
      1,
      '선이 아주 짧습니다. 앰프와 스피커가 거의 붙어 있어야 합니다.',
      '선이 아주 깁니다. 집 안에서는 드문 길이입니다.',
    ),
  )
  const gap = c.spacing - 2 * conductorRadius(c)
  if (gap < t.gapMin) {
    out.push(
      finding({
        id: 'cable.gap',
        rule: 'cableSize',
        target: 'cable.spacing',
        inputs: ['cable.spacing', 'cable.area'],
        severity: 'minor',
        value: gap * 1e3,
        unit: 'mm',
        typicalRange: [t.gapMin * 1e3, Infinity],
        message: '두 선 사이에 절연 피복을 넣을 틈이 거의 없습니다.',
        detail: `틈 = 중심 거리 − 지름 = ${fmt(c.spacing * 1e3)} − ${fmt(2 * conductorRadius(c) * 1e3)} mm`,
      }),
    )
  }
  out.push(
    rangeFinding(
      c.spacing,
      t.spacing,
      { id: 'cable.spacing', rule: 'cableSize', target: 'cable.spacing', unit: 'mm', detail: `선간 거리 ${fmt(c.spacing * 1e3)} mm` },
      1e3,
      '',
      '두 선이 아주 멀리 떨어져 있습니다. 따로 늘어뜨린 선에서나 봅니다.',
    ),
  )
  // 존재하지만 효과 없는 것: 감점 없음 (스캠 점수의 몫)
  if (c.purity !== undefined) {
    out.push(
      finding({
        id: 'cable.purity.info',
        rule: 'cableExotic',
        target: 'cable.purity',
        severity: 'info',
        value: Number(c.purity[0]),
        unit: 'N',
        message: `${c.purity} 고순도 선은 실제로 팝니다. 다만 상온 저항 차이가 1 % 미만이라 현실성 감점은 없습니다.`,
        detail: '상온 비저항은 포논 산란이 지배 (Matthiessen 규칙), 순도는 잔류 저항만 바꿈',
      }),
    )
  }
  if (c.cryoTreated) {
    out.push(
      finding({
        id: 'cable.cryo.info',
        rule: 'cableExotic',
        target: 'cable.cryo',
        severity: 'info',
        value: 1,
        unit: '',
        message: '동결 처리 선은 실제로 팝니다. 바뀐다는 저항 차이가 측정 한계보다 작아 현실성 감점은 없습니다.',
        detail: '결정립 µm~mm ≫ 전자 평균 자유 행로 ~40 nm → 결정립계 기여 ~1e-4 미만',
      }),
    )
  }
  return out.filter((x): x is Finding => x !== null)
}

function ampFindings(input: RealismInput): Finding[] {
  const df = input.amp?.dampingFactor
  if (!ok(df) || df === undefined) return []
  const t = RULES.ampDamping
  if (df < t.minorBelow) {
    return [
      finding({
        id: 'amp.df.low',
        rule: 'ampDamping',
        target: 'amp.dampingFactor',
        severity: 'minor',
        value: df,
        unit: '',
        typicalRange: [1, 1000],
        message: 'DF 가 아주 낮습니다. 출력 저항이 스피커보다 큰, 전류를 미는 특수한 앰프입니다.',
        detail: `출력 저항 8 Ω ÷ DF = ${fmt(8 / df)} Ω`,
      }),
    ]
  }
  if (df > t.infoAbove) {
    return [
      finding({
        id: 'amp.df.high',
        rule: 'ampDamping',
        target: 'amp.dampingFactor',
        severity: 'info',
        value: df,
        unit: '',
        typicalRange: [1, 1000],
        message: '아주 큰 DF 는 앰프 단자에서 잰 값일 뿐입니다. 실제로는 케이블과 코일 저항이 훨씬 큽니다.',
        detail: `출력 저항 8 Ω ÷ DF = ${fmt((8 / df) * 1e3)} mΩ`,
      }),
    ]
  }
  return []
}

/** 두께 표시: 0.1 mm 미만은 µm, 그 이상은 mm */
function thicknessText(h: number): string {
  return h < 1e-4 ? `${fmt(h * 1e6)} µm` : `${fmt(h * 1e3)} mm`
}

/** kHz 글자 (1 kHz 이상), 아니면 Hz */
function hzText(f: number): string {
  return f >= 1000 ? `${fmt(f / 1000)} kHz` : `${fmt(f)} Hz`
}

/**
 * 진동판 재질 판정: 질량 (m_d ≥ Mmd → impossible), 두께 범위, 첫 브레이크업 위치 (info).
 * Mmd = Mms − 2·(8ρa³/3) (sim/driver.movingMassWithoutAir 와 같은 식), m_d·f_bu·봉우리는 sim/materials 그대로.
 */
export function diaphragmFindings(input: RealismInputWithDiaphragm, air: Air = STANDARD_AIR): DiaphragmFinding[] {
  const d = input.driver
  const dg = input.diaphragm
  if (!d || !dg || !ok(d.Fs, d.Vas, d.Sd) || !(Number.isFinite(dg.thickness) && dg.thickness > 0)) return []
  const mat = DIAPHRAGM_MATERIALS[dg.material]
  const ws = 2 * Math.PI * d.Fs
  const Cms = d.Vas / (air.rho * air.c * air.c * d.Sd * d.Sd)
  const Mms = 1 / (ws * ws * Cms)
  const Mmd = Mms - 2 * pistonAirMassMechanical(Math.sqrt(d.Sd / Math.PI), air)
  if (!(Mmd > 0)) return [] // driver.mass.air 가 이미 impossible
  const md = diaphragmMass(dg, d.Sd)
  const share = md / Mmd
  const inputs: DiaphragmTarget[] = ['driver.material', 'driver.thickness', 'driver.Sd', 'driver.Fs', 'driver.Vas']
  const massDetail = `m_d = ρ·h·(면적 계수)·Sd = ${fmt(mat.rho)} kg/m³ × ${thicknessText(dg.thickness)} × Sd ${fmt(d.Sd * 1e4)} cm² → ${fmt(md * 1e3)} g, Mmd = Mms − 공기 부하 = ${fmt(Mmd * 1e3)} g`
  const out: DiaphragmFinding[] = []
  if (!(md < Mmd)) {
    return [
      finding<DiaphragmRuleKind, DiaphragmTarget>({
        id: 'driver.diaphragm.mass',
        rule: 'diaphragmMass',
        target: 'driver.thickness',
        inputs,
        severity: 'impossible',
        value: share * 100,
        unit: '%',
        typicalRange: [0, RULES.diaphragmMass.minorShare * 100],
        message: `${mat.name} 진동판만 ${fmt(md * 1e3)} g 인데 T/S 로 계산한 진동 질량은 ${fmt(Mmd * 1e3)} g 입니다. 코일·보빈을 붙일 무게가 남지 않습니다.`,
        detail: massDetail,
      }),
    ]
  }
  // 리본: 박이 곧 도체라 진동판 몫이 큰 게 정상 (rules.ts diaphragmMass 주석)
  if (dg.shape !== 'ribbon' && share > RULES.diaphragmMass.minorShare) {
    out.push(
      finding<DiaphragmRuleKind, DiaphragmTarget>({
        id: 'driver.diaphragm.share',
        rule: 'diaphragmMass',
        target: 'driver.thickness',
        inputs,
        severity: 'minor',
        value: share * 100,
        unit: '%',
        typicalRange: [0, RULES.diaphragmMass.minorShare * 100],
        message: `진동판이 진동 질량의 ${fmt(share * 100)} % 입니다. 코일·보빈·서스펜션이 ${fmt((1 - share) * 100)} % 로는 아주 가볍습니다.`,
        detail: massDetail,
      }),
    )
  }
  if (dg.shape !== 'ribbon') {
    const r = DIAPHRAGM_THICKNESS[dg.material][dg.shape]
    const shapeName = dg.shape === 'cone' ? '콘' : '돔'
    const f = rangeFinding<DiaphragmRuleKind, DiaphragmTarget>(
      dg.thickness,
      r,
      {
        id: 'driver.diaphragm.thickness',
        rule: 'diaphragmThickness',
        target: 'driver.thickness',
        inputs: ['driver.material', 'driver.thickness'],
        unit: 'µm',
        detail: `${mat.name} ${shapeName} 흔한 두께 ${thicknessText(r.common[0])}~${thicknessText(r.common[1])}, 만들 수 있는 범위 ${thicknessText(r.plausible[0])}~${thicknessText(r.plausible[1])}`,
      },
      1e6,
      `${mat.name} ${shapeName}치고 아주 얇습니다 (${thicknessText(dg.thickness)}). 이렇게 얇게 만들기 어렵습니다.`,
      `${mat.name} ${shapeName}치고 아주 두껍습니다 (${thicknessText(dg.thickness)}). 무거워서 이렇게 쓰지 않습니다.`,
    )
    if (f) out.push(f)
  } else {
    out.push(...ribbonThicknessFindings(dg))
  }
  out.push(breakupFinding(dg, d.Sd, Mmd))
  return out
}

/** 리본 박 두께 (RIBBON_THICKNESS). 표에 없는 재질은 리본으로 쓰지 않는 재질 → minor */
function ribbonThicknessFindings(dg: RealismDiaphragm): DiaphragmFinding[] {
  const mat = DIAPHRAGM_MATERIALS[dg.material]
  const r = RIBBON_THICKNESS[dg.material]
  const base = {
    id: 'driver.diaphragm.thickness',
    rule: 'diaphragmThickness' as const,
    target: 'driver.thickness' as const,
    inputs: ['driver.material', 'driver.thickness'] as DiaphragmTarget[],
  }
  if (!r) {
    return [
      finding<DiaphragmRuleKind, DiaphragmTarget>({
        ...base,
        id: 'driver.diaphragm.ribbonMaterial',
        target: 'driver.material',
        severity: 'minor',
        value: dg.thickness * 1e6,
        unit: 'µm',
        typicalRange: null,
        message: `${mat.name}은(는) 리본 진동판으로 거의 쓰지 않는 재질입니다. 리본은 보통 얇은 알루미늄 박입니다.`,
        detail: `리본 두께 표 (realism/rules.ts RIBBON_THICKNESS) 에 있는 재질: ${Object.keys(RIBBON_THICKNESS).join(', ')}`,
      }),
    ]
  }
  const f = rangeFinding<DiaphragmRuleKind, DiaphragmTarget>(
    dg.thickness,
    r,
    {
      ...base,
      unit: 'µm',
      detail: `${mat.name} 리본 흔한 두께 ${thicknessText(r.common[0])}~${thicknessText(r.common[1])}, 만들 수 있는 범위 ${thicknessText(r.plausible[0])}~${thicknessText(r.plausible[1])}`,
    },
    1e6,
    `${mat.name} 리본치고 아주 얇습니다 (${thicknessText(dg.thickness)}). 이렇게 얇은 박은 다루기 어렵습니다.`,
    `${mat.name} 리본치고 아주 두껍습니다 (${thicknessText(dg.thickness)}). 리본의 가벼움이 사라집니다.`,
  )
  return f ? [f] : []
}

/** 첫 브레이크업 위치 (info). 리본은 강체 */
function breakupFinding(dg: RealismDiaphragm, Sd: number, Mmd: number): DiaphragmFinding {
  const mat = DIAPHRAGM_MATERIALS[dg.material]
  const base = {
    rule: 'breakup' as const,
    target: 'driver.material' as const,
    inputs: ['driver.material', 'driver.thickness'] as DiaphragmTarget[],
    severity: 'info' as const,
  }
  const t = twoMassFor(dg, Sd, Mmd)
  if (!t) {
    return finding({
      ...base,
      id: 'driver.breakup.ribbon',
      value: 0,
      unit: 'Hz',
      message: '리본은 진동판 전체를 직접 밀어서 이 시뮬레이터에서는 휘지 않는 판(강체)으로 계산합니다.',
      detail: 'sim/materials.twoMassFor: 리본 → null (분할 진동 모델 없음)',
    })
  }
  const pk = breakupPeak(t)
  const lim = RULES.breakup.audibleLimit
  const g20 = 20 * Math.log10(breakupGain(t, lim).abs())
  const detail = `${mat.name} ${thicknessText(dg.thickness)}: 2질량 모델 봉우리 ${hzText(pk.f)}, +${fmt(pk.db)} dB (자유 진동판 기준), 20 kHz 에서 재질 효과 ${g20 >= 0 ? '+' : ''}${fmt(g20)} dB`
  if (pk.f > lim) {
    const far = pk.f > RULES.breakup.farAbove * lim
    return finding({
      ...base,
      id: 'driver.breakup.ultrasonic',
      value: pk.f,
      unit: 'Hz',
      typicalRange: null,
      message: `브레이크업 ${hzText(pk.f)} — 사람 귀(20 kHz)보다 ${far ? '한참 ' : ''}위라 이 시뮬레이터(선형)에서는 들리는 차이가 거의 없습니다.`,
      detail,
    })
  }
  return finding({
    ...base,
    id: 'driver.breakup.audible',
    value: pk.f,
    unit: 'Hz',
    message: `브레이크업 ${hzText(pk.f)}, 봉우리 +${fmt(pk.db)} dB — 가청대역 안이라 그래프에 보입니다. 보통 이보다 아래에서 크로스오버로 끊습니다.`,
    detail,
  })
}

function responseFindings(input: RealismInput): Finding[] {
  const r = input.response
  if (!r) return []
  const out: Finding[] = []
  if (input.driver) {
    out.push(...excursionFinding('response.excursion', '진동판', r.freqs, r.excursionPeak, input.driver.Xmax, 'driver.Xmax', input.Vg))
  }
  if (input.pr) {
    out.push(...excursionFinding('response.prExcursion', 'PR', r.freqs, r.prExcursionPeak, input.pr.Xmax, 'pr.Xmax', input.Vg))
  }
  return out
}

/**
 * 현실성 평가. 입력은 SI, 없는 부품은 건너뜀. 계산은 가벼움 (응답 배열을 한 번 훑는 정도).
 * 점수 = 100 − Σ감점 (0~100), 등급은 realismGrade.
 */
export function evaluateRealism(input: RealismInput, air: Air = STANDARD_AIR): RealismReport {
  const findings = [
    ...driverFindings(input, air),
    ...prFindings(input, air),
    ...portFindings(input, air),
    ...fillFindings(input),
    ...cableFindings(input),
    ...ampFindings(input),
    ...responseFindings(input),
  ].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  const score = realismScore(findings)
  return { score, grade: realismGrade(score, findings), findings }
}

/**
 * 혼 판정 (에디터용, 따로 평가해 합친다 — diaphragmFindings 와 같은 방식). 규칙 숫자는 RULES.horn.
 *   입 크기: 입 둘레 / λ_c (λ_c = c/f_c, f_c = 같은 목·입·길이 지수 혼의 차단) — < 1 info, < 0.5 minor
 *   압축비: Sd / 목 면적 (압축 드라이버는 Sd / 출구 면적) — > 10 minor, > 15 major
 *   압축 드라이버를 혼 없이 씀: major
 */
export function hornFindings(input: RealismHornInput, air: Air = STANDARD_AIR): HornFinding[] {
  const out: HornFinding[] = []
  const R = RULES.horn
  const h = input.horn
  if (input.compression && !h) {
    out.push(
      finding<HornRuleKind, HornTarget>({
        id: 'horn.missing',
        rule: 'hornMissing',
        target: 'driver.compression',
        severity: 'major',
        value: input.compression.exitDiameter * 1000,
        unit: 'mm',
        message: `압축 드라이버를 혼 없이 썼습니다. ${fmt(input.compression.exitDiameter * 1000)} mm 출구가 작은 구멍처럼 소리를 내서 저음이 거의 나오지 않습니다. 혼에 물려 쓰는 부품입니다.`,
        detail: '압축 드라이버 = 진동판 앞 좁은 챔버 → 위상 플러그 → 작은 출구. 혼이 출구의 큰 공기 저항을 바깥 공기에 맞춰 준다',
      }),
    )
  }
  if (h) {
    let fc = 0
    let throat = 0
    try {
      fc = hornCutoffFrequency(h, air)
      throat = hornThroatArea(h)
    } catch {
      return out
    }
    const round = h.mouthWidth === h.mouthHeight
    const perimeter = round ? Math.PI * h.mouthWidth : 2 * (h.mouthWidth + h.mouthHeight)
    if (fc > 0) {
      const ratio = (perimeter * fc) / air.c
      const sev: Severity | null = ratio < R.mouth.minor ? 'minor' : ratio < R.mouth.info ? 'info' : null
      if (sev)
        out.push(
          finding<HornRuleKind, HornTarget>({
            id: 'horn.mouth.small',
            rule: 'hornMouth',
            target: 'horn.mouth',
            inputs: ['horn.mouth', 'horn.length', 'horn.throat'],
            severity: sev,
            value: ratio,
            unit: '',
            message:
              sev === 'minor'
                ? `입이 혼이 내려가는 주파수 (${hzText(fc)}) 에 비해 아주 작습니다. 소리가 입에서 되돌아와 응답이 크게 출렁입니다. 입을 키우거나 혼을 줄이세요.`
                : `입이 혼이 내려가는 주파수 (${hzText(fc)}) 에 비해 조금 작습니다. 차단 근처에서 응답이 약간 출렁입니다.`,
            detail: `입 둘레 ${fmt(perimeter * 1000)} mm / 차단 파장 c/f_c = ${fmt((air.c / fc) * 1000)} mm = ${fmt(ratio)} (Keele: ≥ 1 이면 입 반사가 작음). f_c = c·ln(S_입/S_목)/(4π·L)`,
          }),
        )
    }
    const exit = input.compression ? (Math.PI * input.compression.exitDiameter ** 2) / 4 : throat
    if (input.Sd !== undefined && input.Sd > 0 && exit > 0) {
      const cr = input.Sd / exit
      const sev: Severity | null = cr > R.compression.major ? 'major' : cr > R.compression.minor ? 'minor' : null
      if (sev)
        out.push(
          finding<HornRuleKind, HornTarget>({
            id: 'horn.compression.high',
            rule: 'hornCompression',
            target: 'horn.throat',
            inputs: ['horn.throat', 'driver.Sd', 'driver.compression'],
            severity: sev,
            value: cr,
            unit: ':1',
            typicalRange: [1, R.compression.minor],
            message: `진동판이 ${input.compression ? '출구' : '목'}보다 ${fmt(cr)} 배 넓습니다. 좁은 곳으로 공기가 너무 빨리 흘러 큰 소리에서 일그러집니다.`,
            detail: `압축비 = Sd / ${input.compression ? '출구' : '목'} 면적 = ${fmt(input.Sd * 1e4)} cm² / ${fmt(exit * 1e4)} cm². 흔한 압축 드라이버 (출구 기준) ≈ 2~10`,
          }),
        )
    }
  }
  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
}

/** 공통 평가 + 진동판 재질 판정을 합친 보고서 (에디터용). 점수·등급은 합친 발견으로 다시 계산 */
export function evaluateRealismWithDiaphragm(input: RealismInputWithDiaphragm, air: Air = STANDARD_AIR): RealismReport<AnyFinding> {
  // 진동판 형태를 드라이버 규칙에도 알림 (리본이면 RULES.ribbon 범위) — driver.diaphragm 이 따로 있으면 그쪽
  const shape = input.diaphragm?.shape
  const withShape =
    input.driver && shape && input.driver.diaphragm === undefined ? { ...input, driver: { ...input.driver, diaphragm: shape } } : input
  const base = evaluateRealism(withShape, air)
  const extra = diaphragmFindings(input, air)
  if (extra.length === 0) return base
  const findings: AnyFinding[] = [...base.findings, ...extra].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  const score = realismScore(findings)
  return { score, grade: realismGrade(score, findings), findings }
}
