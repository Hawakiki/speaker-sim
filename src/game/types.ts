/**
 * 게임 레이어 G1 계약: 출시 → 리뷰 점수판 (회사 경영 모드의 뿌리).
 *   설계 (SpeakerScene) 를 "제품" 으로 출시 — 이름·가격·스펙표 (실제값 자동, 구라 가능)·광고 문구 →
 *   원가 (BOM) · 측정 리뷰어가 같은 물리로 잰 "정직한 스펙표" · 주장별 판정 · 점수 · 리뷰 글.
 *   출시 기록은 회사 (CompanyState) 에 쌓인다 — 다음 단계 (돈·판매·손님) 가 이 위에 얹힌다.
 * 이 파일의 이름·필드는 G1 핵심 워커 ↔ 화면 워커 약속 (바꾸려면 코디네이터와 상의). 필드 추가는 선택 필드로.
 * 단위: SI, 가격·원가는 원 (KRW, 가상 시세).
 */
import type { DiaphragmMaterialId, SpeakerScene } from '../scene/types'

// ---------------------------------------------------------------------------
// 스펙표 (플레이어가 쓰는 주장)
// ---------------------------------------------------------------------------

/** 측정 공간 조건 ('room' = 방 안 — 저음이 부풀어 유리, null = 조건 생략) */
export type ClaimSpace = 'free' | 'half' | 'room'

/**
 * 스펙표 한 줄. 숫자는 플레이어가 고칠 수 있고 (구라), 조건 필드가 null 이면 "조건 생략" (기술적으로 참일 수 있지만 오해).
 * 자동 채움은 측정 리뷰어 기준 (measuredSheet) 그대로 → 처음엔 정직.
 */
export type SpecClaim =
  | {
      readonly kind: 'frequencyRange'
      /** [Hz] */
      readonly low: number
      readonly high: number
      /** 허용 오차 ±dB (null = 생략 — "45 Hz–20 kHz" 만 적음) */
      readonly toleranceDb: number | null
    }
  | {
      readonly kind: 'sensitivity'
      readonly db: number
      /** 구동 기준 (null = 생략). '1W' 는 공칭 임피던스에서 1 W 가 되는 전압이어야 정직 */
      readonly drive: '2.83V' | '1W' | null
      /** 측정 거리 [m] (null = 생략) */
      readonly distance: number | null
      readonly space: ClaimSpace | null
    }
  | { readonly kind: 'impedance'; readonly nominal: number; /** 최저 임피던스 [Ω] (null = 안 적음) */ readonly minimum: number | null }
  | {
      readonly kind: 'power'
      readonly watts: number
      /** rms = 연속 정격, peak/max = 순간, pmpo = 의미 없는 마케팅 숫자 (null = 기준 생략) */
      readonly rating: 'rms' | 'peak' | 'max' | 'pmpo' | null
    }
  | { readonly kind: 'maxSpl'; readonly db: number; readonly distance: number | null; /** 순간 봉우리 기준이면 true (null = 생략) */ readonly peak: boolean | null }
  | {
      readonly kind: 'thd'
      readonly percent: number
      /** 측정 출력 [W] (null = 생략) */
      readonly watts: number | null
      /** 측정 주파수 [Hz] (null = 생략 — 가장 좋은 한 점만 고를 수 있음) */
      readonly freq: number | null
    }
  | {
      readonly kind: 'driverSize'
      readonly connectorId: string
      /** 표기 인치 */
      readonly inches: number
      /** 무엇의 지름인가 ('effective' 진동 지름, 'frame' 프레임 바깥, null = 생략 — 업계 관행상 프레임) */
      readonly basis: 'effective' | 'frame' | null
    }
  | {
      readonly kind: 'material'
      readonly connectorId: string
      readonly material: DiaphragmMaterialId
      /** "~ 코팅" 처럼 겉만 그 재질이라고 솔직히 적었는가 (false 인데 실제와 다르면 재질 워싱) */
      readonly coatingOnly: boolean
    }
  | { readonly kind: 'weight'; readonly kg: number }
  | { readonly kind: 'crossover'; readonly hz: readonly number[] }

export type SpecClaimKind = SpecClaim['kind']

/** 그래프 공개 여부 (안 하면 "정보 숨김") */
export interface PublishedGraphs {
  readonly response: boolean
  readonly impedance: boolean
  readonly distortion: boolean
  readonly directivity: boolean
}

