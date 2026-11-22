/**
 * 유닛 설계 부품 재질 표 (대표값, 20 °C). 값의 성격은 각 항목 주석 — 특정 제품이 아니라 "흔한 등급의 중간" 이다.
 *
 * 공통 출처 성격
 *   - 선재: IEC 60028 (구리 비저항), IEC 60317 (에나멜 선 피복 두께 등급), 알루미늄 1350 전선 (61 % IACS),
 *     CCAW 15 % (구리 부피 15 %, 업계 표준 등급)
 *   - 자석: 제조사 등급표 (페라이트 Y30BH / C8, 네오디뮴 N38SH, 주조 알니코 5) 의 중간값
 *   - 철: 저탄소강 SAE 1008–1010 B–H 곡선 (1.5–1.6 T 위에서 투자율이 급히 떨어지고 2.0–2.1 T 에서 사실상 포화)
 *   - 고분자·접착제·서라운드: 재료 핸드북 범위 + 스피커 부품 문헌 (Borwick 편 "Loudspeaker and Headphone Handbook" 3판
 *     2장 "Transducer drive mechanisms", Colloms "High Performance Loudspeakers" 6판 부품 장) 에 흔한 자릿수
 */
import type { CoilFormerId, CoilWireId, MagnetMaterialId, SurroundMaterialId, SurroundProfileId } from '../scene/types'
import { ALUMINUM_MELT_C, COPPER_MELT_C } from '../sim/nonlinear/failure'

export const MU0 = 4e-7 * Math.PI

/**
 * 코일 선재: 밀도 [kg/m³], 비저항 [Ω·m] (20 °C), 비열 [J/(kg·K)], 녹는점 [°C] (코일 사망 온도의 절대 상한 —
 * sim/nonlinear/failure.ts, CCAW 는 알루미늄 심이 먼저 녹음)
 */
export interface WireMaterial {
  readonly name: string
  readonly rho: number
  readonly resistivity: number
  readonly heat: number
  readonly meltC: number
}

export const WIRE: Readonly<Record<CoilWireId, WireMaterial>> = {
  // 풀림 구리 IEC 60028: 1.7241e-8 Ω·m (100 % IACS)
  copper: { name: '구리', rho: 8960, resistivity: 1.724e-8, heat: 385, meltC: COPPER_MELT_C },
  // CCAW 15 % (부피): 전도율 = 0.15·σ_Cu + 0.85·σ_Al (병렬) → 2.57e-8, 밀도 0.15·8960 + 0.85·2700 = 3640, 비열은 질량 가중
  ccaw: { name: '구리 입힌 알루미늄 (CCAW)', rho: 3640, resistivity: 2.57e-8, heat: 708, meltC: ALUMINUM_MELT_C },
  // 알루미늄 1350 (61 % IACS) 2.82e-8
  aluminum: { name: '알루미늄', rho: 2700, resistivity: 2.82e-8, heat: 897, meltC: ALUMINUM_MELT_C },
}

/**
 * 절연 포함 선 바깥 지름 [m] = 1.06·d + 15 µm.
 * IEC 60317 등급 1 에나멜 (0.1 mm 선 +12 µm, 0.2 mm 선 +17 µm) 에 보이스 코일용 자기 융착층 (수 µm) 을 더한 근사.
 */
export function insulatedDiameter(d: number): number {
  return 1.06 * d + 15e-6
}

/** 에나멜·융착층·함침 접착제 밀도 [kg/m³], 비열 [J/(kg·K)] (폴리우레탄·폴리아미드이미드·에폭시 계열) */
export const COIL_POLYMER = { rho: 1300, heat: 1500 } as const
/** 정렬 권선 (orthocyclic) 빈틈 중 접착제가 채우는 비율 (함침 코일: 절반쯤) */
export const COIL_ADHESIVE_FILL = 0.5

