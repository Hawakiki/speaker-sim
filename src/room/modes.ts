/**
 * 저역: 직육면체 방 모드 합 (Morse & Ingard, *Theoretical Acoustics* §9.4 / Kuttruff, *Room Acoustics* §3.3).
 *
 * 시간 규약 e^{+jωt} (sim 과 같음). 점음원 (체적속도 U) 의 헬름홀츠 식 ∇²p + k²p = −jωρ·U·δ(r − r₀).
 * 거의 딱딱한 벽의 고유 함수 ψ_n = cos(nxπx/Lx)·cos(nyπy/Ly)·cos(nzπz/Lz), 정규화 Λ_n = ⟨ψ_n²⟩ = Πε (ε = 1 (n=0), ½).
 *   그린 함수 G(r|r₀) = Σ_n ψ_n(r)ψ_n(r₀) / (V·Λ_n·(k_n² − k²))  — 자유 공간 G = e^{−jkr}/(4πr) 와 같은 크기 규약
 *   p = jωρ·U·G,  손실: c²(k_n² − k²) → ω_n² − ω² + 2jδ_nω
 * 모드 감쇠 δ_n (Kuttruff 식 3.36 꼴, 약한 흡음 β′ ≪ 1): δ_n = c/(2VΛ_n)·∮β′ψ_n² dS.
 *   직육면체에서 x 벽 위 ∮ψ² = S_x·Λ_yΛ_z → δ_n = c/(2V)·Σ_i β′_i S_i / Λ_{축(i)}.
 *   랜덤 입사 흡음률 α ≈ 8β′ (국소 반응 벽, 작은 β) 를 넣으면
 *     δ_n = c/(16V)·Σ_i α_i(f_n)·S_i·w_i,  w_i = 2 (그 축 지수 ≠ 0), 1 (= 0)
 *   → 사선 모드 δ = c·A/(8V) (= Sabine 감쇠), 축·접선 모드는 평행한 벽의 몫이 절반이라 더 천천히 준다.
 *   (1차원 검산: 관 양 끝 수직 입사 α_n = 4β′, 초당 c/L 번 반사 → 에너지 감쇠 2δ = 4cβ′/L, 위 식과 같음.)
 * (0,0,0) 항 = 첫 모드 아래 '압력 챔버' (방 공기 전체가 한 덩어리로 압축): ω ≫ δ₀ 에서 |p| ≈ ρc²|U|/(ωV),
 *   ω → 0 에서는 벽 흡음이 새는 구멍처럼 작용해 p → ρc·U/Σβ′S (저항) 로 간다 (위 δ 식과 정확히 일치).
 *
 * 잘라내기: 모드 합은 직접음 특이점 (1/r) 을 위로 갈수록 천천히 만든다. 전이 상한의 몇 배까지 넣고
 *   위쪽 30 % 를 코사인 창으로 줄여 (taper) 깁스 진동을 누른다 — 남는 오차는 대략 (2/π)/(K·r) 비율 (K = 상한 파수).
 */
import type { Vec3 } from '../scene/types'
import { faceArea, ROOM_FACES, roomVolume, type AbsorptionFn, type ExtraAbsorptionFn } from './geometry'

export type ModeKind = 'zero' | 'axial' | 'tangential' | 'oblique'

export interface RoomMode {
  /** 지수 (nx, ny, nz) */
  readonly n: readonly [number, number, number]
  /** 고유 주파수 [Hz] */
  readonly freq: number
  readonly kind: ModeKind
  /** 진폭 감쇠 상수 δ [1/s] */
  readonly decay: number
  /** 잘라내기 창 가중치 0~1 (보통 1) */
  readonly weight: number
}

/** 고유 주파수 f = (c/2)·√((nx/Lx)² + (ny/Ly)² + (nz/Lz)²) [Hz] */
export function modeFrequency(size: Vec3, n: readonly [number, number, number], c: number): number {
  return (c / 2) * Math.hypot(n[0] / size[0], n[1] / size[1], n[2] / size[2])
}

