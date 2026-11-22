import type { BoxFill } from '../sim/boxFill'
import type { CableSpec } from '../sim/cable'
import type { CompressionShape, HornShape } from '../sim/horn'
import type { DiaphragmMaterialId, DiaphragmShape } from '../sim/materials'
import type { PortGeometry } from '../sim/systems/vented'

/*
 * 현실성 점수의 입력·출력 타입. UI 와 무관한 SI 값만 받는다 (폼·에디터가 같은 함수를 부름).
 *
 * 현실성 = "이 부품/설계가 물리적으로 만들어질 수 있고 흔한가".
 * 실제로 존재하지만 효과가 없는 것(동결 처리, 7N 구리 등)은 현실성 감점이 아니다 — 그건 스캠 점수의 몫.
 * 현실성 ≠ 좋은 소리: 흔한 부품으로 나쁜 소리를 낼 수도, 가짜 부품으로 좋은 숫자를 낼 수도 있다.
 */

/**
 * 진동축 방향 (중력 기준).
 *   horizontal: 앞/옆/뒷면 장착 — 중력이 진동축에 수직 → 축 방향 처짐 없음
 *   vertical  : 윗면/아랫면 장착 (업·다운파이어링) — 자기 무게가 그대로 서스펜션을 누름
 *   생략      : 모름 (폼 UI) → 처짐은 info 로 "세로면 x mm" 만 알림
 */
export type MountAxis = 'horizontal' | 'vertical'

export interface RealismDriver {
  /** [Ω] */
  readonly Re: number
  /** [H] (0 = 모델에서 끔 → 검사 생략) */
  readonly Le: number
  /** [Hz] */
  readonly Fs: number
  readonly Qms: number
  readonly Qes: number
  /** [m³] */
  readonly Vas: number
  /** [m²] */
  readonly Sd: number
  /** [m] (0 = 미지정 → 검사 생략) */
  readonly Xmax: number
  /** 프레임 바깥 지름 [m] (선택) */
  readonly frameDiameter?: number
  /** 진동축 방향 (선택) */
  readonly axis?: MountAxis
  /**
   * 진동판 형태 (선택). 'ribbon' (리본·AMT) 이면 질량·Fs·Qms·Qes 를 크기 등급 대신 RULES.ribbon 범위로 본다
   * (AMT 의 Sd 는 주름 면적이라 크기 등급이 맞지 않고, 리본은 진동판이 곧 도체라 아주 가볍고 전기 제동이 약함)
   */
  readonly diaphragm?: DiaphragmShape
}

/** 진동판 재질·두께 (driver 와 같이 줘야 함 — Sd·Mms 는 driver 의 T/S 에서) */
export interface RealismDiaphragm {
  readonly material: DiaphragmMaterialId
  /** [m] */
  readonly thickness: number
  readonly shape: DiaphragmShape
}

export interface RealismPassiveRadiator {
  /** [m²] */
  readonly Sd: number
  /** 공기 제외 진동 질량 [kg] */
  readonly Mmd: number
  /** [m/N] */
  readonly Cms: number
  readonly Qms: number
  /** [kg] */
  readonly addedMass: number
  /** [m] (0 = 미지정) */
  readonly Xmax: number
  /** 같은 PR 개수 */
  readonly count: number
  readonly frameDiameter?: number
  readonly axis?: MountAxis
}

export interface RealismBox {
  /** 내부 순용적 [m³] */
  readonly Vb: number
  /** 내부 치수 [m] (선택). 없으면 포트 길이 검사는 추정 치수로 info/minor 만 */
  readonly innerSize?: readonly [number, number, number]
}

/** 계산된 응답 일부 (선택). 배열은 freqs 와 같은 길이 */
export interface RealismResponse {
  /** [Hz] */
  readonly freqs: Float64Array
  /** 진동판 편심 peak [m] */
  readonly excursionPeak?: Float64Array
  /** PR 1개 편심 peak [m] */
  readonly prExcursionPeak?: Float64Array
  /** 포트 공기 속도 peak [m/s] */
  readonly portVelocityPeak?: Float64Array
  /** 포트 입구만의 음압 [dB SPL] (VentedResponse.portSplDb) — 관 공명 알림에 실제 레벨을 넣는다 */
  readonly portSplDb?: Float64Array
  /** 진동판 앞면만의 음압 [dB SPL] (VentedResponse.frontSplDb) */
  readonly frontSplDb?: Float64Array
}

export interface RealismInput {
  readonly driver?: RealismDriver
  readonly box?: RealismBox
  /** 벤트형일 때 (count 포함) */
  readonly port?: PortGeometry
  /** PR 형일 때 */
  readonly pr?: RealismPassiveRadiator
  readonly fill?: BoxFill
  readonly cable?: CableSpec
  readonly amp?: { readonly dampingFactor: number }
  /** 구동 전압 [V RMS] (응답 판정 문구용) */
  readonly Vg?: number
  readonly response?: RealismResponse
}

/** info: 감점 없음 · minor: 흔치 않음 · major: 만들 수는 있어도 비현실적 · impossible: 물리적으로 성립 안 함 */
export type Severity = 'info' | 'minor' | 'major' | 'impossible'

