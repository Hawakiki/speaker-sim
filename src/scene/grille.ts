/**
 * 그릴 — 재질 막 투과, 그릴–배플 틈 왕복, 프레임 가장자리 회절, 모양 기하.
 *
 * 규약: e^{jωt}, 비음향 임피던스 Z_s [Pa·s/m] = 막 앞뒤 압력차 ÷ 막을 지나는 (면 평균) 입자 속도.
 * 막은 그 면에 붙은 방사체의 "필터" 로 들어간다 (physics.sceneField): p = jωρU·T(θ)·[직접음 + 배플 회절 + 프레임 회절].
 *
 * 1. 재질 막 (얇은 막은 2×2 전달 행렬 [[1, Z_s], [0, 1]], 폼은 다공질 층 행렬)
 *   screen (천): Z_s = jω·ρt/φ + (R_f ∥ jωM)  — 흐름 저항 R_f = σ_f·t 와 늘어진 (limp) 천 질량 M = ρ_천·t 의 병렬
 *     (천이 공기와 같이 움직이면 저항을 우회: Beranek & Vér, Noise and Vibration Control Engineering 의 limp screen),
 *     ρt/φ = 기공 안 공기 질량. 대표값 R_f ≈ 20 Pa·s/m (아래 표 주석).
 *   perforated (타공판·메쉬): Maa 미세 타공판 식 (Maa 1998, JASA 104(5) 2861, 식 (2)–(3))
 *     r·ρc = (32ηt/(σd²))·[√(1 + k²/32) + (√2/32)·k·d/t],   ωm = (ωρt/σ)·[1 + 1/√(9 + k²/2) + 0.85·(d/t)·ψ(σ)]
 *     k = (d/2)·√(ωρ/η) (타공 상수), ψ = 1 − 1.47√σ + 0.47σ^{3/2} — 구멍끼리 가까울 때 끝단 보정이 줄어드는 간섭 보정
 *     (Ingard 1953 JASA 25(6) 1037 / Melling 1973 JSV 29(1) 1). 판은 프레임에 고정된 강체 (판 질량 무관).
 *     짠 금속 메쉬는 같은 식에 구멍 = 메쉬 눈, 두께 = 철사 지름 2배 로 근사한다 (둥근 관 ≠ 철사 사이 틈 — 한계).
 *   slits (나무 살): 평행판 틈 정확해 Z = jωρt / (1 − tanh(s)/s), s = (w/2)·√(jωρ/η)  (Stinson 1991 JASA 89(2) 550 의
 *     slit 극한, 저주파 → 12ηt/w² + jω·(6/5)ρt Poiseuille) + 끝단 질량 2δ, δ = (w/π)·ln(1/sin(πσ/2))
 *     (주기 슬릿 배열 끝단 보정, Allard & Atalla, Propagation of Sound in Porous Media 2판 부록) + Maa 와 같은 저항 끝단
 *     보정 ½√(2ωρη). 전부 ÷σ (열린 비율).
 *   porous (큐브 무늬 폼): Miki 1990 (J. Acoust. Soc. Jpn (E) 11(1) 19) 강체 골격 다공질 층, X = f/σ_f
 *     Zc = ρc·[1 + 0.070·X^{−0.632} − j·0.107·X^{−0.632}],  kc = (ω/c)·[1 + 0.109·X^{−0.618} − j·0.160·X^{−0.618}]
 *     층 행렬 [[cos kd, jZc sin kd], [j sin kd / Zc, cos kd]] (비스듬하면 kcz = √(kc² − kx²), Zcz = Zc·kc/kcz).
 *     큐브 무늬는 평균 두께로 근사 (무늬의 산란·두께 분포는 모름 — 한계). Miki 의 유효 범위 0.01 < f/σ < 1 밖은 외삽.
 *   plate (통나무·유리): Z = jωm + D(1 + jη)·kx⁴/(jω)  (무한 판 굽힘파, kx = k·sinθ, D = Et³/(12(1 − ν²)))
 *     수직 입사면 질량 법칙 TL = 10·log₁₀(1 + (ωm/2ρc)²), 비스듬하면 일치 주파수 f_c = (c²/2π)·√(m/D) 근처에서 투과가 커진다.
 *
 * 2. 수직 입사 얇은 막: T₀ = 1/(1 + Z_s/(2ρc)). 일반 층 (공기 Z₀ 사이): τ = 2/(A + B/Z₀ + Z₀C + D),
 *    막 안쪽 반사 R = (A + B/Z₀ − Z₀C − D)/(A + B/Z₀ + Z₀C + D)  (얇은 막이면 R = Z_s/(Z_s + 2ρc)).
 *
 * 3. 그릴–배플 틈 (깊이 s = standoff): 진동판 = 강체 배플 위 속도원 → 막에서 반사된 파가 배플에 다시 반사되어 왕복
 *    T = τ·e^{jk_z·d}/(1 − R·r̄·e^{−2jk_z·s}),  k_z = k·cosθ, Z₀ = ρc/cosθ  (그릴 없을 때 대비 — 전파 지연은 이미 직접음 경로에)
 *    얇은 막이면 T = 1/(1 + (Z_s/2ρc)(1 − e^{−2jks})) — s → 0 이면 1 (막을 진동판에 붙이면 속도원이 그대로 민다),
 *    최대 손실은 ks = π/2 (f = c/(4s)) 의 1/(1 + Z_s/ρc), 손실 0 은 ks = π (f = c/(2s)) — 빗살.
 *    완화 (근거): 무한 평면 막·평평한 배플이면 각도 스펙트럼 분해로 방향 θ 의 원거리 음압은 그 각도의 평면파 성분만 받는다
 *    → 축상 빗살은 이 이상화에서 정확하다. 실제로 빗살이 얕은 이유 중 모델에 넣은 것:
 *      (a) 방향 의존 cosθ (축 밖·방·스피노라마 평균에서 빗살 위치가 흩어진다)
 *      (b) 반사면이 평평하지 않음: 콘은 깊이 0 ~ 2·음향 중심 깊이 에 고르게 퍼진 면으로 보고, 개구 면적 비율로 가중한
 *          반사 평균 r̄ = 1 − Σ fᵢ·(1 − e^{−jβᵢ/2}·sinc(βᵢ/2)), βᵢ = 2k_z·Δᵢ (Kirchhoff 근사의 면적 평균 정반사)
 *    빠진 것 (한계): 유한한 막 크기·막 처짐, 진동판이 속도원이 아님 (틈 압력의 역작용), 돔의 볼록한 모양.
 *    막힌 판 (plate) 은 틈이 밀폐 공기 스프링이 되는데, 속도원 가정의 왕복식은 역작용이 없어 비물리적 공진 (≈ +26 dB)
 *    을 만든다. 실제 판은 프레임에 고정되어 저역에서 강성 지배라 오히려 더 막힌다 → 막힌 판은 왕복 없이 τ 만 쓴다.
 *    각도: 실제 막은 유한해 스치는 방향의 평면파를 받지 못한다 → cosθ ≥ cos 78° 로 자른다 (확산 입사 질량 법칙의
 *    관례적 한계각, Beranek & Vér).
 *
 * 4. 프레임 가장자리 회절 (프레임 = 배플 위 높이 h = standoff, 폭 w 의 턱, 안쪽 윗모서리 둥글기 r_c)
 *    안쪽 윤곽을 다각형 요소로 나누고 요소마다 Vanderkooy (1991) 식 2차 음원:
 *      p_f = Σ ½·Sⱼ(k)·W(k)·Rnd(k)·(Δθⱼ/2π)·sinc(kΔsⱼ/2)·D(θⱼ)·e^{−jk(rⱼ + lⱼ)} / (Ω·lⱼ)
 *    ½ (β∞): 270° 쐐기의 BTM 꼭짓점 세기 Σcot(ν(π ± θ_S ± θ_R)/2), ν = 2/3 (Svensson, Fred & Vanderkooy 1999 JASA 106(5)
 *      2331) 를 같은 쐐기의 상자 모서리 (음원이 앞면 위, 청취 축상 → Vanderkooy −½) 와 비교하면, 스치듯 들어와 턱을
 *      올라가는 음원·축상 청취 배치는 크기가 같고 부호가 반대다 (상자 모서리는 압력이 빠지고 턱은 벽에 부딪혀 쌓인다).
 *    Sⱼ = 1 − e^{−πNⱼ}: 무한 쐐기 값을 턱 크기로 줄인다. Nⱼ = 2δⱼ/λ = (k/π)·(√(ρⱼ² + h²) − ρⱼ) 는 턱 때문에 음원 → 모서리
 *      경로가 길어지는 정도의 Fresnel 수 (장벽 회절 세기를 정하는 무차원 수, Maekawa 1968 Applied Acoustics 1(3) 157),
 *      ρ = 음원 투영점 → 요소 면 위 거리. N ≪ 1 이면 πN ≈ kh²/(2ρ) — 낮은 턱·먼 턱·긴 파장에서 0 (배플 위 작은 돌기의
 *      산란이 ∝ k 로 시작하는 차수와 같음), N ≳ 1 이면 완전한 쐐기. (1 − e^{−πN} 보간 꼴은 이 모델의 가정)
 *    W = jkw/(1 + jkw): 프레임 폭이 파장보다 좁으면 안쪽 턱 (+) 과 바깥쪽 내림 (−) 이 상쇄 → 폭 0 이면 0.
 *      바깥 모서리 자체 음원은 따로 두지 않는다 (보통 상자 모서리와 겹침 — 한계).
 *    Rnd = 1/(1 + jk·r_c): 둥근 모서리는 반지름이 파장에 비해 커지면 회절이 약해진다 (Bastyr & Capone 2003 JAES 51(4)
 *      의 정성적 결과) 를 1차 저역 통과로 근사.
 *    청취점이 프레임 윗면 앞쪽일 때만 (마지막 10° 는 선형으로 줄여 연속).
 *    극한: h → 0 (N → 0), w → 0 (W → 0) 이면 0, r_c ↑ 면 고역 ↓, 음원에서 멀수록 N ↓.
 */