export function modeKind(n: readonly [number, number, number]): ModeKind {
  const k = (n[0] > 0 ? 1 : 0) + (n[1] > 0 ? 1 : 0) + (n[2] > 0 ? 1 : 0)
  return k === 0 ? 'zero' : k === 1 ? 'axial' : k === 2 ? 'tangential' : 'oblique'
}

/**
 * 모드 감쇠 δ_n = c/(16V)·Σ α_i(f)·S_i·w_i + c·A_x(f)/(8V) [1/s] (머리 주석). f = 흡음률을 읽을 주파수.
 * A_x = 면에 붙지 않은 흡음 (가구·사람 + 공기 4mV, geometry.roomExtraAbsorption):
 *   공기: 에너지가 어디서나 e^{−m·c·t} 로 줄어 모든 모드에 같은 진폭 감쇠 m·c/2 = c·(4mV)/(8V) — 정확.
 *   가구: 방 안에 흩어진 흡음체로 보면 모드 에너지 밀도의 공간 평균 (= 방 평균) 만큼 먹으므로 같은 꼴 c·A_f/(8V).
 *     (한계: 가구가 그 모드의 마디/배 위에 있는지에 따라 실제로는 덜/더 먹는다 — 위치는 모델 밖.)
 */
export function modeDecay(
  size: Vec3,
  n: readonly [number, number, number],
  f: number,
  alpha: AbsorptionFn,
  c: number,
  extraArea = 0,
): number {
  let s = 0
  for (const face of ROOM_FACES) {
    const axis = face[1] === 'x' ? 0 : face[1] === 'y' ? 1 : 2
    s += alpha(face, f) * faceArea(size, face) * (n[axis] > 0 ? 2 : 1)
  }
  const V = roomVolume(size)
  return (c / (16 * V)) * s + (c * extraArea) / (8 * V)
}

/** 모드 감쇠 시간 T60 = 3·ln10/δ [s] (에너지 e^{−2δt} 가 60 dB 주는 시간) */
export const modeT60 = (decay: number): number => (3 * Math.LN10) / decay

/**
 * f 이하 모드 개수 근사 (Kuttruff 식 3.47): N ≈ 4πVf³/(3c³) + πSf²/(4c²) + Lf/(8c), L = 4(Lx+Ly+Lz).
 * (0,0,0) 은 세지 않는다.
 */
export function modeCountEstimate(size: Vec3, f: number, c: number): number {
  const V = roomVolume(size)
  const S = 2 * (size[0] * size[1] + size[1] * size[2] + size[0] * size[2])
  const L = 4 * (size[0] + size[1] + size[2])
  return (4 * Math.PI * V * f ** 3) / (3 * c ** 3) + (Math.PI * S * f * f) / (4 * c * c) + (L * f) / (8 * c)
}

export interface ModeOptions {
  /** (0,0,0) 압력 챔버 항 포함 (기본 true) */
  readonly includeZero?: boolean
  /** 위쪽 창: fMax·taperFrom ~ fMax 를 코사인으로 줄임 (기본 0.7, 1 이면 창 없음) */
  readonly taperFrom?: number
  /** 감쇠를 직접 정할 때 (테스트: 매질 손실처럼 모든 모드 같은 δ) */
  readonly decay?: (n: readonly [number, number, number], f: number) => number
  /** 면에 붙지 않은 흡음 A_x(f) [m²] (가구·공기) — 모든 모드에 c·A_x/(8V) 를 더한다 */
  readonly extra?: ExtraAbsorptionFn
}

