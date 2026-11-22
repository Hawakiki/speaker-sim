/**
 * 배플 가장자리 회절 — 이산 가장자리 소스 모델 (Vanderkooy 1991, "A simple theory of cabinet edge
 * diffraction", JAES 39(12)).
 *
 * 생각
 *   배플면 위 점음원은 배플 근처에서 반공간(2π) 으로 퍼진다. 가장자리에서 배플이 끝나면 압력이 그대로 유지될 수
 *   없어서, 가장자리가 입사 음압의 −½ 세기를 갖는 2차 음원이 된다 (Vanderkooy 의 저주파 극한: 날카로운 가장자리,
 *   관측점이 멀 때). 가장자리 요소 ds 의 기여는 입사 음압(∝ 1/r) × 투영 길이(cos α·ds) ∝ 음원에서 본 각 dθ.
 *
 *   p_diff = Σ_j (−½)·(Δθ_j / 2π) · jωρU · e^{−jk(r_j + l_j)} / (2π·l_j)
 *     r_j: 음원 → 가장자리 요소, l_j: 가장자리 요소 → 청취 위치, Δθ_j: 장착면 위 음원 투영점에서 본 요소의 각
 *   p_direct = jωρU·e^{−jkd} / (2π·d)   (청취 위치가 장착면 앞쪽일 때만, 뒤쪽이면 그림자 → 0)
 *   그림자 쪽(장착면 뒤)에서는 회절음 부호가 + 가 된다: 얇은 배플 가장자리에서 회절음은 그림자 경계를 넘으며
 *   부호가 바뀌어 직접음의 불연속을 메운다 (경계 바로 앞: 1 − ½ = ½, 바로 뒤: 0 + ½ = ½ → 연속).
 *   그래서 저주파에서 뒷면 방사체도 +½·p_direct = 4π 단극 (앞면과 같은 부호) 이 된다.
 *
 *   ΣΔθ_j = 2π (음원이 면 안쪽) → 저주파 (kr ≪ 1, l ≈ d): p = (1 − ½)·p_direct → 4π 단극 레벨 (−6 dB).
 *   고주파: 가장자리 경로 위상이 흩어져 회절합이 평균적으로 0 → 2π 레벨. 그 사이 전이가 배플 스텝
 *   (전이 주파수 ∝ 1/배플 폭, 경험식 f₃ ≈ 115/W [Hz, m]).
 *
 * 이산화: 각 변을 길이 ≤ segmentLength 인 요소로 나눈다. 요소 안에서 경로 길이 s = r + l 이 선형이라고 보고
 *   ∫ e^{−jks} = e^{−jk·s_mid} · sinc(k·Δs/2) 로 적분 (Δs = 요소 양 끝 경로차) → 고주파에서 이산화 빗살 오차를 줄인다.
 *
 * 한계 (의도적 단순화)
 *   - 1차 회절만 (가장자리 → 다른 가장자리 다중 회절 없음), 장착면 하나의 둘레만 (옆·뒷면 가장자리 무시)
 *   - 가장자리 2차 음원은 무지향 + 세기 −½ 고정 (실제 90° 상자 모서리·둥근 모서리의 각도 의존성 없음)
 *   - 바닥·벽 반사 없음 (방 모듈이 거울상 점으로 따로)
 *
 * 피스톤 지향성 (piston 인자, directivity.ts): 직접음 × D(θ), 가장자리 요소의 입사 세기 × D(θ_edge)
 *   θ_edge = 축과 음원 → 요소 중심 방향 사이 각 (평면 배플이면 ≈ 90°, 음향 중심이 들어가 있으면 조금 작음).
 *   고역에서 피스톤이 좁아질수록 가장자리로 가는 소리가 줄어 회절도 약해진다. 요소 안에서 D 는 중심값으로 고정.
 *   혼·웨이브가이드 입 (aperture.horn) 도 같은 규칙 (aperturePattern): 패턴 유지 하한 위에서 θ_edge ≈ 90° 의 빔
 *   세기가 작아 배플 회절이 저절로 줄어든다 (웨이브가이드가 회절 리플을 줄이는 이유).
 *   - 상자 몸체에 의한 직접음 그림자는 장착면 평면으로만 판정
 */
import { aperturePattern, pistonFactors, type PistonSource } from './directivity'
import type { Frame } from './geometry'
import type { Vec3 } from './types'

export interface EdgeDiffractionOptions {
  /** 가장자리 요소 최대 길이 [m] (기본 0.01) */
  readonly segmentLength?: number
}

