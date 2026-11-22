/**
 * 혼·웨이브가이드 프리셋 (순수 데이터). 치수는 장르별 대표값 — 특정 제품 복제가 아니라 "그런 계열" 의 전형.
 * 물리 검증·미세 조정은 혼 물리 작업 (src/sim/horn) 이 테스트와 함께 한다 (값을 바꾸면 근거를 주석에).
 */
import type { DriverHorn, HornSpec } from './types'

export interface DriverHornPreset {
  readonly id: string
  readonly label: string
  /** 한 줄 설명 (설명창 plain 에 쓸 수 있게 쉬운 말) */
  readonly note: string
  readonly horn: DriverHorn
}

export interface HornPassagePreset {
  readonly id: string
  readonly label: string
  readonly note: string
  readonly spec: HornSpec
}

/** 드라이버 앞에 붙이는 혼·웨이브가이드 */
export const DRIVER_HORN_PRESETS: readonly DriverHornPreset[] = [
  {
    id: 'waveguideOS',
    label: '얕은 웨이브가이드 (돔 트위터)',
    note: '돔 트위터 둘레의 얕은 깔때기. 퍼짐을 우퍼와 맞추고 낮은 교차를 돕습니다.',
    // 25 mm 돔 + 서라운드 ≈ 28 mm 목, 입 180 mm, 깊이 45 mm, 덮는 각 ≈ 90° (배플 매립)
    horn: {
      spec: { profile: 'oblateSpheroidal', throatDiameter: 0.028, mouthWidth: 0.18, mouthHeight: 0.18, length: 0.045, coverage: [90, 90] },
      protrusion: 0,
    },
  },
  {
    id: 'tractrixTweeter',
    label: '트랙트릭스 혼 트위터 (압축 드라이버)',
    note: '압축 드라이버에 물리는 트랙트릭스 혼. 감도가 매우 높고 소리를 앞으로 모읍니다.',
    // 1" 출구, 입 220 × 120 mm, 길이 110 mm, 덮는 각 ≈ 90° × 60°
    horn: {
      spec: { profile: 'tractrix', throatDiameter: 0.0254, mouthWidth: 0.22, mouthHeight: 0.12, length: 0.11, coverage: [90, 60] },
      protrusion: 0,
    },
  },
  {
    id: 'cdHorn',
    label: '정지향성 혼 (압축 드라이버)',
    note: '넓은 대역에서 퍼지는 각도를 거의 일정하게 유지하는 스튜디오·무대용 혼입니다.',
    // 1" 출구, 입 320 × 180 mm, 길이 180 mm, 덮는 각 90° × 50°
    horn: {
      spec: { profile: 'constantDirectivity', throatDiameter: 0.0254, mouthWidth: 0.32, mouthHeight: 0.18, length: 0.18, coverage: [90, 50] },
      protrusion: 0,
    },
  },
  {
    id: 'exponentialMid',
    label: '지수 미드 혼 (2" 출구)',
    note: '중역을 맡는 큰 지수 혼. 반쯤 상자 밖으로 튀어나옵니다.',
    // 2" 출구, 입 400 × 250 mm, 길이 450 mm, 그중 200 mm 돌출
    horn: {
      spec: { profile: 'exponential', throatDiameter: 0.05, mouthWidth: 0.4, mouthHeight: 0.25, length: 0.45 },
      protrusion: 0.2,
    },
  },
  {
    id: 'sphericalMid',
    label: '구면파 대형 미드 혼 (돌출)',
    note: '상자 밖으로 통째로 튀어나온 거대한 둥근 혼. 콘 미드를 목에 물립니다.',
    // 5" 콘 → 목 90 mm, 입 지름 550 mm, 길이 400 mm 전부 돌출
    horn: {
      spec: { profile: 'spherical', throatDiameter: 0.09, mouthWidth: 0.55, mouthHeight: 0.55, length: 0.4 },
      protrusion: 0.4,
    },
  },
]

/** 상자 속 혼 통로 (HornConnector) */
export const HORN_PASSAGE_PRESETS: readonly HornPassagePreset[] = [
  {
    id: 'flaredPort',
    label: '나팔 포트',
    note: '입구 쪽이 넓어지는 포트. 같은 튜닝에서 바람 소리가 줄어듭니다.',
    // 목 50 mm → 입 100 mm, 길이 120 mm (지수)
    spec: { profile: 'exponential', throatDiameter: 0.05, mouthWidth: 0.1, mouthHeight: 0.1, length: 0.12 },
  },
  {
    id: 'backLoaded',
    label: '백로드 혼 (풀레인지 뒤)',
    note: '드라이버 뒷소리를 긴 접힌 혼으로 끌어내 저음을 보탭니다.',
    // 목 60 mm (≈ 28 cm²) → 입 300 × 150 mm, 펼친 길이 1.8 m, 쌍곡 T = 0.6, 접음
    spec: { profile: 'hyperbolic', throatDiameter: 0.06, mouthWidth: 0.3, mouthHeight: 0.15, length: 1.8, hyperbolicT: 0.6, folded: true },
  },
  {
    id: 'foldedBassHorn',
    label: '접힌 저음 혼',
    note: '아주 긴 혼을 상자 안에 접어 넣은 저음 혼. 크고 무겁지만 효율이 높습니다.',
    // 목 120 mm → 입 600 × 400 mm, 펼친 길이 3 m, 쌍곡 T = 0.6, 접음
    spec: { profile: 'hyperbolic', throatDiameter: 0.12, mouthWidth: 0.6, mouthHeight: 0.4, length: 3, hyperbolicT: 0.6, folded: true },
  },
]
