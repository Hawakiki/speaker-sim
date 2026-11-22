/**
 * 클리펠식 큰 신호 측정 (오프라인, 비선형 엔진 + 선형 보정 — timeDomain.ts).
 *
 * 공통: 입력 레벨 "P W" = 8 Ω 기준 전압 V = √(8·P) RMS (1 W = 2.83 V, 데이터시트 감도 관례).
 *   음압 = Σ_j K_j(f)·U_j(f)  (U_j = 엔진 출력의 DFT, K_j = 방사체 보정). 위상 기준·청취점은 응답 패널과 같다.
 * 계단 사인 (고조파): fs = P·f₀ (정수 P) 로 분석 구간이 정확히 정수 주기 → 고조파가 DFT 칸에 정확히 놓인다.
 *   시작 과도는 올림 코사인 페이드 + 안정 구간으로 줄이고, 분석은 Hann 창 (칸 사이 누설 차단, 정합 이득 보정).
 *   THD = √(Σ_{k≥2} |P_k|²)/|P₁| (기본파 기준, IEC 60268-21 THD_F), 고조파는 20 kHz 이하·9차까지.
 *   코일 가열은 끈다 (짧은 계단 사인 측정 = 열 영향 없음, Klippel DIS 와 같음) — 열은 아래 출력 눌림에서 따로.
 * 혼변조 (두 톤): f₁ (저역) : f₂ (고역) = 4 : 1 진폭 (SMPTE·DIN 관례), f₂ = (m + ½)·f₁ 로 옮겨 f₂ ± k·f₁ 이
 *   f₁ 고조파와 겹치지 않게 한다. d₂ = (|P(f₂−f₁)| + |P(f₂+f₁)|)/|P(f₂)|, d₃ = (|P(f₂−2f₁)| + |P(f₂+2f₁)|)/|P(f₂)|
 *   (IEC 60268-21 의 2·3차 혼변조). 도플러를 끈 엔진으로 한 번 더 → 도플러 몫을 보여 준다.
 * 출력 눌림: 비선형 몫 = 계단 사인 기본파 SPL − (선형 SPL + 레벨), 열 몫 = 같은 레벨 분홍 잡음 (20 Hz–20 kHz) 을
 *   오래 넣은 정상 상태 코일 온도 (열 회로 정상해 ΔT = P·(R_v + R_m), P 는 Re(T) 로 다시 푼 코일 전력 — 고정점 반복)
 *   에서 선형 응답 비. 합 = 전체 눌림 (dB).
 * 최대 음압: 주파수마다 먼저 걸리는 한계의 입력 (선형 모델) → 그 입력의 선형 SPL. 한계 기준:
 *   편심 = 드라이버·PR 피크 편심 Xmax (Klippel 정의: Bl 82 %·Cms 75 % — 이 엔진의 기본 곡선이 맞춤),
 *   열 = 사인 코일 전력 = 정격 입력, 포트 = 공기 속도 피크 17 m/s (ui/design PORT_NOISE_VELOCITY, 바람 소리),
 *   열 사망 = 그 톤을 계속 틀었을 때 정상 상태 코일 온도가 사망 온도에 닿는 입력 (아래).
 *   그 입력으로 엔진을 돌린 실제 기본파 SPL 도 같이 (비선형 눌림 포함).
 * 코일 사망 (sim/nonlinear/failure): 계단 사인 한 걸음은 짧아 측정 중에는 열을 끄지만, 같은 레벨·톤을 계속 틀면
 *   (열 몫 눌림과 같은 정상 상태 가정) 코일 상승은 r = P(r)·(R_v + R_m), P(r) = V²·|I(f; r)|²·Re₀(1 + α·r) 의 고정점에
 *   간다. 전압 구동이라 P(r) 은 r 에 따라 줄어 고정점이 하나 → "정상 상태가 사망 상승 r_f 에 닿음" ⇔ V²·S(f) ≥ r_f,
 *   S(f) = (R_v + R_m)·|I(f; r_f)|²·Re₀(1 + α·r_f) (1 V 당, 그 코일만 r_f 로 데운 선형 응답). 문턱 V_f = √(r_f / S).
 *   레벨 전압이 V_f 이상인 칸은 THD 대신 "코일 사망" (가장 낮은 V_f 의 유닛).
 */