import type { Air } from '../sim/air'
import { Complex } from '../sim/complex'
import { pistonFactors, pistonPattern, type PistonSource } from './directivity'
import { enclosureOf, faceFrame, type Frame } from './geometry'
import type {
  Connector,
  FaceId,
  Grille,
  GrilleMaterialId,
  GrilleMaterialSpec,
  GrilleShape,
  SpeakerScene,
  Vec3,
} from './types'

// ---------------------------------------------------------------------------
// 재질 표
// ---------------------------------------------------------------------------

export type GrilleModel = 'screen' | 'perforated' | 'slits' | 'porous' | 'plate'

export interface GrilleMaterialInfo {
  readonly name: string
  readonly model: GrilleModel
  /** 기본 두께 [m] (폼은 평균 두께) */
  readonly thickness: number
  /** 기본 열린 비율 (perforated·slits) */
  readonly openArea?: number
  /** 기본 구멍 지름·슬릿 폭 [m] (perforated·slits) */
  readonly holeSize?: number
  /** 흐름 저항률 σ_f [Pa·s/m²] (screen: R_f = σ_f·t, porous: Miki 의 σ) */
  readonly flowResistivity?: number
  /** 재질 밀도 [kg/m³] (screen: 천 면밀도 = ρ·t, plate: 판 면밀도) */
  readonly density?: number
  /** 천 기공률 (기공 안 공기 질량 ρt/φ) */
  readonly porosity?: number
  /** 판 영률 [Pa]·푸아송비·손실 계수 (plate) */
  readonly youngs?: number
  readonly poisson?: number
  readonly loss?: number
}

