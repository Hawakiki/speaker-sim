/**
 * 장면(Scene) 데이터 모델 — 3D 에디터와 물리 엔진 사이의 약속.
 *
 * 핵심 생각: 스피커는 "상자 하나" 가 아니라 **공기 방(챔버) 그래프** 다.
 *   - 챔버: 닫힌 공기 부피 (흡음재·누설 포함)
 *   - 연결체: 드라이버·포트·PR. A면/B면이 각각 어느 챔버(또는 바깥)에 닿는지 가진다
 *   - 배치: 연결체가 붙은 면과 면 위 위치 → 3D 위치와 방향(법선)
 * 이 구조 하나로 밀폐·벤트·PR·밴드패스·아이소배릭(클램셸/터널/푸시풀)·다운/업파이어링·n웨이를 표현한다.
 *
 * 규약
 *   - 단위 SI (m, kg, s, Ω, H, F). 각도는 도(°).
 *   - 좌표: 오른손, Y 위 (three.js 와 같음). 원점 = 바닥면 중앙. 청취자는 기본적으로 +Z 방향에 있다.
 *   - 모든 id 는 장면 안에서 유일한 문자열. 객체 키는 문자열 리터럴만 (계산된 키 금지).
 *   - 이 파일은 타입만. 계산(부피, 회로 생성)은 별도 모듈.
 */

import type { BoxFill } from '../sim/boxFill'
import type { CableSpec } from '../sim/cable'
import type { PortCrossSection } from '../sim/systems/vented'

export type Vec3 = readonly [number, number, number]

/** 상자 바깥면. 로컬 좌표 기준 법선 방향 */
export type FaceId = '+x' | '-x' | '+y' | '-y' | '+z' | '-z'

// ---------------------------------------------------------------------------
// 물리 형상
// ---------------------------------------------------------------------------

/** 직육면체 상자 (첫 버전은 직육면체만). 바깥 치수 기준 */
export interface Enclosure {
  readonly id: string
  readonly name: string
  /** 바깥 치수 [m] (x 폭, y 높이, z 깊이) */
  readonly size: Vec3
  /** 상자 중심 위치 [m] (월드) */
  readonly position: Vec3
  /** Y 축 회전 [°] (첫 버전은 Y 회전만) */
  readonly yawDeg: number
  /** 벽 두께 [m] (기본 MDF 0.018) */
  readonly wall: number
  /** 내부 칸막이 — 상자 내부를 여러 챔버로 나눈다 */
  readonly dividers: readonly Divider[]
}

/**
 * 내부 칸막이: 축에 수직인 판. 내부 공간을 두 칸으로 나눈다.
 * 칸막이 여러 개는 같은 축이면 순서대로 칸을 더 나눈다 (다른 축 혼합은 첫 버전 미지원).
 */
export interface Divider {
  readonly id: string
  readonly axis: 'x' | 'y' | 'z'
  /** 내부 공간 기준 위치 0~1 (칸막이 중심) */
  readonly at: number
  /** 두께 [m] */
  readonly thickness: number
}

// ---------------------------------------------------------------------------
// 공기 방
// ---------------------------------------------------------------------------

/**
 * 챔버 = 상자 내부의 한 칸. 부피는 형상(칸막이로 나뉜 영역)에서 계산하고,
 * 안에 들어간 드라이버 몸통·포트 관·보강재 부피를 뺀다.
 */
export interface Chamber {
  readonly id: string
  readonly enclosureId: string
  /** 칸 번호: 칸막이 축을 따라 0, 1, 2… (칸막이 없으면 0) */
  readonly cell: number
  readonly fill?: BoxFill
  /** 누설 손실 Q (Small, 기본 7 — 밀폐형도 실제로는 약간 샌다). Infinity = 완전 밀폐 */
  readonly QL?: number
  /** 형상으로 못 나타내는 부피 보정 [m³] (보강재 = 음수 등) */
  readonly extraVolume?: number
}

/** 연결체의 한쪽 면이 닿는 곳 */
export type Side = { readonly kind: 'chamber'; readonly chamberId: string } | { readonly kind: 'outside' }

// ---------------------------------------------------------------------------
// 배치
// ---------------------------------------------------------------------------

/**
 * 연결체가 붙는 자리.
 *   face: 상자 바깥면 → 연결체의 "앞(A면)" 이 바깥을 향함 (법선 = 면 법선)
 *   divider: 칸막이 → A면이 칸막이 축의 + 방향을 향함
 * uv: 면 위 2D 위치 [m], 면 중심 기준. 면을 바깥에서 볼 때 u = 오른쪽, v = 위. 항상 u × v = 바깥 법선.
 *     (상자 로컬) +z: u=+x v=+y,  −z: u=−x v=+y,  +x: u=−z v=+y,  −x: u=+z v=+y,
 *                 +y(윗면): u=+x v=−z,  −y(아랫면): u=+x v=+z.   칸막이는 + 축 면과 같은 u, v.
 *     정의는 geometry.ts 의 faceFrame 이 기준.
 */