/**
 * 보빈 재질. 두께는 1" 코일 기준 (코일 지름에 따라 0.6–2 배로 비례), 열 등급 허용 상승 [K] 은 보빈 + 같이 쓰는 접착제의
 * 흔한 한계 (종이 + 일반 접착제 ≈ 140–150 °C, 캡톤·유리섬유·알루미늄 + 고온 에폭시 ≈ 180–200 °C) 에서 주위 20 °C 와
 * 여유를 뺀 값. 전도율 [S/m] 은 맴돌이 댐핑용 (알루미늄만 의미 있음, 슬릿 없는 보빈 가정).
 * 사망 온도 failC [°C] = 보빈 + 접착 이음이 몇 초 안에 무너지는 단기 한계 (재료 핸드북 범위의 아래쪽):
 *   종이: 크라프트지 자연 발화 218–246 °C (흔히 "화씨 451 도" ≈ 233 °C) 에 일반 접착제 → 230
 *   캡톤·알루미늄: 폴리이미드 필름은 400 °C 를 견디지만 고온 에폭시 이음의 단기 한계 250–300 °C → 300
 *   유리섬유: 에폭시 적층판 분해 온도 Td (5 % 무게 감소) 300–340 °C, 이음 포함 → 280
 */
export interface FormerMaterial {
  readonly name: string
  readonly rho: number
  /** 1" (25.4 mm) 코일 기준 두께 [m] */
  readonly thickness: number
  readonly heat: number
  /** 열전도율 [W/(m·K)] */
  readonly conductivity: number
  /** 전기 전도율 [S/m] (0 = 절연체) */
  readonly sigma: number
  /** 정격 입력에서 허용하는 코일 온도 상승 [K] */
  readonly allowedRise: number
  /** 코일 사망 온도 [°C] (단기 한계) */
  readonly failC: number
}

export const FORMER: Readonly<Record<CoilFormerId, FormerMaterial>> = {
  paper: { name: '종이 (크라프트)', rho: 800, thickness: 0.15e-3, heat: 1340, conductivity: 0.05, sigma: 0, allowedRise: 120, failC: 230 },
  kapton: { name: '캡톤 (폴리이미드)', rho: 1420, thickness: 0.075e-3, heat: 1090, conductivity: 0.12, sigma: 0, allowedRise: 150, failC: 300 },
  glassFiber: { name: '유리섬유 (에폭시 적층)', rho: 1850, thickness: 0.1e-3, heat: 800, conductivity: 0.3, sigma: 0, allowedRise: 160, failC: 280 },
  // 알루미늄 1100/3003 계열 박 (전도율 3.4–3.7e7 S/m)
  aluminum: { name: '알루미늄', rho: 2700, thickness: 0.1e-3, heat: 897, conductivity: 200, sigma: 3.5e7, allowedRise: 160, failC: 300 },
}

/** 설계 코일의 사망 온도 [°C]: 보빈·접착 단기 한계와 선재 녹는점 중 낮은 것 */
export function designCoilFailC(coil: { readonly former: CoilFormerId; readonly wire: CoilWireId }): number {
  return Math.min(FORMER[coil.former].failC, WIRE[coil.wire].meltC)
}

/**
 * 영구 자석. 둘째 사분면 감자 곡선 B(H) = Br·(1 − h)/(1 − a·h), h = H/Hc (H = 감자 자계 크기).
 *   a = 0 → 직선 (페라이트·네오디뮴: 회복 투자율 μr = Br/(μ0·Hc))
 *   알니코는 굽은 곡선: a = 0.952 로 (BH)max/(Br·Hc) = 0.674 (Alnico 5: 43 kJ/m³ / (1.25 T × 51 kA/m)) 를 맞춤.
 * 비열 [J/(kg·K)]: 페라이트 ≈ 800, NdFeB ≈ 440, 알니코 ≈ 460.
 */
export interface MagnetMaterial {
  readonly name: string
  readonly Br: number
  readonly Hc: number
  readonly a: number
  readonly rho: number
  readonly heat: number
  /** (BH)max 표시값 [J/m³] (정보용 — 곡선에서 나오는 값과 같은 자릿수) */
  readonly bhMax: number
}

export const MAGNET: Readonly<Record<MagnetMaterialId, MagnetMaterial>> = {
  // Y30BH / C8: Br 0.38–0.40 T, Hcb 223–275 kA/m, (BH)max 27–30 kJ/m³, 밀도 4.8–5.0
  ferrite: { name: '페라이트 (Y30BH 급)', Br: 0.39, Hc: 275e3, a: 0, rho: 4900, heat: 800, bhMax: 26.8e3 },
  // N38SH: Br 1.22–1.25 T, Hcb ≥ 900 kA/m, (BH)max 287–310 kJ/m³ (SH = 150 °C 등급, 스피커에 흔함)
  neodymium: { name: '네오디뮴 (N38SH 급)', Br: 1.24, Hc: 940e3, a: 0, rho: 7500, heat: 440, bhMax: 291e3 },
  // 주조 Alnico 5: Br 1.25 T, Hc 51 kA/m, (BH)max 43 kJ/m³
  alnico: { name: '알니코 5 (주조)', Br: 1.25, Hc: 51e3, a: 0.952, rho: 7300, heat: 460, bhMax: 43e3 },
}

