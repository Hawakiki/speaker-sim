/**
 * 유닛 설계 계약 (D1 물리 ↔ D2 창). 입력 DriverDesign 은 scene/types.ts.
 * 이 파일의 이름·필드는 두 워커가 같이 쓰는 약속이라 바꾸려면 코디네이터와 상의.
 */
import type { Severity } from '../realism/types'
import type { DriverDesign, DriverModel } from '../scene/types'

/** 입력 칸 경로 (창 입력칸 ↔ 문제 표시, DESIGN_RANGES 키) */
export type DesignField =
  | 'diaphragm.effectiveDiameter'
  | 'diaphragm.thickness'
  | 'suspension.surroundWidth'
  | 'suspension.surroundThickness'
  | 'suspension.stiffness'
  | 'suspension.travel'
  | 'coil.diameter'
  | 'coil.windingHeight'
  | 'coil.layers'
  | 'coil.wireDiameter'
  | 'motor.magnetMass'
  | 'motor.gapHeight'
  | 'rearChamber'

/** 설계 문제 (입력칸 옆·현실성 목록에 표시). impossible 이면 장면에 넣을 수 없음 */
export interface DesignIssue {
  readonly severity: Severity
  /** 한국어 한두 문장 (초보자용, 존댓말) */
  readonly text: string
  readonly field?: DesignField
}

/** 질량 내역 [kg] (공기 제외 진동계 Mmd 의 구성) */
export interface MassBreakdown {
  readonly diaphragm: number
  readonly coil: number
  readonly former: number
  /** 서라운드·스파이더 중 함께 움직이는 몫 */
  readonly suspension: number
  /** 접착제·더스트 캡·자성유체 등 */
  readonly other: number
}

/**
 * 단면 그림용 치수 [m] (창의 실척 단면도). 축 = 진동판 축, 원점 = 장착면 (배플 앞면), 뒤쪽이 +.
 * 반지름 값은 축에서 잰 것.
 */
export interface DesignDrawing {
  readonly frameRadius: number
  /** 진동판 바깥 (서라운드 시작) 반지름 */
  readonly diaphragmRadius: number
  /** 서라운드 폭 (반지름 방향) */
  readonly surroundWidth: number
  /** 콘 깊이 (테두리 → 코일 목) 또는 돔 높이 (앞으로 볼록) */
  readonly diaphragmDepth: number
  /** 코일 감은 두께 중심 반지름 (보빈 바깥 = coilRadius − windingBuild/2 = 입력 coil.diameter/2) */
  readonly coilRadius: number
  readonly coilHeight: number
  /** 자기 틈 너비 (극 ↔ 윗판) */
  readonly gapWidth: number
  readonly gapHeight: number
  /** 자석 링 (페라이트) 또는 원판 (네오디뮴, 극 안쪽) */
  readonly magnet: { readonly outerRadius: number; readonly innerRadius: number; readonly height: number; readonly inside: boolean }
  readonly topPlateThickness: number
  readonly backPlateThickness: number
  readonly poleRadius: number
  /** 장착면에서 모터 뒤끝까지 */
  readonly totalDepth: number
  /** 서라운드 단면 (모양은 design.suspension.surroundProfile, 두께는 surroundThickness) — 굴림 높이 (앞 + / 뒤 −) */
  readonly surroundRollHeight: number
  // 이하 선택 필드 (D1 designDriver 는 늘 채움). z 는 장착면 0, 뒤 + [m]
  /** 프레임 앞 테두리 두께 (z ∈ [−t, 0], 배플 앞에 얹힘) */
  readonly flangeThickness?: number
  /** 진동판 테두리 (서라운드 안쪽 끝) 의 z */
  readonly rimZ?: number
  /** 콘 목 (돔이면 돔 테두리) = 보빈 위 끝의 z */
  readonly neckZ?: number
  /** 윗판 앞면 z (극 안 자석이면 극판·컵 테두리 앞면 — 극 앞면도 여기) */
  readonly topPlateZ?: number
  /** 코일 앞 끝 z (정지 위치, 코일 중심 = 틈 중심) */
  readonly coilZ?: number
  /** 코일 감은 두께 (반지름 방향). 코일은 coilRadius ± windingBuild/2 (coilRadius = 감은 두께 중심) */
  readonly windingBuild?: number
  /** 보빈 두께: 보빈은 coilRadius − windingBuild/2 에서 안쪽으로 */
  readonly formerThickness?: number
  /** 보빈 길이 (neckZ 부터 뒤로) */
  readonly formerLength?: number
  /** 판·컵 바깥 반지름 */
  readonly motorRadius?: number
  /** 극 안 자석의 컵 벽 안 반지름 (페라이트 링이면 없음) */
  readonly cupInnerRadius?: number
  /** 스파이더 바깥 반지름 (콘만) */
  readonly spiderRadius?: number
  /** 자체 밀폐 뒤 공기 방 (모터 뒤끝부터 뒤로 depth) */
  readonly rearChamber?: { readonly radius: number; readonly depth: number }
}

