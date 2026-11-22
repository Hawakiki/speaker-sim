/**
 * 설계 창 표시용 순수 계산: T/S 표 줄, 이전 값 대비 방향, 문제의 칸 묶기, 큰 신호 곡선 표본, 그래프 응답.
 * 숫자 자체는 src/design designDriver 가 만든다 — 여기서는 단위 바꾸기와 모양 맞추기만.
 */
import type { DesignDerived, DesignField, DesignIssue } from '../../design'
import type { DriverModel } from '../../scene/types'
import { STANDARD_AIR, type Air } from '../../sim/air'
import { driverFromTS } from '../../sim/driver'
import { withBreakup } from '../../sim/materials'
import { resolveNonlinearity } from '../../sim/nonlinear/curves'
import { logFrequencies } from '../../sim/sweep'
import { simulateClosedBox } from '../../sim/systems/closedBox'

export interface TsRow {
  readonly key: string
  /** 약어 (Fs 등) */
  readonly label: string
  /** 우리말 이름 (약어 풀이, WCAG 3.1.4) */
  readonly name: string
  readonly unit: string
  /** 화면 단위 값 (계산할 수 없으면 NaN) */
  readonly value: (d: DesignDerived) => number
  readonly digits: number
}

const HANG_NOTE = { overhung: '오버행', underhung: '언더행', equal: '같은 높이' } as const
export const hangText = (h: DesignDerived['hang']) => HANG_NOTE[h]

export const TS_ROWS: readonly TsRow[] = [
  { key: 'Fs', label: 'Fs', name: '공진 주파수', unit: 'Hz', value: (d) => d.Fs, digits: 1 },
  { key: 'Qts', label: 'Qts', name: '전체 Q', unit: '', value: (d) => d.Qts, digits: 3 },
  { key: 'Qes', label: 'Qes', name: '전기 Q', unit: '', value: (d) => d.Qes, digits: 3 },
  { key: 'Qms', label: 'Qms', name: '기계 Q', unit: '', value: (d) => d.Qms, digits: 2 },
  { key: 'Vas', label: 'Vas', name: '등가 공기 부피', unit: 'L', value: (d) => d.Vas * 1e3, digits: 2 },
  { key: 'Re', label: 'Re', name: '직류 저항', unit: 'Ω', value: (d) => d.Re, digits: 2 },
  { key: 'Le', label: 'Le', name: '코일 인덕턴스', unit: 'mH', value: (d) => d.Le * 1e3, digits: 3 },
  { key: 'Bl', label: 'Bl', name: '힘 계수', unit: 'T·m', value: (d) => d.Bl, digits: 2 },
  { key: 'Mms', label: 'Mms', name: '진동 질량 (공기 포함)', unit: 'g', value: (d) => d.Mms * 1e3, digits: 2 },
  { key: 'Sd', label: 'Sd', name: '진동 면적', unit: 'cm²', value: (d) => d.Sd * 1e4, digits: 1 },
  { key: 'Xmax', label: 'Xmax', name: '선형 행정 (한쪽)', unit: 'mm', value: (d) => d.Xmax * 1e3, digits: 2 },
  { key: 'Xmech', label: 'Xmech', name: '서스펜션 행정', unit: 'mm', value: (d) => d.Xmech * 1e3, digits: 2 },
  { key: 'B', label: 'B', name: '틈 자속 밀도', unit: 'T', value: (d) => d.Bgap, digits: 2 },
  { key: 'spl283', label: '감도', name: '2.83 V · 1 m', unit: 'dB', value: (d) => d.sensitivity2V83, digits: 1 },
  { key: 'spl1w', label: '감도', name: '1 W · 1 m', unit: 'dB', value: (d) => d.sensitivity1W, digits: 1 },
  { key: 'Z', label: 'Z', name: '공칭 임피던스', unit: 'Ω', value: (d) => d.nominalImpedance, digits: 0 },
  { key: 'Vd', label: 'Vd', name: '미는 공기 부피', unit: 'cm³', value: (d) => d.Vd * 1e6, digits: 1 },
  { key: 'P', label: 'P', name: '정격 입력', unit: 'W', value: (d) => d.powerRating, digits: 0 },
  { key: 'mass', label: '무게', name: '유닛 전체', unit: 'kg', value: (d) => d.totalMass, digits: 2 },
  { key: 'fsur', label: 'f서라운드', name: '서라운드 공진', unit: 'Hz', value: (d) => d.surroundResonance, digits: 0 },
]

/** 숫자 → 화면 글자 (유효 숫자 정리, NaN 은 "계산 안 됨") */
export function fmtValue(v: number, digits: number): string {
  if (!Number.isFinite(v)) return '계산 안 됨'
  const a = Math.abs(v)
  // 1 보다 작은 값은 유효 숫자 3개 (0.0013 L 이 "0" 으로 보이지 않게)
  if (a > 0 && a < 1) return String(Number(v.toPrecision(Math.max(3, digits))))
  const dg = a >= 1000 ? 0 : a >= 100 ? Math.min(digits, 1) : digits
  return String(Number(v.toFixed(dg)))
}

