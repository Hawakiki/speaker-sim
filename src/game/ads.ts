/**
 * 과장광고 목록 (광고 문구 카탈로그). 판정 (물리로 들통) 은 adJudge.ts — 화면은 이 파일만 불러도 된다 (무거운 계산 없음).
 * 실제 상표·제품명은 쓰지 않는다 (패러디 이름만). 'goatSpeaker' 문구는 사용자가 본 광고 원문 그대로.
 */
export type AdGroup = 'power' | 'frequency' | 'circuit' | 'material' | 'lifestyle'

export interface AdDef {
  /** 화면 문구 ({v} = AdClaim.value 자리) */
  readonly text: string
  /** 무엇을 주장하는지 (초보자용 한 문장) */
  readonly meaning: string
  /** value 를 받는 문구면 그 단위·설명 */
  readonly valueLabel?: string
  /** value 기본값 (문구를 처음 고를 때) */
  readonly defaultValue?: number
  /** 화면 묶음 */
  readonly group?: AdGroup
}

export const AD_GROUP_LABEL: Readonly<Record<AdGroup, string>> = {
  power: '출력 숫자',
  frequency: '주파수·해상도',
  circuit: '회로·배선 신비주의',
  material: '재질 워싱',
  lifestyle: '감성·권위',
}