export type Mount =
  | { readonly kind: 'face'; readonly enclosureId: string; readonly face: FaceId; readonly uv: readonly [number, number] }
  | {
      readonly kind: 'divider'
      readonly enclosureId: string
      readonly dividerId: string
      readonly uv: readonly [number, number]
    }

// ---------------------------------------------------------------------------
// 그릴
// ---------------------------------------------------------------------------

/**
 * 그릴 재질 (투과 임피던스 모델·기본값 표는 src/scene/grille.ts).
 *   cloth: 얇은 니트 그릴 천, sculptedFoam: 큐브 무늬 폼 (두꺼운 다공질),
 *   perforatedSteel: 타공 금속판 (구멍 비율·지름·두께), metalMesh: 짠 금속 메쉬,
 *   goldMesh: 순금 메쉬 (음향은 metalMesh 와 같음 — 가격만 다름),
 *   woodSlats: 나무 살 격자 (살 사이 슬릿), solidWood: 구멍 없는 나무판 (판 진동만 통과),
 *   glass: 유리판 (구멍 없음)
 */
export type GrilleMaterialId =
  | 'cloth'
  | 'sculptedFoam'
  | 'perforatedSteel'
  | 'metalMesh'
  | 'goldMesh'
  | 'woodSlats'
  | 'solidWood'
  | 'glass'

/** 그릴 재질 + 선택 치수 (없으면 재질 기본값) */
export interface GrilleMaterialSpec {
  readonly material: GrilleMaterialId
  /** 두께 [m] */
  readonly thickness?: number
  /** 열린 면적 비율 0–1 (타공판·메쉬·나무 살) */
  readonly openArea?: number
  /** 구멍 지름 또는 슬릿 폭 [m] (타공판·메쉬·나무 살) */
  readonly holeSize?: number
}

/** 그릴 외곽 모양 — 장착면 uv 좌표 [m], 그릴 중심 기준 (Mount 의 u·v 규약) */
export type GrilleShape =
  | { readonly kind: 'rect'; readonly width: number; readonly height: number; readonly cornerRadius: number }
  | { readonly kind: 'ellipse'; readonly width: number; readonly height: number }
  /** 볼록·오목 모두 가능, 자기 교차 금지, 점 3개 이상 (반시계 방향) */
  | { readonly kind: 'polygon'; readonly points: readonly (readonly [number, number])[] }

/**
 * 상자 바깥면 앞에 띄워 붙이는 그릴. 프레임은 외곽 모양 안쪽으로 frameWidth 만큼의 테두리,
 * 그 안쪽 (개구) 을 재질 막이 덮는다. 그릴 면은 배플에서 standoff 만큼 앞.
 */
export interface Grille {
  readonly id: string
  readonly name: string
  readonly enclosureId: string
  readonly face: FaceId
  /** 그릴 중심의 면 uv [m] */
  readonly center: readonly [number, number]
  readonly shape: GrilleShape
  readonly material: GrilleMaterialSpec
  /** 배플 → 그릴 막 거리 = 프레임 깊이 [m] */
  readonly standoff: number
  /** 프레임 테두리 폭 [m] (0 = 프레임 없이 막만) */
  readonly frameWidth: number
  /** 프레임 안쪽 모서리 둥글기 반지름 [m] (0 = 날카로움) */
  readonly frameEdgeRadius: number
  /** false = 떼어 둠 (계산·표시에서 빠짐, 설정은 유지) */
  readonly attached: boolean
}

// ---------------------------------------------------------------------------
// 연결체
// ---------------------------------------------------------------------------

export type DriverRole ='woofer' | 'midrange' | 'tweeter' | 'fullrange' | 'subwoofer'

/** 진동판 재질 (물성은 sim/materials.ts 표) */
export type DiaphragmMaterialId =
  | 'paper'
  | 'polypropylene'
  | 'kevlar'
  | 'carbon'
  | 'aluminum'
  | 'magnesium'
  | 'titanium'
  | 'beryllium'
  | 'ceramic'
  | 'diamond'
  | 'silk'

/**
 * 진동판 재질·두께. 있으면 분할 진동(브레이크업)을 계산하고, 없으면 강체 피스톤 (브레이크업 없음).
 * T/S 값은 이 재질로 만든 상태의 측정값이라고 본다.
 */
export interface DiaphragmSpec {
  readonly material: DiaphragmMaterialId
  /** 진동판 두께 [m] (돔·콘 벽 두께) */
  readonly thickness: number
}