/**
 * 재질 기본값 (대표값 — 특정 제품 아님).
 *   cloth: 얇은 폴리에스터 니트 0.3 mm. 스피커 특허 문헌은 먼지막·투명 천을 흐름 저항 < 100 Pa·s/m, 지향성 조절용 천을
 *     300–5000 Pa·s/m 로 적는다 (USPTO 스피커 특허 공보 — 번호별 확인은 못 함). DIY 측정 (얇은 폴리 천 → 응답 차 ±0.5 dB
 *     안, diyAudio 포럼) 과 맞는 R_f = 16.5 Pa·s/m (σ_f = 5.5·10⁴) 를 고른다 — 저항만이면 틈 최악 손실 1/(1 + R_f/ρc)
 *     = 0.34 dB. 기공 공기 질량 ρt/φ 가 고역에서 더 커서 (10 kHz 에서 X ≈ 28 Pa·s/m) 틈 빗살과 합친 최악은 grille.test 참고.
 *     면밀도 120 g/m² (ρ 400 kg/m³ × 0.3 mm), 기공률 0.8 (성긴 니트 — 눈이 훤히 보이는 천).
 *   sculptedFoam: 망상 (reticulated) 폴리우레탄 그릴 폼, 평균 15 mm, σ_f ≈ 2000 Pa·s/m² (아주 성긴 10–30 ppi 폼의
 *     자릿수 — 측정 출처를 확인하지 못한 불확실한 값)
 *   perforatedSteel: 1 mm 강판, 구멍 2 mm, 열린 비율 30 % (스피커 그릴 타공판의 흔한 범위 1–3 mm·25–50 %)
 *   metalMesh / goldMesh: 철사 0.3 mm·눈 1 mm 평직 → 두께 0.6 mm, 열린 비율 (1/1.3)² ≈ 0.59. 순금은 음향이 같다
 *     (메쉬는 프레임에 고정된 강체로 보므로 밀도가 들어가지 않는다 — 가격만 다름)
 *   woodSlats: 두께 12 mm 살, 틈 6 mm, 열린 비율 30 %
 *   solidWood: 12 mm 판 (ρ 600, E 10 GPa, ν 0.3, η 0.02), glass: 4 mm 판유리 (ρ 2500, E 70 GPa, ν 0.22, η 0.005,
 *     f_c ≈ 3 kHz — 흔히 인용되는 판유리 f_c ≈ 12.8/t[mm] kHz 와 맞음)
 */
export const GRILLE_MATERIALS: Readonly<Record<GrilleMaterialId, GrilleMaterialInfo>> = {
  cloth: { name: '그릴 천', model: 'screen', thickness: 0.3e-3, flowResistivity: 5.5e4, density: 400, porosity: 0.8 },
  sculptedFoam: { name: '큐브 무늬 폼', model: 'porous', thickness: 0.015, flowResistivity: 2000 },
  perforatedSteel: { name: '타공 강판', model: 'perforated', thickness: 1e-3, openArea: 0.3, holeSize: 2e-3 },
  metalMesh: { name: '금속 메쉬', model: 'perforated', thickness: 0.6e-3, openArea: 0.59, holeSize: 1e-3 },
  goldMesh: { name: '순금 메쉬', model: 'perforated', thickness: 0.6e-3, openArea: 0.59, holeSize: 1e-3 },
  woodSlats: { name: '나무 살', model: 'slits', thickness: 0.012, openArea: 0.3, holeSize: 6e-3 },
  solidWood: { name: '통나무 판', model: 'plate', thickness: 0.012, density: 600, youngs: 1e10, poisson: 0.3, loss: 0.02 },
  glass: { name: '유리판', model: 'plate', thickness: 0.004, density: 2500, youngs: 7e10, poisson: 0.22, loss: 0.005 },
}

export const GRILLE_MATERIAL_IDS = Object.keys(GRILLE_MATERIALS) as GrilleMaterialId[]

/** 선택 치수를 쓰는 재질 (열린 비율·구멍 크기) */
export function usesOpenings(material: GrilleMaterialId): boolean {
  const m = GRILLE_MATERIALS[material].model
  return m === 'perforated' || m === 'slits'
}

/** 재질 + 선택 치수를 채운 계산용 층 */
export interface GrilleLayer {
  readonly material: GrilleMaterialId
  readonly model: GrilleModel
  readonly thickness: number
  readonly openArea: number
  readonly holeSize: number
  readonly info: GrilleMaterialInfo
}

/** GrilleMaterialSpec → 층 (없는 치수는 재질 기본값). 열린 비율·구멍은 perforated·slits 에서만 쓴다 */
export function resolveGrilleMaterial(spec: GrilleMaterialSpec): GrilleLayer {
  const info = GRILLE_MATERIALS[spec.material]
  return {
    material: spec.material,
    model: info.model,
    thickness: spec.thickness ?? info.thickness,
    openArea: spec.openArea ?? info.openArea ?? 1,
    holeSize: spec.holeSize ?? info.holeSize ?? 0,
    info,
  }
}

// ---------------------------------------------------------------------------
// 복소 보조 (e^{jωt})
// ---------------------------------------------------------------------------

const C = (re: number, im = 0) => new Complex(re, im)

function cexp(z: Complex): Complex {
  const m = Math.exp(z.re)
  return C(m * Math.cos(z.im), m * Math.sin(z.im))
}

/** 주 가지 제곱근 (Re ≥ 0) */
export function csqrt(z: Complex): Complex {
  const r = z.abs()
  if (r === 0) return C(0)
  const re = Math.sqrt((r + z.re) / 2)
  const im = Math.sqrt(Math.max(0, (r - z.re) / 2))
  return C(re, z.im < 0 ? -im : im)
}

