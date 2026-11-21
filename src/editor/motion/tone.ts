/**
 * 사인 톤 계산 (순수 함수 — ToneGenerator 가 쓴다).
 *   크기 = 가상 앰프 전압 V [RMS]: 디지털 진폭 a = √2·V / k_v (k_v = 가상 청취 음량에서 정한 V/FS).
 *     a 가 TONE_MAX_FS 를 넘으면 줄여서 내고 실제 전압을 적는다 (출력 잘림 방지).
 *   느린 스윕: 20 → 200 Hz 를 20 s 동안 지수 (옥타브당 같은 시간).
 */

export const TONE_RANGE: readonly [number, number] = [10, 1000]
export const TONE_VOLT_RANGE: readonly [number, number] = [0.1, 40]
export const SWEEP = { from: 20, to: 200, seconds: 20 } as const
/** 디지털 진폭 상한 [FS] */
export const TONE_MAX_FS = 0.7
/** k_v 를 모를 때 (평탄 기준) 디지털 진폭 [FS] (−20 dBFS 피크) */
export const TONE_FALLBACK_FS = 0.1

/** 앰프 전압 [V RMS] → 디지털 진폭 [FS] (상한 적용) 과 실제 전압 (모르면 null) */
export function toneAmplitude(volts: number, kv: number): { fs: number; volts: number | null; clipped: boolean } {
  if (!(kv > 0)) return { fs: TONE_FALLBACK_FS, volts: null, clipped: false }
  const a = (Math.SQRT2 * volts) / kv
  if (a <= TONE_MAX_FS) return { fs: a, volts, clipped: false }
  return { fs: TONE_MAX_FS, volts: (TONE_MAX_FS * kv) / Math.SQRT2, clipped: true }
}

/** 스윕 시작 뒤 t [s] 의 주파수 [Hz] (지수, 끝나면 끝 주파수) */
export function sweepFrequency(t: number): number {
  const x = Math.min(1, Math.max(0, t / SWEEP.seconds))
  return SWEEP.from * (SWEEP.to / SWEEP.from) ** x
}