import { STANDARD_AIR } from '../sim/air'
import { ALPHA_CU } from '../sim/nonlinear/curves'
import { AMBIENT_C } from '../sim/nonlinear/failure'
import { thermalSteadyState } from '../sim/nonlinear/thermal'
import { besselJ } from '../sim/special'
import { PORT_NOISE_VELOCITY } from '../ui/design'
import { solveScene, type FieldOptions } from './physics'
import { createSceneEngine, sceneCorrection, type SceneEngine } from './timeDomain'
import type { SpeakerScene } from './types'

/** 레벨 W → 전압 기준 부하 [Ω] */
export const NOMINAL_LOAD = 8
/** 기본 레벨 [W (8 Ω)] */
export const DEFAULT_LEVELS: readonly number[] = [1, 10, 100]
/** 기본 계단 사인 주파수: ISO 1/3 옥타브 20 Hz–10 kHz (2차 고조파가 20 kHz 안) */
export const DEFAULT_TONES: readonly number[] = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150,
  4000, 5000, 6300, 8000, 10000,
]
/** 분석할 최고 고조파 차수·주파수 */
export const MAX_HARMONIC = 9
export const HARMONIC_LIMIT = 20000
/** 주위 온도 [°C] (sim/nonlinear/failure) */
export { AMBIENT_C }

export const wattsToVolts = (w: number): number => Math.sqrt(NOMINAL_LOAD * w)

export type MeasureSpace = 'halfSpace' | 'freeSpaceDiffraction'

const fieldOf = (s: MeasureSpace): FieldOptions =>
  s === 'halfSpace' ? { space: 'halfSpace' } : { space: 'freeSpace', diffraction: true }

/** 샘플/주기: fs = P·f 가 24–96 kHz 안 (높은 톤은 P ≥ 9) */
function samplesPerCycle(f: number): number {
  let P = Math.max(24, Math.ceil(24000 / f))
  if (P * f > 96000) P = Math.max(9, Math.floor(96000 / f))
  return P
}

/** Hann 창 DFT (정수 주기 구간, 정합 이득 보정): 칸 bin 의 복소 피크 진폭 */
function hannBin(x: ArrayLike<number>, start: number, N: number, bin: number): { re: number; im: number } {
  let re = 0
  let im = 0
  for (let n = 0; n < N; n++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N)
    const ph = (2 * Math.PI * bin * n) / N
    const v = w * x[start + n]
    re += v * Math.cos(ph)
    im -= v * Math.sin(ph)
  }
  // Σw = N/2, 피크 = 2·|X|/Σw
  return { re: (4 * re) / N, im: (4 * im) / N }
}

export interface ToneResult {
  readonly f: number
  readonly fs: number
  /** 레벨 (입력 피크 전압) 별 */
  readonly levels: readonly {
    readonly ampPeak: number
    /** 고조파 k = 1… 의 청취점 음압 복소 진폭 [Pa 피크] (k·f ≤ 20 kHz) */
    readonly harmonics: readonly { readonly re: number; readonly im: number }[]
    /** 드라이버별 분석 구간 최대 |x| [m] */
    readonly xPeak: readonly number[]
    /** 선형 모델 기본파 [Pa 피크] */
    readonly linearPa: number
  }[]
}