function ccos(z: Complex): Complex {
  return C(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im))
}

function csin(z: Complex): Complex {
  return C(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im))
}

/** tanh(z) = (sinh 2x + j sin 2y)/(cosh 2x + cos 2y), 큰 |x| 는 ±1 */
function ctanh(z: Complex): Complex {
  if (z.re > 20) return C(1, 0)
  if (z.re < -20) return C(-1, 0)
  const d = Math.cosh(2 * z.re) + Math.cos(2 * z.im)
  return C(Math.sinh(2 * z.re) / d, Math.sin(2 * z.im) / d)
}

/** 공기 점성 η [Pa·s] (Sutherland, 20 °C ≈ 1.81e-5) */
export function airViscosity(air: Air): number {
  const T = air.tempC + 273.15
  return (1.458e-6 * T ** 1.5) / (T + 110.4)
}

// ---------------------------------------------------------------------------
// 막 임피던스
// ---------------------------------------------------------------------------

/** Maa 미세 타공판 비음향 임피던스 [Pa·s/m] (머리 주석 식, interaction = 구멍 간섭 보정 ψ) */
export function maaImpedance(d: number, t: number, sigma: number, w: number, air: Air, interaction = true): Complex {
  const eta = airViscosity(air)
  const rho = air.rho
  const k = (d / 2) * Math.sqrt((w * rho) / eta)
  const psi = interaction ? 1 - 1.47 * Math.sqrt(sigma) + 0.47 * sigma ** 1.5 : 1
  const R = ((32 * eta * t) / (sigma * d * d)) * (Math.sqrt(1 + (k * k) / 32) + (Math.SQRT2 / 32) * k * (d / t))
  const X = ((w * rho * t) / sigma) * (1 + 1 / Math.sqrt(9 + (k * k) / 2) + 0.85 * (d / t) * psi)
  return C(R, X)
}

/** 슬릿 배열 비음향 임피던스 [Pa·s/m] (평행판 정확해 + 끝단 보정, 머리 주석) */
export function slitImpedance(width: number, t: number, sigma: number, w: number, air: Air): Complex {
  const eta = airViscosity(air)
  const rho = air.rho
  // s = (w/2)·√(jωρ/η) = (w/2)·√(ωρ/η)·e^{jπ/4}
  const a = (width / 2) * Math.sqrt((w * rho) / eta)
  const s = C(a * Math.SQRT1_2, a * Math.SQRT1_2)
  let core: Complex
  if (a < 0.05) {
    // 저주파 급수: 1 − tanh(s)/s ≈ s²/3 − 2s⁴/15 → Z ≈ 12ηt/w² + jω(6/5)ρt
    core = C((12 * eta * t) / (width * width), (6 / 5) * w * rho * t)
  } else {
    const one = C(1).sub(ctanh(s).div(s))
    core = C(0, w * rho * t).div(one)
  }
  const delta = (width / Math.PI) * Math.log(1 / Math.sin((Math.PI * sigma) / 2))
  const end = C(0.5 * Math.sqrt(2 * w * rho * eta), w * rho * 2 * delta)
  return core.add(end).scale(1 / sigma)
}

/** 얇은 천 (늘어진 다공 막) Z_s = jωρt/φ + R_f ∥ jωM [Pa·s/m] */
export function screenImpedance(layer: GrilleLayer, w: number, air: Air): Complex {
  const info = layer.info
  const R = (info.flowResistivity ?? 0) * layer.thickness
  const M = (info.density ?? 0) * layer.thickness
  const pore = (air.rho * layer.thickness) / (info.porosity ?? 1)
  const jwM = C(0, w * M)
  const par = M > 0 ? C(R).mul(jwM).div(jwM.add(R)) : C(R)
  return par.add(C(0, w * pore))
}

/** 판 Z = jωm + D(1 + jη)kx⁴/(jω) [Pa·s/m] (kx = k·sinθ) */
export function plateImpedance(layer: GrilleLayer, w: number, sinT: number, air: Air): Complex {
  const info = layer.info
  const t = layer.thickness
  const m = (info.density ?? 0) * t
  const E = info.youngs ?? 0
  const nu = info.poisson ?? 0.3
  const eta = info.loss ?? 0
  const D = (E * t ** 3) / (12 * (1 - nu * nu))
  const kx = (w / air.c) * sinT
  const B = (D * kx ** 4) / w // D·kx⁴/(jω) = −j·D·kx⁴/ω
  return C(eta * B, w * m - B)
}

/** 판의 일치 주파수 f_c = (c²/2π)·√(m/D) [Hz] (plate 가 아니면 NaN) */
export function coincidenceFrequency(layer: GrilleLayer, air: Air): number {
  if (layer.model !== 'plate') return NaN
  const info = layer.info
  const t = layer.thickness
  const D = ((info.youngs ?? 0) * t ** 3) / (12 * (1 - (info.poisson ?? 0.3) ** 2))
  return ((air.c * air.c) / (2 * Math.PI)) * Math.sqrt(((info.density ?? 0) * t) / D)
}

/** 얇은 막 Z_s [Pa·s/m] (porous 는 층이라 없음 → null) */
export function sheetImpedance(layer: GrilleLayer, w: number, air: Air, sinT = 0): Complex | null {
  switch (layer.model) {
    case 'screen':
      return screenImpedance(layer, w, air)
    case 'perforated':
      return maaImpedance(layer.holeSize, layer.thickness, layer.openArea, w, air)
    case 'slits':
      return slitImpedance(layer.holeSize, layer.thickness, layer.openArea, w, air)
    case 'plate':
      return plateImpedance(layer, w, sinT, air)
    case 'porous':
      return null
  }
}