/** 방사체 1개의 청취 위치 전달 함수 (주파수 무관 기하를 미리 계산) */
export interface EdgePaths {
  /** 직접음 거리 d [m] */
  readonly direct: number
  /** 청취 위치가 장착면 앞쪽인가 */
  readonly visible: boolean
  /** 요소별 −½·Δθ/2π (앞쪽 기준 부호 — 그림자 쪽은 transfer 에서 부호를 뒤집음) */
  readonly weight: Float64Array
  /** 요소 중심 경로 길이 r + l [m] */
  readonly path: Float64Array
  /** 요소 중심 → 청취 위치 l [m] */
  readonly toListener: Float64Array
  /** 요소 양 끝 경로 길이 차 [m] */
  readonly spread: Float64Array
  /** Σ 가중치 크기 (음원이 면 안이면 ½) */
  readonly totalWeight: number
  /**
   * g(k) = p / (jωρU) [1/m], 위상은 e^{+jk·dRef} 를 곱한 값 (기준 거리 지연 제거).
   * 직접음 2π + 회절음 (piston 이 있으면 각각 × D).
   */
  transfer(k: number, dRef: number): { re: number; im: number }
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** 각 차이를 (−π, π] 로 */
function wrap(a: number): number {
  let x = a
  while (x > Math.PI) x -= 2 * Math.PI
  while (x <= -Math.PI) x += 2 * Math.PI
  return x
}

/**
 * 직사각형 배플(frame: 중심·법선·u·v·반폭) 위 음원의 가장자리 회절 경로.
 * source: 음원 위치 (배플 평면 위 또는 살짝 뒤 — 음향 중심), listener: 청취 위치.
 * piston: 있으면 직접음·가장자리 입사에 피스톤 지향성 (없으면 점음원 = 이전과 같음).
 */
export function baffleEdgePaths(
  frame: Frame,
  source: Vec3,
  listener: Vec3,
  options: EdgeDiffractionOptions = {},
  piston?: PistonSource,
): EdgePaths {
  const seg = options.segmentLength ?? 0.01
  if (!(seg > 0)) throw new Error(`segmentLength 는 양수: ${seg}`)
  const { center, normal, u, v } = frame
  const [hu, hv] = frame.halfExtents
  // 음원의 배플 평면 투영 (면 좌표)
  const rel = sub(source, center)
  const su = dot(rel, u)
  const sv = dot(rel, v)
  const at = (pu: number, pv: number): Vec3 => [
    center[0] + u[0] * pu + v[0] * pv,
    center[1] + u[1] * pu + v[1] * pv,
    center[2] + u[2] * pu + v[2] * pv,
  ]
  const corners: [number, number][] = [
    [-hu, -hv],
    [hu, -hv],
    [hu, hv],
    [-hu, hv],
  ]

  const weight: number[] = []
  const path: number[] = []
  const toListener: number[] = []
  const spread: number[] = []
  // 피스톤 기하 인자 (요소마다 2개)
  const factors: number[] = []
  const pathAt = (pu: number, pv: number) => {
    const p = at(pu, pv)
    return dist(source, p) + dist(p, listener)
  }
  for (let e = 0; e < 4; e++) {
    const [u0, v0] = corners[e]
    const [u1, v1] = corners[(e + 1) % 4]
    const n = Math.max(1, Math.ceil(Math.hypot(u1 - u0, v1 - v0) / seg))
    for (let s = 0; s < n; s++) {
      const ua = u0 + ((u1 - u0) * s) / n
      const va = v0 + ((v1 - v0) * s) / n
      const ub = u0 + ((u1 - u0) * (s + 1)) / n
      const vb = v0 + ((v1 - v0) * (s + 1)) / n
      const dth = wrap(Math.atan2(vb - sv, ub - su) - Math.atan2(va - sv, ua - su))
      const um = (ua + ub) / 2
      const vm = (va + vb) / 2
      const pm = at(um, vm)
      const l = dist(pm, listener)
      weight.push(-0.5 * (Math.abs(dth) / (2 * Math.PI)))
      path.push(dist(source, pm) + l)
      toListener.push(l)
      spread.push(pathAt(ub, vb) - pathAt(ua, va))
      if (piston) factors.push(...pistonFactors(piston, sub(pm, source)))
    }
  }

  const direct = dist(source, listener)
  // 장착면 앞쪽 판정은 음원의 면 위 투영점 기준
  const visible = dot(sub(listener, at(su, sv)), normal) > 0
  const W = Float64Array.from(weight)
  const P = Float64Array.from(path)
  const L = Float64Array.from(toListener)
  const S = Float64Array.from(spread)
  const totalWeight = Math.abs(W.reduce((a, b) => a + b, 0))
  const inv2pi = 1 / (2 * Math.PI)
  const F = Float64Array.from(factors)
  // 직접음 방향 인자 (그림자 쪽이면 직접음이 없어 안 씀)
  const [d1, d2] = piston ? pistonFactors(piston, sub(listener, source)) : [0, 0]

  return {
    direct,
    visible,
    weight: W,
    path: P,
    toListener: L,
    spread: S,
    totalWeight,
    transfer(k, dRef) {
      let re = 0
      let im = 0
      // 그림자 쪽은 회절 계수 +½ (위 머리 주석) → 앞쪽 기준 가중치의 부호를 뒤집는다
      const side = visible ? 1 : -1
      if (visible) {
        const ph = -k * (direct - dRef)
        const D = piston ? aperturePattern(piston.aperture, d1, d2, k) : 1
        re += (D * Math.cos(ph) * inv2pi) / direct
        im += (D * Math.sin(ph) * inv2pi) / direct
      }
      for (let j = 0; j < W.length; j++) {
        const x = 0.5 * k * S[j]
        const sinc = Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x
        const D = piston ? aperturePattern(piston.aperture, F[2 * j], F[2 * j + 1], k) : 1
        const a = (side * W[j] * sinc * D * inv2pi) / L[j]
        const ph = -k * (P[j] - dRef)
        re += a * Math.cos(ph)
        im += a * Math.sin(ph)
      }
      return { re, im }
    },
  }
}
