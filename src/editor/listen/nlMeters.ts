/**
 * 비선형 듣기 화면 도우미 (순수 — 시험).
 *   nonlinearPathData: 계산 결과 → 그래프에 넣을 값 (FIR × 디지털 배율, 렌더러 설정, 처음 온도 이어 받기).
 *   engineMeterValues: 선형 계기 행 (IrSet.meters 순서) 에 엔진 실제 값 (드라이버·PR 변위, 포트 속도) 을 맞춰 넣는다.
 *   reduceFrames: 워크릿 계기 묶음 여러 개 → 최댓값 (최근 1 초·최대 기록).
 *   coilRows·newDeaths: 코일 온도·상태 행, 사건 기록 (코일 사망 — sim/nonlinear/failure).
 */
import type { IrData, NonlinearPathData } from './graph'
import type { MeterSet } from './compute'
import { DIGITAL_SCALE } from './levels'
import { coilCelsius, coilState } from '../../sim/nonlinear/failure'
import { compressionAt, type NonlinearSet } from './nlCompute'
import type { NlMeterFrame, RendererConfig } from './nlRenderer'

/** 드라이버 id → [코일, 자석] 온도 상승 [K] (설계를 바꿀 때 이어 받음) */
export type TempMemory = ReadonlyMap<string, readonly [number, number]>

const scaleIr = (ir: Float32Array): Float32Array => ir.map((v) => v * DIGITAL_SCALE)

/** 묶음의 기억한 온도: 웨이 중 가장 뜨거운 값 (묶기 전 설계에서 웨이마다 달랐을 수 있음 — 안전한 쪽) */
function rememberedTemp(temps: TempMemory, ids: readonly string[], k: 0 | 1): number {
  let t = 0
  for (const id of ids) t = Math.max(t, temps.get(id)?.[k] ?? 0)
  return t
}

/** 계기 묶음 → 온도 기억 (묶은 웨이마다 같은 값) */
export function rememberTemps(prev: TempMemory, set: NonlinearSet, f: NlMeterFrame): TempMemory {
  const mem = new Map(prev)
  set.drivers.forEach((d, i) => {
    for (const id of d.ids) mem.set(id, [f.coil[i], f.magnet[i]])
  })
  return mem
}

/** 드라이버 id → [왼쪽, 오른쪽] 죽은 순간 코일 상승 [K] (0 = 살아 있음) — 설계를 바꿔도 탄 코일은 그대로 */
export type DeadMemory = ReadonlyMap<string, readonly [number, number]>

/** 계기 묶음 → 사망 기억 (묶은 웨이마다 같은 값) */
export function rememberDead(prev: DeadMemory, set: NonlinearSet, f: NlMeterFrame): DeadMemory {
  const mem = new Map(prev)
  set.drivers.forEach((d, i) => {
    const v: [number, number] = [f.dead[2 * i] ?? 0, f.dead[2 * i + 1] ?? 0]
    const isDead = v[0] > 0 || v[1] > 0
    for (const id of d.ids) {
      if (isDead) mem.set(id, v)
      else mem.delete(id)
    }
  })
  return mem
}

/** 묶음의 기억한 사망: 웨이 중 하나라도 죽었으면 (가장 큰 값) */
function rememberedDead(dead: DeadMemory, ids: readonly string[], ch: 0 | 1): number {
  let t = 0
  for (const id of ids) t = Math.max(t, dead.get(id)?.[ch] ?? 0)
  return t
}