/** Miki 다공질 특성 임피던스 Zc [Pa·s/m] 와 파수 kc [1/m] */
export function mikiPorous(sigmaF: number, f: number, air: Air): { Zc: Complex; kc: Complex } {
  const X = f / sigmaF
  const a = X ** -0.632
  const b = X ** -0.618
  const rc = air.rho * air.c
  const k = (2 * Math.PI * f) / air.c
  return { Zc: C(rc * (1 + 0.07 * a), -rc * 0.107 * a), kc: C(k * (1 + 0.109 * b), -k * 0.16 * b) }
}

/** 2×2 전달 행렬 [A, B, C, D] (압력·법선 입자 속도) */
export type Abcd = readonly [Complex, Complex, Complex, Complex]

/** 층 전달 행렬 (sinT = 입사각 사인) */
export function layerMatrix(layer: GrilleLayer, w: number, air: Air, sinT = 0): Abcd {
  if (layer.model === 'porous') {
    const { Zc, kc } = mikiPorous(layer.info.flowResistivity ?? 1, w / (2 * Math.PI), air)
    const kx = (w / air.c) * sinT
    let kz = csqrt(kc.mul(kc).sub(kx * kx))
    if (kz.im > 0) kz = kz.neg() // 감쇠 쪽 가지 (Im ≤ 0)
    const Zz = Zc.mul(kc).div(kz)
    const x = kz.scale(layer.thickness)
    const cs = ccos(x)
    const sn = csin(x)
    return [cs, Zz.mul(C(0, 1)).mul(sn), sn.mul(C(0, 1)).div(Zz), cs]
  }
  const Z = sheetImpedance(layer, w, air, sinT) as Complex
  return [C(1), Z, C(0), C(1)]
}

/** 층의 투과·안쪽 반사 (양쪽 공기 Z₀ = ρc/cosθ) */
export function layerCoefficients(m: Abcd, Z0: number): { tau: Complex; refl: Complex } {
  const [A, B, Cc, D] = m
  const den = A.add(B.scale(1 / Z0)).add(Cc.scale(Z0)).add(D)
  const num = A.add(B.scale(1 / Z0)).sub(Cc.scale(Z0)).sub(D)
  return { tau: C(2).div(den), refl: num.div(den) }
}

/** 수직 입사 투과 T₀ (틈 없음). 얇은 막이면 1/(1 + Z_s/2ρc) */
export function normalTransmission(layer: GrilleLayer, f: number, air: Air): Complex {
  const w = 2 * Math.PI * f
  return layerCoefficients(layerMatrix(layer, w, air), air.rho * air.c).tau
}

/** 스치는 입사 한계 (cos 78°) */
export const MIN_COS_INCIDENCE = Math.cos((78 * Math.PI) / 180)

/** 배플 쪽 반사면: 개구 면적 비율 fraction 만큼이 깊이 0 ~ spread 에 고르게 퍼진 면 (콘) */
export interface GapReflector {
  readonly fraction: number
  readonly spread: number
}

/** 반사 평균 r̄ (평평한 배플 = 1), kz = k·cosθ */
export function reflectorAverage(reflectors: readonly GapReflector[], kz: number): Complex {
  let re = 1
  let im = 0
  for (const r of reflectors) {
    const b = 2 * kz * r.spread
    const h = b / 2
    const sc = Math.abs(h) < 1e-6 ? 1 : Math.sin(h) / h
    // 1 − e^{−jb/2}·sinc(b/2)
    re -= r.fraction * (1 - Math.cos(h) * sc)
    im -= r.fraction * (Math.sin(h) * sc)
  }
  return C(re, im)
}

/**
 * 그릴 전달 T (그릴 없을 때 대비, 머리 주석 3절): 주파수 f, 방향 cosθ (축과 청취 방향), 틈 깊이 s.
 * 막힌 판 (plate) 은 왕복 없이 τ.
 */
export function grilleTransmission(
  layer: GrilleLayer,
  f: number,
  cosT: number,
  standoff: number,
  air: Air,
  reflectors: readonly GapReflector[] = [],
): Complex {
  const w = 2 * Math.PI * f
  const ct = Math.max(MIN_COS_INCIDENCE, Math.min(1, Math.abs(cosT)))
  const st = Math.sqrt(1 - ct * ct)
  const Z0 = (air.rho * air.c) / ct
  const kz = (w / air.c) * ct
  const { tau, refl } = layerCoefficients(layerMatrix(layer, w, air, st), Z0)
  if (layer.model === 'plate') return tau
  // 두꺼운 층 (폼): 기준 경로에서 층 두께만큼 공기 전파를 빼 준다
  const t = layer.model === 'porous' ? tau.mul(cexp(C(0, kz * layer.thickness))) : tau
  const rt = reflectorAverage(reflectors, kz).mul(cexp(C(0, -2 * kz * standoff)))
  return t.div(C(1).sub(refl.mul(rt)))
}

/** 축상 삽입 손실 [dB] (> 0 = 작아짐), 평평한 배플 */
export function insertionLossDb(layer: GrilleLayer, f: number, standoff: number, air: Air): number {
  return -20 * Math.log10(grilleTransmission(layer, f, 1, standoff, air).abs())
}

// ---------------------------------------------------------------------------
// 2D 다각형 기하 (장착면 uv [m])
// ---------------------------------------------------------------------------

export type Pt = readonly [number, number]

/** 부호 있는 넓이 (반시계 +) */
export function polygonArea(p: readonly Pt[]): number {
  let s = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

/** 점이 다각형 안 (경계는 어느 쪽이든) */
export function pointInPolygon(q: Pt, p: readonly Pt[]): boolean {
  let inside = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]
    const [xj, yj] = p[j]
    if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 점 → 다각형 경계 최단 거리 */
export function distanceToBoundary(q: Pt, p: readonly Pt[]): number {
  let best = Infinity
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const L2 = dx * dx + dy * dy
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0
    best = Math.min(best, Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy))
  }
  return best
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const d1 = o(c, d, a)
  const d2 = o(c, d, b)
  const d3 = o(a, b, c)
  const d4 = o(a, b, d)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