/** 입력 필드 이름 (UI 가 입력칸으로 매핑). 'driver.Fs' 처럼 부품.필드 */
export type RealismTarget =
  | 'driver.Re'
  | 'driver.Le'
  | 'driver.Fs'
  | 'driver.Qms'
  | 'driver.Qes'
  | 'driver.Vas'
  | 'driver.Sd'
  | 'driver.Xmax'
  | 'driver.frameDiameter'
  | 'box.Vb'
  | 'port.diameter'
  | 'port.length'
  | 'port.count'
  | 'pr.Sd'
  | 'pr.Mmd'
  | 'pr.Cms'
  | 'pr.Qms'
  | 'pr.addedMass'
  | 'pr.Xmax'
  | 'pr.count'
  | 'pr.frameDiameter'
  | 'fill.material'
  | 'fill.density'
  | 'fill.fraction'
  | 'cable.material'
  | 'cable.purity'
  | 'cable.cryo'
  | 'cable.area'
  | 'cable.length'
  | 'cable.spacing'
  | 'amp.dampingFactor'
  | 'amp.Vg'

/** 규칙 종류 (설명창 하나에 대응) */
export type RuleKind =
  | 'driverMass'
  | 'driverFs'
  | 'driverQms'
  | 'driverQes'
  | 'driverEfficiency'
  | 'xmaxRatio'
  | 'driverCoil'
  | 'frameFit'
  | 'sag'
  | 'excursion'
  | 'prCms'
  | 'prQms'
  | 'prMass'
  | 'prVolume'
  | 'prDisplacement'
  | 'portFit'
  | 'portPipe'
  | 'portVelocity'
  | 'fillDensity'
  | 'cableSize'
  | 'cableExotic'
  | 'ampDamping'

/** 발견 하나. R·T 는 규칙·입력칸 집합 (기본 = 폼과 에디터 공통 규칙) */
export interface Finding<R extends string = RuleKind, T extends string = RealismTarget> {
  /** 고유 id ('pr.cms.high' 등) */
  readonly id: string
  readonly rule: R
  /** 대표 입력칸 */
  readonly target: T
  /** 관련 입력칸 전부 (대표 포함, 계산값이면 그 재료들) */
  readonly inputs: readonly T[]
  readonly severity: Severity
  /** 판정한 값 (unit 단위) */
  readonly value: number
  readonly unit: string
  /** 흔한 범위 (unit 단위). 없으면 null */
  readonly typicalRange: readonly [number, number] | null
  /** 쉬운 말 한두 문장 */
  readonly message: string
  /** 근거 (식과 값) */
  readonly detail: string
}

export type Grade = '현실적' | '조금 의심' | '비현실적' | '불가능'

export interface RealismReport<F = Finding> {
  /** 0~100 */
  readonly score: number
  readonly grade: Grade
  /** 심각도 순 (impossible → info) */
  readonly findings: readonly F[]
}

/*
 * 진동판 재질 규칙 — 에디터 전용 (폼 화면에는 재질 입력이 없음).
 * 폼이 쓰는 RuleKind·RealismTarget·evaluateRealism 은 그대로 두고 따로 평가해 합친다
 * (evaluateRealismWithDiaphragm) — 폼 쪽 Record<RuleKind, …> 표와 규칙 목록을 건드리지 않기 위함.
 */
export type DiaphragmRuleKind = 'diaphragmMass' | 'diaphragmThickness' | 'breakup'
export type DiaphragmTarget = RealismTarget | 'driver.material' | 'driver.thickness'
export type DiaphragmFinding = Finding<DiaphragmRuleKind, DiaphragmTarget>
/** 그릴 재질 규칙 — 에디터 전용 (판정은 src/editor/grille/realism.ts, 숫자는 RULES.grille) */
export type GrilleRuleKind = 'grilleBlocked' | 'grilleNoEffect'
export type GrilleTarget = 'grille.material' | 'grille.thickness'
export type GrilleFinding = Finding<GrilleRuleKind, GrilleTarget>
/**
 * 혼 규칙 — 에디터 전용 (판정은 evaluate.hornFindings, 숫자는 RULES.horn).
 *   hornMouth: 입 둘레 ≪ 차단 파장 (입 반사 요동), hornCompression: 압축비 극단, hornMissing: 압축 드라이버를 혼 없이 씀
 */
export type HornRuleKind = 'hornMouth' | 'hornCompression' | 'hornMissing'
export type HornTarget = 'horn.mouth' | 'horn.length' | 'horn.throat' | 'driver.Sd' | 'driver.compression'
export type HornFinding = Finding<HornRuleKind, HornTarget>

/** 혼 판정 입력 (SI). 모양은 sim/horn HornShape 와 같음 (scene HornSpec 을 그대로 넣을 수 있다) */
export interface RealismHornInput {
  /** 혼 (드라이버 앞 혼 또는 혼 통로). 없으면 혼 없음 */
  readonly horn?: HornShape
  /** 드라이버 앞 혼이면 진동판 면적 [m²] (압축비) */
  readonly Sd?: number
  /** 압축 드라이버 앞부분 (있으면 압축비 = Sd / 출구 면적, 혼이 없으면 hornMissing) */
  readonly compression?: CompressionShape
}

/** 공통 규칙 + 진동판 규칙 + 그릴 규칙 + 혼 규칙 */
export type AnyFinding = Finding | DiaphragmFinding | GrilleFinding | HornFinding

/** 진동판 판정 입력: 공통 입력 + 재질 (driver 와 같이 줘야 함 — Sd·Mms 는 driver 의 T/S) */
export interface RealismInputWithDiaphragm extends RealismInput {
  readonly diaphragm?: RealismDiaphragm
}