export function nonlinearPathData(
  set: NonlinearSet,
  temps: TempMemory | null = null,
  dead?: DeadMemory,
): NonlinearPathData {
  const anyDead = dead !== undefined && set.drivers.some((d) => rememberedDead(dead, d.ids, 0) > 0 || rememberedDead(dead, d.ids, 1) > 0)
  const config: RendererConfig = {
    blueprint: set.blueprint,
    taps: set.taps,
    ports: set.ports,
    prs: set.prs,
    motion: set.motion,
    drivers: set.drivers,
    groups: set.groups.map((g) => ({ radiators: g.radiators })),
    ...(temps
      ? {
          initialTemps: {
            coil: set.drivers.map((d) => rememberedTemp(temps, d.ids, 0)),
            magnet: set.drivers.map((d) => rememberedTemp(temps, d.ids, 1)),
          },
        }
      : {}),
    ...(anyDead
      ? {
          initialDead: {
            left: set.drivers.map((d) => rememberedDead(dead, d.ids, 0)),
            right: set.drivers.map((d) => rememberedDead(dead, d.ids, 1)),
          },
        }
      : {}),
  }
  const irs: IrData[] = set.groups.map((g) => (g.ir instanceof Float32Array ? scaleIr(g.ir) : [scaleIr(g.ir[0]), scaleIr(g.ir[1])]))
  return { config, preDelay: set.preDelay, irs }
}

/** 계기 묶음들 → 성분별 최댓값 (온도는 마지막 값, 뉴턴·품질은 평균·합) */
export function reduceFrames(frames: readonly NlMeterFrame[]): NlMeterFrame | null {
  if (frames.length === 0) return null
  const max = (pick: (f: NlMeterFrame) => Float32Array) => {
    const out = new Float32Array(pick(frames[0]).length)
    for (const f of frames) pick(f).forEach((v, i) => (out[i] = Math.max(out[i], v)))
    return out
  }
  const lastF = frames[frames.length - 1]
  let it = 0
  let deg = 0
  let fail = 0
  let samples = 0
  let idle = 0
  for (const f of frames) {
    const run = f.samples - f.idle
    it += f.iterations * run
    deg += f.degraded * run
    fail += f.failures
    samples += f.samples
    idle += f.idle
  }
  const run = Math.max(1, samples - idle)
  const min = (pick: (f: NlMeterFrame) => Float32Array) => {
    const out = new Float32Array(pick(frames[0]).length).fill(1)
    for (const f of frames) pick(f).forEach((v, i) => (out[i] = Math.min(out[i], v)))
    return out
  }
  return {
    excursion: max((f) => f.excursion),
    prExcursion: max((f) => f.prExcursion),
    portVelocity: max((f) => f.portVelocity),
    chuff: max((f) => f.chuff),
    coil: lastF.coil,
    magnet: lastF.magnet,
    dead: lastF.dead,
    protect: min((f) => f.protect),
    protectThermal: min((f) => f.protectThermal),
    protectExcursion: min((f) => f.protectExcursion),
    iterations: it / run,
    degraded: deg / run,
    failures: fail,
    samples,
    idle,
  }
}

/** 두 묶음의 성분별 최댓값 (최대 기록 누적) */
export function maxFrame(a: NlMeterFrame | null, b: NlMeterFrame): NlMeterFrame {
  if (!a) return b
  const m = (x: Float32Array, y: Float32Array) => y.map((v, i) => Math.max(v, x[i] ?? 0))
  return {
    ...b,
    excursion: m(a.excursion, b.excursion),
    prExcursion: m(a.prExcursion, b.prExcursion),
    portVelocity: m(a.portVelocity, b.portVelocity),
    chuff: m(a.chuff, b.chuff),
    coil: m(a.coil, b.coil),
    magnet: m(a.magnet, b.magnet),
    // 사망은 마지막 상태 (수리하면 풀림), 보호는 가장 많이 줄인 값
    protect: b.protect.map((v, i) => Math.min(v, a.protect[i] ?? 1)),
    protectThermal: b.protectThermal.map((v, i) => Math.min(v, a.protectThermal[i] ?? 1)),
    protectExcursion: b.protectExcursion.map((v, i) => Math.min(v, a.protectExcursion[i] ?? 1)),
    iterations: Math.max(a.iterations, b.iterations),
    degraded: Math.max(a.degraded, b.degraded),
    failures: a.failures + b.failures,
  }
}

/**
 * 선형 계기 행 순서 (meters) 에 엔진 값: 드라이버 편심 [m], PR 편심 [m], 포트 속도 [m/s]. 짝이 없으면 undefined.
 */