/**
 * 광고 문구 (과장광고 목록에서 고름). id 는 src/game/ads.ts 의 AD_CATALOG 키.
 * 판정은 물리·장면으로 (예: 'phantomPhaseNetwork' 는 유령 가지 소자가 있을 때만 "있긴 있음" ㅋㅋ).
 */
export interface AdClaim {
  readonly id: string
  /** 문구에 넣는 숫자·이름 (예: "20000W" 의 20000) — 문구마다 의미가 다름 */
  readonly value?: number
}

export interface SpecSheet {
  readonly claims: readonly SpecClaim[]
  readonly graphs: PublishedGraphs
  readonly ads: readonly AdClaim[]
}

// ---------------------------------------------------------------------------
// 제품·출시
// ---------------------------------------------------------------------------

export interface ProductDraft {
  readonly name: string
  /** 소비자 가격 [원] (한 짝이 아니라 판매 단위 — 북쉘프는 보통 한 쌍) */
  readonly price: number
  /** 판매 단위 짝 수 (1 = 한 짝, 2 = 한 쌍) */
  readonly units: 1 | 2
  readonly sheet: SpecSheet
}

/** 원가 내역 [원] (한 짝 기준) */
export interface CostBreakdown {
  readonly drivers: number
  readonly crossover: number
  /** 상자 (판재·흡음재·포트·그릴·단자) */
  readonly cabinet: number
  /** 액티브면 앰프·DSP */
  readonly electronics: number
  /** 조립·검사 */
  readonly labor: number
  readonly total: number
  /** 줄 단위 내역 (화면 표) */
  readonly lines: readonly { readonly label: string; readonly cost: number }[]
}

/** 리뷰어가 같은 물리로 잰 정직한 스펙표 (조건은 리뷰어 기준으로 모두 채움) */
export interface MeasuredSheet {
  /** ±3 dB (청취창, 자유 공간 + 회절) [Hz] */
  readonly range3dB: readonly [number, number]
  /** −6 dB 저음 끝 [Hz] */
  readonly f6: number
  /** 2.83 V / 1 m 반공간 [dB] */
  readonly sensitivity2V83: number
  readonly impedanceNominal: number
  readonly impedanceMin: number
  /** 연속 정격 (가장 약한 유닛 기준, 8 Ω 환산) [W] */
  readonly powerRms: number
  /** 1 m 연속 최대 음압 (대역 평균) [dB] */
  readonly maxSpl: number
  /** 90 dB @ 1 m 에서 100 Hz–10 kHz 최대 THD [%] */
  readonly thdAt90: number
  readonly weightKg: number
  readonly crossoverHz: readonly number[]
  /** 청취창 300 Hz–10 kHz 표준편차 [dB] */
  readonly listeningWindowSd: number
  // 이하 선택 필드 (G1 핵심 측정이 늘 채움 — 정의는 src/game/measure.ts 머리 주석)
  /** range3dB 안에서 정직하게 적을 허용 오차 ±dB (≥ 3, 0.5 dB 올림) */
  readonly rangeToleranceDb?: number
  /** 2.83 V / 1 m 자유 공간 + 회절 감도 [dB] */
  readonly sensitivityFree?: number
  /** thdAt90 을 잰 입력 [W, 8 Ω 기준] */
  readonly thdLevelWatts?: number
  /** 액티브 (앰프 내장) — 임피던스는 스피커 단자가 없어 의미 없음 */
  readonly active?: boolean
  /** 서브우퍼로 판별 (measure.ts 머리 주석) — 아래 넷은 서브일 때만 */
  readonly subwoofer?: boolean
  /** 서브 통과대역 [Hz] 과 그 안 청취창 표준편차 [dB] */
  readonly passband?: readonly [number, number]
  readonly passbandSd?: number
  /** 20–63 Hz 연속 최대 음압 (Pa 평균) [dB, 1 m] */
  readonly lfMaxSpl?: number
  /** 저역 (f6–120 Hz) 90 dB 최대 THD [%] */
  readonly lfThdAt90?: number
}

/** 주장 판정: true 정직 · misleading 조건 생략/유리한 조건 (기술적으로 참) · false 틀린 숫자 · unverifiable 재지 못함 */
export type ClaimVerdictKind = 'true' | 'misleading' | 'false' | 'unverifiable'