/** 드라이버 라이브러리 항목 (가상 제품). T/S 는 데이터시트 단위 그대로 SI */
export interface DriverModel {
  readonly id: string
  readonly name: string
  readonly role: DriverRole
  /** T/S (sim/driver.ts TSParams 와 같은 의미, SI) */
  readonly ts: {
    readonly Re: number
    readonly Le: number
    readonly Fs: number
    readonly Qms: number
    readonly Qes: number
    readonly Vas: number
    readonly Sd: number
    readonly Xmax: number
  }
  /** 장착·형상 */
  readonly geometry: {
    /** 프레임 바깥 지름 [m] */
    readonly frameDiameter: number
    /** 배플 컷아웃 지름 [m] */
    readonly cutoutDiameter: number
    /** 장착 깊이 [m] (배플 뒷면부터) */
    readonly depth: number
    /** 몸통이 차지하는 부피 [m³] (챔버 부피에서 뺌) */
    readonly displacement: number
    /** 음향 중심이 장착면보다 뒤로 들어간 거리 [m] (트위터 ≈ 0, 우퍼는 콘 깊이 일부) */
    readonly acousticCenterDepth: number
    /** 진동판 형태 — 지향성·회절 모델에서 사용 */
    readonly diaphragm: 'cone' | 'dome' | 'ribbon'
    /**
     * 리본·AMT (diaphragm = 'ribbon') 의 직사각형 방사 개구 [m]: width = 장착면 u (가로), height = v (세로).
     * 있으면 지향성 개구가 원 대신 이 사각형 (Sd 는 T/S 값 — AMT 는 주름 진동판 면적이라 개구 면적보다 클 수 있음)
     */
    readonly ribbon?: { readonly width: number; readonly height: number }
  }
  /**
   * 뒤가 자체 밀폐 (돔 트위터·돔 미드, 밀폐 캔 미드 등). 뒤쪽 공기는 T/S 에 이미 포함되어 있고
   * 상자 공기와 분리된다 → 다른 유닛이 만드는 상자 압력에 밀리지 않음. 없으면 false (뒤가 챔버로 열림).
   * 몸통 부피(displacement)는 여전히 B면 챔버에서 뺀다.
   */
  readonly sealedRear?: boolean
  /** 진동판 재질·두께 (없으면 강체 피스톤) */
  readonly material?: DiaphragmSpec
  /**
   * 서라운드 자체 진동 (유닛 설계 창에서 만든 유닛이 채움 — src/design). material 이 있을 때만 쓴다 (강체 피스톤이면 무시).
   * 없으면 예전처럼 서라운드는 콘 마지막 링 강성 몫 (sim/materials SURROUND_SUSPENSION_SHARE) 뿐.
   */
  readonly surround?: SurroundSim
  /** 동축 유닛: 같은 장착점·같은 축에 고역 유닛(HF)이 하나 더 있음. 위 ts/geometry 는 저역 유닛(LF) */
  readonly coaxial?: CoaxialSection
  /**
   * 압축 드라이버 (진동판 앞 좁은 압축 챔버 → 위상 플러그 → 작은 출구). 혼에 물려 쓰는 유닛
   * (DriverConnector.horn 없이 쓰면 출구 구멍만 배플에 뚫린 셈). 압축비 = Sd / 출구 면적.
   */
  readonly compression?: CompressionSection
  /** 큰 신호 (비선형·열) 파라미터. 없으면 Xmax·T/S 에서 표준 정의로 만든 기본값 (src/sim/nonlinear) */
  readonly nonlinear?: NonlinearSpec
  /**
   * 유닛 설계 창에서 만든 유닛이면 그 물리 설계 (다시 열어 고치기용). 계산은 위 ts·geometry·material·nonlinear 를 쓴다
   * — 이 값들은 src/design designDriver(design) 의 결과를 저장한 것 (손으로 고친 파일이면 어긋날 수 있고, 그때도 ts 가 이김).
   */
  readonly design?: DriverDesign
}

/**
 * 서라운드 마디 (진동판 링 사다리에 붙는 동흡진기 꼴: 질량 + 굽힘 스프링 하나). 콘은 콘 끝 (마지막 링), 돔은 코일 테두리에 붙는다.
 * 저주파에서는 진동판과 같이 움직이므로 mass 는 T/S Mms 에, area 는 Sd 에 이미 들어 있다 (진동판 링이 그만큼 덜 가짐).
 * 자체 공진 √(stiffness/mass)/2π 위에서 반대 위상으로 움직여 체적속도를 깎는다 (서라운드 딥). 물리는 src/sim/materials withBreakup.
 */