export const AD_CATALOG: Readonly<Record<string, AdDef>> = {
  // --- 출력 ---------------------------------------------------------------------
  pmpoPower: {
    text: 'PMPO {v}W',
    meaning: '정의가 없는 "순간 최대 음악 출력" 숫자입니다. 회사마다 계산법이 달라 아무 숫자나 쓸 수 있습니다.',
    valueLabel: 'W',
    defaultValue: 3000,
    group: 'power',
  },
  peakPower: { text: 'PEAK {v}W', meaning: '순간 최대 출력 숫자를 크게 적는 광고입니다.', valueLabel: 'W', defaultValue: 1000, group: 'power' },
  maxWatts: { text: 'MAX {v}W', meaning: '"최대" 라는 말만 붙인 출력 숫자입니다. 얼마나 오래 버티는지는 안 적습니다.', valueLabel: 'W', defaultValue: 800, group: 'power' },
  fuseSum: {
    text: '총 출력 {v}W',
    meaning: '앰프 퓨즈 전류 × 전압을 채널마다 다 더한 숫자입니다. 퓨즈는 끊어지는 한계일 뿐 출력이 아닙니다.',
    valueLabel: 'W',
    defaultValue: 2400,
    group: 'power',
  },
  carAudio: {
    text: 'SUBWOOFER CAR AUDIO {v}W',
    meaning: '자동차 12 V 전기로 그만큼 출력을 낸다는 카오디오 광고입니다.',
    valueLabel: 'W',
    defaultValue: 20000,
    group: 'power',
  },
  goatSpeaker: {
    text: '60인치 20000W XMAX 1M speaker SPL 1000dB GOAT SPEAKER CREATE SEXY CRAZY CAR AUDIO WOOFER',
    meaning: '실제로 본 광고 원문입니다. 숫자 하나하나가 물리 법칙에 도전합니다.',
    group: 'power',
  },
  // --- 주파수·해상도 -----------------------------------------------------------
  dspFlat20Hz: {
    text: 'DSP 보정으로 20 Hz 까지 플랫!',
    meaning: '디지털 이퀄라이저로 저음을 끌어올려 20 Hz 까지 평탄하다는 주장입니다. 큰 소리에서도 그런지는 안 적습니다.',
    group: 'frequency',
  },
  hqResBadge: {
    text: 'HQ-RES™ 초고해상도 인증',
    meaning: '고해상도 인증 마크를 흉내 낸 배지입니다. 진짜 인증들은 초음파 40 kHz 까지 소리가 나야 줍니다.',
    group: 'frequency',
  },
  range5to50k: { text: '5 Hz – 50 kHz 재생', meaning: '사람이 못 듣는 아주 낮은 소리부터 박쥐 소리까지 다 낸다는 주장입니다.', group: 'frequency' },
  // --- 회로·배선 ---------------------------------------------------------------
  phantomPhaseNetwork: {
    text: '팬텀 위상 정렬 네트워크™',
    meaning: '크로스오버에 위상을 맞추는 특별한 회로가 들어 있다는 주장입니다.',
    group: 'circuit',
  },
  cableDirection: { text: '방향성 케이블 — 화살표 방향으로 연결하세요', meaning: '전선에 방향이 있어 거꾸로 꽂으면 소리가 나빠진다는 주장입니다.', group: 'circuit' },
  ofcSilverWiring: { text: '6N 무산소 동·순은 내부 배선', meaning: '아주 순수한 구리·은 선으로 내부 배선을 해 소리가 좋아진다는 주장입니다.', group: 'circuit' },
  audioGradeCaps: { text: '오디오 등급 콘덴서', meaning: '크로스오버 콘덴서가 "오디오 전용 고급품" 이라 소리가 다르다는 주장입니다.', group: 'circuit' },
  cryoTreated: { text: '−196 °C 극저온 동결 처리', meaning: '부품을 액체 질소로 얼렸다 녹여 소리가 좋아졌다는 주장입니다.', group: 'circuit' },
  // --- 재질 워싱 ---------------------------------------------------------------
  berylliumCoat: { text: '베릴륨 코팅 진동판', meaning: '아주 비싸고 가벼운 금속 베릴륨을 썼다는 느낌을 주는 문구입니다.', group: 'material' },
  diamondCoat: { text: '다이아몬드 코팅 진동판', meaning: '가장 단단한 재료 다이아몬드를 썼다는 느낌을 주는 문구입니다.', group: 'material' },
  grapheneCoat: { text: '그래핀 진동판', meaning: '탄소 원자 한 겹짜리 꿈의 신소재를 썼다는 문구입니다.', group: 'material' },
  titaniumCoat: { text: '티타늄 코팅 진동판', meaning: '가볍고 단단한 티타늄을 썼다는 느낌을 주는 문구입니다.', group: 'material' },
  auAgPdAlloy: { text: '금-은-팔라듐 3중 합금 보이스 코일', meaning: '귀금속 세 가지를 섞은 선으로 코일을 감았다는 주장입니다.', group: 'material' },
  gotldPlated: { text: 'Gotld-Plated 단자 (업계 최초 신소재)', meaning: '실제 광고의 오타 "Gold → Gotld" 를 업계 최초 신소재로 승격한 문구입니다.', group: 'material' },
  // --- 감성·권위 ---------------------------------------------------------------
  burnIn200h: { text: '번인 200시간 필수', meaning: '새 스피커는 200시간 길들여야 제소리가 난다는 주장입니다.', group: 'lifestyle' },
  grammophyTuned: { text: '그래모피 어워드 수상 엔지니어 튜닝', meaning: '유명한 상을 받은 엔지니어가 소리를 맞췄다는 권위 마케팅입니다.', group: 'lifestyle' },
  militaryGrade: { text: '군용 등급 (MIL 규격)', meaning: '군대에서 쓰는 튼튼한 규격을 통과했다는 주장입니다.', group: 'lifestyle' },
  quantumSound: { text: '양자 공명 사운드 기술', meaning: '"양자" 라는 말을 붙여 첨단 과학처럼 보이게 하는 문구입니다.', group: 'lifestyle' },
  handmadeLimited: { text: '장인 수작업 한정판 {v}대', meaning: '장인이 손으로 만든 적은 수량이라 귀하다는 주장입니다.', valueLabel: '대', defaultValue: 500, group: 'lifestyle' },
  heavyPremium: { text: '무게 {v} kg — 무거울수록 고급', meaning: '무거운 스피커가 좋은 스피커라는 주장입니다.', valueLabel: 'kg', defaultValue: 30, group: 'lifestyle' },
}

/** 문구 완성 ({v} 자리 채움) */
export function adText(id: string, value?: number): string {
  const d = AD_CATALOG[id]
  if (!d) return id
  const v = value ?? d.defaultValue
  return d.text.replace('{v}', v === undefined ? '?' : String(v))
}
