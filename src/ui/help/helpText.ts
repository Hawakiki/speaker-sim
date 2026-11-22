/**
 * 초보자용 옵션 설명 (WCAG 3.1.5 읽기 수준, 3.1.4 약어 풀이).
 * 식은 src/sim/** (driver, vented, passiveRadiator, boxFill, cable) 와 src/ui/design.ts 의 계산과 일치해야 한다.
 */
export interface HelpEntry {
  /** 화면 라벨 */
  readonly term: string
  /** 약어 풀이 + 원어. 원어는 끝의 괄호 안에 둔다 */
  readonly full: string
  /** 쉬운 설명 1~2문장 */
  readonly plain: string
  /** 값을 올리거나 내리면 생기는 일 */
  readonly effect: string
  /** 흔한 범위 */
  readonly typical: string
}

export const HELP_TEXT = {
  // ---- 드라이버 ----
  preset: {
    term: '프리셋',
    full: '미리 맞춰 둔 값 묶음 (Preset)',
    plain: '스피커 유닛 하나의 값을 한꺼번에 채웁니다. 목록의 제품은 모두 가상입니다.',
    effect: '고르면 아래 드라이버 값이 모두 바뀝니다. 값을 하나라도 고치면 "사용자 드라이버"가 됩니다.',
    typical: '6.5·8인치 우퍼, 10인치 서브우퍼, 4인치 풀레인지가 있습니다.',
  },
  Fs: {
    term: 'Fs',
    full: '자유 공진 주파수 (Free-air resonance frequency)',
    plain: '진동판이 가장 잘 흔들리는 주파수입니다. 박스 없이 허공에 매단 상태에서 잽니다.',
    effect: '낮을수록 더 낮은 저음까지 냅니다. 다른 값이 같다면 효율 η₀ 는 Fs³ 에 비례해 줄어듭니다.',
    typical: '우퍼는 보통 20~60 Hz, 작은 풀레인지는 60~150 Hz 입니다.',
  },
  Qms: {
    term: 'Qms',
    full: '기계적 Q 값 (Mechanical Q factor)',
    plain: '진동판을 잡아 주는 고무와 댐퍼가 떨림을 얼마나 덜 막는지 나타냅니다. Q 는 "울림이 오래가는 정도"입니다.',
    effect: '클수록 기계적 제동이 약합니다. 임피던스 봉우리는 약 Re·(1 + Qms/Qes) 까지 높아집니다.',
    typical: '보통 2~10 입니다.',
  },
  Qes: {
    term: 'Qes',
    full: '전기적 Q 값 (Electrical Q factor)',
    plain: '자석과 코일이 전기로 진동판을 얼마나 덜 붙잡는지 나타냅니다. 작을수록 꽉 붙잡습니다.',
    effect: '낮추면 공진의 울림이 줄고 효율이 오릅니다 (η₀ 는 1/Qes 에 비례). 너무 낮으면 저음이 가늘어집니다.',
    typical: '보통 0.2~1 입니다.',
  },
  Vas: {
    term: 'Vas',
    full: '등가 컴플라이언스 부피 (Equivalent compliance volume)',
    plain: '진동판 서스펜션과 똑같이 말랑한 공기의 부피입니다. 컴플라이언스는 "잘 휘는 정도"입니다.',
    effect: '클수록 서스펜션이 부드럽습니다. 같은 박스면 α 가 커져 fc 와 Qtc 가 오릅니다. η₀ 는 Vas 에 비례합니다.',
    typical: '6.5인치 우퍼는 보통 10~40 L, 10인치는 40~150 L 입니다.',
  },
  Re: {
    term: 'Re',
    full: '보이스코일 직류 저항 (DC resistance of the voice coil)',
    plain: '코일 전선 자체의 저항입니다. 멀티미터로 재면 나오는 값입니다.',
    effect: '전압이 같으면 Re 가 작을수록 전류와 전력이 커집니다. 그래서 2.83 V 감도가 오릅니다.',
    typical: '4 Ω 유닛은 약 3~3.6 Ω, 8 Ω 유닛은 약 5.5~7 Ω 입니다.',
  },
  Le: {
    term: 'Le',
    full: '보이스코일 인덕턴스 (Voice coil inductance)',
    plain: '코일이 빠르게 바뀌는 전류를 막는 성질입니다. 높은 소리일수록 더 많이 막습니다.',
    effect: '클수록 고음에서 임피던스가 오르고 소리가 줄어듭니다. 대략 Re/(2π·Le) 보다 높은 곳부터입니다.',
    typical: '보통 0.05~2 mH 입니다. 0 이면 이 효과를 끕니다.',
  },
  Sd: {
    term: 'Sd',
    full: '유효 진동판 면적 (Effective diaphragm area)',
    plain: '공기를 밀어내는 진동판의 넓이입니다. 테두리 고무의 절반쯤까지 셉니다.',
    effect: '다른 값이 같을 때 넓을수록 같은 소리에 덜 움직입니다 (편심은 1/Sd 에 비례). 감도는 그대로입니다.',
    typical: '4인치 약 50 cm², 6.5인치 약 130 cm², 10인치 약 330 cm² 입니다.',
  },
  Xmax: {
    term: 'Xmax',
    full: '최대 선형 편심 (Maximum linear excursion)',
    plain: '진동판이 한쪽으로 깨끗하게 움직일 수 있는 거리입니다. 편심은 "제자리에서 벗어난 거리"입니다.',
    effect: '그래프의 Xmax 선만 바뀝니다. 이 시뮬레이션은 선을 넘어도 소리를 일그러뜨리지 않습니다.',
    typical: '풀레인지는 1~3 mm, 우퍼는 4~8 mm, 서브우퍼는 10 mm 이상입니다.',
  },

  // ---- 인클로저 ----
  sealed: {
    term: '밀폐형',
    full: '밀폐형 박스, 어쿠스틱 서스펜션 (Sealed box, acoustic suspension)',
    plain: '구멍 없이 꽉 막힌 상자입니다. 상자 속 공기가 스프링처럼 진동판을 한 번 더 밀어 줍니다.',
    effect: '공진이 Fs 에서 fc 로 오릅니다. fc 아래에서는 소리가 옥타브마다 12 dB 씩 줄어듭니다.',
    typical: '가정용 스피커와 서브우퍼에 흔합니다. 뒤로 나온 소리는 상자 안에 갇힙니다.',
  },
  vented: {
    term: '벤트형',
    full: '벤트형 박스, 베이스 리플렉스 (Vented box, bass reflex)',
    plain: '상자에 공기 구멍(포트)을 뚫은 형식입니다. 포트 속 공기가 상자 공기와 함께 울려 저음을 보탭니다.',
    effect: '튜닝 fb 근처에서 포트가 소리를 내 저음이 늘어납니다. fb 아래에서는 옥타브마다 24 dB 씩 줄어듭니다.',
    typical: '가정용 스피커에 가장 흔합니다. fb 보다 낮은 소리에서는 진동판이 크게 흔들립니다.',
  },
  pr: {
    term: 'PR',
    full: '패시브 라디에이터 (Passive radiator)',
    plain: '포트 대신 자석 없는 진동판을 단 형식입니다. 상자 속 공기가 그 진동판을 밀어 저음을 보탭니다.',
    effect: '튜닝 fp 근처에서 저음이 늘어납니다. PR 자체 공진 fs,pr 에서는 소리가 크게 패입니다.',
    typical: '긴 포트를 넣기 힘든 작은 스피커에 흔합니다. 포트 바람 소리가 없습니다.',
  },
  ib: {
    term: '무한 배플',
    full: '무한 배플 (Infinite baffle)',
    plain: '끝없이 큰 벽에 유닛을 박은 경우입니다. 뒤쪽 소리가 앞쪽으로 넘어오지 못합니다.',
    effect: '공기 스프링이 더해지지 않아 공진은 Fs, Q 는 Qts 그대로입니다. 비교 기준으로 씁니다.',
    typical: '실제로는 벽이나 천장 속에 묻는 설치가 가깝습니다.',
  },
  Vb: {
    term: 'Vb',
    full: '박스 내부 부피 (Box volume)',
    plain: '상자 속 공기의 부피입니다. 유닛과 보강재가 차지한 부피는 뺀 값입니다.',
    effect: '작게 하면 공기 스프링이 단단해집니다. 밀폐형은 fc 와 Qtc 가, 벤트형·PR 은 튜닝 주파수가 오릅니다.',
    typical: '6.5인치 우퍼는 밀폐형 8~20 L, 벤트형 12~30 L 가 흔합니다.',
  },

  // ---- 벤트형 포트 ----
  portShape: {
    term: '포트 모양',
    full: '포트 단면 모양 (Port shape)',
    plain: '포트를 둥근 관으로 할지 네모난 통로로 할지 고릅니다.',
    effect: '넓이가 같으면 튜닝은 거의 같습니다. 네모는 넓이가 같은 원으로 바꿔 계산합니다.',
    typical: '둥근 관이 흔합니다. 아주 납작한 네모(슬롯)는 이 계산이 조금 어긋납니다.',
  },
  portDiameter: {
    term: '포트 지름',
    full: '포트 안지름 (Port diameter)',
    plain: '둥근 포트 관 안쪽의 지름(mm)입니다.',
    effect: '굵게 하면 같은 fb 에 더 긴 관이 필요합니다. 대신 바람이 느려져 바람 소리가 줄어듭니다.',
    typical: '6.5인치 우퍼는 보통 40~70 mm 입니다.',
  },
  portWidth: {
    term: '포트 폭',
    full: '포트 안쪽 폭 (Port width)',
    plain: '네모난 포트 안쪽의 가로 길이(mm)입니다.',
    effect: '폭 × 높이가 넓이입니다. 넓이가 크면 같은 fb 에 더 긴 포트가 필요합니다.',
    typical: '슬롯 포트는 보통 폭이 높이의 3~10배입니다.',
  },
  portHeight: {
    term: '포트 높이',
    full: '포트 안쪽 높이 (Port height)',
    plain: '네모난 포트 안쪽의 세로 길이(mm)입니다.',
    effect: '폭과 곱한 넓이가 튜닝과 바람 속도를 정합니다. 넓을수록 바람이 느립니다.',
    typical: '보통 10~50 mm 입니다.',
  },
  portCount: {
    term: '포트 개수',
    full: '포트 개수 (Number of ports)',
    plain: '같은 포트를 몇 개 뚫을지입니다. 모두 함께 하나의 큰 포트처럼 움직입니다.',
    effect: '늘리면 넓이가 늘어난 것과 같습니다. 같은 fb 를 내려면 포트마다 더 길어야 합니다.',
    typical: '보통 1~2개입니다.',
  },
  portLength: {
    term: '포트 길이',
    full: '포트 관 길이 (Port length)',
    plain: '포트 관의 실제 길이(cm)입니다. 계산은 양 끝에서 함께 움직이는 공기만큼 더 길게 칩니다.',
    effect: '길게 하면 포트 속 공기가 무거워져 튜닝 fb 가 내려갑니다.',
    typical: '보통 5~30 cm 입니다. 벽에 뚫은 구멍뿐이면 벽 두께가 길이입니다.',
  },
  portInnerEnd: {
    term: '안쪽 끝',
    full: '포트 안쪽 끝 모양 (Inner end)',
    plain: '박스 안쪽 포트 끝이 관처럼 튀어나왔는지, 벽에 붙은 구멍인지 고릅니다.',
    effect: '벽에 붙으면 끝에서 함께 움직이는 공기가 조금 많아 fb 가 살짝 내려갑니다.',
    typical: '관이 튀어나온 경우가 흔합니다. 더하는 길이는 반지름의 0.61배와 0.85배입니다.',
  },
  QL: {
    term: 'QL',
    full: '누설 손실 Q (Leakage Q)',
    plain: '상자 틈으로 공기가 얼마나 덜 새는지 나타냅니다. 클수록 덜 샙니다.',
    effect: '작을수록 튜닝 근처의 저음과 임피던스 봉우리가 낮아집니다.',
    typical: '보통 5~20 입니다. 잘 모르면 7 을 씁니다.',
  },
  targetFb: {
    term: '목표 fb',
    full: '목표 튜닝 주파수로 길이 계산 (Target tuning frequency)',
    plain: '원하는 fb 를 넣고 버튼을 누르면 그 fb 가 나오는 포트 길이를 채웁니다.',
    effect: '지금의 박스 부피, 포트 굵기, 개수는 그대로 두고 길이만 바꿉니다.',
    typical: '흔히 Fs 근처나 조금 아래로 맞춥니다. 길이가 음수로 나오면 fb 를 낮추거나 포트를 굵게 합니다.',
  },

  // ---- 패시브 라디에이터 ----
  prPreset: {
    term: 'PR 프리셋',
    full: '패시브 라디에이터 프리셋 (Preset)',
    plain: '패시브 라디에이터 값을 한꺼번에 채웁니다. 목록의 제품은 모두 가상입니다.',
    effect: '고르면 아래 PR 값이 바뀌고 개수는 그대로입니다. 값을 고치면 "직접 입력"이 됩니다.',
    typical: '6.5·8·10인치 크기가 있습니다.',
  },
  prSd: {
    term: 'PR Sd',
    full: 'PR 유효 진동판 면적 (Effective diaphragm area)',
    plain: 'PR 진동판이 공기를 미는 넓이(cm²)입니다.',
    effect: '넓을수록 같은 소리에 덜 움직입니다. 그래서 보통 유닛보다 큰 PR 을 씁니다.',
    typical: '유닛 Sd 의 1~2배가 흔합니다.',
  },
  prMmd: {
    term: 'PR Mmd',
    full: 'PR 진동 질량, 공기 제외 (Moving mass without air)',
    plain: 'PR 진동판의 무게(g)입니다. 함께 움직이는 공기 무게는 뺀 값입니다.',
    effect: '무거울수록 fs,pr 과 fp 가 함께 내려갑니다.',
    typical: '보통 수십~수백 g 입니다. 공기 무게는 계산이 따로 더합니다.',
  },
  prCms: {
    term: 'PR Cms',
    full: 'PR 서스펜션 컴플라이언스 (Suspension compliance)',
    plain: 'PR 테두리 고무가 1 N 의 힘에 몇 mm 휘는지입니다.',
    effect: '클수록(말랑할수록) fs,pr 과 fp 가 함께 내려갑니다.',
    typical: '보통 0.1~1 mm/N 입니다.',
  },
  prQms: {
    term: 'PR Qms',
    full: 'PR 기계적 Q 값 (Mechanical Q factor)',
    plain: 'PR 테두리가 떨림을 얼마나 덜 막는지입니다. 박스 없이 허공에서 잰 값입니다.',
    effect: '클수록 손실이 적어 fs,pr 의 패임이 깊어집니다.',
    typical: '보통 3~15 입니다.',
  },
  prAddedMass: {
    term: '추가 질량',
    full: 'PR 추가 질량 (Added mass)',
    plain: 'PR 진동판에 붙이는 추의 무게(g)입니다. 튜닝을 맞출 때 씁니다.',
    effect: '늘리면 fs,pr 과 fp 가 함께 내려갑니다.',
    typical: '보통 0~수백 g 입니다. 무거워서 진동판이 처지는 것은 계산하지 않습니다.',
  },
  prCount: {
    term: 'PR 개수',
    full: 'PR 개수 (Number of passive radiators)',
    plain: '같은 PR 을 몇 개 달지입니다. 모두 함께 하나처럼 움직입니다.',
    effect: '늘리면 PR 하나가 덜 움직이고 fp 가 오릅니다.',
    typical: '보통 1~2개입니다.',
  },
  prXmax: {
    term: 'PR Xmax',
    full: 'PR 최대 편심 (Maximum excursion)',
    plain: 'PR 진동판이 한쪽으로 움직일 수 있는 거리(mm)입니다.',
    effect: '그래프의 PR Xmax 선만 바뀝니다. 계산 결과에는 영향이 없습니다.',
    typical: '유닛 Xmax 의 2~3배가 흔합니다.',
  },

  // ---- 흡음재 ----
  fillMaterial: {
    term: '흡음재',
    full: '박스 흡음재 (Box fill)',
    plain: '상자 속에 채우는 솜 같은 재료입니다. 섬유가 공기의 열을 받아 공기 스프링을 말랑하게 합니다.',
    effect: '넣으면 상자가 조금 커진 것처럼 동작해 공진이 내려갑니다. 일부 주파수의 소리를 흡수합니다.',
    typical: '폴리에스터 솜이 흔합니다. 유리섬유는 섬유가 가늘어 더 높은 소리까지 효과가 갑니다.',
  },
  fillDensity: {
    term: '충전 밀도',
    full: '흡음재 충전 밀도 (Packing density)',
    plain: '흡음재를 채운 곳 1 m³ 에 섬유가 몇 kg 들었는지입니다.',
    effect: '빽빽할수록 섬유 사이가 좁아 열이 빨리 옮겨집니다. 그래서 더 높은 소리까지 효과가 갑니다.',
    typical: '보통 5~25 kg/m³ 입니다.',
  },
  fillFraction: {
    term: '충전 비율',
    full: '흡음재 충전 비율 (Fill fraction)',
    plain: '상자 속 공간 중 흡음재를 채운 부분의 비율(%)입니다.',
    effect: '많이 채울수록 상자가 커진 효과가 커집니다. 다 채워도 낮은 소리에서 최대 1.4배입니다.',
    typical: '밀폐형은 흔히 50~100 % 입니다. 벤트형은 포트를 막지 않게 덜 채웁니다.',
  },

  // ---- 앰프 · 케이블 ----
  Vg: {
    term: '입력',
    full: '앰프 출력 전압, 실효값 (Amplifier voltage, RMS)',
    plain: '앰프가 스피커에 거는 전압입니다. 실효값(RMS)은 같은 열을 내는 직류 전압으로 센 값입니다.',
    effect: '2배로 올리면 소리는 6 dB 커지고, 진동판 편심도 2배가 됩니다.',
    typical: '측정 관례는 2.83 V 입니다. 8 Ω 저항에 1 W 를 주는 전압입니다.',
  },
  dampingFactor: {
    term: 'DF',
    full: '앰프 댐핑 팩터 (Damping factor)',
    plain: '8 Ω 을 앰프 출력 저항으로 나눈 값입니다. 클수록 앰프 속 저항이 작습니다.',
    effect: '출력 저항은 8 Ω ÷ DF 입니다. 이 저항이 Re 에 더해져 Qes 가 조금 커진 것처럼 동작합니다.',
    typical: '요즘 트랜지스터 앰프는 보통 100~1000 이고, 진공관 앰프는 1~20 입니다.',
  },
  cableMaterial: {
    term: '재질',
    full: '케이블 도체 재질 (Conductor material)',
    plain: '전선 속 금속입니다. 구리, 무산소동(OFC), 은, 금, 알루미늄 중에 고릅니다.',
    effect: '전기가 덜 통하는 금속일수록 저항이 커집니다. 은은 구리보다 약 8 % 잘 통합니다.',
    typical: '보통 구리입니다. 금은 구리보다 약 28 %, 알루미늄은 약 54 % 덜 통합니다.',
  },
  cablePurity: {
    term: '순도',
    full: '도체 순도 등급, 나인 수 (Purity grade)',
    plain: '금속에 섞인 불순물이 얼마나 적은지입니다. 4N 은 99.99 %, 7N 은 99.99999 % 순수합니다.',
    effect: '상온 저항은 대부분 금속 원자의 떨림이 정합니다. 불순물은 아주 차가울 때만 크게 중요합니다.',
    typical: '표준은 재질의 일반 값입니다. 4N 과 7N 의 저항 차이는 1 % 미만입니다.',
  },
  cableCryo: {
    term: '동결 처리',
    full: '극저온 처리 (Cryogenic treatment)',
    plain: '전선을 아주 차갑게 얼렸다가 다시 녹이는 처리입니다.',
    effect: '켜도 계산 결과는 그대로입니다. 바뀐다는 저항 차이가 측정 오차보다 작기 때문입니다.',
    typical: '오디오 케이블 광고에 자주 나오는 처리입니다.',
  },
  cableArea: {
    term: '단면적',
    full: '도체 단면적, 한쪽 선 (Conductor cross-section)',
    plain: '+ 선이나 − 선 한쪽에 든 금속의 넓이(mm²)입니다.',
    effect: '2배 굵게 하면 직류 저항이 절반이 됩니다.',
    typical: '스피커 선은 보통 0.75~4 mm² 입니다. 2.5 mm² 는 약 13 AWG 입니다.',
  },
  cableLength: {
    term: '선 길이',
    full: '케이블 길이, 한쪽 (Cable length)',
    plain: '앰프에서 스피커까지의 길이(m)입니다. 전기는 갔다가 돌아오므로 계산은 2배로 합니다.',
    effect: '길이에 비례해 저항과 인덕턴스가 커집니다.',
    typical: '집에서는 보통 2~10 m 입니다.',
  },
  cableStranding: {
    term: '구조',
    full: '도체 구조, 단선·연선·리츠선 (Stranding)',
    plain: '굵은 한 가닥(단선), 맨 가닥 여러 개(연선), 따로 절연한 가닥(리츠선) 중에 고릅니다.',
    effect: '리츠선은 높은 소리에서 전류가 겉으로 몰리는 표피 효과를 줄입니다. 연선은 단선과 같게 계산합니다.',
    typical: '20 kHz 에서 구리의 표피 깊이는 약 0.47 mm 입니다.',
  },
  cableStrands: {
    term: '가닥 수',
    full: '가닥 수 (Number of strands)',
    plain: '연선이나 리츠선 안의 가는 가닥 개수입니다. 전체 금속 넓이는 그대로입니다.',
    effect: '리츠선은 가닥이 많을수록 가닥이 가늘어져 표피 효과가 줄어듭니다. 연선은 결과가 같습니다.',
    typical: '보통 수십~수백 가닥입니다.',
  },
  cableSpacing: {
    term: '선간 거리',
    full: '두 도체 중심 사이 거리 (Conductor spacing)',
    plain: '+ 선과 − 선의 한가운데끼리 떨어진 거리(mm)입니다.',
    effect: '멀수록 인덕턴스가 커집니다. 도체 지름보다는 커야 합니다.',
    typical: '보통 3~10 mm 입니다. 두 선 사이의 정전 용량은 계산에 넣지 않습니다.',
  },

  // ---- 계산값 ----
  Qts: {
    term: 'Qts',
    full: '전체 Q 값 (Total Q factor)',
    plain: '기계와 전기 제동을 합친 값입니다. Qts = Qms·Qes / (Qms + Qes) 로 구합니다.',
    effect: '클수록 공진에서 소리가 부풀고, 작을수록 저음이 일찍 줄어듭니다. 밀폐형의 Qtc 를 정합니다.',
    typical: '밀폐형 우퍼는 흔히 0.3~0.5 입니다. 앰프·케이블 저항은 넣지 않은 값입니다.',
  },
  eta0: {
    term: 'η₀',
    full: '기준 효율, 에타 제로 (Reference efficiency)',
    plain: '넣은 전력 중 소리로 나가는 비율입니다. 대부분은 코일에서 열로 바뀝니다.',
    effect: 'η₀ = 4π²·Fs³·Vas / (c³·Qes) 입니다. c 는 소리의 속도입니다. 2배가 되면 감도가 3 dB 오릅니다.',
    typical: '가정용 유닛은 보통 0.1~1 % 입니다. 반공간 기준입니다.',
  },
  sensitivity: {
    term: '감도',
    full: '음압 감도, 2.83 V/1 m (Sensitivity)',
    plain: '2.83 V 를 넣고 1 m 앞에서 잰 소리 크기입니다. 큰 벽에 박은 경우(반공간)로 계산합니다.',
    effect: '3 dB 높으면 같은 크기에 앰프 힘이 절반만 듭니다. η₀ 와 Re 로 정해집니다.',
    typical: '가정용 스피커는 보통 82~92 dB 입니다.',
  },
  Bl: {
    term: 'Bl',
    full: '힘 계수, 자속 밀도 × 코일 길이 (Force factor)',
    plain: '코일에 1 A 를 흘릴 때 진동판을 미는 힘(N)입니다. 자석이 셀수록 큽니다.',
    effect: '클수록 Qes 가 작아져 제동이 세집니다 (Qes ∝ 1/Bl²). Fs, Qes, Vas, Re, Sd 로 거꾸로 구한 값입니다.',
    typical: '우퍼는 보통 4~15 T·m 입니다.',
  },
  Mms: {
    term: 'Mms',
    full: '진동계 질량 (Moving mass)',
    plain: '진동판과 코일, 함께 움직이는 공기까지 합친 무게입니다. 앞뒤 공기를 모두 넣습니다.',
    effect: '무거울수록 Fs 가 낮아지고 효율이 떨어집니다. Fs, Vas, Sd 로 거꾸로 구한 값입니다.',
    typical: '4인치는 수 g, 6.5인치는 15~30 g, 10인치는 50~150 g 입니다.',
  },
  alpha: {
    term: 'α',
    full: '컴플라이언스 비, 알파 (Compliance ratio)',
    plain: '서스펜션보다 박스 공기가 몇 배 단단한지 나타냅니다. α = Vas / Vb 입니다.',
    effect: '클수록 (박스가 작을수록) fc 와 Qtc 가 √(1+α) 배로 오릅니다.',
    typical: '밀폐형은 흔히 1~5 입니다.',
  },
  fc: {
    term: 'fc',
    full: '박스 공진 주파수 (Closed-box resonance frequency)',
    plain: '빈 박스에 넣었을 때의 공진 주파수입니다. fc = Fs·√(1+α) 입니다.',
    effect: '낮을수록 저음이 더 낮게 내려갑니다. fc 아래에서는 옥타브마다 12 dB 씩 줄어듭니다.',
    typical: '가정용 밀폐형 우퍼는 흔히 40~80 Hz 입니다. 흡음재를 넣으면 실제 공진은 더 낮아집니다.',
  },
  Qtc: {
    term: 'Qtc',
    full: '박스 전체 Q 값 (Total Q of the closed box)',
    plain: '박스에 넣은 뒤의 전체 Q 로, Qtc = Qts·√(1+α) 입니다. 손실, 흡음재, 앰프·케이블은 뺀 값입니다.',
    effect: '0.707 이면 가장 평평합니다. 그보다 크면 fc 근처가 부풉니다. 0.5 쯤이면 일찍 줄지만 울림이 적습니다.',
    typical: '흔히 0.6~1.0 입니다.',
  },
  fb: {
    term: 'fb',
    full: '포트 튜닝 주파수 (Port tuning frequency)',
    plain: '포트 속 공기와 상자 공기가 함께 울리는 주파수입니다. fb = 1 / (2π·√(Map·Cab)) 입니다.',
    effect: 'Map 은 포트 공기의 무게, Cab 는 상자 공기의 말랑함입니다. 이 근처에서 진동판이 가장 덜 움직입니다.',
    typical: '흔히 30~60 Hz 입니다. 임피던스 골은 손실 때문에 fb 와 몇 % 어긋날 수 있습니다.',
  },
  fsPr: {
    term: 'fs,pr',
    full: 'PR 자체 공진 주파수 (Passive radiator resonance)',
    plain: 'PR 혼자 허공에서 가장 잘 흔들리는 주파수입니다. fs,pr = 1 / (2π·√(Mmp·Cms)) 입니다.',
    effect: 'Mmp 는 공기까지 합친 PR 무게입니다. 이 주파수에서 소리가 크게 패입니다.',
    typical: '항상 fp 보다 낮습니다.',
  },
  fp: {
    term: 'fp',
    full: 'PR 시스템 튜닝 주파수 (System tuning frequency)',
    plain: 'PR 과 상자 공기가 함께 울리는 주파수입니다. fp = fs,pr·√(1 + n·Vap/Vb) 입니다.',
    effect: 'n 은 PR 개수, Vap 는 PR 고무와 똑같이 말랑한 공기의 부피입니다.',
    typical: '벤트형의 fb 와 같은 역할입니다. 흔히 Fs 근처로 맞춥니다.',
  },
  ampRout: {
    term: '앰프 저항',
    full: '앰프 출력 저항 (Amplifier output resistance)',
    plain: '앰프 속에 숨은 저항입니다. 8 Ω ÷ DF 로 구합니다.',
    effect: '이 값과 케이블 저항이 Re 에 더해집니다. 클수록 공진이 조금 더 울립니다.',
    typical: 'DF 100 이면 0.08 Ω 입니다.',
  },
  cableRdc: {
    term: '루프 저항',
    full: '케이블 왕복 직류 저항 (Loop DC resistance)',
    plain: '가는 선과 오는 선을 합친 직류 저항입니다. R = 2·l·ρ / A 입니다.',
    effect: 'l 은 한쪽 길이, ρ 는 금속의 비저항, A 는 단면적입니다. 앰프 저항과 함께 Re 에 더해집니다.',
    typical: '3 m, 2.5 mm² 구리는 약 0.04 Ω 입니다.',
  },
  cableVsIdeal: {
    term: '0 Ω 대비',
    full: '이상적인 소스 대비 SPL 차이 (SPL change vs. ideal source)',
    plain: '저항이 0 Ω 인 꿈의 앰프와 선에 비해 소리 크기가 몇 dB 달라지는지입니다.',
    effect: '앰프 저항, 케이블 저항과 인덕턴스를 모두 넣은 값입니다. 음수면 소리가 작아집니다.',
    typical: '사람 귀가 겨우 알아채는 크기 차이는 약 0.2~1 dB 입니다.',
  },
  cableVsCopper: {
    term: '구리 대비',
    full: '표준 구리 단선 대비 SPL 차이 (SPL change vs. standard copper)',
    plain: '굵기·길이·간격이 같은 평범한 구리 단선과 비교한 소리 크기 차이입니다.',
    effect: '재질, 순도, 동결 처리, 구조를 바꾼 효과만 남습니다. 양수면 소리가 커집니다.',
    typical: '3 m 에서는 대개 0.03 dB 보다 작습니다. 사람 귀는 약 0.2 dB 부터 겨우 알아챕니다.',
  },

  // ---- 그래프 ----
  spl: {
    term: 'SPL',
    full: '음압 레벨 (Sound Pressure Level)',
    plain: '소리 크기를 dB 로 그립니다. 입력 전압을 걸고 1 m 정면에서 잰 값입니다.',
    effect: '반공간은 큰 벽에 박아 앞쪽 반으로만 퍼지는 경우입니다. 사방으로 퍼질 때보다 저음이 6 dB 큽니다.',
    typical: '평평한 구간은 2.83 V 에서 보통 82~92 dB 입니다. 방 반사와 회절은 아직 계산하지 않습니다.',
  },
  impedance: {
    term: '임피던스 크기',
    full: '전기 임피던스 크기 |Z| (Impedance magnitude)',
    plain: '앰프가 보는 스피커의 저항을 주파수별로 그립니다. 임피던스는 "교류에 대한 저항"입니다.',
    effect: '공진(무한 배플은 Fs, 밀폐형은 fc)에서 봉우리가 생깁니다. 고음에서는 Le 때문에 다시 오릅니다.',
    typical: '가장 낮은 곳은 Re 근처입니다. 벤트형·PR 은 봉우리가 둘이고 그 사이에 골이 있습니다.',
  },
  excursion: {
    term: '진동판 편심',
    full: '진동판 편심, 최댓값 (Cone excursion, peak)',
    plain: '진동판이 제자리에서 한쪽으로 가장 멀리 간 거리입니다. 지금 입력 전압 기준입니다.',
    effect: '공진 아래에서는 거의 일정하고, 위로 갈수록 빠르게 줄어듭니다. 전압을 2배로 하면 2배가 됩니다.',
    typical: '가로선은 Xmax 입니다. 곡선이 선을 넘으면 실제 스피커는 소리가 일그러집니다.',
  },
  excursionPr: {
    term: '진동판·PR 편심',
    full: '진동판과 PR 편심, 최댓값 (Cone and PR excursion, peak)',
    plain: '유닛 진동판과 PR 하나가 한쪽으로 가장 멀리 간 거리를 함께 그립니다.',
    effect: 'fp 근처에서는 PR 이 크게 움직이고 유닛은 덜 움직입니다. 가로선은 각각의 Xmax 입니다.',
    typical: '선이 자기 Xmax 를 넘으면 실제 스피커는 소리가 일그러집니다.',
  },
  portVelocity: {
    term: '포트 공기 속도',
    full: '포트 속 공기 속도, 최댓값 (Port air velocity, peak)',
    plain: '포트 안을 드나드는 바람의 가장 빠른 속도(m/s)입니다. 지금 입력 전압 기준입니다.',
    effect: '보통 fb 근처나 조금 아래에서 가장 빠릅니다. 가로선 17 m/s 를 넘으면 바람 소리가 날 수 있습니다.',
    typical: '17 m/s 는 음속의 약 5 % 로, 대략적인 경험칙입니다. 포트 끝 모양에 따라 다릅니다.',
  },
  readoutFreq: {
    term: '주파수',
    full: '주파수, 헤르츠 (Frequency, Hz)',
    plain: '1초에 몇 번 떠는지입니다. 숫자가 작으면 낮은 소리, 크면 높은 소리입니다.',
    effect: '그래프 위에 포인터를 올리거나, 그래프에 포커스를 두고 방향키로 고릅니다. Shift 를 누르면 크게 움직입니다.',
    typical: '사람은 대략 20 Hz~20 kHz 를 듣습니다.',
  },
  readoutSpl: {
    term: 'SPL',
    full: '고른 주파수의 음압 레벨 (Sound Pressure Level)',
    plain: '고른 주파수에서 1 m 앞의 소리 크기입니다. 반공간 기준입니다.',
    effect: '6 dB 차이는 소리 압력 2배입니다. 사람 귀에는 10 dB 쯤 올라야 2배로 크게 들립니다.',
    typical: '감도 근처 값이 평평하게 이어지면 고르게 들립니다.',
  },
  readoutImpedance: {
    term: '임피던스',
    full: '고른 주파수의 임피던스와 위상 (Impedance and phase)',
    plain: '앞 숫자는 크기(Ω), ∠ 뒤는 위상(°)입니다. 위상은 전압과 전류의 박자 차이입니다.',
    effect: '+ 는 전압이 전류보다 앞섭니다(코일처럼). − 는 뒤집니다(콘덴서처럼). 공진에서는 0° 근처입니다.',
    typical: '크기가 낮고 위상이 클수록 앰프가 힘들어합니다.',
  },
  readoutExcursion: {
    term: '편심',
    full: '고른 주파수의 진동판 편심, 최댓값 (Peak excursion)',
    plain: '고른 주파수에서 진동판이 한쪽으로 움직인 최대 거리(mm)입니다.',
    effect: 'Xmax 보다 크면 실제 스피커는 일그러집니다. 입력을 줄이거나 Sd 가 큰 유닛을 씁니다.',
    typical: '공진보다 낮은 저음에서 가장 큽니다.',
  },
  readoutPrExcursion: {
    term: 'PR 편심',
    full: '고른 주파수의 PR 편심, 최댓값 (PR peak excursion)',
    plain: '고른 주파수에서 PR 하나가 한쪽으로 움직인 최대 거리(mm)입니다.',
    effect: 'PR Xmax 보다 크면 PR 을 넓게 하거나 개수를 늘립니다.',
    typical: 'fp 근처와 그 아래 저음에서 큽니다.',
  },
  readoutPortVelocity: {
    term: '포트 속도',
    full: '고른 주파수의 포트 공기 속도 (Port air velocity)',
    plain: '고른 주파수에서 포트 속 바람의 가장 빠른 속도(m/s)입니다.',
    effect: '17 m/s 를 넘으면 포트를 굵게 하거나 개수를 늘립니다.',
    typical: '굵게 하면 같은 fb 를 위해 포트가 길어집니다.',
  },

  // ---- 현실성 (WCAG 3.1.5 순서: 쉬운 설명 → 왜 문제 → 흔한 범위 → 원래 용어) ----
  realismScore: {
    term: '현실성 점수',
    full: '현실성 점수 (Realism score)',
    plain: '이런 부품을 실제로 만들 수 있고 흔한지 0~100 으로 매깁니다. 좋은 소리와는 다른 점수입니다.',
    effect: '흔치 않은 값은 5점, 비현실적 값은 15점, 불가능한 값은 40점을 뺍니다. 알림(i)은 빼지 않습니다.',
    typical: '동결 처리처럼 실제로 팔지만 효과 없는 것은 감점하지 않습니다. 그건 다른 점수가 봅니다.',
  },
  realismGrade: {
    term: '현실성 등급',
    full: '현실성 등급 (Realism grade)',
    plain: '점수를 네 단계로 나눈 이름입니다. 85 이상 현실적, 60 이상 조금 의심, 30 이상 비현실적입니다.',
    effect: '비현실적 값이 하나라도 있으면 점수가 높아도 비현실적이 됩니다. 불가능한 값이 있으면 불가능입니다.',
    typical: '실제 제품 값은 대부분 현실적입니다. 흔치 않은 값 두세 개는 실제 제품에도 있습니다.',
  },
  realismDriverMass: {
    term: '진동계 무게',
    full: '진동계 면밀도, Mms/Sd (Moving mass per area)',
    plain: 'Fs·Vas·Sd 로 계산한 진동판 무게를 넓이로 나눈 값입니다.',
    effect: '너무 가벼우면 진동판이 휘고, 공기보다 가벼우면 만들 수 없습니다. 너무 무거우면 효율이 낮습니다.',
    typical: '6.5인치 우퍼는 약 1~2 kg/m², 돔 트위터는 약 0.2~1 kg/m² 입니다.',
  },
  realismDriverFs: {
    term: 'Fs 범위',
    full: '크기별 자유 공진 주파수 (Resonance frequency by size)',
    plain: '유닛 크기에 비해 Fs 가 흔한 범위인지 봅니다.',
    effect: '작은 유닛에서 아주 낮은 Fs 는 서스펜션이 비현실적으로 말랑해야 합니다.',
    typical: '우퍼는 20~75 Hz, 3~4인치는 45~250 Hz, 트위터는 450~2000 Hz 가 흔합니다.',
  },
  realismDriverQms: {
    term: 'Qms 범위',
    full: '기계적 Q 값 범위 (Mechanical Q range)',
    plain: '서스펜션 손실이 흔한 정도인지 봅니다.',
    effect: '아주 낮으면 떨림을 거의 다 열로 버립니다. 아주 높으면 손실 없는 고무가 필요합니다.',
    typical: '우퍼는 2~15, 페로플루이드를 넣은 트위터는 0.5~6 이 흔합니다.',
  },
  realismDriverQes: {
    term: 'Qes 범위',
    full: '전기적 Q 값 범위 (Electrical Q range)',
    plain: '자석과 코일이 흔한 세기인지 봅니다.',
    effect: 'Qes 가 아주 낮으려면 자석이 아주 크고 무거워야 합니다.',
    typical: '0.2~1.2 가 흔합니다. PA 우퍼는 0.15 근처도 있습니다.',
  },
  realismDriverEfficiency: {
    term: '효율 범위',
    full: '기준 효율 범위, η₀ (Reference efficiency)',
    plain: '전기 중 몇 %가 소리가 되는지 봅니다. Fs·Vas·Qes 로 계산합니다.',
    effect: '콘을 직접 울리는 스피커는 원리상 효율이 낮습니다. 5 %를 넘기 어렵습니다.',
    typical: '가정용은 0.1~1 %, PA 우퍼는 2~5 % 입니다.',
  },
  realismXmax: {
    term: '편심 비율',
    full: '지름 대비 최대 편심, Xmax/d (Excursion ratio)',
    plain: '진동판 지름에 비해 Xmax 가 얼마나 긴지 봅니다.',
    effect: '멀리 움직이려면 테두리가 넓어야 합니다. 지름의 1/4 을 넘으면 테두리가 진동판보다 커야 합니다.',
    typical: '6.5인치 우퍼는 약 0.04, 롱스트로크 서브우퍼도 0.12 정도입니다.',
  },
  realismDriverCoil: {
    term: '코일 값',
    full: '보이스코일 Re·Le 범위 (Voice coil)',
    plain: '코일 저항 Re 와 인덕턴스 Le 가 흔한 범위인지 봅니다.',
    effect: '큰 코일은 Le 도 큽니다. 큰 유닛에 Le 가 거의 0 이면 드뭅니다.',
    typical: 'Re 는 1.5~16 Ω, Le/Re 는 3 µs~2 ms 가 흔합니다.',
  },
  realismFrameFit: {
    term: '프레임 맞춤',
    full: '진동판과 프레임 크기 (Frame fit)',
    plain: '진동판이 프레임 안에 들어가는지 봅니다.',
    effect: '프레임에는 테두리와 나사 자리가 필요합니다. 진동판이 더 크면 만들 수 없습니다.',
    typical: '콘 우퍼의 유효 지름은 프레임 지름의 0.7~0.85배입니다.',
  },
  realismSag: {
    term: '처짐',
    full: '자기 무게로 인한 정적 처짐 (Static sag)',
    plain: '윗면이나 아랫면에 달면 진동판이 자기 무게로 내려앉습니다. 처짐 = 무게 × 9.81 × Cms 입니다.',
    effect: '처진 만큼 한쪽으로 움직일 여유가 줄어듭니다. Xmax 보다 처지면 쓸 수 없습니다.',
    typical: '앞면 장착은 처지지 않습니다. 세로 장착은 Xmax 의 15 % 미만이 좋습니다.',
  },
  realismExcursion: {
    term: '편심 한계',
    full: '응답 편심 대 Xmax (Excursion vs Xmax)',
    plain: '지금 입력 전압에서 진동판이 Xmax 를 넘는지 봅니다. 20 Hz 이상만 봅니다.',
    effect: '이 계산은 Xmax 를 넘어도 깨끗합니다. 실제로는 2배쯤에서 부딪혀 그 소리가 안 납니다.',
    typical: '큰 소리에서도 Xmax 안쪽이 정상입니다.',
  },
  realismPrCms: {
    term: 'PR Cms 범위',
    full: 'PR 서스펜션 컴플라이언스 범위 (PR compliance)',
    plain: 'PR 테두리가 흔한 만큼 말랑한지 봅니다.',
    effect: '너무 말랑한 PR 은 만들 수는 있지만 처지고 흔들립니다. 박스보다 훨씬 말랑하면 이득도 없습니다.',
    typical: '0.15~1.5 mm/N 이 흔합니다.',
  },
  realismPrQms: {
    term: 'PR Qms 범위',
    full: 'PR 기계적 Q 값 범위 (PR mechanical Q)',
    plain: 'PR 테두리의 손실이 흔한 정도인지 봅니다.',
    effect: '낮은 Qms 는 손실 큰 고무로 만들 수 있습니다. 대신 튜닝 부근 저음을 열로 버립니다.',
    typical: '2~30 이 흔하고 3~10 이 가장 많습니다.',
  },
  realismPrMass: {
    term: 'PR 무게',
    full: 'PR 면밀도 (PR mass per area)',
    plain: 'PR 진동판과 추를 더한 무게를 넓이로 나눈 값입니다.',
    effect: 'PR 은 낮은 튜닝을 위해 일부러 무겁게 만듭니다. 너무 가볍거나 무거우면 드뭅니다.',
    typical: '약 1.5~30 kg/m² 입니다. 6.5인치는 30~150 g 정도입니다.',
  },
  realismPrVolume: {
    term: 'PR 포화',
    full: 'PR 등가 부피 대 박스 부피 (Vap/Vb)',
    plain: 'PR 이 박스 공기보다 얼마나 말랑한지 봅니다. 알림만 하고 감점하지 않습니다.',
    effect: '노치(PR 자체 공진)는 fp 의 1/√(1 + n·Vap/Vb) 배입니다. 이미 fp 보다 한참 아래면 더 말랑하게 해도 소리는 거의 안 바뀝니다.',
    typical: 'n·Vap/Vb 가 4 를 넘으면 더 말랑하게 할 이득이 거의 없습니다.',
  },
  realismPrDisplacement: {
    term: 'PR 배제량',
    full: 'PR 배제 부피 대 드라이버 (PR displacement)',
    plain: 'PR 이 밀 수 있는 공기량(넓이 × Xmax)을 드라이버와 비교합니다.',
    effect: '튜닝 부근에서는 PR 이 드라이버보다 더 움직입니다. 적으면 PR 이 먼저 끝까지 밀립니다.',
    typical: '드라이버의 1.5배 이상이 흔합니다.',
  },
  realismPortFit: {
    term: '포트 맞춤',
    full: '포트 관 크기 대 상자 (Port fit)',
    plain: '포트 관이 상자 안에 곧게 들어가는지 봅니다.',
    effect: '안 들어가면 꺾어야 합니다. 관 부피가 상자보다 크면 만들 수 없습니다.',
    typical: '관은 상자 안쪽 가장 긴 변보다 짧은 게 흔합니다. 치수를 모르면 추정합니다.',
  },
  realismPortPipe: {
    term: '관 공명',
    full: '포트 관 파이프 공명 (Pipe resonance)',
    plain: '포트 관이 피리처럼 울리는 주파수입니다. f1 ≈ c/(2·관 길이) 입니다.',
    effect: '유닛이 아직 소리를 내는 대역이면 중음 울림이 포트로 샐 수 있습니다.',
    typical: '1 kHz 아래면 알림입니다. 서브우퍼가 아니면서 400 Hz 아래면 감점합니다.',
  },
  realismPortVelocity: {
    term: '포트 바람',
    full: '포트 공기 속도 (Port air velocity)',
    plain: '지금 입력 전압에서 포트 속 바람이 얼마나 빠른지 봅니다.',
    effect: '빠르면 바람 소리가 납니다. 아주 빠르면 실제로는 그 소리가 안 납니다.',
    typical: '17 m/s 아래가 경험칙입니다. 34 m/s 를 넘으면 비현실적으로 봅니다.',
  },
  realismFillDensity: {
    term: '흡음재 양',
    full: '흡음재 충전 밀도 범위 (Fill density)',
    plain: '흡음재를 흔한 만큼 채웠는지 재질별로 봅니다.',
    effect: '너무 꽉 채우면 손으로 담기 어렵습니다. 섬유가 겹칠 만큼이면 불가능합니다.',
    typical: '폴리에스터 4~16, 울 5~25, 유리섬유 8~50 kg/m³ 입니다.',
  },
  realismCableSize: {
    term: '케이블 크기',
    full: '케이블 굵기·길이·간격 (Cable size)',
    plain: '스피커 선의 굵기, 길이, 두 선 사이 거리가 흔한지 봅니다.',
    effect: '아주 가늘거나 아주 긴 선은 드뭅니다. 두 선 사이에는 피복 두께만큼 틈이 있어야 합니다.',
    typical: '0.3~10 mm², 0.3~25 m 가 흔합니다.',
  },
  realismCableExotic: {
    term: '고급 선 처리',
    full: '고순도·동결 처리 (Exotic cable treatments)',
    plain: '실제로 팔지만 효과가 측정되지 않는 처리입니다. 현실성은 감점하지 않습니다.',
    effect: '이런 처리는 실제로 있으므로 현실적입니다. 효과가 없다는 문제는 다른 점수가 봅니다.',
    typical: '4N 과 7N 의 저항 차이는 1 % 미만입니다.',
  },
  realismAmpDamping: {
    term: 'DF 범위',
    full: '앰프 댐핑 팩터 범위 (Damping factor)',
    plain: '앰프 DF 가 흔한 범위인지 봅니다.',
    effect: 'DF 가 아주 크면 단자에서 잰 값일 뿐이라 알림만 합니다. 아주 작은 앰프는 드뭅니다.',
    typical: '트랜지스터 앰프는 50~1000, 진공관 앰프는 1~20 입니다.',
  },
} as const satisfies Record<string, HelpEntry>

