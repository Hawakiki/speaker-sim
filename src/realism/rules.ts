import type { DiaphragmMaterialId } from '../sim/materials'
import type { Severity } from './types'

/*
 * 현실성 규칙 표 (데이터). 평가 함수(evaluate.ts)는 여기 숫자만 읽는다.
 *
 * 범위 표기: common = 흔한 범위 (밖이면 minor), plausible = 만들 수는 있는 범위 (밖이면 major).
 * 'impossible' 은 물리적 모순일 때만 쓴다 (공기 부하 > Mms, 처짐 ≥ Xmax, 지름 대비 불가능한 편심 등).
 * 극단값이라도 만들 수 있으면 major 까지만.
 *
 * 출처 성격: 공개 데이터시트 T/S 값들의 대략적 분포 (가정용·PA·카오디오 드라이버, 제조사 PR),
 * 교과서 식 (Small 1972/1973, Beranek), 그리고 업계 경험칙. 정확한 통계가 아니라 "자릿수가 맞는지" 를 보는 표.
 */

/** 진동판 유효 지름 d = 2√(Sd/π) 로 나눈 크기 등급 */
export type SizeClass = 'tweeter' | 'midrange' | 'woofer' | 'subwoofer'

/**
 * 크기 등급 경계 [m] (유효 지름).
 *   < 4 cm: 돔 트위터 (Sd ≲ 12 cm²)
 *   < 10 cm: 미드레인지·소형 풀레인지 (3~4")
 *   < 22 cm: 5~10" 우퍼 (6.5" ≈ 13 cm, 8" ≈ 17 cm, 10" ≈ 20.5 cm)
 *   그 이상: 12" 이상 서브우퍼
 */
export const SIZE_CLASS_LIMITS: readonly (readonly [SizeClass, number])[] = [
  ['tweeter', 0.04],
  ['midrange', 0.1],
  ['woofer', 0.22],
  ['subwoofer', Infinity],
]

export const SIZE_CLASS_LABEL: Readonly<Record<SizeClass, string>> = {
  tweeter: '트위터',
  midrange: '미드레인지',
  woofer: '우퍼',
  subwoofer: '서브우퍼',
}

export interface Range {
  /** 흔한 범위 [lo, hi] — 밖이면 minor */
  readonly common: readonly [number, number]
  /** 만들 수 있는 범위 [lo, hi] — 밖이면 major */
  readonly plausible: readonly [number, number]
}

type BySize = Readonly<Record<SizeClass, Range>>

/** 심각도별 감점. info 0 */
export const PENALTY: Readonly<Record<Severity, number>> = { info: 0, minor: 5, major: 15, impossible: 40 }

/**
 * 등급 경계 (점수 ≥ 값).
 *   85: minor 3개까지 (흔치 않은 값이 두세 개 있는 실제 제품도 많다)
 *   60: major 1개 + minor 몇 개
 *   30: major 3개 이상이 쌓이면 비현실적
 * 그리고 최악 심각도가 등급 상한을 정한다: major 하나라도 있으면 '비현실적' 이하, impossible 이면 '불가능'.
 * (가짜 부품 하나가 설계 전체를 가짜로 만든다 — 점수는 작은 문제의 누적을 보여 줌)
 */
export const GRADE_LIMITS = { realistic: 85, doubtful: 60, unrealistic: 30 } as const

