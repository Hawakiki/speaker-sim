/**
 * 초보자용 옵션 설명 (WCAG 3.1.5 읽기 수준, 3.1.4 약어 풀이).
 * 식은 src/sim/driver.ts, src/ui/design.ts 의 계산과 일치해야 한다.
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
    effect: '작게 하면 공기 스프링이 단단해집니다. 그래서 α 가 커지고 fc 와 Qtc 가 함께 오릅니다.',
    typical: '6.5인치 우퍼 밀폐형은 흔히 8~20 L 입니다.',
  },

  // ---- 앰프 · 케이블 ----
  Vg: {
    term: '입력',
    full: '앰프 출력 전압, 실효값 (Amplifier voltage, RMS)',
    plain: '앰프가 스피커에 거는 전압입니다. 실효값(RMS)은 같은 열을 내는 직류 전압으로 센 값입니다.',
    effect: '2배로 올리면 소리는 6 dB 커지고, 진동판 편심도 2배가 됩니다.',
    typical: '측정 관례는 2.83 V 입니다. 8 Ω 저항에 1 W 를 주는 전압입니다.',
  },
  Rg: {
    term: 'Rg',
    full: '앰프 출력 저항 + 케이블 저항 (Source resistance)',
    plain: '앰프와 스피커 사이에 끼어 있는 저항입니다. 앰프 내부 저항과 전선 저항을 더한 값입니다.',
    effect: '클수록 Qes 가 커진 것처럼 (Qes·(Re+Rg)/Re) 동작해 공진이 더 울립니다. 소리도 조금 작아집니다.',
    typical: '좋은 앰프와 굵은 전선은 0.1 Ω 미만입니다. 이 값이 같으면 케이블 가격은 결과를 바꾸지 않습니다.',
  },

  // ---- 계산값 ----
  Qts: {
    term: 'Qts',
    full: '전체 Q 값 (Total Q factor)',
    plain: '기계와 전기 제동을 합친 값입니다. Qts = Qms·Qes / (Qms + Qes) 로 구합니다.',
    effect: '클수록 공진에서 소리가 부풀고, 작을수록 저음이 일찍 줄어듭니다. 밀폐형의 Qtc 를 정합니다.',
    typical: '밀폐형 우퍼는 흔히 0.3~0.5 입니다. Rg 는 넣지 않은 값입니다.',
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
    plain: '박스에 넣었을 때의 공진 주파수입니다. fc = Fs·√(1+α) 입니다.',
    effect: '낮을수록 저음이 더 낮게 내려갑니다. fc 아래에서는 옥타브마다 12 dB 씩 줄어듭니다.',
    typical: '가정용 밀폐형 우퍼는 흔히 40~80 Hz 입니다.',
  },
  Qtc: {
    term: 'Qtc',
    full: '박스 전체 Q 값 (Total Q of the closed box)',
    plain: '박스에 넣은 뒤의 전체 Q 로, Qtc = Qts·√(1+α) 입니다. 박스 손실과 Rg 는 뺀 값입니다.',
    effect: '0.707 이면 가장 평평합니다. 그보다 크면 fc 근처가 부풉니다. 0.5 쯤이면 일찍 줄지만 울림이 적습니다.',
    typical: '흔히 0.6~1.0 입니다.',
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
    typical: '가장 낮은 곳은 Re 근처입니다. 봉우리는 수십 Ω 까지 오릅니다.',
  },
  excursion: {
    term: '진동판 편심',
    full: '진동판 편심, 최댓값 (Cone excursion, peak)',
    plain: '진동판이 제자리에서 한쪽으로 가장 멀리 간 거리입니다. 지금 입력 전압 기준입니다.',
    effect: '공진 아래에서는 거의 일정하고, 위로 갈수록 빠르게 줄어듭니다. 전압을 2배로 하면 2배가 됩니다.',
    typical: '가로선은 Xmax 입니다. 곡선이 선을 넘으면 실제 스피커는 소리가 일그러집니다.',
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
} as const satisfies Record<string, HelpEntry>

export type HelpKey = keyof typeof HELP_TEXT

/** 그래프·읽기값 항목: effect/typical 을 "읽는 법"/"참고" 로 보여 준다 */
export const GRAPH_KEYS = [
  'spl',
  'impedance',
  'excursion',
  'readoutFreq',
  'readoutSpl',
  'readoutImpedance',
  'readoutExcursion',
] as const satisfies readonly HelpKey[]

/** `full` 을 우리말 부분과 끝 괄호의 원어로 나눈다 (원어에 lang="en" 붙이기용). */
export function splitFull(full: string): { ko: string; en: string | null } {
  const m = /^(.*?)\s*\(([^()]*[A-Za-z][^()]*)\)$/.exec(full)
  return m ? { ko: m[1], en: m[2] } : { ko: full, en: null }
}
