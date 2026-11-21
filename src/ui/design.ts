import {
  STANDARD_AIR,
  driverFromTS,
  logFrequencies,
  simulateClosedBox,
  thieleSmall,
  type Driver,
  type FrequencyResponse,
  type ThieleSmall,
} from '../sim'

export type BoxType = 'sealed' | 'ib'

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
  /** V RMS */
  readonly Vg: number
  /** Ω */
  readonly Rg: number
}

export type DriverFields = Pick<
  DesignParams,
  'driverName' | 'Re' | 'LeMH' | 'Fs' | 'Qms' | 'Qes' | 'VasL' | 'SdCm2' | 'XmaxMm'
>

export interface Evaluation {
  readonly driver: Driver
  readonly ts: ThieleSmall
  readonly response: FrequencyResponse
  /** 밀폐형 교과서 값 (참고 표시용) */
  readonly closed: { readonly alpha: number; readonly fc: number; readonly Qtc: number } | null
}

export const FREQS = logFrequencies(10, 20000, 48)

/** evaluate 를 감싸 에러를 메시지로 돌려준다. */
export function tryEvaluate(p: DesignParams): { evaluation: Evaluation | null; error: string | null } {
  try {
    return { evaluation: evaluate(p), error: null }
  } catch (e) {
    return { evaluation: null, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 입력 → 시뮬레이션. 물리적으로 불가능한 조합이면 throw. */
export function evaluate(p: DesignParams): Evaluation {
  const positive = { Re: p.Re, Fs: p.Fs, Qms: p.Qms, Qes: p.Qes, Vas: p.VasL, Sd: p.SdCm2, Vg: p.Vg, Vb: p.VbL }
  for (const [k, v] of Object.entries(positive)) {
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`${k} 는 0 보다 커야 함`)
  }
  if (!(p.LeMH >= 0 && p.Rg >= 0)) throw new Error('Le, Rg 는 0 이상이어야 함')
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
  const Vb = p.box === 'sealed' ? p.VbL * 1e-3 : null
  const response = simulateClosedBox({ driver, Vb }, FREQS, air, { Vg: p.Vg, Rg: p.Rg, distance: 1 })
  let closed: Evaluation['closed'] = null
  if (Vb !== null) {
    const alpha = ts.Vas / Vb
    closed = { alpha, fc: ts.Fs * Math.sqrt(1 + alpha), Qtc: ts.Qts * Math.sqrt(1 + alpha) }
  }
  return { driver, ts, response, closed }
}