/** 저탄소강 (극·판·컵) */
export const STEEL = {
  rho: 7870,
  heat: 450,
  /** 투자율이 떨어지기 시작하는 무릎 [T] */
  knee: 1.6,
  /** 사실상 포화 [T] */
  saturation: 2.1,
  /** 뒤판·컵 벽 두께를 정하는 설계 자속 밀도 [T] (포화 전 여유) */
  design: 1.5,
} as const

/**
 * 서라운드 재질 (서라운드 마디 공진·질량·손실). E 는 1 kHz 근처 동적 저장 탄성률 [Pa], η 손실계수.
 *   rubber: NBR/SBR 고무 (경도 50–60) E 3–10 MPa, η 0.15–0.4 (부틸은 더 큼)
 *   foam: 성형 폴리에테르 우레탄 폼 (압축 성형 뒤 겉보기 밀도 50–100) E 0.2–1 MPa, η 0.2–0.4
 *   cloth: 함침 면·폴리에스터 천 (댐핑 코팅) E 0.1–0.5 GPa, η 0.05–0.15 (PA 우퍼)
 *   integral: 진동판과 한 몸 → 진동판 재질 표 (sim/materials) 를 쓴다 (여기 값 없음)
 */
export interface SurroundMaterial {
  readonly name: string
  readonly rho: number
  readonly E: number
  readonly eta: number
}

export const SURROUND: Readonly<Record<Exclude<SurroundMaterialId, 'integral'>, SurroundMaterial>> = {
  rubber: { name: '고무', rho: 1150, E: 6e6, eta: 0.25 },
  foam: { name: '폼', rho: 70, E: 0.5e6, eta: 0.3 },
  cloth: { name: '함침 천', rho: 1100, E: 0.2e9, eta: 0.1 },
}

/**
 * 서라운드 단면 모양 (서라운드 마디·Kms(x) 비대칭).
 *   rolls: 롤 개수 (펼친 길이는 반원 롤이면 π·w/2 로 같고, 한 롤 폭이 w/rolls 라 굽힘 공진이 rolls² 배)
 *   arch: 굽은 띠의 숨쉬기 모드가 곧은 띠 (양끝 고정 보) 보다 높아지는 배수 (곡률이 굽힘을 막 변형과 묶음).
 *     반원 롤 고무 6.5" (폭 12 mm, 두께 1 mm) 가 0.7–1 kHz 에 오도록 정한 대표값 — 고무 반원 엣지 우퍼의 서라운드 딥이
 *     흔히 0.5–2 kHz 라는 측정 경험 (Klippel 진동판 스캐너 응용 노트, Frankort 1978 "Vibration patterns and radiation
 *     behavior of loudspeaker cones" JAES 26) 의 자릿수.
 *   even: Kms(x) 짝수 (대칭) 경화의 서라운드 몫 배수 — 납작 띠는 막 인장으로 훨씬 빨리 단단해짐, 여러 롤은 펴질 여유가 커 완만
 *   odd: Kms(x) 홀수 (비대칭) 몫 부호·크기. 앞으로 볼록한 반원 롤은 진동판이 뒤로 갈 때 롤 꼭대기가 바깥 (큰 반지름) 으로
 *     굴러 원주 방향 인장이 생겨 더 단단, 앞으로 갈 때는 안쪽으로 굴러 원주 압축 (벽이 접힘) 으로 부드러움 → Kms(−x) > Kms(+x)
 *     (홀수 계수 음수). 안쪽 롤은 거울상 (양수), 여러 롤은 위·아래 롤이 서로 상쇄 (남는 몫 1/3), 납작 띠는 대칭.
 */
export interface SurroundProfile {
  readonly rolls: number
  readonly developed: number
  readonly arch: number
  readonly even: number
  readonly odd: number
  /** 굴림 높이 / 폭 (그림, 앞 +) */
  readonly rollHeight: number
}