/** 설계에서 계산된 값 (SI). 창의 결과 표·그림이 쓴다 */
export interface DesignDerived {
  readonly Sd: number
  /** 공기 제외 진동계 질량 */
  readonly Mmd: number
  /** 공기 부하 포함 (양면, 무한 배플) */
  readonly Mms: number
  readonly masses: MassBreakdown
  readonly Kms: number
  readonly Cms: number
  readonly Rms: number
  /** 자기 틈 자속 밀도 [T] */
  readonly Bgap: number
  readonly Bl: number
  readonly turns: number
  /** 전체 선 길이 [m] */
  readonly wireLength: number
  readonly Re: number
  readonly Le: number
  /** 선형 행정 (코일·틈 기하) [m] */
  readonly Xmax: number
  readonly Xmech: number
  readonly hang: 'overhung' | 'underhung' | 'equal'
  readonly Fs: number
  readonly Qms: number
  readonly Qes: number
  readonly Qts: number
  readonly Vas: number
  /** 1 W (Re 기준) / 1 m 반공간 감도 [dB SPL] */
  readonly sensitivity1W: number
  /** 2.83 V / 1 m 반공간 감도 [dB SPL] */
  readonly sensitivity2V83: number
  /** 공칭 임피던스 등급 (Re 기준 가장 가까운 2·4·6·8·16 Ω) */
  readonly nominalImpedance: number
  /** 밀어내는 공기 부피 Sd·Xmax [m³] */
  readonly Vd: number
  /** 정격 연속 입력 추정 [W] */
  readonly powerRating: number
  /** 유닛 전체 무게 추정 [kg] (모터 + 프레임 + 진동계) */
  readonly totalMass: number
  /** 서라운드 자체 공진 (서라운드가 콘과 반대로 움직이는 주파수, 응답 딥) [Hz]. 없으면 (모델 밖·대역 밖) NaN */
  readonly surroundResonance: number
  readonly drawing: DesignDrawing
  // 이하 선택 필드 (D1 designDriver 는 늘 채움)
  /** 기하 행정 |감은 높이 − 틈 높이|/2 [m] (Xmax 는 Klippel 정의 — 가장자리 자속 때문에 보통 이보다 조금 큼) */
  readonly XmaxGeometric?: number
  /** 철 (윗판 안쪽·극) 최대 자속 밀도, 포화 보정 전 [T] (1.6 T 위면 포화 시작) */
  readonly ironPeakB?: number
  /** 누설 계수 σ = 자석 자속 / 틈 자속 */
  readonly leakageFactor?: number
  /** 자석 동작점 자속 밀도 B_m [T] */
  readonly magnetB?: number
  /** 코일 → 자석 열저항 [K/W] (열 회로는 model.nonlinear.thermal) */
  readonly rthVc?: number
}

export interface DesignedDriver {
  /** 장면에 넣을 모델 (design 필드 포함). id·name 은 인자로 받은 값 */
  readonly model: DriverModel
  readonly derived: DesignDerived
  readonly issues: readonly DesignIssue[]
}

/** 입력 범위 [최소, 최대] (창 입력칸·persist 검증 공통) */
export type DesignRanges = Readonly<Record<DesignField, readonly [number, number]>>

/** 역할별 시작 설계 (창의 "새로 만들기") */
export type DesignPresetId = 'woofer' | 'midrange' | 'tweeter'
export type DesignPresets = Readonly<Record<DesignPresetId, DriverDesign>>