/** fMax 이하 모든 모드 (주파수 오름차순) */
export function roomModes(size: Vec3, alpha: AbsorptionFn, fMax: number, c: number, options: ModeOptions = {}): RoomMode[] {
  const includeZero = options.includeZero ?? true
  const taperFrom = options.taperFrom ?? 0.7
  const nMax = size.map((L) => Math.floor((2 * fMax * L) / c)) as unknown as [number, number, number]
  const out: RoomMode[] = []
  for (let nx = 0; nx <= nMax[0]; nx++)
    for (let ny = 0; ny <= nMax[1]; ny++)
      for (let nz = 0; nz <= nMax[2]; nz++) {
        const n = [nx, ny, nz] as const
        const kind = modeKind(n)
        if (kind === 'zero' && !includeZero) continue
        const freq = modeFrequency(size, n, c)
        if (freq > fMax) continue
        const fAlpha = Math.max(freq, 1) // 0 모드는 표의 가장 낮은 밴드 값
        const decay = options.decay
          ? options.decay(n, freq)
          : modeDecay(size, n, fAlpha, alpha, c, options.extra ? options.extra(fAlpha) : 0)
        const f0 = taperFrom * fMax
        const weight = taperFrom >= 1 || freq <= f0 ? 1 : 0.5 * (1 + Math.cos((Math.PI * (freq - f0)) / (fMax - f0)))
        out.push({ n, freq, kind, decay, weight })
      }
  return out.sort((a, b) => a.freq - b.freq)
}

/** 모드 모양 ψ_n(p) (p = 방 안 좌표, 최소 모서리 기준) */
export function modeShape(size: Vec3, n: readonly [number, number, number], p: Vec3): number {
  return (
    Math.cos((n[0] * Math.PI * p[0]) / size[0]) *
    Math.cos((n[1] * Math.PI * p[1]) / size[1]) *
    Math.cos((n[2] * Math.PI * p[2]) / size[2])
  )
}

/** Λ_n = Π ε (ε = 1 (n=0), ½) */
export const modeNorm = (n: readonly [number, number, number]): number =>
  (n[0] > 0 ? 0.5 : 1) * (n[1] > 0 ? 0.5 : 1) * (n[2] > 0 ? 0.5 : 1)

/**
 * 음원·수음점 한 쌍에 대해 주파수 무관한 부분을 미리 계산: a_n = c²·w_n·ψ_n(r)ψ_n(r₀)/(V·Λ_n).
 * 그러면 G(ω) = Σ a_n / (ω_n² − ω² + 2jδ_nω).
 */
export interface ModalPair {
  readonly coef: Float64Array
  readonly omega2: Float64Array
  readonly twoDelta: Float64Array
}

export function modalPair(modes: readonly RoomMode[], size: Vec3, source: Vec3, receiver: Vec3, c: number): ModalPair {
  const V = roomVolume(size)
  const m = modes.length
  const coef = new Float64Array(m)
  const omega2 = new Float64Array(m)
  const twoDelta = new Float64Array(m)
  for (let i = 0; i < m; i++) {
    const md = modes[i]
    coef[i] = (c * c * md.weight * modeShape(size, md.n, source) * modeShape(size, md.n, receiver)) / (V * modeNorm(md.n))
    const w = 2 * Math.PI * md.freq
    omega2[i] = w * w
    twoDelta[i] = 2 * md.decay
  }
  return { coef, omega2, twoDelta }
}

/** 모드 합 그린 함수 G(ω) [1/m] (자유 공간 e^{−jkr}/(4πr) 와 같은 규약). p = jωρ·U·G */
export function modalGreen(pair: ModalPair, omega: number): { re: number; im: number } {
  const { coef, omega2, twoDelta } = pair
  const w2 = omega * omega
  let re = 0
  let im = 0
  for (let i = 0; i < coef.length; i++) {
    // a / (x + jy) = a·(x − jy)/(x² + y²)
    const x = omega2[i] - w2
    const y = twoDelta[i] * omega
    const s = coef[i] / (x * x + y * y)
    re += s * x
    im -= s * y
  }
  return { re, im }
}