export interface ClaimVerdict {
  readonly claim: SpecClaim | AdClaim
  readonly verdict: ClaimVerdictKind
  /** 리뷰어 한 줄 (초보자용 존댓말, 예: "광고 20000 W, 측정 연속 정격 27 W 입니다.") */
  readonly note: string
  /** 스캠 점수에 더하는 몫 (0 = 정직) */
  readonly penalty: number
}

/** 0–100 점수 (높을수록 좋음 — 스캠은 높을수록 정직) */
export interface Scores {
  /** 물리 성능 (평탄도·저음·최대 음압·왜곡·효율) */
  readonly spec: number
  /** 철의 법칙: 크기·저음·효율 세 꼭짓점에서 한계에 얼마나 가까운가 (100 = 한계 위) */
  readonly ironLaw: number
  /** 기존 현실성 판정 (src/editor/realism) */
  readonly realism: number
  /** 정직도 (100 = 거짓 없음) */
  readonly honesty: number
  /** 가격 적당 (원가·성능 대비) */
  readonly price: number
}

export interface Review {
  /** 리뷰 제목 한 줄 */
  readonly headline: string
  /** 본문 문단들 (한국어, 리뷰어 말투) */
  readonly paragraphs: readonly string[]
  /** 별점 0–5 (0.5 단위) */
  readonly stars: number
  // 이하 선택 필드 (G1 리뷰 작성기가 늘 채움 — 예전 저장 기록에는 없을 수 있음)
  /** 한 줄 요약 */
  readonly summary?: string
  /** 측정 하이라이트 (숫자 한 줄씩) */
  readonly highlights?: readonly string[]
  readonly pros?: readonly string[]
  readonly cons?: readonly string[]
  /** 이런 분께 */
  readonly forWhom?: readonly string[]
  /** 이런 분은 피하세요 */
  readonly avoidIf?: readonly string[]
  /** 들통난 거짓·오해 (주장 이름: 리뷰어 한 줄) */
  readonly caughtLies?: readonly string[]
  /** 별점 옆 한 줄 평 */
  readonly verdictLine?: string
  /** 글쓴 리뷰어 (패러디 인물) */
  readonly reviewer?: { readonly name: string; readonly title: string }
}

/** 출시 결과 (출시 기록에 저장) */
export interface ReleaseReport {
  readonly cost: CostBreakdown
  readonly measured: MeasuredSheet
  readonly verdicts: readonly ClaimVerdict[]
  readonly scores: Scores
  readonly review: Review
  // 이하 선택 필드 (G1 핵심이 늘 채움)
  /** 종합 점수 0–100 (별점·평판의 바탕 — src/game/scores overallScore) */
  readonly overall?: number
  /** 공개 안 해서 감점된 그래프 */
  readonly hiddenGraphs?: readonly (keyof PublishedGraphs)[]
  /** spec 점수의 세부 (각 0–100) */
  readonly specParts?: {
    readonly flatness: number
    readonly bass: number
    readonly maxSpl: number
    readonly thd: number
    readonly sensitivity: number
  }
  /** 성능 반영 적정 소비자 가격 [원] (판매 단위) */
  readonly fairPrice?: number
  /** 스펙표에 안 적어 감점된 기본 항목 (src/game/verdicts missingCoreClaims) */
  readonly missingClaims?: readonly SpecClaimKind[]
}

/** 출시한 제품 (회사 기록 한 줄) */
export interface ProductRelease {
  readonly id: string
  /** 출시 시각 (ISO 문자열 — 다음 단계에서 게임 날짜로 바뀔 수 있음) */
  readonly releasedAt: string
  readonly draft: ProductDraft
  /** 출시 당시 설계 그대로 (나중에 다시 측정·비교) */
  readonly scene: SpeakerScene
  readonly report: ReleaseReport
}

/** 회사 상태 (G1 은 출시 기록·평판만. 돈·재고·손님은 다음 단계) */
export interface CompanyState {
  readonly version: 1
  readonly name: string
  readonly releases: readonly ProductRelease[]
  /** 평판 0–100 (리뷰 누적 — 다음 단계에서 판매에 쓰임) */
  readonly reputation: number
}