/** 한 톤, 여러 레벨 (같은 엔진) */
export function measureTone(
  scene: SpeakerScene,
  f: number,
  ampsPeak: readonly number[],
  opts: { readonly space?: MeasureSpace; readonly doppler?: boolean } = {},
): ToneResult {
  const P = samplesPerCycle(f)
  const fs = P * f
  const se = createSceneEngine(scene, { fs, thermal: false, doppler: opts.doppler })
  const nh = Math.max(1, Math.min(MAX_HARMONIC, Math.floor(HARMONIC_LIMIT / f)))
  const hf = new Float64Array(nh).map((_, k) => (k + 1) * f)
  const corr = sceneCorrection(scene, se, hf, fieldOf(opts.space ?? 'halfSpace'))
  const ramp = Math.max(4, Math.ceil(0.01 * f))
  const settle = Math.max(12, Math.ceil((f < 200 ? 0.35 : 0.08) * f))
  const cycles = Math.max(4, Math.ceil(0.04 * f))
  const N = (ramp + settle + cycles) * P
  const x = new Float64Array(N)
  const buf = se.engine.createBuffers(N, 64)
  const start = (ramp + settle) * P
  const L = cycles * P
  const levels = ampsPeak.map((amp) => {
    se.engine.reset()
    for (let n = 0; n < N; n++) {
      const env = n < ramp * P ? 0.5 - 0.5 * Math.cos((Math.PI * n) / (ramp * P)) : 1
      x[n] = amp * env * Math.sin((2 * Math.PI * n) / P)
    }
    se.engine.process(x, buf)
    const harmonics = Array.from({ length: nh }, (_, k) => {
      let re = 0
      let im = 0
      buf.outputs.forEach((o, j) => {
        const U = hannBin(o, start, L, (k + 1) * cycles)
        re += corr.K[j].re[k] * U.re - corr.K[j].im[k] * U.im
        im += corr.K[j].re[k] * U.im + corr.K[j].im[k] * U.re
      })
      return { re, im }
    })
    const xPeak = buf.excursion.map((e) => {
      let m = 0
      for (let n = start; n < N; n++) m = Math.max(m, Math.abs(e[n]))
      return m
    })
    return { ampPeak: amp, harmonics, xPeak, linearPa: amp * Math.hypot(corr.linear.re[0], corr.linear.im[0]) }
  })
  return { f, fs, levels }
}

const spl = (paPeak: number) => 20 * Math.log10(paPeak / Math.SQRT2 / 20e-6)

export interface DistortionLevel {
  readonly watts: number
  readonly volts: number
  /** 기본파 SPL [dB] (엔진) */
  readonly spl: Float64Array
  /** 선형 모델 SPL [dB] (같은 입력) */
  readonly splLinear: Float64Array
  /** THD·HD2·HD3 (기본파 비, 0–) — 고조파가 20 kHz 밖이면 NaN */
  readonly thd: Float64Array
  readonly hd2: Float64Array
  readonly hd3: Float64Array
  /** 비선형 출력 눌림 [dB] (엔진 − 선형, 음수 = 눌림) */
  readonly compressionNl: Float64Array
  /** 열 출력 눌림 [dB] (분홍 잡음 정상 상태) */
  readonly compressionThermal: Float64Array
  /** 드라이버별 최대 편심 / Xmax (톤별) */
  readonly excursionRatio: readonly Float64Array[]
  /** 드라이버별 정상 상태 코일 온도 [°C] (분홍 잡음, 이 레벨) */
  readonly coilTempC: readonly number[]
  /** 톤별: 이 레벨로 계속 틀면 먼저 죽는 드라이버 번호 (drivers 색인, 살면 −1) — 그 칸은 THD 대신 "코일 사망" */
  readonly coilDeath: Int32Array
}

export type LimitKind = 'excursion' | 'thermal' | 'coilDeath' | 'port'

export interface MaxSplResult {
  /** 한계별 그 한계만의 최대 SPL [dB] */
  readonly limits: readonly { readonly kind: LimitKind; readonly id: string; readonly spl: Float64Array }[]
  /** 최솟값 (먼저 걸리는 한계) [dB] */
  readonly envelope: Float64Array
  /** 주파수별 먼저 걸리는 한계 번호 (limits 색인) */
  readonly limiting: Int32Array
  /** 그 입력 전압 [V RMS] */
  readonly volts: Float64Array
  /** 그 입력으로 엔진을 돌린 실제 기본파 SPL [dB] */
  readonly engine: Float64Array
}