export type HelpKey = keyof typeof HELP_TEXT

/** 그래프·읽기값 항목: effect/typical 을 "읽는 법"/"참고" 로 보여 준다 */
export const GRAPH_KEYS = [
  'spl',
  'impedance',
  'excursion',
  'excursionPr',
  'portVelocity',
  'readoutFreq',
  'readoutSpl',
  'readoutImpedance',
  'readoutExcursion',
  'readoutPrExcursion',
  'readoutPortVelocity',
] as const satisfies readonly HelpKey[]

/** 현실성 메타 항목 (점수·등급): "읽는 법"/"참고", 원래 용어는 맨 끝 */
export const REALISM_META_KEYS = ['realismScore', 'realismGrade'] as const satisfies readonly HelpKey[]

/** 현실성 규칙 항목: "왜 문제"/"흔한 범위", 원래 용어는 맨 끝 (3.1.5 순서) */
export const REALISM_RULE_KEYS = [
  'realismDriverMass',
  'realismDriverFs',
  'realismDriverQms',
  'realismDriverQes',
  'realismDriverEfficiency',
  'realismXmax',
  'realismDriverCoil',
  'realismFrameFit',
  'realismSag',
  'realismExcursion',
  'realismPrCms',
  'realismPrQms',
  'realismPrMass',
  'realismPrVolume',
  'realismPrDisplacement',
  'realismPortFit',
  'realismPortPipe',
  'realismPortVelocity',
  'realismFillDensity',
  'realismCableSize',
  'realismCableExotic',
  'realismAmpDamping',
] as const satisfies readonly HelpKey[]

/** `full` 을 우리말 부분과 끝 괄호의 원어로 나눈다 (원어에 lang="en" 붙이기용). */
export function splitFull(full: string): { ko: string; en: string | null } {
  const m = /^(.*?)\s*\(([^()]*[A-Za-z][^()]*)\)$/.exec(full)
  return m ? { ko: m[1], en: m[2] } : { ko: full, en: null }
}