export interface SurroundSim {
  /** 마디 질량 [kg] (서라운드 중 함께 움직이는 몫) */
  readonly mass: number
  /** 마디 방사 면적 [m²] (서라운드 고리의 유효 몫, < Sd) */
  readonly area: number
  /** 붙음 마디 ↔ 서라운드 마디 굽힘 강성 [N/m] */
  readonly stiffness: number
  /** 손실계수 η (재질 내부 감쇠) */
  readonly loss: number
}

// ---------------------------------------------------------------------------
// 유닛 직접 설계 (물리 부품 → T/S). 물리는 src/design, 창은 src/editor/design
// ---------------------------------------------------------------------------

/** 자석 재질: 페라이트 (싸고 크고 무거움), 네오디뮴 (작고 가볍고 강함), 알니코 (빈티지) */
export type MagnetMaterialId = 'ferrite' | 'neodymium' | 'alnico'
/** 코일 선재: 구리, 구리 입힌 알루미늄 (CCAW), 알루미늄 */
export type CoilWireId = 'copper' | 'ccaw' | 'aluminum'
/** 보빈 (코일을 감는 통) 재질. 알루미늄 보빈은 열을 잘 빼지만 맴돌이 전류로 댐핑이 생김 */
export type CoilFormerId = 'paper' | 'kapton' | 'glassFiber' | 'aluminum'
/** 서라운드 (진동판 바깥 테두리). integral = 돔과 한 몸 (실크 돔 등) */
export type SurroundMaterialId = 'rubber' | 'foam' | 'cloth' | 'integral'
/**
 * 서라운드 단면 모양: halfRoll = 앞으로 볼록한 반원 (가장 흔함), invertedRoll = 안으로 들어간 반원,
 * multiRoll = 주름 여러 개 (프로용 천 엣지), flat = 납작한 띠 (돔 테두리·작은 유닛).
 * 모양·폭·두께가 서라운드 자체 공진 (응답 딥·왜곡 봉우리) 과 Kms(x) 비대칭을 정한다.
 */
export type SurroundProfileId = 'halfRoll' | 'invertedRoll' | 'multiRoll' | 'flat'

/**
 * 유닛 물리 설계 (입력). 여기서 Sd·Mms·Cms·Bl·Re·Le → T/S, Xmax, 비선형 곡선, 열 회로, 형상이 계산된다.
 * 입력 범위·기본값은 src/design (DESIGN_RANGES, DESIGN_PRESETS). 모든 길이는 SI [m].
 */
export interface DriverDesign {
  /** 설계 형식 버전 (persist 검증용) */
  readonly version: 1
  readonly role: DriverRole
  readonly diaphragm: {
    readonly shape: 'cone' | 'dome'
    /** 유효 진동 지름 [m] (진동판 + 서라운드 절반, Sd = π·d²/4) */
    readonly effectiveDiameter: number
    readonly material: DiaphragmMaterialId
    /** 진동판 두께 [m] */
    readonly thickness: number
  }
  readonly suspension: {
    readonly surround: SurroundMaterialId
    readonly surroundProfile: SurroundProfileId
    /** 서라운드 폭 (반지름 방향, 진동판 끝 → 프레임) [m] */
    readonly surroundWidth: number
    /** 서라운드 재료 두께 [m] */
    readonly surroundThickness: number
    /** 서라운드 + 스파이더 합친 스프링 강성 Kms [N/m] (작은 신호) */
    readonly stiffness: number
    /** 서스펜션이 버티는 한쪽 최대 변위 Xmech [m] (넘으면 단단한 멈춤) */
    readonly travel: number
  }
  readonly coil: {
    /** 코일 지름 [m] */
    readonly diameter: number
    /** 감은 높이 [m] (자기 틈보다 길면 오버행, 짧으면 언더행) */
    readonly windingHeight: number
    /** 감은 층 수 (정수) */
    readonly layers: number
    readonly wire: CoilWireId
    /** 선 지름 (절연 제외) [m] */
    readonly wireDiameter: number
    readonly former: CoilFormerId
  }
  readonly motor: {
    readonly magnet: MagnetMaterialId
    /** 자석 질량 [kg] */
    readonly magnetMass: number
    /** 자기 틈 높이 (윗판 두께) [m] */
    readonly gapHeight: number
    /** 쇼팅 링 (극 둘레 구리 링: Le 와 Le(x) 를 줄임) */
    readonly shortingRing: boolean
    /** 자성유체를 틈에 채움 (트위터에 흔함: 코일 냉각 + 댐핑) */
    readonly ferrofluid: boolean
  }
  /** 뒤가 자체 밀폐 (돔 트위터·밀폐 캔 미드) 일 때 뒤 공기 부피 [m³]. 없으면 뒤가 상자 챔버로 열림 */
  readonly rearChamber?: number
}

