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
// 연결체
// ---------------------------------------------------------------------------

export type DriverRole = 'woofer' | 'midrange' | 'tweeter' | 'fullrange' | 'subwoofer'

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
  }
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
  /** 크로스오버 네트워크에서 이 드라이버의 + / − 단자 노드 */
  readonly terminals: { readonly plus: string; readonly minus: string }
}

export interface PortConnector extends ConnectorBase {
  readonly kind: 'port'
  /** 단면 (count 는 쓰지 않음 — 포트 여러 개는 연결체 여러 개로) */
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

export type Connector = DriverConnector | PortConnector | PassiveRadiatorConnector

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
  /** 앰프 + 출력이 연결된 노드 (앰프 − 는 'gnd') */
  readonly ampNode: string
  readonly parts: readonly CrossoverPart[]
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
}
