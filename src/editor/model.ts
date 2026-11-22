/**
 * 에디터 공용 타입·기본값. 장면 데이터 자체는 src/scene/types.ts 의 SpeakerScene 그대로 쓴다.
 */
import type { FaceId, HornConnector, PassiveRadiatorConnector, PortConnector } from '../scene/types'
import type { CableSpec } from '../sim/cable'

/** 선택 대상. 상자는 면(face)까지 고를 수 있다 ("선택한 면에 추가" 기준) */
export type Selection =
  | { readonly kind: 'enclosure'; readonly id: string; readonly face?: FaceId }
  | { readonly kind: 'divider'; readonly enclosureId: string; readonly id: string }
  | { readonly kind: 'connector'; readonly id: string }
  | { readonly kind: 'chamber'; readonly id: string }
  | { readonly kind: 'grille'; readonly id: string }
  | null

/** 연결체를 붙일 자리 (uv 제외) */
export type MountTarget =
  | { readonly kind: 'face'; readonly enclosureId: string; readonly face: FaceId }
  | { readonly kind: 'divider'; readonly enclosureId: string; readonly dividerId: string }

/** 새 연결체의 종류별 값 (id·배치·양면 제외) */
export type ConnectorTemplate =
  | { readonly kind: 'driver'; readonly modelId: string }
  | Pick<PortConnector, 'kind' | 'crossSection' | 'length'>
  | Pick<PassiveRadiatorConnector, 'kind' | 'Sd' | 'Mmd' | 'Cms' | 'Qms' | 'addedMass' | 'Xmax' | 'frameDiameter'>
  | Pick<HornConnector, 'kind' | 'spec'>

export const FACES: readonly FaceId[] = ['+z', '-z', '+x', '-x', '+y', '-y']

/** 면 이름 (상자 로컬 기준) */
export const FACE_LABEL: Readonly<Record<FaceId, string>> = {
  '+z': '앞면 (+z)',
  '-z': '뒷면 (−z)',
  '+x': '오른쪽 면 (+x)',
  '-x': '왼쪽 면 (−x)',
  '+y': '윗면 (+y)',
  '-y': '아랫면 (−y)',
}

/** 끌기·화살표 이동 기본 격자 [m] */
export const SNAP = 0.005
/** Shift 를 누른 끌기 격자 [m] */
export const FINE_SNAP = 0.001

/** 원형 포트 기본값: 지름 50 mm, 관 길이 120 mm */
export const DEFAULT_ROUND_PORT: ConnectorTemplate = {
  kind: 'port',
  crossSection: { shape: 'round', diameter: 0.05 },
  length: 0.12,
}

/** 사각(슬롯) 포트 기본값: 150 × 30 mm, 관 길이 150 mm */
export const DEFAULT_RECT_PORT: ConnectorTemplate = {
  kind: 'port',
  crossSection: { shape: 'rect', width: 0.15, height: 0.03 },
  length: 0.15,
}

/** 8" 패시브 라디에이터 기본값 (sim 테스트와 같은 값): fs,pr = 1/(2π√(M·Cms)) ≈ 30 Hz */
export const DEFAULT_PR: ConnectorTemplate = {
  kind: 'pr',
  Sd: 0.0214,
  Mmd: 0.06,
  Cms: 0.4e-3,
  Qms: 10,
  addedMass: 0,
  Xmax: 0.008,
  frameDiameter: 0.21,
}

/** 케이블을 켤 때 기본값: 구리 단선 2.5 mm², 한쪽 3 m, 선간 4 mm */
export const DEFAULT_CABLE: CableSpec = {
  material: 'copper',
  length: 3,
  area: 2.5e-6,
  spacing: 4e-3,
  stranding: { kind: 'solid' },
}