/**
 * 큰 신호 파라미터 (클리펠식). 다항식 변수는 u = x / Xmax (x = 진동판 변위 [m], 앞 = +):
 *   F(u) = c₀ + c₁u + c₂u² + … , c₀ = 1 (작은 신호 값으로 정규화). 짝수 차수 = 대칭, 홀수 차수 = 비대칭 (코일 어긋남 등).
 * 비워 둔 항목은 기본 곡선: Bl(±Xmax) = 0.82·Bl₀, Cms(±Xmax) = 0.75·Cms₀ (Klippel 의 Xmax 정의 기준),
 * Le(x) 는 코일이 자석 밖으로 나가는 쪽에서 줄어드는 비대칭 기본값 — 정의·출처는 src/sim/nonlinear 주석.
 */
export interface NonlinearSpec {
  /** Bl(u)/Bl₀ 계수 [c₀, c₁, …] */
  readonly bl?: readonly number[]
  /** Kms(u)/Kms₀ 계수 (스프링 강성 = 1/Cms) */
  readonly kms?: readonly number[]
  /** Le(u)/Le₀ 계수 */
  readonly le?: readonly number[]
  /** 기계적 한계 편심 [m] (서스펜션이 끝까지 늘어나는 곳 — 넘으면 단단한 멈춤). 없으면 기본 배수 × Xmax */
  readonly xmech?: number
  /** 정격 연속 입력 [W] (열 기본값 추정·현실성) */
  readonly powerRating?: number
  /** 열 회로: 보이스 코일·자석의 열저항 [K/W]·열용량 [J/K]. 없으면 정격 입력에서 추정 */
  readonly thermal?: {
    readonly rthVc: number
    readonly cthVc: number
    readonly rthMag: number
    readonly cthMag: number
  }
  /**
   * 코일 사망 온도 [°C] (절대 온도 — 접착 이음·절연이 무너져 코일이 끊기는 온도, sim/nonlinear/failure.ts).
   * 없으면 정격 온도 + 여유로 추정. 유닛 설계는 보빈·접착 등급과 선재 녹는점으로 채운다 (design/parts).
   */
  readonly coilFailC?: number
}

/** 압축 드라이버의 앞부분 */
export interface CompressionSection {
  /** 출구 (= 혼 목) 지름 [m] (1" = 0.0254, 1.4", 2") */
  readonly exitDiameter: number
  /** 진동판 앞 압축 챔버 부피 [m³] (위상 플러그 앞 얇은 틈) */
  readonly chamberVolume: number
  /** 위상 플러그 통로 평균 길이 [m] (진동판 → 출구) */
  readonly phasePlugLength: number
}

// ---------------------------------------------------------------------------
// 혼·웨이브가이드
// ---------------------------------------------------------------------------

/**
 * 혼 벽 모양 (목 → 입 단면적 S(x) 변화). 물리는 src/sim/horn (Webster 혼 방정식).
 *   conical: 원뿔 (S ∝ x²)
 *   exponential: 지수 S = S_t·e^{m·x} (차단 f_c = c·m/(4π))
 *   hyperbolic: Salmon 쌍곡-지수 S = S_t·(cosh(x/x₀) + T·sinh(x/x₀))², T = hyperbolicT (0–1, 1 이면 지수)
 *   tractrix: 트랙트릭스 (구면 파면, 입에서 벽이 축과 90°)
 *   oblateSpheroidal: 납작 회전타원 웨이브가이드 (목에서 벽 기울기 0 으로 매끈하게 시작 — 돔 트위터 웨이브가이드)
 *   constantDirectivity: 정지향성 혼 (목 근처 지수 + 입 쪽 곧은 벽 = 덮는 각 유지, 주로 사각 입)
 *   spherical: 구면파 혼 (큰 둥근 입이 바깥으로 말림 — 돌출형 대형 미드 혼)
 */
export type HornProfile =
  | 'conical'
  | 'exponential'
  | 'hyperbolic'
  | 'tractrix'
  | 'oblateSpheroidal'
  | 'constantDirectivity'
  | 'spherical'