export interface ImdLine {
  readonly f: number
  /** f₂ 기준 차수 (f = f₂ + k·f₁), f₁ 자체는 null */
  readonly k: number | null
  readonly db: number
}

export interface ImdResult {
  readonly watts: number
  readonly f1: number
  readonly f2: number
  /** 옆띠 f₂ + k·f₁ (k = −4…4) 의 주파수와 음압 [dB SPL] */
  readonly freqs: Float64Array
  readonly spectrum: Float64Array
  /** 같은 측정, 도플러 끔 */
  readonly spectrumNoDoppler: Float64Array
  readonly lines: readonly ImdLine[]
  /** d₂·d₃ (f₂ 진폭 비) — 도플러 포함·끔 */
  readonly d2: number
  readonly d3: number
  readonly d2NoDoppler: number
  readonly d3NoDoppler: number
  /** f₂ 를 가장 크게 내는 방사체가 움직이면: 위상 변조 지수 β = 2π f₂ X₁ cosθ / c 와 첫 옆띠 J₁/J₀ [dB] */
  readonly doppler: { readonly wayId: string; readonly beta: number; readonly sidebandDb: number } | null
}

export interface DistortionResult {
  readonly tones: Float64Array
  readonly levels: readonly DistortionLevel[]
  /** 드라이버 (웨이) id·Xmax·정격 입력·정격 온도·사망 온도 [°C] (엔진 순서) */
  readonly drivers: readonly {
    readonly id: string
    readonly xmax: number
    readonly powerRating: number
    readonly ratingDefault: boolean
    readonly coilRatedC: number
    readonly coilFailC: number
    readonly failDefault: boolean
  }[]
  readonly maxSpl: MaxSplResult
  readonly imd: readonly ImdResult[]
  /** 계산 시간 [ms] */
  readonly ms: number
}

export interface DistortionOptions {
  readonly levels?: readonly number[]
  readonly tones?: readonly number[]
  readonly space?: MeasureSpace
  readonly imd?: { readonly f1: number; readonly f2: number }
  /** IMD 레벨 (기본 levels) */
  readonly imdLevels?: readonly number[]
  readonly onProgress?: (fraction: number) => void
}

/** 분홍 잡음 정상 상태: 드라이버별 코일 온도 상승 [K] (고정점 반복, Re(T) 반영) */
export function pinkNoiseCoilRise(se: SceneEngine, volts: number): number[] {
  const grid = new Float64Array(61).map((_, i) => 20 * 2 ** (i / 6)) // 1/6 옥타브 20 Hz–20 kHz
  const perBin = (volts * volts) / grid.length // 분홍: 로그 칸마다 같은 전력
  const nd = se.drivers.length
  let rise = new Array<number>(nd).fill(0)
  for (let it = 0; it < 60; it++) {
    const lin = se.engine.linearResponse(grid, rise)
    const next = se.drivers.map((d, k) => {
      const p = lin.probes[se.engine.spec.drivers[k].pI]
      const Re = d.Re * (1 + ALPHA_CU * rise[k])
      let P = 0
      for (let i = 0; i < grid.length; i++) P += perBin * (p.re[i] * p.re[i] + p.im[i] * p.im[i]) * Re
      return thermalSteadyState(d.nl.thermal, P).coil
    })
    let delta = 0
    rise = rise.map((r, k) => {
      const v = 0.5 * (r + next[k])
      delta = Math.max(delta, Math.abs(v - r))
      return v
    })
    if (delta < 0.01) break
  }
  return rise
}

