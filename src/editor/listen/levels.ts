/**
 * 듣기 경로 레벨 (순수 함수 — Web Audio 없이 시험).
 *   디지털 배율: IR [Pa/V] × HEADROOM / REF_PA_PER_V. 감도 REF (≈ 89 dB SPL @ 2.83 V) 인 설계가 −6 dBFS 근처로 나온다.
 *     모든 경로에 같은 배율이라 음량 맞춤을 끄면 실제 감도 차이 (2.83 V 기준 SPL 차) 가 그대로 들린다.
 *   평탄 기준: 지금 설계의 300 Hz–3 kHz 평균 음압과 같은 레벨의 지연 없는 단위 임펄스 (같은 앞 지연·띠 제한).
 *   음량 맞춤: 음원 스펙트럼 P 로 각 경로의 K 가중 평균 제곱을 구해 평탄 기준과 같게 (loudness.ts).
 *   가상 청취 음량: 청취 위치 음압 RMS 가 목표 dB SPL 이 되는 앰프 배율 k_v [V/FS] = p_target / √(Σ P·|H|²) (가중 없음).
 */
import { filteredMeanSquare, loudnessMatchGains, powerOnGrid } from '../../audio/loudness'
import { flatImpulse } from '../../audio/sceneImpulse'
import { P_REF } from '../../sim/air'
import type { IrSet } from './compute'

/** 재생 기준 감도 [Pa/V] (2.83 V → 0.57 Pa ≈ 89 dB SPL) */
export const REF_PA_PER_V = 0.2
/** 기준 감도 설계의 출력 레벨 (−6 dBFS) */
export const HEADROOM = 0.5
/** IR [Pa/V] → 디지털 배율 */
export const DIGITAL_SCALE = HEADROOM / REF_PA_PER_V

/** current 지금 설계 (방 모드면 방 안), snapshot 고정한 설계, flat 평탄 기준, dry 같은 설계 방 없이 (방 모드만) */
export type PathId = 'current' | 'snapshot' | 'flat' | 'dry'
export const PATHS: readonly PathId[] = ['current', 'snapshot', 'flat', 'dry']

/** 가상 청취 음량 범위·기본 [dB SPL] */
export const VIRTUAL_SPL_RANGE: readonly [number, number] = [60, 110]
export const VIRTUAL_SPL_DEFAULT = 85

/** 계기 경고 기준 (한계 대비 비율): 80 % 넘으면 주의, 100 % 넘으면 넘침 */
export const METER_WARN = 0.8

export type MeterLevel = 'ok' | 'warn' | 'over'

export function meterLevel(ratio: number): MeterLevel {
  return ratio > 1 ? 'over' : ratio > METER_WARN ? 'warn' : 'ok'
}

/** 평탄 기준 IR [Pa/V] 과 Welch 격자 |H|² */
export function flatPath(current: IrSet): { ir: Float32Array; power: Float64Array } {
  const ir = Float32Array.from(flatImpulse(current.passbandPa, current.fs, current.preDelay))
  return { ir, power: powerOnGrid(ir) }
}

/**
 * 경로별 재생 이득 (진폭 배수, 디지털 배율 제외). match 면 K 가중 음량을 평탄 기준에 맞춤, 아니면 모두 1.
 * 스냅샷·방 없이 경로가 없으면 그 자리는 1. 실내 IR 도 같은 방식 (잔향 에너지까지 포함한 K 음량) — 방 울림 때문에
 * 커지거나 작아진 것처럼 들리는 착각을 막는다.
 */
export function pathGains(
  psd: Float64Array,
  fs: number,
  powers: {
    readonly current: Float64Array
    readonly snapshot: Float64Array | null
    readonly flat: Float64Array
    readonly dry?: Float64Array | null
  },
  match: boolean,
): Record<PathId, number> {
  if (!match) return { current: 1, snapshot: 1, flat: 1, dry: 1 }
  const list = [powers.flat, powers.current, powers.snapshot ?? powers.current, powers.dry ?? powers.current]
  const g = loudnessMatchGains(psd, list, fs, 0)
  return { flat: g[0], current: g[1], snapshot: powers.snapshot ? g[2] : 1, dry: powers.dry ? g[3] : 1 }
}

/** 가상 청취 음량 → 앰프 배율 k_v [V per FS]. 소리가 없는 음원·응답이면 0 */
export function voltageScale(psd: Float64Array, power: Float64Array, splDb: number): number {
  const ms = filteredMeanSquare(psd, power)
  if (!(ms > 0)) return 0
  return (P_REF * 10 ** (splDb / 20)) / Math.sqrt(ms)
}

/** 감도 [dB SPL] (청취 위치, 지정 전압): 300 Hz–3 kHz 평균 음압 */
export function sensitivityDb(set: IrSet, volts = set.voltage): number {
  return 20 * Math.log10((set.passbandPa * volts) / P_REF)
}

/** 평균 제곱 Σ P (채널 합) → 음원 RMS */
export function psdRms(psd: Float64Array): number {
  let s = 0
  for (const v of psd) s += v
  return Math.sqrt(s)
}