export interface HornSpec {
  readonly profile: HornProfile
  /** 목 지름 [m] (드라이버 쪽). 드라이버 앞 혼이면 진동판 (또는 압축 드라이버 출구) 크기와 맞춘다 */
  readonly throatDiameter: number
  /** 입 크기 [m]: 가로 (장착면 u) × 세로 (v). 둥근 입이면 같게 */
  readonly mouthWidth: number
  readonly mouthHeight: number
  /** 목 → 입 경로 길이 [m] (접은 혼은 펼친 길이) */
  readonly length: number
  /** hyperbolic 의 T (기본 0.7). 다른 형상은 무시 */
  readonly hyperbolicT?: number
  /** 설계 덮는 각 [°] 가로·세로 (constantDirectivity·conical·oblateSpheroidal). 없으면 입 크기·길이에서 계산 */
  readonly coverage?: readonly [number, number]
  /** 접음: 경로는 length 그대로, 외형만 상자 안에 접어 넣음 (접힘 모서리의 고역 반사는 모델 밖) */
  readonly folded?: boolean
  /**
   * 여러 구간을 이어 붙인 혼 (목 → 입 순서). 있으면 profile·hyperbolicT 대신 이 구간들이 단면 S(x) 를 정한다.
   * 일관성 규칙 (persist·ops 가 맞춰 줌): length = Σ 구간 length, 입 (mouthWidth·mouthHeight) = 마지막 구간 끝 크기,
   * 첫 구간 시작 = throatDiameter (원). profile 은 대표 형상 (화면 표시·지향성 기본값) 으로 남긴다.
   */
  readonly sections?: readonly HornSection[]
}

/**
 * 혼 구간 모양.
 *   straight: 곧은 관 (단면 일정 — 시작 크기 = 끝 크기여야 함), conical: 원뿔,
 *   exponential: 지수, hyperbolic: 쌍곡 (hyperbolicT)
 */
export type HornSectionProfile = 'straight' | 'conical' | 'exponential' | 'hyperbolic'

/** 혼 한 구간. 단면은 가로 × 세로 (둥글면 같게) */
export interface HornSection {
  readonly profile: HornSectionProfile
  /** 구간 길이 [m] */
  readonly length: number
  /** 구간 끝 가로·세로 [m] */
  readonly endWidth: number
  readonly endHeight: number
  /**
   * 구간 시작 가로·세로 [m]. 없으면 앞 구간의 끝 (첫 구간은 목 지름).
   * 앞 구간 끝과 다르면 그 자리에서 단면이 갑자기 바뀐다 (턱·확장실 — 압력·체적속도 연속으로 계산)
   */
  readonly startWidth?: number
  readonly startHeight?: number
  /** hyperbolic 의 T (기본 0.7) */
  readonly hyperbolicT?: number
}

/**
 * 드라이버 앞 혼·웨이브가이드 (앞면 로딩). 혼 축 = 장착 법선, 축 위치 = 장착 uv.
 * protrusion = 혼 길이 중 장착면 바깥으로 튀어나온 길이 [m]:
 *   0 = 입이 장착면과 같은 높이, 혼 몸통과 드라이버는 상자 안으로 들어감 (웨이브가이드·매립 혼)
 *   length = 혼 전체가 상자 밖에 나와 있고 목이 장착면 (돌출형 혼)
 * 상자 안에 든 몸통 부피는 B면 챔버에서 뺀다.
 */
export interface DriverHorn {
  readonly spec: HornSpec
  readonly protrusion: number
}

/**
 * 동축 유닛의 고역부 (보통 LF 콘 중심의 트위터). 뒤는 항상 자체 밀폐 (T/S 에 포함).
 * 장착 위치·방향은 LF 와 같고, 음향 중심 깊이만 다르다.
 */
export interface CoaxialSection {
  readonly name: string
  readonly role: DriverRole
  /** HF T/S (SI) */
  readonly ts: DriverModel['ts']
  readonly diaphragm: 'cone' | 'dome' | 'ribbon'
  /** HF 음향 중심이 장착면보다 뒤로 들어간 거리 [m] (LF 콘 안쪽이라 0 이 아닐 수 있음) */
  readonly acousticCenterDepth: number
  /** HF 진동판 재질·두께 (없으면 강체 피스톤) */
  readonly material?: DiaphragmSpec
  /** HF 큰 신호 파라미터 (없으면 기본값) */
  readonly nonlinear?: NonlinearSpec
}

interface ConnectorBase {
  readonly id: string
  readonly name: string
  readonly mount: Mount
  /** A면 (앞) 이 닿는 곳. face 배치면 보통 outside */
  readonly sideA: Side
  /** B면 (뒤) 이 닿는 곳 */
  readonly sideB: Side
}

export interface DriverConnector extends ConnectorBase {
  readonly kind: 'driver'
  readonly modelId: string
  /**
   * 뒤집어 장착 (자석이 바깥으로). 진동판 앞이 B면 쪽을 향한다.
   * 아이소배릭 클램셸(얼굴 마주보기) 이나 푸시풀에서 사용.
   */
  readonly reversed: boolean
  /** 크로스오버 네트워크에서 이 드라이버의 + / − 단자 노드 (동축이면 LF 단자) */
  readonly terminals: { readonly plus: string; readonly minus: string }
  /** 동축 유닛의 HF 단자 노드. 모델에 coaxial 이 있으면 필수, 없으면 넣지 않음 */
  readonly hfTerminals?: { readonly plus: string; readonly minus: string }
  /** 진동판 앞 혼·웨이브가이드 (없으면 맨 배플). 동축 유닛에는 붙이지 않는다 */
  readonly horn?: DriverHorn
}