/**
 * 사인 연속 입력의 코일 사망 문턱 [V RMS] (드라이버 × 주파수, 머리 주석 "코일 사망"). 그 코일만 사망 상승으로 데운
 * 선형 응답으로 S(f) 를 구한다 (다른 코일은 차가움 — 패시브 망에서 다른 코일이 데워진 만큼의 작은 상호 영향은 뺌).
 * 사망 온도가 없으면 (Infinity) Infinity.
 */
export function sineDeathVolts(se: SceneEngine, freqs: ArrayLike<number>): Float64Array[] {
  const eng = se.engine
  return se.drivers.map((d, k) => {
    const rf = eng.failureRise(k)
    if (!Number.isFinite(rf)) return new Float64Array(freqs.length).fill(Infinity)
    const ed = eng.spec.drivers[k]
    const p = eng.linearResponse(freqs, se.drivers.map((_x, j) => (j === k ? rf : 0))).probes[ed.pI]
    const rth = d.nl.thermal.rthVc + d.nl.thermal.rthMag
    return Float64Array.from(freqs, (_f, i) => {
      const S = (rth * (p.re[i] ** 2 + p.im[i] ** 2) * ed.Re * (1 + ALPHA_CU * rf)) / (ed.count ?? 1)
      return S > 0 ? Math.sqrt(rf / S) : Infinity
    })
  })
}

/** 기본 IMD 주파수: f₂ = 동축이면 4 kHz, 아니면 1 kHz. f₁ = f₂ 를 가장 크게 내는 방사체를 움직이는 진동판이 Xmax 대비 가장 많이 움직이는 후보 */
export function defaultImdFreqs(scene: SpeakerScene): { f1: number; f2: number } {
  const coax = scene.driverModels.some((m) => m.coaxial)
  const f2 = coax ? 4000 : 1000
  const se = createSceneEngine(scene, { fs: 48000, thermal: false })
  const corr = sceneCorrection(scene, se, new Float64Array([f2]))
  let best = -1
  let src = -1
  se.radiators.forEach((_r, j) => {
    const m = Math.hypot(corr.K[j].re[0] * corr.reduced[j].re[0] - corr.K[j].im[0] * corr.reduced[j].im[0], corr.K[j].re[0] * corr.reduced[j].im[0] + corr.K[j].im[0] * corr.reduced[j].re[0])
    const mo = se.engine.spec.outputs[j].motion
    if (m > best && mo) {
      best = m
      src = mo.driver
    }
  })
  const cands = [50, 100, 200, 400]
  if (src < 0) return { f1: 100, f2 }
  const lin = se.engine.linearResponse(cands)
  const p = lin.probes[se.engine.spec.drivers[src].pX]
  let f1 = cands[0]
  let bx = -1
  cands.forEach((f, i) => {
    const v = Math.hypot(p.re[i], p.im[i])
    if (v > bx) {
      bx = v
      f1 = f
    }
  })
  return { f1, f2 }
}