/** 이웃하지 않은 변끼리 교차하면 true (점 3개 미만도 true) */
export function polygonSelfIntersects(p: readonly Pt[]): boolean {
  const n = p.length
  if (n < 3) return true
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue
      if (segmentsCross(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n])) return true
    }
  return false
}

/** 반시계 방향으로 */
export function ccw(p: readonly Pt[]): Pt[] {
  return polygonArea(p) < 0 ? [...p].reverse() : [...p]
}

/** 외곽 모양 → 다각형 (그릴 중심 기준 uv, 반시계). 원호는 segments 개 (타원은 4배) */
export function outlinePolygon(shape: GrilleShape, segments = 8): Pt[] {
  switch (shape.kind) {
    case 'rect': {
      const hw = shape.width / 2
      const hh = shape.height / 2
      const r = Math.max(0, Math.min(shape.cornerRadius, hw, hh))
      if (r < 1e-6) return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]
      const out: Pt[] = []
      const corners: readonly [number, number, number][] = [
        [hw - r, -hh + r, -Math.PI / 2],
        [hw - r, hh - r, 0],
        [-hw + r, hh - r, Math.PI / 2],
        [-hw + r, -hh + r, Math.PI],
      ]
      for (const [cx, cy, a0] of corners)
        for (let i = 0; i <= segments; i++) {
          const a = a0 + (Math.PI / 2) * (i / segments)
          out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
        }
      return dedupe(out)
    }
    case 'ellipse': {
      const n = segments * 8
      return Array.from({ length: n }, (_, i): Pt => {
        const a = (2 * Math.PI * i) / n
        return [(shape.width / 2) * Math.cos(a), (shape.height / 2) * Math.sin(a)]
      })
    }
    case 'polygon':
      return ccw(shape.points)
  }
}

function dedupe(p: readonly Pt[]): Pt[] {
  const out: Pt[] = []
  for (const q of p) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-9) out.push(q)
  }
  const f = out[0]
  const l = out[out.length - 1]
  if (out.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-9) out.pop()
  return out
}

/**
 * 다각형 안쪽으로 d 만큼 깎기 (프레임 안쪽 윤곽). 반시계 다각형 가정.
 *   볼록 꼭짓점: 이웃 변의 안쪽 평행선 교점 (뾰족), 오목 꼭짓점: 반지름 d 원호 (경계까지 거리 = d 인 점들의 모양)
 * 결과가 꼬이거나 뒤집히면 (프레임이 모양에 비해 너무 넓음) null.
 */
export function erodePolygon(poly: readonly Pt[], d: number, arcSegments = 6): Pt[] | null {
  const p = dedupe(ccw(poly))
  if (p.length < 3) return null
  if (d <= 0) return p
  // 변마다 안쪽 평행선: 원래 끝점 a→b, 방향 e, 안쪽 (왼쪽) 법선 nrm
  type Edge = { a: Pt; b: Pt; e: Pt; nrm: Pt }
  let edges: Edge[] = []
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    const e: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]
    edges.push({ a, b, e, nrm: [-e[1], e[0]] })
  }
  const cross = (x: Pt, y: Pt) => x[0] * y[1] - x[1] * y[0]
  const convex = (e1: Edge, e2: Edge) => cross(e1.e, e2.e) >= -1e-9
  /** 볼록 이음: 두 평행선 교점 (거의 평행이면 공통 꼭짓점 + 법선·d) */
  const meet = (e1: Edge, e2: Edge): Pt => {
    const p1: Pt = [e1.a[0] + e1.nrm[0] * d, e1.a[1] + e1.nrm[1] * d]
    const p2: Pt = [e2.a[0] + e2.nrm[0] * d, e2.a[1] + e2.nrm[1] * d]
    const den = cross(e1.e, e2.e)
    if (Math.abs(den) < 1e-12) return [e2.a[0] + e2.nrm[0] * d, e2.a[1] + e2.nrm[1] * d]
    const t = cross([p2[0] - p1[0], p2[1] - p1[1]], e2.e) / den
    return [p1[0] + e1.e[0] * t, p1[1] + e1.e[1] * t]
  }
  // 볼록 이음 사이에서 사라지는 변 (깎은 변의 방향이 뒤집힘) 을 하나씩 지운다 — 둥근 모서리 반지름 < d 면 원호 변이 사라져 뾰족해진다
  for (let guard = 0; guard < 4 * p.length && edges.length >= 3; guard++) {
    const n = edges.length
    let worst = -1
    let worstLen = 0
    for (let i = 0; i < n; i++) {
      const prev = edges[(i - 1 + n) % n]
      const cur = edges[i]
      const next = edges[(i + 1) % n]
      if (!convex(prev, cur) || !convex(cur, next)) continue
      const s = meet(prev, cur)
      const t = meet(cur, next)
      const len = (t[0] - s[0]) * cur.e[0] + (t[1] - s[1]) * cur.e[1]
      if (len < worstLen) {
        worstLen = len
        worst = i
      }
    }
    if (worst < 0) break
    edges = edges.filter((_, i) => i !== worst)
  }
  if (edges.length < 3) return null
  const out: Pt[] = []
  const n = edges.length
  for (let i = 0; i < n; i++) {
    const e1 = edges[(i - 1 + n) % n]
    const e2 = edges[i]
    if (convex(e1, e2)) out.push(meet(e1, e2))
    else {
      // 오목 꼭짓점 (e1 끝 = e2 시작): 반지름 d 원호 (n1 → n2, 시계 방향으로 도는 짧은 쪽)
      const b = e2.a
      const a1 = Math.atan2(e1.nrm[1], e1.nrm[0])
      let a2 = Math.atan2(e2.nrm[1], e2.nrm[0])
      while (a2 > a1) a2 -= 2 * Math.PI
      while (a2 < a1 - 2 * Math.PI) a2 += 2 * Math.PI
      for (let k = 0; k <= arcSegments; k++) {
        const t = a1 + ((a2 - a1) * k) / arcSegments
        out.push([b[0] + d * Math.cos(t), b[1] + d * Math.sin(t)])
      }
    }
  }
  const q = dedupe(out)
  if (q.length < 3 || !(polygonArea(q) > 0) || polygonSelfIntersects(q)) return null
  // 깎은 윤곽의 모든 점은 원래 경계에서 d 이상 떨어져 있어야 한다 (변이 사라질 만큼 좁은 곳 검사)
  if (q.some((x) => distanceToBoundary(x, p) < d * (1 - 1e-6) || !pointInPolygon(x, p))) return null
  return q
}