/**
 * 상자 속 혼 통로 (백로드 혼, 나팔 포트, 접힌 저음 혼): 목 = B면 쪽 (챔버), 입 = A면 쪽 (보통 바깥).
 * 장착 uv = 입 중심. 몸통은 장착 법선 반대로 상자 안에 (folded 면 접어서) 든다 — 포트와 같은 규약.
 */
export interface HornConnector extends ConnectorBase {
  readonly kind: 'horn'
  readonly spec: HornSpec
}

export interface PortConnector extends ConnectorBase {
  readonly kind: 'port'
  /**
   * 단면 (count 는 쓰지 않음 — 포트 여러 개는 연결체 여러 개로).
   * 사각이면 장착면 위에서 width = u 방향, height = v 방향 (geometry.footprint)
   */
  readonly crossSection: PortCrossSection
  /** 관 물리 길이 [m] */
  readonly length: number
}

export interface PassiveRadiatorConnector extends ConnectorBase {
  readonly kind: 'pr'
  readonly Sd: number
  /** 공기 제외 진동 질량 [kg] */
  readonly Mmd: number
  readonly Cms: number
  readonly Qms: number
  readonly addedMass: number
  readonly Xmax: number
  /** 프레임 바깥 지름 [m] (배치·충돌 검사용) */
  readonly frameDiameter: number
}

export type Connector = DriverConnector | PortConnector | PassiveRadiatorConnector | HornConnector

// ---------------------------------------------------------------------------
// 전기
// ---------------------------------------------------------------------------

/** 크로스오버 소자. 노드 이름은 자유 문자열, 'gnd' 는 공통 접지(앰프 −) */
export type CrossoverPart =
  | { readonly id: string; readonly kind: 'R'; readonly a: string; readonly b: string; readonly ohms: number }
  | {
      readonly id: string
      readonly kind: 'L'
      readonly a: string
      readonly b: string
      readonly henries: number
      /** 코일 직류 저항 [Ω] */
      readonly dcr: number
    }
  | {
      readonly id: string
      readonly kind: 'C'
      readonly a: string
      readonly b: string
      readonly farads: number
      /** 등가 직렬 저항 [Ω] */
      readonly esr: number
    }

export interface ElectricalNetwork {
  /** 앰프 + 출력이 연결된 노드 (앰프 − 는 'gnd'). channels 가 있으면 쓰지 않음 */
  readonly ampNode: string
  readonly parts: readonly CrossoverPart[]
  /**
   * 액티브 구성: 앰프 채널 여러 개. 있으면 ampNode 대신 채널마다 독립 앰프(전압원 + 소스 임피던스)가
   * 자기 노드를 구동하고, 입력 신호는 채널 DSP 를 거친다. 채널 노드 뒤에 패시브 소자(parts)를 더 둘 수도 있다.
   */
  readonly channels?: readonly AmpChannel[]
}

/** 액티브 앰프 채널: 입력(drive.voltage) → DSP 체인 → 게인·지연·극성 → 앰프 → node */
export interface AmpChannel {
  readonly id: string
  readonly name: string
  /** 이 채널 앰프 + 출력 노드 (− 는 'gnd'). 채널끼리 겹치면 안 됨 */
  readonly node: string
  /** 순서대로 곱하는 필터 블록 */
  readonly dsp: readonly DspBlock[]
  /** 채널 게인 [dB] */
  readonly gainDb: number
  /** 지연 [s] (시간 정렬용) */
  readonly delay: number
  /** 극성 반전 */
  readonly invert: boolean
}

/**
 * DSP 필터 블록 (아날로그 원형을 jω 에서 계산 — 샘플링·워핑은 무시하는 근사).
 *   highpass/lowpass: alignment·order 로 정렬 (linkwitz-riley 는 짝수 차수)
 *   peak/lowshelf/highshelf: 이퀄라이저 (RBJ 쿡북 아날로그 원형)
 *   allpass: 2차 올패스 (위상만)
 *   linkwitz: 링크위츠 변환 — 밀폐형의 지금 공진 (freq = f₀, q = Q₀) 을 목표 (targetFreq, targetQ) 로 옮기는 2차 EQ
 *     H(s) = (s² + (ω₀/Q₀)s + ω₀²)/(s² + (ω_p/Q_p)s + ω_p²). 저음 끝 게인 (f₀/f_p)² (= 40·log₁₀(f₀/f_p) dB), 고음 끝 1.
 */