/** 두 톤 측정 */
export function measureImd(scene: SpeakerScene, watts: number, f1: number, f2req: number, space: MeasureSpace = 'halfSpace'): ImdResult {
  const df = f1 / 2
  const m = Math.max(1, Math.round(f2req / f1 - 0.5))
  const f2 = (m + 0.5) * f1
  const P = Math.ceil(48000 / df)
  const fs = P * df
  const Ap = Math.SQRT2 * wattsToVolts(watts)
  const A1 = 0.8 * Ap
  const A2 = 0.2 * Ap
  const periods = Math.max(2, Math.ceil(0.1 * df))
  const ramp = Math.ceil(0.02 * df)
  const settle = Math.ceil(0.35 * df)
  const N = (ramp + settle + periods) * P
  const start = (ramp + settle) * P
  const L = periods * P
  const x = new Float64Array(N)
  for (let n = 0; n < N; n++) {
    const env = n < ramp * P ? 0.5 - 0.5 * Math.cos((Math.PI * n) / (ramp * P)) : 1
    const t = n / fs
    x[n] = env * (A1 * Math.sin(2 * Math.PI * f1 * t) + A2 * Math.sin(2 * Math.PI * f2 * t))
  }
  // 옆띠 f₂ + k·f₁ (k = −4…4, 양수 주파수만) + f₁. 사이 칸은 정수 주기 Hann 창이라 0 에 가까워 그리지 않는다
  const ks = [-4, -3, -2, -1, 0, 1, 2, 3, 4].filter((k) => f2 + k * f1 > 0)
  const freqs = Float64Array.from(ks, (k) => f2 + k * f1)
  const all = new Float64Array([...freqs, f1])
  const run = (doppler: boolean) => {
    const se = createSceneEngine(scene, { fs, thermal: false, doppler })
    const corr = sceneCorrection(scene, se, all, fieldOf(space))
    const buf = se.engine.createBuffers(N, 64)
    se.engine.process(x, buf)
    const pa = Array.from(all, (f, i) => {
      const bin = Math.round((f / df) * periods)
      let re = 0
      let im = 0
      buf.outputs.forEach((o, j) => {
        const U = hannBin(o, start, L, bin)
        re += corr.K[j].re[i] * U.re - corr.K[j].im[i] * U.im
        im += corr.K[j].re[i] * U.im + corr.K[j].im[i] * U.re
      })
      return Math.hypot(re, im)
    })
    return { se, corr, buf, pa }
  }
  const on = run(true)
  const off = run(false)
  const at = (pa: number[], f: number) => pa[ks.indexOf(Math.round((f - f2) / f1))]
  const dd = (pa: number[]) => {
    const p2 = at(pa, f2)
    return {
      d2: (at(pa, f2 - f1) + at(pa, f2 + f1)) / p2,
      d3: (at(pa, f2 - 2 * f1) + at(pa, f2 + 2 * f1)) / p2,
    }
  }
  const dOn = dd(on.pa)
  const dOff = dd(off.pa)
  const db = (p: number) => 20 * Math.log10(Math.max(p, 1e-12) / Math.SQRT2 / 20e-6)
  const lines: ImdLine[] = [{ f: f1, k: null, db: db(on.pa[on.pa.length - 1]) }]
  for (let k = -3; k <= 3; k++) {
    const f = f2 + k * f1
    if (f > 0) lines.push({ f, k, db: db(at(on.pa, f)) })
  }
  // 도플러 예측: f₂ 를 가장 크게 내는 방사체 (보정 K·U_red 크기) 의 움직임
  let doppler: ImdResult['doppler'] = null
  {
    const i2 = ks.indexOf(0)
    let best = -1
    let jb = -1
    on.se.radiators.forEach((_r, j) => {
      const K = on.corr.K[j]
      const U = on.corr.reduced[j]
      const v = Math.hypot(K.re[i2] * U.re[i2] - K.im[i2] * U.im[i2], K.re[i2] * U.im[i2] + K.im[i2] * U.re[i2])
      if (v > best) {
        best = v
        jb = j
      }
    })
    const mo = jb >= 0 ? on.se.engine.spec.outputs[jb].motion : undefined
    if (mo) {
      const X1 = Math.hypot(...Object.values(hannBin(on.buf.excursion[mo.driver], start, L, Math.round((f1 / df) * periods))))
      const cosTheta = (mo.samplesPerMetre * STANDARD_AIR.c) / fs
      const beta = (2 * Math.PI * f2 * X1 * Math.abs(cosTheta)) / STANDARD_AIR.c
      doppler = { wayId: on.se.radiators[jb].wayId, beta, sidebandDb: 20 * Math.log10(besselJ(1, beta) / besselJ(0, beta)) }
    }
  }
  return {
    watts,
    f1,
    f2,
    freqs,
    spectrum: Float64Array.from(freqs, (_f, i) => db(on.pa[i])),
    spectrumNoDoppler: Float64Array.from(freqs, (_f, i) => db(off.pa[i])),
    lines,
    d2: dOn.d2,
    d3: dOn.d3,
    d2NoDoppler: dOff.d2,
    d3NoDoppler: dOff.d3,
    doppler,
  }
}