export function engineMeterValues(meters: readonly MeterSet[], set: NonlinearSet, f: NlMeterFrame | null): (number | undefined)[] {
  return meters.map((m) => {
    if (!f) return undefined
    if (m.kind === 'driver') {
      const i = set.drivers.findIndex((d) => d.ids.includes(m.id))
      return i >= 0 ? f.excursion[i] : undefined
    }
    if (m.kind === 'pr') {
      const i = set.prs.findIndex((d) => d.id === m.id)
      return i >= 0 ? f.prExcursion[i] : undefined
    }
    const i = set.ports.findIndex((d) => d.id === m.id)
    return i >= 0 ? f.portVelocity[i] : undefined
  })
}

/**
 * 코일 행: 드라이버마다 온도 상승 [K], 코일 온도 [°C], 출력 눌림 [dB], 정격·사망 온도, 상태 (failure.coilState),
 * 죽은 채널 (왼쪽·오른쪽, 모노면 둘 다) 과 죽은 순간 온도 [°C] (둘 중 큰 값).
 */
export function coilRows(set: NonlinearSet, f: NlMeterFrame | null) {
  return set.drivers.map((d, i) => {
    const dT = f ? f.coil[i] : 0
    const dl = f ? (f.dead[2 * i] ?? 0) : 0
    const dr = f ? (f.dead[2 * i + 1] ?? 0) : 0
    const dead = dl > 0 || dr > 0
    const celsius = coilCelsius(dT)
    return {
      id: d.id,
      label: d.label,
      dT,
      celsius,
      db: compressionAt(d.compressionDb, dT),
      rated: d.powerRating,
      ratedC: d.coilRatedC,
      failC: d.coilFailC,
      failDefault: d.failDefault,
      state: coilState(celsius, d.coilRatedC, dead),
      deadSides: { left: dl > 0, right: dr > 0 },
      deathC: dead ? coilCelsius(Math.max(dl, dr)) : null,
    }
  })
}

export type CoilRow = ReturnType<typeof coilRows>[number]

/** 사건 기록에 남기는 최근 건수 */
export const EVENT_LOG_LIMIT = 20

/** 사건 기록 한 줄 */
export interface CoilEvent {
  /** 고유 번호 (React key) */
  readonly seq: number
  /** 벽시계 시각 [ms since epoch] · 재생 위치 [s] (없으면 null) */
  readonly at: number
  readonly position: number | null
  readonly label: string
  /** 'left' | 'right' | 'both' (모노·양쪽 같이) */
  readonly side: 'left' | 'right' | 'both'
  readonly celsius: number
  readonly cause: 'thermal' | 'repair'
}

/** 사망 기억 → 계기 묶음의 dead 배열 모양 (새 엔진의 첫 묶음과 비교할 "앞 상태") */
export function deadArray(set: NonlinearSet, dead: DeadMemory): Float32Array {
  const out = new Float32Array(2 * set.drivers.length)
  set.drivers.forEach((d, i) => {
    out[2 * i] = rememberedDead(dead, d.ids, 0)
    out[2 * i + 1] = rememberedDead(dead, d.ids, 1)
  })
  return out
}

/**
 * 새 사망 사건: 앞 상태 (prevDead, 계기 묶음의 dead 모양) 에선 살아 있다가 이번 (next) 에 죽은 (드라이버, 채널).
 * 두 채널이 같이 죽으면 하나로.
 */
export function newDeaths(set: NonlinearSet, prevDead: ArrayLike<number> | null, next: NlMeterFrame): { index: number; side: CoilEvent['side']; rise: number }[] {
  const out: { index: number; side: CoilEvent['side']; rise: number }[] = []
  set.drivers.forEach((_d, i) => {
    const was = (ch: number) => (prevDead ? (prevDead[2 * i + ch] ?? 0) > 0 : false)
    const now = (ch: number) => (next.dead[2 * i + ch] ?? 0) > 0
    const l = now(0) && !was(0)
    const r = now(1) && !was(1)
    if (l && r) out.push({ index: i, side: 'both', rise: Math.max(next.dead[2 * i], next.dead[2 * i + 1]) })
    else if (l) out.push({ index: i, side: 'left', rise: next.dead[2 * i] })
    else if (r) out.push({ index: i, side: 'right', rise: next.dead[2 * i + 1] })
  })
  return out
}