export type Delta = 'up' | 'down' | 'same' | null

/** 이전 값 대비 방향 (상대 0.5 % 안은 같음). 이전 값이 없거나 숫자가 아니면 null */
export function deltaOf(prev: number | undefined, cur: number): Delta {
  if (prev === undefined || !Number.isFinite(prev) || !Number.isFinite(cur)) return null
  const scale = Math.max(Math.abs(prev), Math.abs(cur), 1e-12)
  if (Math.abs(cur - prev) / scale < 0.005) return 'same'
  return cur > prev ? 'up' : 'down'
}

/** 칸별 문제 (칸이 없는 문제는 general) */
export function issuesByField(issues: readonly DesignIssue[]): { byField: ReadonlyMap<DesignField, DesignIssue[]>; general: DesignIssue[] } {
  const byField = new Map<DesignField, DesignIssue[]>()
  const general: DesignIssue[] = []
  for (const i of issues) {
    if (!i.field) {
      general.push(i)
      continue
    }
    const list = byField.get(i.field) ?? []
    list.push(i)
    byField.set(i.field, list)
  }
  return { byField, general }
}

export const blocking = (issues: readonly DesignIssue[]) => issues.filter((i) => i.severity === 'impossible')

export interface NonlinearSamples {
  /** 변위 [m] */
  readonly x: Float64Array
  /** 작은 신호 대비 비 (1 = 100 %) */
  readonly bl: Float64Array
  readonly kms: Float64Array
  readonly le: Float64Array
  readonly xmax: number
  readonly xmech: number
}

/** 모델의 큰 신호 곡선 (sim/nonlinear resolveNonlinearity) 을 ±1.15·Xmech 에서 표본 */
export function nonlinearSamples(model: DriverModel, n = 121): NonlinearSamples | null {
  const nl = resolveNonlinearity(model.nonlinear, model.ts, { compression: model.compression !== undefined })
  if (!(nl.xmax > 0) || !Number.isFinite(nl.xmech)) return null
  const span = 1.15 * Math.max(nl.xmech, nl.xmax)
  const x = new Float64Array(n)
  const bl = new Float64Array(n)
  const kms = new Float64Array(n)
  const le = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const xi = -span + (2 * span * i) / (n - 1)
    const u = xi / nl.xmax
    x[i] = xi
    nl.bl.at(u)
    bl[i] = nl.bl.v
    nl.kms.at(u)
    kms[i] = nl.kms.v
    nl.le.at(u)
    le[i] = nl.le.v
  }
  return { x, bl, kms, le, xmax: nl.xmax, xmech: nl.xmech }
}

/** 표본에서 x 의 값 (선형 보간) */
export function sampleAt(xs: Float64Array, ys: Float64Array, x: number): number {
  const n = xs.length
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  const t = ((x - xs[0]) / (xs[n - 1] - xs[0])) * (n - 1)
  const i = Math.floor(t)
  return ys[i] + (ys[i + 1] - ys[i]) * (t - i)
}

/** 그래프 주파수 (10 Hz ~ 20 kHz, 1/24 옥타브) */
export const DESIGN_FREQS = logFrequencies(10, 20000, 24)

export interface DesignResponse {
  readonly freqs: Float64Array
  readonly spl: Float64Array
  readonly impedance: Float64Array
}

/**
 * 단자 임피던스·축 위 SPL (2.83 V, 1 m, 반공간). boxVolume = null → 무한 배플.
 * 뒤 밀폐 유닛은 뒤 공기가 이미 T/S 에 들어 있어 상자 부피를 쓰지 않는다 (무한 배플과 같음).
 * 재질이 있으면 브레이크업 포함 (장면 계산 sceneDriver 와 같은 방식).
 */
export function designResponse(model: DriverModel, boxVolume: number | null, air: Air = STANDARD_AIR, freqs = DESIGN_FREQS): DesignResponse | null {
  try {
    const base = driverFromTS({ name: model.id, ...model.ts }, air)
    let driver = base
    if (model.material) {
      try {
        driver = withBreakup(base, { ...model.material, shape: model.geometry.diaphragm }, air)
      } catch {
        driver = base
      }
    }
    const Vb = model.sealedRear ? null : boxVolume
    const r = simulateClosedBox({ driver, Vb }, freqs, air)
    return { freqs, spl: r.splDb, impedance: r.impedanceMag }
  } catch {
    return null
  }
}

/** 질량 내역 칸 (그릴 순서·이름) */
export const MASS_PARTS = [
  { key: 'diaphragm', name: '진동판' },
  { key: 'coil', name: '코일' },
  { key: 'former', name: '보빈' },
  { key: 'suspension', name: '서스펜션' },
  { key: 'other', name: '접착제·캡 등' },
] as const satisfies readonly { key: keyof DesignDerived['masses']; name: string }[]