/** 그릴 외곽 (면 uv, 면 중심 기준) */
export function grilleOutline(g: Grille): Pt[] {
  return outlinePolygon(g.shape).map(([u, v]): Pt => [u + g.center[0], v + g.center[1]])
}

/** 그릴 개구 = 외곽을 frameWidth 만큼 깎은 안쪽 (면 uv). 열린 곳이 없으면 null */
export function grilleOpening(g: Grille): Pt[] | null {
  const outer = grilleOutline(g)
  if (polygonSelfIntersects(outer)) return null
  return erodePolygon(outer, g.frameWidth)
}

// ---------------------------------------------------------------------------
// 방사체 연결 (physics.solveScene 이 부른다)
// ---------------------------------------------------------------------------

/** 프레임 회절 기하 (월드) */
export interface FrameGeometry {
  /** 장착면 (배플) 좌표계 */
  readonly plane: Frame
  /** 프레임 안쪽 윤곽 (면 uv, 면 중심 기준, 반시계) */
  readonly contour: readonly Pt[]
  /** 턱 높이 = standoff [m] */
  readonly height: number
  /** 프레임 폭 [m] */
  readonly width: number
  /** 안쪽 모서리 둥글기 [m] */
  readonly edgeRadius: number
}

/** 방사체 하나에 걸리는 그릴 */
export interface RadiatorGrille {
  readonly grilleId: string
  readonly layer: GrilleLayer
  readonly standoff: number
  readonly reflectors: readonly GapReflector[]
  /** 프레임 회절 (폭 0 또는 깊이 0 이면 null) */
  readonly frame: FrameGeometry | null
}

/** 연결체가 그릴 면에 붙어 바깥으로 방사하는지 */
function onFace(c: Connector, enclosureId: string, face: FaceId): boolean {
  return c.mount.kind === 'face' && c.mount.enclosureId === enclosureId && c.mount.face === face
}

/** 붙어 있는 그릴 (attached) */
export function attachedGrilles(scene: SpeakerScene): readonly Grille[] {
  return (scene.grilles ?? []).filter((g) => g.attached)
}

/**
 * 연결체의 side 면 방사체에 걸리는 그릴 (없으면 undefined).
 * 조건: 상자 바깥면 장착, 바깥으로 나가는 면이 A면, 같은 면의 붙은 그릴, 장착 uv 가 개구 안. 여러 개면 첫 그릴.
 */