export const RULES = {
  /**
   * 드라이버 진동계 면밀도 Mms/Sd [kg/m²] (Mms 는 T/S 식 Mms = 1/(ωs²·Cms), Cms = Vas/(ρc²Sd²), 공기 부하 포함).
   * 예: 25 mm 돔 0.3 g/4.9 cm² ≈ 0.6, 6.5" 페이퍼 콘 15~25 g/132 cm² ≈ 1.1~1.9, 12" 카 서브 400 g/480 cm² ≈ 8.
   * 원안 0.2~10 (흔함 0.5~4) 을 크기별로 나눔: 큰 콘은 강성 때문에 두껍고 무겁다.
   */
  driverMass: {
    tweeter: { common: [0.15, 1.5], plausible: [0.08, 4] },
    midrange: { common: [0.4, 3], plausible: [0.15, 8] },
    woofer: { common: [0.7, 6], plausible: [0.25, 15] },
    subwoofer: { common: [1.5, 10], plausible: [0.5, 20] },
  } satisfies BySize,

  /**
   * Fs [Hz]. 원안 (우퍼 15~100, 트위터 400~2000) 을 4등급으로.
   * 트위터 하한을 300 으로 내림: 넓은 롤 서라운드 돔 (Fs 500~700) 과 큰 돔·링 라디에이터 (Fs 300~500) 가 있다.
   */
  driverFs: {
    tweeter: { common: [450, 2000], plausible: [250, 4000] },
    midrange: { common: [45, 250], plausible: [25, 600] },
    woofer: { common: [20, 75], plausible: [12, 150] },
    subwoofer: { common: [14, 45], plausible: [7, 80] },
  } satisfies BySize,

  /**
   * Qms. 원안 1~20 (흔함 2~10). 페로플루이드 돔 트위터는 0.5~3 이 정상이라 따로 둠.
   * 초저손실 서스펜션 (Qms 15~25) 은 일부 하이엔드·PA 우퍼에 있음.
   */
  driverQms: {
    tweeter: { common: [0.5, 6], plausible: [0.3, 15] },
    midrange: { common: [1.5, 12], plausible: [0.7, 25] },
    woofer: { common: [2, 15], plausible: [0.8, 30] },
    subwoofer: { common: [2, 15], plausible: [0.8, 30] },
  } satisfies BySize,

  /**
   * Qes. 원안 0.15~3. 0.15 미만은 Bl²/Re 가 극단적이어야 함 (Qes = ωs·Mms·Re/Bl²).
   * 흔함은 0.2~1.2: 혼 로딩 PA 우퍼 0.15~0.25, 작은 풀레인지 0.5~1.
   */
  driverQes: { common: [0.2, 1.2], plausible: [0.1, 4] } satisfies Range,

  /**
   * 기준 효율 η₀ [%] = 4π²·Fs³·Vas/(c³·Qes) (Small 1972). 콘 직접방사.
   * 가정용 0.1~1 %, PA 15" 2~5 %. 5 % 를 넘는 직접방사 콘은 아주 드묾 (원안 "> 5 % 의심").
   * 하한은 미니 스피커 (0.01 %) 까지 있어 minor 만.
   */
  driverEfficiency: { common: [0.03, 3], plausible: [0.005, 7] } satisfies Range,

  /**
   * 편심 비율 Xmax/d (한쪽 peak / 유효 지름). 6.5" 5 mm/13 cm ≈ 0.04, 롱스트로크 12" 카 서브 25~30 mm/25 cm ≈ 0.12.
   * minor > 0.08, major > 0.13 (원안 0.12 부근), impossible > 0.25:
   * 한쪽 편심이 지름의 1/4 이면 앞뒤 전체 행정이 반지름과 같음 — 서라운드·스파이더 폭이 진동판보다 커야 해 성립 안 함.
   */
  driverXmax: { minor: 0.08, major: 0.13, impossible: 0.25 },
  /** PR 은 코일·자석 간극 제약이 없어 더 길게 움직임 (프리셋 ≈ 0.08~0.09) → 기준을 한 칸씩 올림 */
  prXmax: { minor: 0.11, major: 0.17, impossible: 0.3 },

  /**
   * 코일 시정수 τ = Le/Re [s]. 트위터 ~10 µs, 6.5" 50~150 µs, 12~15" 서브 0.5~2 ms.
   * 3 µs 미만 (큰 콘에 거의 0 인 Le) 또는 2 ms 초과는 minor, 6 ms 초과는 major.
   * Re [Ω]: 1 Ω (카오디오 듀얼 코일 병렬) ~ 16 Ω 가 흔하고, 0.5 Ω 미만·100 Ω 초과는 스피커용으로 없음.
   */
  driverCoil: {
    tau: { common: [3e-6, 2e-3], plausible: [0, 6e-3] },
    Re: { common: [1.5, 16], plausible: [0.5, 100] },
  } satisfies Record<string, Range>,

  /**
   * 유효 지름 / 프레임 지름. 콘 우퍼 0.7~0.85. 진동판이 프레임보다 크면 불가능.
   * 0.92 초과는 서라운드·바스켓 자리가 거의 없어 major. 하한은 트위터 페이스플레이트 때문에 검사 안 함.
   */
  frameFit: { major: 0.92, impossible: 1 },

  /**
   * 리본·AMT (RealismDriver.diaphragm = 'ribbon') — 크기 등급 표 대신 이 범위 (Xmax·코일·효율·프레임은 공통 규칙).
   *   mass Mms/Sd [kg/m²]: 리본 알루미늄 박 5~20 µm (ρh = 0.014~0.054) × 주름 1.2~1.5 + 공기 부하 (Sd 원, a 10~20 mm 에서
   *     2·8ρa³/(3Sd) ≈ 0.02~0.04) → 0.04~0.12. AMT 는 막 + 띠 (≈ 0.06/Sd 주름 면적) + 큰 Sd 원의 공기 (≈ 0.07) → 0.1~0.2.
   *     돔 트위터 하한 (0.08) 보다 가벼운 게 정상이라 따로 둔다.
   *   Fs [Hz]: 주름 강성 + 뒤 밀폐 — 리본 300~1500, AMT 800~2500 (데이터시트 대표 자릿수).
   *   Qms: 뒤 댐핑 펠트로 0.5~3 이 흔함.
   *   Qes: 진동판 = 도체라 Bl²/Re 가 작다 (리본은 트랜스로 Re·Bl 을 함께 바꿔도 Bl²/Re 그대로) → 2~20 이 흔함.
   *     전기 제동이 약해 공진은 Qms (기계 댐핑) 가 누른다.
   */
  ribbon: {
    mass: { common: [0.03, 0.3], plausible: [0.012, 0.8] },
    Fs: { common: [300, 2500], plausible: [100, 5000] },
    Qms: { common: [0.4, 6], plausible: [0.2, 15] },
    Qes: { common: [1, 30], plausible: [0.3, 100] },
  } satisfies Record<string, Range>,

  /**
   * 정적 처짐 x = m·g·Cms (세로축 장착). m 은 공기 제외 질량 (공기 부하는 무게가 아님).
   * 박스 안에서는 공기 강성 (정적 등온 P0·Sd²/Vb) 이 잠깐 중심을 잡아 주지만 박스는 천천히 새므로 (QL)
   * 장기 정지 위치는 서스펜션 + 중력이 정한다 → 서스펜션 기준 판정.
   * 비율 x/Xmax: minor ≥ 0.15, major ≥ 0.35, impossible ≥ 1 (가만히 둬도 선형 범위를 벗어남).
   * 방향을 모르면 (폼) x/Xmax ≥ 0.1 일 때 info 만.
   */
  sag: { info: 0.1, minor: 0.15, major: 0.35, impossible: 1 },

  /**
   * 응답 편심 / Xmax (20 Hz 이상 최댓값). 선형 모델은 Xmax 를 넘어도 일그러지지 않는다.
   * > 1 info, > 2 minor (기계적 한계 Xmech 는 보통 Xmax 의 1.5~2.5배 → 실제로는 부딪힘), > 4 major.
   */
  excursion: { info: 1, minor: 2, major: 4, fromHz: 20 },

  /**
   * PR Cms [m/N]. 6.5~10" 제조사 PR 대략 0.15~1.5 mm/N (원안 0.1~3, 흔함 0.2~1.5).
   * 3 mm/N 초과는 만들 수는 있지만 처짐·흔들림·비선형 때문에 쓰지 않음 → major (impossible 아님).
   */
  prCms: { common: [0.15e-3, 1.5e-3], plausible: [0.05e-3, 3e-3] } satisfies Range,

  /**
   * PR Qms. 원안 2~30 (흔함 3~10). 손실 큰 고무·폼 서라운드로 1~2 도 가능 → minor.
   * 0.7 미만은 PR 이 튜닝 부근 출력을 대부분 열로 버림 → major.
   */
  prQms: { common: [2, 30], plausible: [0.7, 60] } satisfies Range,

  /**
   * PR 면밀도 (Mmd + 추가 질량)/Sd [kg/m²]. PR 은 낮은 fp 를 위해 일부러 무겁게 만든다:
   * 6.5" 30~150 g/132 cm² ≈ 2~11, 10" 150~600 g/330 cm² ≈ 5~18. 추가 질량 포함 ~30 까지.
   */
  prMass: { common: [1.5, 30], plausible: [0.4, 60] } satisfies Range,

  /**
   * 이득 포화 (info): fs,pr/fp = 1/√(1 + n·Vap/Vb). n·Vap/Vb 가 이 값을 넘으면
   * PR 을 더 부드럽게 해도 fp 에 대한 노치 위치가 거의 안 바뀜 (원안 3~4배).
   */
  prVolume: { info: 4 },

  /**
   * PR 배제량 n·Sd,pr·Xmax,pr / (Sd·Xmax). 벤트 대신 PR 이 박스 공기를 내보내므로
   * 튜닝 부근에서 PR 이 드라이버보다 많이 움직여야 함 → 1.5배 이상 권장, 1 미만이면 PR 이 먼저 바닥.
   */
  prDisplacement: { minor: 1.5, major: 1 },

  /**
   * 포트 맞춤.
   *   관 부피 n·Sp·L 이 Vb 이상: impossible (관이 상자보다 큼), 25 % 초과: major (실제 박스는 훨씬 커야 함).
   *   직관이 안 들어감: 관 + 안쪽 여유 (등가 지름) > 최대 내부 치수 → 꺾어야 함 (minor),
   *   최대 치수의 2배 초과면 여러 번 꺾어야 함 (major). 치수를 모르면 황금비 상자로 추정 (info/minor).
   */
  portFit: { volumeMajor: 0.25, volumeImpossible: 1, bendMajor: 2, estimatedAspect: [0.618, 1, 1.618] },

  /**
   * 관 파이프 공명 f1 ≈ c/(2·Leff), Leff = L + 끝단 보정 (양끝 열린 관 1차 모드).
   * 서브우퍼가 아닌데 f1 < 400 Hz 면 중역 공명이 포트로 샐 수 있음 → minor, < 1 kHz 는 info.
   */
  portPipe: { minorBelowHz: 400, infoBelowHz: 1000 },

  /**
   * 포트 공기 속도 peak [m/s]. 17 m/s (대략 음속 5 %) 경험칙 넘으면 바람 소리 (minor),
   * 34 m/s (10 %) 넘으면 압축·소음이 커서 실제로 그 출력이 안 나옴 (major).
   */
  portVelocity: { minor: 17, major: 34 },

  /**
   * 흡음재 충전 밀도 [kg/m³]. 폴리에스터 4~16 (0.25~1 lb/ft³), 울 5~25, 유리섬유 10~50 (보드 24~48).
   * plausible 상한은 손으로 눌러 담을 수 있는 정도. 섬유 부피 비율 fv > 0.5 면 섬유끼리 겹쳐야 해 불가능.
   */
  fillDensity: {
    polyester: { common: [4, 16], plausible: [1, 40] },
    wool: { common: [5, 25], plausible: [1, 60] },
    fiberglass: { common: [8, 50], plausible: [2, 120] },
    impossibleFiberFraction: 0.5,
    /** 벤트형에서 이 비율을 넘게 채우면 포트 입구를 막음 (minor) */
    ventedFractionMinor: 0.8,
  },

  /**
   * 케이블. 단면적 [m²]: 가정용 0.5~6 mm², 카오디오 전원선 50 mm² 까지.
   * 길이 [m]: 0.5~20 흔함. 선간 틈 (중심 거리 − 지름): 절연 두께 0.2 mm 미만이면 minor.
   * 선간 거리 30 mm 초과 (사다리형 분리 배선) 는 있지만 드묾 → minor, 300 mm 초과 major.
   */
  cableSize: {
    area: { common: [0.3e-6, 10e-6], plausible: [0.05e-6, 100e-6] },
    length: { common: [0.3, 25], plausible: [0.05, 200] },
    gapMin: 0.2e-3,
    spacing: { common: [0, 0.03], plausible: [0, 0.3] },
  },

  /**
   * 앰프 DF. 트랜지스터 50~1000, 진공관 1~20. DF < 0.5 는 전류 구동에 가까움 → minor.
   * DF > 10000 은 앰프 단자 기준일 뿐 (케이블·코일 저항이 지배) → info, 감점 없음.
   */
  ampDamping: { minorBelow: 0.5, infoAbove: 1e4 },

  /**
   * 진동판 질량 m_d = ρ·h·(면적 계수)·Sd (sim/materials.diaphragmMass) 와 공기 제외 진동 질량 Mmd.
   * m_d ≥ Mmd 면 코일·보빈·서스펜션 몫이 0 이하 → impossible (materials.twoMassFor 도 오류).
   * m_d/Mmd > 0.8 이면 코일·보빈·접착제가 20 % 미만 — 실제 돔 트위터는 진동판 ≈ 30~60 %, 콘 ≈ 15~40 % → minor.
   */
  diaphragmMass: { minorShare: 0.8 },
  // 리본은 박이 곧 도체 (코일·보빈 없음) → 진동판 몫이 100 % 에 가까운 게 정상이라 minorShare 를 보지 않는다
  //   (m_d ≥ Mmd 인 impossible 은 그대로).

  /**
   * 첫 브레이크업 판정 (info 만 — 감점 없음, 판단은 다른 레이어 몫).
   * 사람 귀 상한 20 kHz (가청대역 정의) 보다 위면 "가청대역 밖", 그 2배 (40 kHz) 넘으면 "한참 위".
   */
  breakup: { audibleLimit: 20000, farAbove: 2 },

  /**
   * 그릴 재질 (투과 모델은 src/scene/grille.ts).
   *   막힌 판 (solidWood·glass): blockedAtHz 정면 손실이 blockedDb 이상이면 major — 판이 떨려야만 소리가 나가는
   *     덮개는 만들 수는 있어도 스피커 그릴로 쓰지 않는다 (12 mm 나무 ≈ 35 dB, 4 mm 유리 ≈ 37 dB @ 1 kHz, 질량 법칙).
   *   noEffect (순금 메쉬): info 만 — 실제로 팔 수 있지만 음향은 같은 모양의 금속 메쉬와 같다
   *     (동결 처리·7N 구리와 같은 '효과 없음' 계열, 감점 없음. 가격·스캠 판정은 게임 레이어 몫).
   *   나머지 재질은 판정하지 않는다. 극단 치수 (열린 비율 2 %, 구멍 0.2 mm, 두께 60 mm 폼 등) 도 감점 없음:
   *     미세 타공판 (구멍 < 1 mm, 열린 비율 ≈ 1 %) 은 흡음재로 실제 만들어 쓰는 물건이라 "만들 수 없음" 이 아니고,
   *     소리를 얼마나 줄이는지는 응답 그래프·정면 손실 읽기값이 숫자로 보여 준다 (현실성 ≠ 좋은 소리).
   */
  grille: { blockedAtHz: 1000, blockedDb: 6, blockedMaterials: ['solidWood', 'glass'], noEffect: ['goldMesh'] },

  /**
   * 혼.
   *   mouth: 입 둘레 / 차단 파장 λ_c (= c/f_c, f_c = 등가 지수 혼 차단 sim/horn.hornCutoffFrequency).
   *     Keele (1973, "Optimum horn mouth size", AES 46th) 의 경험칙: 입 둘레 ≥ λ_c 면 입 반사가 작아 응답이 매끈.
   *     < 1 info (조금 요동), < 0.5 minor (입이 작아 입 반사로 응답이 크게 출렁 — 접힌 저음 혼·백로드 혼에 흔함).
   *   compression: 압축비 = Sd / 목 (압축 드라이버는 출구) 면적. 1"·2" 출구 압축 드라이버는 출구 기준 ≈ 2~10 —
   *     > 10 minor (드묾), > 15 major (출구로 공기가 너무 빨라 비선형 왜곡·위상 플러그 설계가 성립하기 어려움).
   *   missing: 압축 드라이버를 혼 없이 쓰면 major (작은 출구가 배플 구멍처럼 방사 — 그렇게 쓰는 제품이 없다).
   */
  horn: {
    mouth: { info: 1, minor: 0.5 },
    compression: { minor: 10, major: 15 },
  },
} as const