export const SURROUND_PROFILE: Readonly<Record<SurroundProfileId, SurroundProfile>> = {
  halfRoll: { rolls: 1, developed: Math.PI / 2, arch: 4.2, even: 1, odd: -1, rollHeight: 0.5 },
  invertedRoll: { rolls: 1, developed: Math.PI / 2, arch: 4.2, even: 1, odd: 1, rollHeight: -0.5 },
  multiRoll: { rolls: 3, developed: Math.PI / 2, arch: 4.2, even: 0.6, odd: -1 / 3, rollHeight: 1 / 6 },
  flat: { rolls: 1, developed: 1, arch: 1, even: 2.5, odd: 0, rollHeight: 0 },
}

/** 양끝 고정 보 첫 굽힘 모드 (β₁L)² = 4.730² (Blevins, "Formulas for Natural Frequency and Mode Shape" 표 8-1) */
export const CLAMPED_BEAM_LAMBDA2 = 22.373

/**
 * 스파이더 (콘 유닛): 함침 면·코넥스 주름 천. 면밀도 [kg/m²] (주름 포함 0.25–0.45), 손실계수 (페놀 수지 함침 0.15–0.25).
 * 바깥 반지름 = 코일 + 0.75·(진동판 − 코일) (6.5" 우퍼 스파이더 지름 ≈ 90–100 mm).
 */
export const SPIDER = { areal: 0.33, eta: 0.2, reach: 0.75 } as const

/**
 * 서스펜션 강성 중 서라운드 몫: 콘은 sim/materials SURROUND_SUSPENSION_SHARE 와 같은 0.3 (스파이더가 복원력 대부분),
 * 돔은 서라운드가 전부 (스파이더 없음).
 */
export const SURROUND_STIFFNESS_SHARE = { cone: 0.3, dome: 1 } as const

/**
 * Kms(x) 기본 경화 (s = x / Xmech): K/K₀ = 1 + 0.6·s² + 2.4·s⁴ → 행정 끝에서 4 배 (Klippel 측정에서 흔한 "끝에서 몇 배" 자릿수),
 * 반 행정에서 1.3 배. 홀수 (비대칭) 몫 0.1·s + 0.4·s³ 에 모양 odd 배수 × 서라운드 몫을 곱한다.
 */
export const KMS_CURVE = { k1: 0.1, k2: 0.6, k3: 0.4, k4: 2.4 } as const

/**
 * 자성유체: 점도 [Pa·s] (트위터용 0.1–2 Pa·s 범위의 중간 아래 — 자기장 안에서는 점도가 조금 더 커짐), 열전도율 [W/(m·K)]
 * (탄화수소·에스테르 기반 0.15–0.2), 밀도 [kg/m³] (1.1–1.4 g/cm³). 자성유체는 자기장이 틈에 붙잡아 두므로 진동 질량에 넣지 않는다.
 * 이 점도로 1" 돔 트위터 (틈 높이 2.5 mm, 여유 0.2 mm) 의 Qms 가 1.3–2 (자성유체 트위터에 흔한 1–3) 가 된다.
 */
export const FERROFLUID = { viscosity: 0.4, conductivity: 0.15, rho: 1200 } as const

/** 공기 (코일 온도 ≈ 100 °C 근처) 열전도율 [W/(m·K)] */
export const AIR_CONDUCTIVITY = 0.031

/**
 * 열전달 계수 [W/(m²·K)].
 *   coilConvection: 틈 밖으로 나온 코일 면 — 진동으로 생기는 강제 대류 + 복사 (Button 1992 "Heat dissipation and power
 *     compression in loudspeakers" JAES 40: 큰 신호에서 대류가 정지 공기보다 몇 배). 정격 입력 근처 대표값.
 *   motor: 모터·프레임 바깥 면 — 자연 대류 5–8 + 검게 칠한 강철 복사 5–6.
 */
export const HEAT_TRANSFER = { coilConvection: 100, motor: 12 } as const

/**
 * 접착제 선밀도 [kg/m] (이음 둘레 1 m 당): 콘 이음 (목·더스트 캡·서라운드 안쪽·스파이더) 은 굵은 비드, 돔은 얇은 선.
 * 6.5" 우퍼 접착제 ≈ 0.5–1 g, 1" 돔 ≈ 10–30 mg 의 자릿수.
 */
export const GLUE = { cone: 2e-3, dome: 0.15e-3 } as const

/** 프레임: 콘 = 찍어 낸 강판 바스켓 (덮는 비율 0.7), 돔 = 수지 페이스플레이트 (ABS 계열) */
export const FRAME = {
  cone: { rho: 7870, heat: 450, coverage: 0.7 },
  dome: { rho: 1200, heat: 1400, coverage: 1, thickness: 3e-3 },
} as const