/** 전체 측정 (왜곡 창) */
export function measureDistortion(scene: SpeakerScene, options: DistortionOptions = {}): DistortionResult {
  const t0 = performance.now()
  const levels = options.levels ?? DEFAULT_LEVELS
  const tones = Float64Array.from(options.tones ?? DEFAULT_TONES)
  const space = options.space ?? 'halfSpace'
  const imdLevels = options.imdLevels ?? levels
  const nt = tones.length
  const progress = options.onProgress ?? (() => {})
  const totalSteps = nt + imdLevels.length * 2 + 1
  let done = 0
  const step = () => progress(++done / totalSteps)

  // 선형 한계 (전체 모델) + 열 (축약 모델 선형 전류)
  const V = scene.drive.voltage
  const sol = solveScene(scene, tones, STANDARD_AIR)
  const se48 = createSceneEngine(scene, { fs: 48000, thermal: false })
  const corr48 = sceneCorrection(scene, se48, tones, fieldOf(space), sol)
  const lin48 = se48.engine.linearResponse(tones)
  // 선형 음압 [Pa RMS / V RMS]
  const paPerV = Float64Array.from(tones, (_f, i) => Math.hypot(corr48.linear.re[i], corr48.linear.im[i]))
  const limits: { kind: LimitKind; id: string; vRms: Float64Array }[] = []
  for (const d of se48.drivers) {
    const ex = sol.drivers[d.id]?.excursionPeak
    if (ex && d.Xmax > 0) limits.push({ kind: 'excursion', id: d.id, vRms: Float64Array.from(ex, (e) => (d.Xmax * V) / e) })
  }
  for (const c of scene.connectors)
    if (c.kind === 'pr' && c.Xmax > 0 && sol.prs[c.id])
      limits.push({ kind: 'excursion', id: c.id, vRms: Float64Array.from(sol.prs[c.id].excursionPeak, (e) => (c.Xmax * V) / e) })
  for (const [id, p] of Object.entries(sol.ports))
    limits.push({ kind: 'port', id, vRms: Float64Array.from(p.velocityPeak, (v) => (PORT_NOISE_VELOCITY * V) / v) })
  se48.drivers.forEach((d, k) => {
    const p = lin48.probes[se48.engine.spec.drivers[k].pI]
    const iRms = Math.sqrt(d.nl.powerRating / d.Re)
    limits.push({ kind: 'thermal', id: d.id, vRms: Float64Array.from(tones, (_f, i) => iRms / Math.hypot(p.re[i], p.im[i])) })
  })
  const deathVolts = sineDeathVolts(se48, tones)
  se48.drivers.forEach((d, k) => {
    if (deathVolts[k].some(Number.isFinite)) limits.push({ kind: 'coilDeath', id: d.id, vRms: deathVolts[k] })
  })
  const vMax = new Float64Array(nt).fill(Infinity)
  const limiting = new Int32Array(nt).fill(-1)
  limits.forEach((l, li) =>
    l.vRms.forEach((v, i) => {
      if (Number.isFinite(v) && v < vMax[i]) {
        vMax[i] = v
        limiting[i] = li
      }
    }),
  )
  const splAt = (i: number, vRms: number) => 20 * Math.log10((paPerV[i] * vRms) / 20e-6)
  step()

  // 계단 사인: 레벨들 + 최대 입력
  const amps = levels.map((w) => Math.SQRT2 * wattsToVolts(w))
  const toneRes = Array.from(tones, (f, i) => {
    const r = measureTone(scene, f, [...amps, Math.SQRT2 * (Number.isFinite(vMax[i]) ? vMax[i] : 1)], { space })
    step()
    return r
  })

  // 열: 레벨별 분홍 잡음 정상 상태 → 선형 응답 비
  const thermal = levels.map((w) => {
    const rise = pinkNoiseCoilRise(se48, wattsToVolts(w))
    const hot = se48.engine.linearResponse(tones, rise).outputs
    const ratio = Float64Array.from(tones, (_f, i) => {
      let re = 0
      let im = 0
      hot.forEach((U, j) => {
        re += corr48.K[j].re[i] * U.re[i] - corr48.K[j].im[i] * U.im[i]
        im += corr48.K[j].re[i] * U.im[i] + corr48.K[j].im[i] * U.re[i]
      })
      return 20 * Math.log10(Math.hypot(re, im) / paPerV[i])
    })
    return { rise, ratio }
  })

  const distLevels: DistortionLevel[] = levels.map((w, li) => {
    const thd = new Float64Array(nt)
    const hd2 = new Float64Array(nt)
    const hd3 = new Float64Array(nt)
    const s = new Float64Array(nt)
    const sl = new Float64Array(nt)
    const cnl = new Float64Array(nt)
    const xr = se48.drivers.map(() => new Float64Array(nt))
    const vLevel = wattsToVolts(w)
    const coilDeath = Int32Array.from(tones, (_f, i) => {
      let best = -1
      deathVolts.forEach((v, k) => {
        if (vLevel >= v[i] && (best < 0 || v[i] < deathVolts[best][i])) best = k
      })
      return best
    })
    toneRes.forEach((t, i) => {
      const L = t.levels[li]
      const h = L.harmonics.map((c) => Math.hypot(c.re, c.im))
      const p1 = h[0]
      let sum = 0
      for (let k = 1; k < h.length; k++) sum += h[k] * h[k]
      thd[i] = h.length > 1 ? Math.sqrt(sum) / p1 : NaN
      hd2[i] = h.length > 1 ? h[1] / p1 : NaN
      hd3[i] = h.length > 2 ? h[2] / p1 : NaN
      s[i] = spl(p1)
      sl[i] = spl(L.linearPa)
      cnl[i] = 20 * Math.log10(p1 / L.linearPa)
      L.xPeak.forEach((x, d) => (xr[d][i] = se48.drivers[d].Xmax > 0 ? x / se48.drivers[d].Xmax : 0))
    })
    return {
      watts: w,
      volts: wattsToVolts(w),
      spl: s,
      splLinear: sl,
      thd,
      hd2,
      hd3,
      compressionNl: cnl,
      compressionThermal: thermal[li].ratio,
      excursionRatio: xr,
      coilTempC: thermal[li].rise.map((r) => AMBIENT_C + r),
      coilDeath,
    }
  })

  const maxSpl: MaxSplResult = {
    limits: limits.map((l) => ({ kind: l.kind, id: l.id, spl: Float64Array.from(l.vRms, (v, i) => splAt(i, v)) })),
    envelope: Float64Array.from(vMax, (v, i) => splAt(i, v)),
    limiting,
    volts: vMax,
    engine: Float64Array.from(toneRes, (t) => spl(Math.hypot(t.levels[levels.length].harmonics[0].re, t.levels[levels.length].harmonics[0].im))),
  }

  const { f1, f2 } = options.imd ?? defaultImdFreqs(scene)
  const imd = imdLevels.map((w) => {
    const r = measureImd(scene, w, f1, f2, space)
    step()
    step()
    return r
  })
  return {
    tones,
    levels: distLevels,
    drivers: se48.drivers.map((d) => ({
      id: d.id,
      xmax: d.Xmax,
      powerRating: d.nl.powerRating,
      ratingDefault: d.nl.defaults.powerRating,
      coilRatedC: d.nl.coilRatedC,
      coilFailC: d.nl.coilFailC,
      failDefault: d.nl.defaults.coilFail,
    })),
    maxSpl,
    imd,
    ms: performance.now() - t0,
  }
}
