/**
 * 통계적 실내 음향 (확산 음장): 잔향 시간, 슈뢰더 주파수, 음향 파워, 확산음 에너지.
 *
 *   Sabine:  T = 24·ln10·V/(c·A),            A = Σα_i·S_i      (24·ln10/c ≈ 0.161 s/m, c = 343 m/s)
 *   Eyring:  T = 24·ln10·V/(−c·S·ln(1 − ᾱ))   (반사마다 에너지 (1 − ᾱ) 배, 흡음이 클 때 Sabine 보다 정확)
 *   Schroeder: f_S = 2000·√(T/V) [Hz] (모드 간격이 반값 폭의 1/3 이 되는 주파수 — 위는 모드가 겹쳐 통계적)
 *   확산음 (정상 상태, Kuttruff 식 5.37): p²_rev = 4ρcW/R,  실내 상수 R = S·ᾱ/(1 − ᾱ)
 * 반사 차수로 나누기 (거울상과 겹치지 않게): 평균 자유 행로마다 반사 1번, 반사마다 에너지 (1 − ᾱ) 배라고 보면
 *   k차 반사 에너지 ∝ (1 − ᾱ)^k 이고 Σ_{k≥1} (1 − ᾱ)^k = (1 − ᾱ)/ᾱ → p²_rev 와 맞는다. 그래서 거울상으로 1~N차를
 *   간섭 합으로 따로 계산했다면, 확산 꼬리는 N+1 차부터: p²_late = 4ρcW·(1 − ᾱ)^{N+1}/(S·ᾱ).
 *   (Eyring 의 이산 반사 모델과 같은 가정 — Vorländer, *Auralization* §11 의 하이브리드 분할과 같은 생각.)
 * 흡음 면적 A 는 총 흡음 A_total = Σα_i·S_i + Σ count·A_item + 4mV (geometry.totalAbsorptionArea) 를 넘기고,
 * Eyring·확산음의 ᾱ 도 A_total/S 로 쓴다 (가구·공기를 면에 고르게 펴 바른 것으로 보는 근사 —
 * 정확한 Eyring 꼴 −S·ln(1 − ᾱ_면) + 4mV 와는 ᾱ 가 작을 때 같다).
 */
import { sceneField, type FieldOptions, type SceneSolution } from '../scene/physics'
import type { Vec3 } from '../scene/types'
import { fibonacciSphere } from './geometry'

/** 24·ln10 ≈ 55.26 (60 dB 감쇠 상수) */
const DECAY_60 = 24 * Math.LN10

/** Sabine T60 [s] */
export const sabineRt60 = (V: number, A: number, c: number): number => (DECAY_60 * V) / (c * A)

/** Eyring T60 [s] (ᾱ = 면적 평균 흡음률) */
export const eyringRt60 = (V: number, S: number, alphaMean: number, c: number): number =>
  (DECAY_60 * V) / (-c * S * Math.log(1 - Math.min(alphaMean, 0.999)))

/** 슈뢰더 주파수 f_S = 2000·√(T60/V) [Hz] */
export const schroederFrequency = (t60: number, V: number): number => 2000 * Math.sqrt(t60 / V)

/** 실내 상수 R = S·ᾱ/(1 − ᾱ) [m²] */
export const roomConstant = (S: number, alphaMean: number): number => (S * alphaMean) / (1 - alphaMean)

/**
 * 확산음 제곱 평균 음압 [Pa²] (RMS²): p² = 4ρcW·(1 − ᾱ)^{N+1}/(S·ᾱ).
 * afterOrder = N: 1~N 차 반사는 따로 (거울상) 계산했다는 뜻. N = 0 이면 4ρcW/R (전체 잔향음).
 * 이웃 투과음 등 다른 계산이 실내 확산 에너지를 쓸 수 있게 공개한다 (에너지 밀도 = p²/(ρc²)).
 */
export function reverberantPressureSquared(
  W: number,
  S: number,
  alphaMean: number,
  rho: number,
  c: number,
  afterOrder = 0,
): number {
  const a = Math.min(Math.max(alphaMean, 1e-6), 0.999)
  return (4 * rho * c * W * (1 - a) ** (afterOrder + 1)) / (S * a)
}

/**
 * 자유 공간 음향 파워 W(f) [W]: 반지름 r 구면에서 W = ∮|p|²/(ρc) dS ≈ (4πr²/n)·Σ|p_i|²/(ρc).
 * |p|²/(ρc) 는 단극 구면파에서 r 과 무관하게 정확한 능동 세기이고, 여러 음원의 합에서도 kr ≫ 1 이면 맞다.
 * 지향성·회절은 sceneField 가 넣는다 (같은 옵션을 넘긴다).
 */
export function radiatedPower(
  sol: SceneSolution,
  center: Vec3,
  radius: number,
  options: FieldOptions,
  points = 128,
): Float64Array {
  const nf = sol.freqs.length
  const W = new Float64Array(nf)
  const { rho, c } = sol.air
  const dirs = fibonacciSphere(points)
  const k = (4 * Math.PI * radius * radius) / (points * rho * c)
  for (const d of dirs) {
    const p: Vec3 = [center[0] + d[0] * radius, center[1] + d[1] * radius, center[2] + d[2] * radius]
    const f = sceneField(sol, p, options)
    for (let i = 0; i < nf; i++) W[i] += k * (f.re[i] * f.re[i] + f.im[i] * f.im[i])
  }
  return W
}
