/**
 * 움직임 필터: 복소 변위 전달 (transfer.ts) → 선형 격자 IR [m/V] (듣기 IR 과 같은 fs·앞 지연 → 소리와 시간 정렬,
 *   N 은 듣기 IR 의 N 부터 변위 IR 꼬리가 다 담길 때까지 늘림).
 *   격자 f_k = k·fs/N 에서 직접 푼 복소 값을 역 FFT (spectrumToIr, 보간 없음 → 위상 그대로).
 *   직류 칸: 변위 전달은 직류에서 유한 (스프링의 정적 변위, 포트형은 콘이 밀어낸 공기가 관으로) → 첫 칸 값의 실수 극한
 *     (크기 |X(f₁)|, 부호 = Re 의 부호). f₁ = fs/N ≈ 0.4–12 Hz.
 *   위 대역: MOTION_F_MAX 위는 계산하지 않고 반 코사인으로 0 (변위 ∝ 1/f² 이상으로 줄어 화면에서 µm 아래,
 *     계산량은 그만큼 줄어든다 — 48 kHz 에서 격자의 1/5 만 푼다).
 */
import { spectrumToIr, trimImpulse } from '../../audio/impulse'
import type { SpeakerScene } from '../../scene/types'
import { STANDARD_AIR } from '../../sim/air'
import { motionSpectra, type MotionElement } from './transfer'

/** 움직임 계산 상한 [Hz] (여기까지 1, 위로 MOTION_F_TAPER 배 사이 반 코사인) */
export const MOTION_F_MAX = 4000
export const MOTION_F_TAPER = 1.25

export interface MotionFilterOptions {
  readonly fs: number
  /** 시작 FFT 크기 (듣기 IR 의 N) — 꼬리가 길면 두 배씩 */
  readonly n: number
  readonly maxN?: number
  /** 앞 지연 [샘플] (듣기 IR 과 같게) */
  readonly preDelay: number
}

export interface MotionFilterSet {
  readonly elements: readonly MotionElement[]
  /** 요소별 IR [m/V] (elements 순서) */
  readonly irs: readonly Float64Array[]
  readonly fs: number
  readonly preDelay: number
  /** 실제로 쓴 FFT 크기 · 꼬리 지표 [dB] (요소 중 최대) */
  readonly n: number
  readonly tailDb: number
}

/** 원형 겹침 허용 (꼬리 구간 에너지 / 전체) [dB] — 진폭 0.3 % 수준 */
export const MOTION_TAIL_DB = -50
/**
 * 최대 N (48 kHz 에서 0.68 s). 상자 누설이 있으면 정적 변위가 1 Hz 아래에서 천천히 커지는 아주 느린 극 (누설 저항 × 상자
 * 컴플라이언스) 이 꼬리를 끝없이 늘린다 → 이 한계에서 멈춤 (1 Hz 아래 성분만 겹침, 음악·톤에는 거의 없음).
 */
export const MOTION_MAX_N = 1 << 15
/** 꼬리 지표에서 빼는 버퍼 끝 보호 구간 [샘플]: 상한 창 (0 위상, 폭 1 kHz) 의 앞 울림이 t < 0 → 버퍼 끝으로 감기는 자리 */
const TAIL_GUARD = 2048

/** 원형 IR 의 꼬리 지표 [dB]: 끝 보호 구간 바로 앞 N/8 구간 에너지 / 전체 */
export function motionTailDb(h: Float64Array): number {
  const n = h.length
  const to = n - Math.min(TAIL_GUARD, n >> 3)
  const from = to - (n >> 3)
  let total = 0
  let tail = 0
  for (let i = 0; i < n; i++) {
    const e = h[i] * h[i]
    total += e
    if (i >= from && i < to) tail += e
  }
  return total > 0 ? 10 * Math.log10(Math.max(tail / total, 1e-30)) : -300
}

/** 상한 이득 (MOTION_F_MAX 까지 1, ×MOTION_F_TAPER 에서 0) */
export function motionTaper(f: number): number {
  const a = MOTION_F_MAX
  const b = MOTION_F_MAX * MOTION_F_TAPER
  if (f <= a) return 1
  if (f >= b) return 0
  return 0.5 * (1 + Math.cos((Math.PI * (f - a)) / (b - a)))
}

/** 격자 N 하나로 원형 IR (자르기 전) */
function circularIrs(scene: SpeakerScene, fs: number, n: number, preDelay: number) {
  const h = n / 2
  const top = Math.min(h, Math.ceil((MOTION_F_MAX * MOTION_F_TAPER * n) / fs))
  const freqs = new Float64Array(top + 1)
  for (let k = 0; k <= top; k++) freqs[k] = (k * fs) / n
  const spectra = motionSpectra(scene, freqs, STANDARD_AIR)
  const irs = spectra.map((s) => {
    const re = new Float64Array(h + 1)
    const im = new Float64Array(h + 1)
    for (let k = 1; k <= top; k++) {
      const t = motionTaper(freqs[k])
      re[k] = s.re[k] * t
      im[k] = s.im[k] * t
    }
    if (top >= 1) re[0] = Math.sign(s.re[1]) * Math.hypot(s.re[1], s.im[1])
    return spectrumToIr({ re, im }, n, fs, preDelay)
  })
  return { elements: spectra.map((s) => s.element), irs }
}

/**
 * 움직임 필터. N 은 듣기 IR 의 N 에서 시작해, 모든 요소 IR 의 꼬리 지표 (motionTailDb) 가 MOTION_TAIL_DB 아래가 될 때까지 두 배로.
 * 근거: 소리 IR 의 수렴 기준은 음압이라, 포트형 fb 에서 콘 변위의 골 (상자·포트 공진의 Q ≈ QL 로 오래 울림, τ = Q/(π·fb))
 * 처럼 음압에는 작게 보이는 울림이 원형 겹침으로 골을 메운다 (예: 33 Hz 벤트, N = 8192 에서 콘 변위 0.79 mm vs 정확 0.65 mm).
 */
export function motionFilters(scene: SpeakerScene, o: MotionFilterOptions): MotionFilterSet {
  const { fs, preDelay } = o
  const maxN = o.maxN ?? MOTION_MAX_N
  // 방 모드 IR 은 N 이 매우 크다 (긴 잔향) — 움직임은 앞 지연만 같으면 되므로 상한에서 시작
  let n = Math.min(o.n, maxN)
  for (;;) {
    const r = circularIrs(scene, fs, n, preDelay)
    const tail = Math.max(-300, ...r.irs.map(motionTailDb))
    if (tail <= MOTION_TAIL_DB || n >= maxN) {
      const irs = r.irs.map((h) => trimImpulse(h, preDelay + 64))
      return { elements: r.elements, irs, fs, preDelay, n, tailDb: tail }
    }
    n *= 2
  }
}
