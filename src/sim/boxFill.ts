import type { Air } from './air'
import { Complex } from './complex'
import type { ImpedanceFn } from './mna'

/**
 * 박스 흡음재(섬유 충전) 모델 — 단일 열 이완 근사.
 *
 * 섬유가 공기의 압축열을 흡수하면 압축 과정이 단열 → 등온 쪽으로 옮겨가 컴플라이언스가 커진다
 * (최대 γ배). 열 확산에 시간이 걸리므로 주파수 의존이고, 전이 대역에서 손실(흡음)이 생긴다.
 *
 *   C(ω) = V/(γ·P0) · [1 + (γ−1)·φ / (1 + jωτ)]
 *
 *   φ: 충전 비율(박스 부피 중 흡음재가 차지한 영역, 0~1)
 *   τ: 섬유 사이 공기의 열 확산 시간. 섬유를 정사각 배열로 보고 셀 반경 R 의 원통 확산 1차 모드
 *      τ = R² / (α_th · 2.405²),  R = (d/2)·√(π/f_v),  f_v = 충전 밀도 / 섬유 밀도
 *
 * φ = 0 이면 단열 Vb/(ρc²) 그대로. 섬유 열용량은 공기보다 충분히 크다고 가정(일반 충전 밀도에서 성립).
 * 섬유 질량 부하·점성 유동 저항은 아직 넣지 않음.
 */

export type FillMaterial = 'polyester' | 'wool' | 'fiberglass'

interface FiberProps {
  /** 섬유 지름 [m] */
  readonly diameter: number
  /** 섬유 재료 밀도 [kg/m³] */
  readonly density: number
}

/** 대표값 (제품마다 편차 큼) */
export const FIBERS: Readonly<Record<FillMaterial, FiberProps>> = {
  polyester: { diameter: 20e-6, density: 1380 },
  wool: { diameter: 25e-6, density: 1310 },
  fiberglass: { diameter: 8e-6, density: 2500 },
}

export interface BoxFill {
  readonly material: FillMaterial
  /** 충전 밀도 (흡음재가 있는 영역 기준) [kg/m³], 보통 5~25 */
  readonly packingDensity: number
  /** 박스 부피 중 충전 비율 0~1 */
  readonly fraction: number
}

/** 공기 열전도율 [W/(m·K)] 와 정압 비열 [J/(kg·K)] (20 °C 부근) */
const K_AIR = 0.0257
const CP_AIR = 1005

/** 열 이완 시간 τ [s] */
export function fillRelaxationTime(fill: BoxFill, air: Air): number {
  const fiber = FIBERS[fill.material]
  const fv = fill.packingDensity / fiber.density
  if (!(fv > 0 && fv < 1)) throw new Error(`충전 밀도 ${fill.packingDensity} kg/m³ 가 범위를 벗어남`)
  const R = (fiber.diameter / 2) * Math.sqrt(Math.PI / fv)
  const alphaTh = K_AIR / (air.rho * CP_AIR)
  return (R * R) / (alphaTh * 2.405 * 2.405)
}

/** 복소 음향 컴플라이언스 C(ω) [m⁵/N] */
export function filledBoxCompliance(Vb: number, fill: BoxFill | undefined, air: Air): (omega: number) => Complex {
  const C0 = Vb / (air.gamma * air.P0)
  const phi = fill ? Math.min(1, Math.max(0, fill.fraction)) : 0
  if (!fill || phi === 0) return () => new Complex(C0, 0)
  const tau = fillRelaxationTime(fill, air)
  const a = (air.gamma - 1) * phi
  return (w) => new Complex(1, 0).add(new Complex(a, 0).div(new Complex(1, w * tau))).scale(C0)
}

/** 박스 공기의 음향 임피던스 Z = 1 / (jω·C(ω)) */
export function filledBoxImpedance(Vb: number, fill: BoxFill | undefined, air: Air): ImpedanceFn {
  const C = filledBoxCompliance(Vb, fill, air)
  return (w) => C(w).mul(new Complex(0, w)).inv()
}