/**
 * 재질·형태별 진동판 두께 [m]. common 밖 minor, plausible 밖 major (만들 수는 있어도 흔치 않음).
 * 출처 성격: 공개 데이터시트·제조사 자료에 흔히 적힌 대표 두께의 자릿수 (특정 제품 아님).
 *   금속 돔 트위터 20~60 µm (베릴륨 ≈ 25 µm, 티타늄 ≈ 20~30 µm, 알루미늄 30~50 µm), 금속 콘 0.1~0.3 mm
 *   CVD 다이아몬드 돔 30~80 µm 막, 세라믹(알루미나) 돔 0.05~0.2 mm·콘 0.1~0.5 mm
 *   종이 콘 0.2~1 mm (큰 우퍼는 더 두꺼움), PP 콘 0.3~0.8 mm, 케블라·카본 직물 0.1~0.6 mm, 실크 돔 0.1~0.4 mm
 *   잘 안 쓰는 형태 (종이 돔 등) 도 같은 표로 본다. 리본 두께는 아래 RIBBON_THICKNESS.
 */
export const DIAPHRAGM_THICKNESS: Readonly<Record<DiaphragmMaterialId, Readonly<Record<'cone' | 'dome', Range>>>> = {
  paper: { cone: { common: [0.2e-3, 1.2e-3], plausible: [0.08e-3, 3e-3] }, dome: { common: [0.1e-3, 0.5e-3], plausible: [0.05e-3, 1.5e-3] } },
  polypropylene: {
    cone: { common: [0.3e-3, 0.9e-3], plausible: [0.15e-3, 2e-3] },
    dome: { common: [0.1e-3, 0.4e-3], plausible: [0.05e-3, 1e-3] },
  },
  kevlar: { cone: { common: [0.15e-3, 0.6e-3], plausible: [0.07e-3, 1.5e-3] }, dome: { common: [0.08e-3, 0.3e-3], plausible: [0.04e-3, 0.8e-3] } },
  carbon: { cone: { common: [0.1e-3, 0.5e-3], plausible: [0.05e-3, 1.2e-3] }, dome: { common: [0.05e-3, 0.25e-3], plausible: [0.025e-3, 0.6e-3] } },
  aluminum: { cone: { common: [0.1e-3, 0.3e-3], plausible: [0.05e-3, 0.8e-3] }, dome: { common: [25e-6, 60e-6], plausible: [12e-6, 150e-6] } },
  magnesium: { cone: { common: [0.1e-3, 0.3e-3], plausible: [0.05e-3, 0.8e-3] }, dome: { common: [30e-6, 80e-6], plausible: [15e-6, 200e-6] } },
  titanium: { cone: { common: [0.05e-3, 0.2e-3], plausible: [0.025e-3, 0.5e-3] }, dome: { common: [15e-6, 50e-6], plausible: [8e-6, 120e-6] } },
  beryllium: { cone: { common: [0.03e-3, 0.15e-3], plausible: [0.015e-3, 0.4e-3] }, dome: { common: [15e-6, 50e-6], plausible: [8e-6, 120e-6] } },
  ceramic: { cone: { common: [0.1e-3, 0.5e-3], plausible: [0.05e-3, 1.2e-3] }, dome: { common: [50e-6, 200e-6], plausible: [25e-6, 500e-6] } },
  diamond: { cone: { common: [0.05e-3, 0.15e-3], plausible: [0.02e-3, 0.4e-3] }, dome: { common: [25e-6, 80e-6], plausible: [10e-6, 200e-6] } },
  silk: { cone: { common: [0.2e-3, 0.6e-3], plausible: [0.08e-3, 1.5e-3] }, dome: { common: [0.1e-3, 0.4e-3], plausible: [0.04e-3, 1e-3] } },
}