export function radiatorGrille(scene: SpeakerScene, c: Connector, side: 'A' | 'B'): RadiatorGrille | undefined {
  if (c.mount.kind !== 'face' || side !== 'A') return undefined
  const face = c.mount.face
  for (const g of attachedGrilles(scene)) {
    if (g.enclosureId !== c.mount.enclosureId || g.face !== face) continue
    const opening = grilleOpening(g)
    if (!opening || !pointInPolygon(c.mount.uv, opening)) continue
    const area = polygonArea(opening)
    // 배플 쪽 반사면: 같은 개구 안의 콘 드라이버 (앞면이 바깥) — 깊이 0 ~ 2·음향 중심 깊이
    const reflectors: GapReflector[] = []
    let used = 0
    for (const o of scene.connectors) {
      if (o.kind !== 'driver' || !onFace(o, g.enclosureId, face) || o.reversed) continue
      if (!pointInPolygon(o.mount.uv, opening)) continue
      const m = scene.driverModels.find((x) => x.id === o.modelId)
      if (!m || m.geometry.diaphragm !== 'cone' || !(m.geometry.acousticCenterDepth > 0)) continue
      const fr = Math.min(m.ts.Sd / area, 1 - used)
      if (!(fr > 0)) continue
      used += fr
      reflectors.push({ fraction: fr, spread: 2 * m.geometry.acousticCenterDepth })
    }
    const plane = faceFrame(enclosureOf(scene, g.enclosureId), face)
    const frame =
      g.frameWidth > 0 && g.standoff > 0
        ? { plane, contour: opening, height: g.standoff, width: g.frameWidth, edgeRadius: g.frameEdgeRadius }
        : null
    return { grilleId: g.id, layer: resolveGrilleMaterial(g.material), standoff: g.standoff, reflectors, frame }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 프레임 가장자리 회절 (머리 주석 4절)
// ---------------------------------------------------------------------------

export interface FrameEdgeOptions {
  /** 요소 최대 길이 [m] (기본 0.01) */
  readonly segmentLength?: number
}

export interface FramePaths {
  /** 요소 수 */
  readonly count: number
  /**
   * 프레임 회절음 g_f(k) = p_f/(jωρU) [1/m], 위상은 e^{+jk·dRef} 를 곱한 값. omega = 직접음의 입체각 (2π 또는 4π).
   */
  transfer(k: number, dRef: number, omega: number): { re: number; im: number }
}

/** 수신 쪽 페이드 (프레임 윗면 앞쪽 마지막 10°) */
const FADE = Math.sin((10 * Math.PI) / 180)

/** 프레임 공통 세기 ½·W·Rnd (복소): W = jkw/(1 + jkw), Rnd = 1/(1 + jk·r_c) */
export function frameEdgeStrength(k: number, width: number, edgeRadius: number): { re: number; im: number } {
  // jx/(1 + jx) = (x² + jx)/(1 + x²)
  const xw = k * width
  const dw = 1 + xw * xw
  const wr = (xw * xw) / dw
  const wi = xw / dw
  // 1/(1 + jx) = (1 − jx)/(1 + x²)
  const x = k * edgeRadius
  const d = 1 + x * x
  const rr = 1 / d
  const ri = -x / d
  return { re: 0.5 * (wr * rr - wi * ri), im: 0.5 * (wr * ri + wi * rr) }
}

/** 턱 크기 인자 S = 1 − e^{−πN}, πN = k·(√(ρ² + h²) − ρ) (머리 주석 4절) */
export function stepFactor(k: number, rho: number, height: number): number {
  return 1 - Math.exp(-k * (Math.hypot(rho, height) - rho))
}

/** 프레임 회절 경로 (주파수 무관 기하). piston 이 있으면 요소 입사에 피스톤 지향성 */
export function frameEdgePaths(
  frame: FrameGeometry,
  source: Vec3,
  listener: Vec3,
  piston?: PistonSource,
  options: FrameEdgeOptions = {},
): FramePaths {
  const seg = options.segmentLength ?? 0.01
  if (!(seg > 0)) throw new Error(`segmentLength 는 양수: ${seg}`)
  const { center, normal, u, v } = frame.plane
  const h = frame.height
  const rel: Vec3 = [source[0] - center[0], source[1] - center[1], source[2] - center[2]]
  const su = rel[0] * u[0] + rel[1] * u[1] + rel[2] * u[2]
  const sv = rel[0] * v[0] + rel[1] * v[1] + rel[2] * v[2]
  const at = (pu: number, pv: number): Vec3 => [
    center[0] + u[0] * pu + v[0] * pv + normal[0] * h,
    center[1] + u[1] * pu + v[1] * pv + normal[1] * h,
    center[2] + u[2] * pu + v[2] * pv + normal[2] * h,
  ]
  const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const pathAt = (pu: number, pv: number) => {
    const p = at(pu, pv)
    return dist(source, p) + dist(p, listener)
  }
  const W: number[] = []
  const P: number[] = []
  const L: number[] = []
  const S: number[] = []
  const F: number[] = []
  /** 턱 경로 증가 δ = √(ρ² + h²) − ρ */
  const Dl: number[] = []
  const c = frame.contour
  for (let e = 0; e < c.length; e++) {
    const [u0, v0] = c[e]
    const [u1, v1] = c[(e + 1) % c.length]
    const n = Math.max(1, Math.ceil(Math.hypot(u1 - u0, v1 - v0) / seg))
    for (let s = 0; s < n; s++) {
      const ua = u0 + ((u1 - u0) * s) / n
      const va = v0 + ((v1 - v0) * s) / n
      const ub = u0 + ((u1 - u0) * (s + 1)) / n
      const vb = v0 + ((v1 - v0) * (s + 1)) / n
      let dth = Math.atan2(vb - sv, ub - su) - Math.atan2(va - sv, ua - su)
      while (dth > Math.PI) dth -= 2 * Math.PI
      while (dth <= -Math.PI) dth += 2 * Math.PI
      const um = (ua + ub) / 2
      const vm = (va + vb) / 2
      const pm = at(um, vm)
      const toL: Vec3 = [listener[0] - pm[0], listener[1] - pm[1], listener[2] - pm[2]]
      const l = Math.hypot(toL[0], toL[1], toL[2])
      const cosR = l > 0 ? (toL[0] * normal[0] + toL[1] * normal[1] + toL[2] * normal[2]) / l : 0
      const fade = Math.max(0, Math.min(1, cosR / FADE))
      if (fade === 0) continue
      const rho = Math.hypot(um - su, vm - sv)
      W.push(fade * (Math.abs(dth) / (2 * Math.PI)))
      Dl.push(Math.hypot(rho, h) - rho)
      P.push(dist(source, pm) + l)
      L.push(l)
      S.push(pathAt(ub, vb) - pathAt(ua, va))
      if (piston) F.push(...pistonFactors(piston, [pm[0] - source[0], pm[1] - source[1], pm[2] - source[2]]))
    }
  }
  const Wa = Float64Array.from(W)
  const Pa = Float64Array.from(P)
  const La = Float64Array.from(L)
  const Sa = Float64Array.from(S)
  const Fa = Float64Array.from(F)
  const Da = Float64Array.from(Dl)
  const kind = piston?.aperture.kind ?? 'circle'
  return {
    count: Wa.length,
    transfer(k, dRef, omega) {
      let re = 0
      let im = 0
      for (let j = 0; j < Wa.length; j++) {
        const x = 0.5 * k * Sa[j]
        const sinc = Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x
        const D = piston ? pistonPattern(kind, Fa[2 * j], Fa[2 * j + 1], k) : 1
        const step = 1 - Math.exp(-k * Da[j])
        const a = (Wa[j] * step * sinc * D) / (omega * La[j])
        const ph = -k * (Pa[j] - dRef)
        re += a * Math.cos(ph)
        im += a * Math.sin(ph)
      }
      const b = frameEdgeStrength(k, frame.width, frame.edgeRadius)
      return { re: b.re * re - b.im * im, im: b.re * im + b.im * re }
    },
  }
}