export type DspBlock =
  | {
      readonly kind: 'highpass' | 'lowpass'
      readonly alignment: 'butterworth' | 'linkwitz-riley' | 'bessel'
      readonly order: number
      /** 차단 주파수 [Hz] */
      readonly freq: number
    }
  | { readonly kind: 'peak'; readonly freq: number; readonly gainDb: number; readonly q: number }
  | { readonly kind: 'lowshelf' | 'highshelf'; readonly freq: number; readonly gainDb: number; readonly q: number }
  | { readonly kind: 'allpass'; readonly freq: number; readonly q: number }
  | {
      readonly kind: 'linkwitz'
      /** 지금 공진 f₀ [Hz] (밀폐 상자 안 우퍼의 fc) */
      readonly freq: number
      /** 지금 Q₀ (밀폐 상자의 Qtc) */
      readonly q: number
      /** 목표 공진 f_p [Hz] */
      readonly targetFreq: number
      /** 목표 Q_p */
      readonly targetQ: number
    }

export interface DriveSetup {
  /** 앰프 출력 전압 [V RMS] */
  readonly voltage: number
  readonly amplifier: { readonly dampingFactor: number }
  /** null = 이상적 연결 (0 Ω) */
  readonly cable: CableSpec | null
}

// ---------------------------------------------------------------------------
// 장면
// ---------------------------------------------------------------------------

export interface ListeningSetup {
  /** 측정/청취 마이크 위치 [m] (월드). 기본: 기준 드라이버 축 위 1 m */
  readonly position: Vec3
}

/**
 * 방 면 재질 (주파수별 흡음률 표는 src/room 모듈).
 *   concrete: 벽지·페인트 바른 콘크리트 (한국 아파트 내력벽·슬래브)
 *   gypsum: 석고보드 + 뒤 공기층 (경량 칸막이·천장) — 판 진동으로 저역을 조금 먹는다
 *   woodFloor: 콘크리트 위 마루, carpet: 콘크리트 위 카펫, glass: 창유리 (저역에서 판 진동)
 *   curtain: 벽에서 띄운 두꺼운 커튼, absorber: 다공질 흡음 패널 (≈ 50 mm), bassTrap: 두꺼운 저역 흡음 (≈ 200 mm)
 */
export type RoomSurfaceMaterialId =
  | 'concrete'
  | 'gypsum'
  | 'woodFloor'
  | 'carpet'
  | 'glass'
  | 'curtain'
  | 'absorber'
  | 'bassTrap'

/**
 * 방 안 가구·사람 (흡음만 본다 — 위치·반사 가림은 모델 밖). 옥타브별 등가 흡음 면적 표는 src/room 모듈.
 *   sofa: 천 소파 (3인), armchair: 천 1인 의자, bed: 침대 (매트리스 + 이불),
 *   bookshelf: 책이 찬 책장 (약한 흡음·확산), rug: 바닥 러그 (≈ 2 × 3 m), person: 앉은 사람
 */
export type RoomFurnitureId = 'sofa' | 'armchair' | 'bed' | 'bookshelf' | 'rug' | 'person'

export interface RoomFurniture {
  readonly item: RoomFurnitureId
  /** 개수 (0 이상 정수) */
  readonly count: number
}

/**
 * 직육면체 방. 스피커(상자·청취점)는 월드 좌표 그대로 두고 방을 옮겨 배치한다.
 * 면 이름은 FaceId 와 같은 축 규약: −y = 바닥, +y = 천장. 스피커가 +z 쪽 청취자를 보면 −z 면이 스피커 뒷벽.
 */
export interface RoomSpec {
  /** 방 안쪽 치수 [m]: x 폭, y 천장 높이, z 깊이 */
  readonly size: Vec3
  /** 방 최소 모서리 (−x 벽, 바닥, −z 벽이 만나는 점) 의 월드 좌표 [m] */
  readonly origin: Vec3
  /** 면별 재질 */
  readonly surfaces: Readonly<Record<FaceId, RoomSurfaceMaterialId>>
  /** 가구·사람 (없으면 빈 방). 같은 item 은 한 번만 */
  readonly furniture?: readonly RoomFurniture[]
}

export interface SpeakerScene {
  readonly version: 1
  readonly name: string
  readonly enclosures: readonly Enclosure[]
  readonly chambers: readonly Chamber[]
  readonly connectors: readonly Connector[]
  readonly network: ElectricalNetwork
  readonly drive: DriveSetup
  readonly listening: ListeningSetup
  /** 장면에서 쓰는 드라이버 모델 (라이브러리 사본) */
  readonly driverModels: readonly DriverModel[]
  /** 청취 방 (없으면 자유 공간·반공간만) */
  readonly room?: RoomSpec
  /** 그릴 (없으면 맨 배플) */
  readonly grilles?: readonly Grille[]
}