/** 돔 두께 표의 기준 유효 지름 [m] — 1" 트위터 돔 (Sd ≈ 8.5 cm², 서라운드 포함 유효 지름 ≈ 33 mm) */
export const DOME_THICKNESS_REF_DIAMETER = 0.033

/**
 * 크기를 반영한 두께 범위. 돔 표는 1" 트위터 돔 기준이라, 더 큰 돔 (3" 미드 돔·돔 우퍼) 은 위쪽 끝만
 * 지름 비례로 늘린다 — 큰 돔은 낮은 대역을 맡아 분할 진동을 대역 위로 밀려면 두꺼워야 한다 (굽힘 강성 ∝ h, 쓰는 대역 ∝ 1/a).
 * 아래쪽 끝 (얇게 만들 수 있는 한계) 은 크기와 무관하게 그대로. 콘은 표가 이미 크기 범위를 덮어 그대로.
 * @param Sd 유효 진동 면적 [m²] (없으면 표 그대로)
 */
export function thicknessRange(material: DiaphragmMaterialId, shape: 'cone' | 'dome', Sd?: number): Range {
  const r = DIAPHRAGM_THICKNESS[material][shape]
  if (shape === 'cone' || Sd === undefined || !(Sd > 0)) return r
  const k = Math.max(1, (2 * Math.sqrt(Sd / Math.PI)) / DOME_THICKNESS_REF_DIAMETER)
  return { common: [r.common[0], r.common[1] * k], plausible: [r.plausible[0], r.plausible[1] * k] }
}

/**
 * 리본 진동판 두께 [m] (강체로 계산하지만 질량·제작 가능성은 본다). 표에 없는 재질은 리본으로 쓰지 않음 → minor.
 *   알루미늄 박 리본: 수 µm ~ 20 µm 가 흔함 (얇을수록 가볍고 저항이 커짐). 2 µm 아래는 박을 다루기 어렵고,
 *   50 µm 넘으면 리본의 가벼움이 사라짐 (돔 두께 자릿수).
 *   AMT 의 폴리이미드 막은 재질표에 없어 material 없이 (강체) 둔다.
 */
export const RIBBON_THICKNESS: Readonly<Partial<Record<DiaphragmMaterialId, Range>>> = {
  aluminum: { common: [4e-6, 20e-6], plausible: [2e-6, 50e-6] },
}

/** 재질을 처음 고를 때 쓰는 대표 두께 [m] = 흔한 범위의 기하 평균 */
export function typicalThickness(material: DiaphragmMaterialId, shape: 'cone' | 'dome'): number {
  const [lo, hi] = DIAPHRAGM_THICKNESS[material][shape].common
  return Math.sqrt(lo * hi)
}
