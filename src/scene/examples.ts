/**
 * 예제 장면 — 에디터·물리 엔진 양쪽 테스트의 기준.
 * 제품은 모두 가상. 치수 단위 m.
 */
import { designHighPass, designLowPass, lPad, zobel } from '../sim/crossover'
import { portLengthForTuning } from '../sim/systems/vented'
import { chamberVolume } from './geometry'
import { DRIVER_HORN_PRESETS } from './hornPresets'
import aluminumRearPortJson from './templates/aluminum-rear-port.json'
import berylliumThreeWayJson from './templates/beryllium-three-way.json'
import budgetPrTwoWayJson from './templates/budget-pr-two-way.json'
import prTwoWayJson from './templates/pr-two-way.json'
import type { DriverHorn, DriverModel, SpeakerScene } from './types'

const MDF = 0.018

/*
 * 진동판 재질 (material) 지정 근거 — 물성·브레이크업 모델은 sim/materials.ts.
 * T/S 는 그 재질로 만든 상태의 측정값. 진동판 질량 m_d = ρ·h·(면적 계수)·Sd 는 공기 제외 진동 질량 Mmd 의 일부
 * (나머지 = 코일·보빈·서스펜션·접착제). 같은 모터·서스펜션에 진동판만 바꾼 변형은
 *   Mmd' = Mmd − m_d + m_d',  Cms·Bl·Rms·Le 그대로 →  Fs' = Fs/√r,  Qes' = Qes·√r,  Qms' = Qms·√r,  Vas 그대로
 *   (r = Mms'/Mms, Qes = √(Mms/Cms)·Re/Bl², Qms = √(Mms/Cms)/Rms) 로 일관되게 만든다.
 */
export const DRIVER_LIBRARY: readonly DriverModel[] = [
  {
    // 종이 콘 0.45 mm: m_d ≈ 4.0 g / Mmd ≈ 18.0 g. 브레이크업 ≈ 2.1 kHz, 감쇠가 커서 완만 (+1.7 dB 정도)
    id: 'pb165',
    name: 'PB-165 우퍼 6.5"',
    role: 'woofer',
    ts: { Re: 5.6, Le: 0.45e-3, Fs: 38, Qms: 3.8, Qes: 0.42, Vas: 0.022, Sd: 0.0132, Xmax: 0.005 },
    geometry: {
      frameDiameter: 0.168,
      cutoutDiameter: 0.144,
      depth: 0.075,
      displacement: 0.6e-3,
      acousticCenterDepth: 0.025,
      diaphragm: 'cone',
    },
    material: { material: 'paper', thickness: 0.45e-3 },
  },
  {
    // 알루미늄 돔 40 µm: m_d ≈ 0.092 g / Mmd ≈ 0.176 g. 돔 기준점 그 자체 (브레이크업 25 kHz, +10 dB)
    id: 'tw25',
    name: 'TW-25 알루미늄 돔 트위터 1"',
    role: 'tweeter',
    ts: { Re: 4.8, Le: 0.05e-3, Fs: 650, Qms: 1.4, Qes: 0.9, Vas: 0.03e-3, Sd: 8.5e-4, Xmax: 0.0003 },
    geometry: {
      frameDiameter: 0.104,
      cutoutDiameter: 0.075,
      depth: 0.03,
      displacement: 0.08e-3,
      acousticCenterDepth: 0.002,
      diaphragm: 'dome',
    },
    // 돔 트위터: 뒤 캐비티가 자석 안에 밀폐 (Vas 0.03 L 에 포함) → 상자 압력에 안 밀림
    sealedRear: true,
    material: { material: 'aluminum', thickness: 40e-6 },
  },
  {
    // 광물 충전 PP 콘 0.6 mm (서브우퍼에 흔함): m_d ≈ 20 g / Mmd ≈ 106 g. 브레이크업 ≈ 0.9 kHz — 서브 대역 밖
    id: 'sb1000',
    name: 'SB-1000 서브 10"',
    role: 'subwoofer',
    ts: { Re: 3.4, Le: 1.6e-3, Fs: 24, Qms: 5.2, Qes: 0.45, Vas: 0.06, Sd: 0.033, Xmax: 0.012 },
    geometry: {
      frameDiameter: 0.262,
      cutoutDiameter: 0.232,
      depth: 0.13,
      displacement: 2.2e-3,
      acousticCenterDepth: 0.045,
      diaphragm: 'cone',
    },
    material: { material: 'polypropylene', thickness: 0.6e-3 },
  },
  {
    // 3" 소프트 돔 미드레인지: 큰 자석(Bl ≈ 12 T·m), 가벼운 돔(Mms ≈ 6 g), Fs 380 Hz.
    // 값은 Mms = 6 g, Bl ≈ 12 에서 역산해 서로 일관되게 맞춤 (Vas = ρc²Sd²Cms, Qes = ωs·Mms·Re/Bl²)
    id: 'md75',
    name: 'MD-75 소프트 돔 미드 3"',
    role: 'midrange',
    ts: { Re: 6.2, Le: 0.15e-3, Fs: 380, Qms: 2.0, Qes: 0.62, Vas: 0.084e-3, Sd: 0.0045, Xmax: 0.0015 },
    geometry: {
      frameDiameter: 0.15,
      cutoutDiameter: 0.11,
      depth: 0.09,
      displacement: 0.7e-3,
      acousticCenterDepth: 0.008,
      diaphragm: 'dome',
    },
    // 돔 미드: 뒤 챔버가 바스켓 뒤 캔에 밀폐
    sealedRear: true,
    // 도프 처리 실크 0.3 mm: m_d ≈ 1.5 g / Mmd ≈ 5.7 g. 브레이크업 ≈ 6 kHz 이지만 감쇠가 커서 봉우리 ≈ +3 dB
    material: { material: 'silk', thickness: 0.3e-3 },
  },
  {
    // 4" 콘 미드레인지 (뒤 밀폐 캔 일체형): 돔 미드보다 훨씬 낮게(300~400 Hz) 내려가는 3웨이용.
    // Mms ≈ 5.5 g, Bl ≈ 5.7 T·m 에서 역산: Cms = 1/(ωs²·Mms), Vas = ρc²Sd²Cms ≈ 2.7 L, Qes = ωs·Mms·Re/Bl².
    // 뒤 캔의 공기 스프링은 T/S(Fs 85 Hz)에 이미 포함 → sealedRear. 2.83 V 감도 ≈ 88 dB.
    id: 'mc100',
    name: 'MC-100 콘 미드 4"',
    role: 'midrange',
    ts: { Re: 6.0, Le: 0.25e-3, Fs: 85, Qms: 3.0, Qes: 0.55, Vas: 2.73e-3, Sd: 0.0055, Xmax: 0.0025 },
    geometry: {
      frameDiameter: 0.105,
      cutoutDiameter: 0.093,
      depth: 0.07,
      displacement: 0.45e-3,
      acousticCenterDepth: 0.012,
      diaphragm: 'cone',
    },
    sealedRear: true,
    // 폴리프로필렌 0.4 mm: 내부 손실이 커서 브레이크업 봉우리가 낮고 완만 (미드레인지에 흔한 선택)
    material: { material: 'polypropylene', thickness: 0.4e-3 },
  },
  {
    // 2" 풀레인지 (데스크톱·휴대용 소형 스피커용, 4 Ω): 롱스트로크 서스펜션으로 작은 진동판에서 저음을 짜냄.
    // Mms ≈ 1.5 g, Bl ≈ 2.5 T·m 에서 역산: Cms = 1/(ωs²·Mms), Vas = ρc²Sd²Cms ≈ 0.21 L, Qes = ωs·Mms·Re/Bl² ≈ 0.81.
    // Qts ≈ 0.64 → 작은 밀폐·PR 상자용. η₀ ≈ 0.085 % (1 W ≈ 81 dB, 2.83 V 는 4 Ω 에 2 W 라 ≈ 84.5 dB).
    id: 'fr50',
    name: 'FR-50 풀레인지 2"',
    role: 'fullrange',
    ts: { Re: 3.6, Le: 0.05e-3, Fs: 150, Qms: 3.0, Qes: 0.81, Vas: 0.208e-3, Sd: 0.0014, Xmax: 0.003 },
    geometry: {
      frameDiameter: 0.058,
      cutoutDiameter: 0.048,
      depth: 0.035,
      displacement: 0.04e-3,
      acousticCenterDepth: 0.006,
      diaphragm: 'cone',
    },
    // 알루미늄 0.1 mm: 작은 진동판이라 브레이크업이 가청대역 위쪽으로 밀림 (소형 풀레인지에 흔한 선택)
    material: { material: 'aluminum', thickness: 0.1e-3 },
  },
  {
    // 15" 우퍼: Mms ≈ 120 g, Bl ≈ 18 T·m, Fs 28 Hz → Vas ≈ 279 L, η₀ ≈ 1.7 % (2.83 V 감도 ≈ 96 dB)
    id: 'wf380',
    name: 'WF-380 우퍼 15"',
    role: 'woofer',
    ts: { Re: 5.5, Le: 1.8e-3, Fs: 28, Qms: 4.0, Qes: 0.35, Vas: 0.279, Sd: 0.0855, Xmax: 0.008 },
    geometry: {
      frameDiameter: 0.39,
      cutoutDiameter: 0.35,
      depth: 0.17,
      displacement: 5.0e-3,
      acousticCenterDepth: 0.06,
      diaphragm: 'cone',
    },
    // PA 15" 종이 콘 0.8 mm: m_d ≈ 46 g / Mmd ≈ 91 g (큰 콘은 강성 때문에 두껍다). 브레이크업 ≈ 0.9 kHz, 완만
    material: { material: 'paper', thickness: 0.8e-3 },
  },
  {
    // 동축 4" 콘 미드 + 0.75" 돔 (콘 목에 돔). LF 는 뒤 캔 밀폐 (Vas 1.5 L 에 캔 공기 포함).
    // LF: Mms 6 g, Bl 5.5 T·m → Vas = ρc²Sd²/(ωs²Mms) ≈ 1.50 L, Qes = ωs·Mms·Re/Bl² ≈ 0.77, 2.83 V ≈ 87.7 dB
    // HF: Mms 0.15 g, Bl 2.2 T·m → Vas ≈ 1.30 mL, Qes ≈ 0.94, 2.83 V ≈ 88.9 dB
    id: 'cx110',
    name: 'CX-110 동축 4" + 0.75"',
    role: 'midrange',
    ts: { Re: 5.6, Le: 0.1e-3, Fs: 110, Qms: 3, Qes: 0.768, Vas: 1.497e-3, Sd: 0.0055, Xmax: 0.003 },
    geometry: {
      frameDiameter: 0.13,
      cutoutDiameter: 0.11,
      depth: 0.075,
      displacement: 0.6e-3,
      acousticCenterDepth: 0.018,
      diaphragm: 'cone',
    },
    sealedRear: true,
    // 금속 콘 동축 (LF 알루미늄 0.15 mm: m_d ≈ 2.5 g / Mmd ≈ 5.5 g, 브레이크업 ≈ 8.8 kHz — 3.3 kHz LR4 로 눌림)
    material: { material: 'aluminum', thickness: 0.15e-3 },
    coaxial: {
      name: 'CX-110 HF 돔 0.75"',
      role: 'tweeter',
      ts: { Re: 4, Le: 0.03e-3, Fs: 1200, Qms: 1.2, Qes: 0.935, Vas: 1.304e-6, Sd: 2.8e-4, Xmax: 0.0002 },
      diaphragm: 'dome',
      // 돔이 콘 목 (콘 안쪽) 에 있어 LF 음향 중심보다 1 cm 깊다
      acousticCenterDepth: 0.028,
      // 알루미늄 돔 30 µm: m_d ≈ 0.023 g / Mmd ≈ 0.145 g. 작은 돔이라 브레이크업 ≈ 51 kHz (가청대역 밖)
      material: { material: 'aluminum', thickness: 30e-6 },
    },
  },
  {
    // 동축 5.25" 우퍼 + 1" 돔 (돔이 우퍼 극 안, 콘이 돔의 웨이브가이드 — Uni-Q 류). CX-110 과 달리 LF 뒤가 상자로 열림
    //   → 상자·포트로 저음을 낸다 (10 L 벤트형 북쉘프에 맞는 체급).
    // LF: Mms 14 g, Bl 7.4 T·m, Fs 50 Hz → Cms = 1/(ωs²Mms) ≈ 0.72 mm/N, Vas = ρc²Sd²Cms ≈ 7.4 L,
    //     Qes = ωs·Mms·Re/Bl² ≈ 0.43, Qts ≈ 0.38, η₀ → 1 W 반공간 ≈ 85 dB (2.83 V ≈ 87 dB)
    // HF: Mms 0.25 g, Bl 2.2 T·m, Fs 900 Hz → Vas ≈ 12.8 mL, Qes ≈ 1.31, 2.83 V ≈ 93 dB (LF 보다 ≈ 6 dB 높음 — 보통 감쇠해 맞춤)
    id: 'cx130',
    name: 'CX-130 동축 우퍼 5.25" + 1"',
    role: 'woofer',
    ts: { Re: 5.4, Le: 0.35e-3, Fs: 50, Qms: 3, Qes: 0.434, Vas: 7.415e-3, Sd: 0.0085, Xmax: 0.0045 },
    geometry: {
      frameDiameter: 0.14,
      cutoutDiameter: 0.12,
      depth: 0.075,
      displacement: 0.6e-3,
      acousticCenterDepth: 0.02,
      diaphragm: 'cone',
    },
    // 마그네슘 콘 0.2 mm: m_d ≈ 3.4 g / Mmd ≈ 13.1 g (알루미늄보다 내부 손실이 커 첫 분할 진동 봉우리가 낮음)
    material: { material: 'magnesium', thickness: 0.2e-3 },
    coaxial: {
      name: 'CX-130 HF 돔 1"',
      role: 'tweeter',
      ts: { Re: 4.5, Le: 0.04e-3, Fs: 900, Qms: 1.5, Qes: 1.314, Vas: 1.282e-5, Sd: 8.5e-4, Xmax: 0.0003 },
      diaphragm: 'dome',
      // 돔이 콘 목 (극 안) 에 있어 LF 음향 중심보다 조금 깊다
      acousticCenterDepth: 0.024,
      // 알루미늄 돔 40 µm: m_d ≈ 0.092 g / Mmd ≈ 0.22 g (TW-25 와 같은 돔)
      material: { material: 'aluminum', thickness: 40e-6 },
    },
  },
  {
    // 5" 롱스트로크 우퍼: Mms 12 g, Bl 6.5 T·m, Fs 38 Hz → Vas ≈ 15.0 L, Qes ≈ 0.38, Qts ≈ 0.35
    id: 'lw130',
    name: 'LW-130 우퍼 5"',
    role: 'woofer',
    ts: { Re: 5.6, Le: 0.5e-3, Fs: 38, Qms: 4, Qes: 0.38, Vas: 1.498e-2, Sd: 0.0085, Xmax: 0.006 },
    geometry: {
      frameDiameter: 0.135,
      cutoutDiameter: 0.115,
      depth: 0.065,
      displacement: 0.4e-3,
      acousticCenterDepth: 0.02,
      diaphragm: 'cone',
    },
    // 롱스트로크 PP 콘 0.45 mm: m_d ≈ 3.9 g / Mmd ≈ 11.1 g. 브레이크업 ≈ 1.9 kHz, 완만 (숨은 우퍼는 165 Hz 아래만)
    material: { material: 'polypropylene', thickness: 0.45e-3 },
  },
  {
    // PB-165 와 같은 모터·서스펜션에 알루미늄 콘 0.2 mm (m_d 4.03 g → 8.05 g, Mmd 17.96 → 22.0 g, r = 1.2044)
    //   Fs 38/√r = 34.6, Qes 0.42·√r = 0.461, Qms 3.8·√r = 4.17, 2.83 V 감도 −1.6 dB.
    // 콘 기준점 (5.5 kHz, +10 dB) 과 같은 진동판 → 가청대역 안 날카로운 브레이크업. 크로스오버로 눌러야 함
    id: 'al165',
    name: 'AL-165 알루미늄 콘 우퍼 6.5"',
    role: 'woofer',
    ts: { Re: 5.6, Le: 0.45e-3, Fs: 34.6, Qms: 4.17, Qes: 0.461, Vas: 0.022, Sd: 0.0132, Xmax: 0.005 },
    geometry: {
      frameDiameter: 0.168,
      cutoutDiameter: 0.144,
      depth: 0.075,
      displacement: 0.6e-3,
      acousticCenterDepth: 0.025,
      diaphragm: 'cone',
    },
    material: { material: 'aluminum', thickness: 0.2e-3 },
  },
  {
    // TW-25 와 같은 모터·서스펜션에 베릴륨 돔 25 µm (m_d 0.092 g → 0.039 g, Mmd 0.176 → 0.124 g, r = 0.7437)
    //   Fs 650/√r = 753.7, Qes 0.9·√r = 0.776, Qms 1.4·√r = 1.207, 2.83 V 감도 +2.6 dB (가벼워서).
    // 브레이크업 ≈ 34 kHz, +12 dB (재질 효과는 10 kHz 아래 0.1 dB, 20 kHz 에서 1.7 dB)
    id: 'be25',
    name: 'BE-25 베릴륨 돔 트위터 1"',
    role: 'tweeter',
    ts: { Re: 4.8, Le: 0.05e-3, Fs: 753.7, Qms: 1.207, Qes: 0.776, Vas: 0.03e-3, Sd: 8.5e-4, Xmax: 0.0003 },
    geometry: {
      frameDiameter: 0.104,
      cutoutDiameter: 0.075,
      depth: 0.03,
      displacement: 0.08e-3,
      acousticCenterDepth: 0.002,
      diaphragm: 'dome',
    },
    sealedRear: true,
    material: { material: 'beryllium', thickness: 25e-6 },
  },
  {
    // TW-25 와 같은 모터에 CVD 다이아몬드 돔 32 µm (m_d 0.092 g → 0.095 g, 거의 같은 무게, r = 1.0179)
    //   Fs 644.3, Qes 0.908, Qms 1.413. 브레이크업 ≈ 65 kHz, 손실이 아주 작아 봉우리 ≈ +20 dB (날카로움)
    id: 'dm25',
    name: 'DM-25 다이아몬드 돔 트위터 1"',
    role: 'tweeter',
    ts: { Re: 4.8, Le: 0.05e-3, Fs: 644.3, Qms: 1.413, Qes: 0.908, Vas: 0.03e-3, Sd: 8.5e-4, Xmax: 0.0003 },
    geometry: {
      frameDiameter: 0.104,
      cutoutDiameter: 0.075,
      depth: 0.03,
      displacement: 0.08e-3,
      acousticCenterDepth: 0.002,
      diaphragm: 'dome',
    },
    sealedRear: true,
    material: { material: 'diamond', thickness: 32e-6 },
  },
  {
    // 비교용: TW-25 모터에 티타늄 돔 30 µm (m_d 0.092 g → 0.115 g, r = 1.1121) → Fs 616.4, Qes 0.949, Qms 1.476.
    // 무겁고 c_p 는 알루미늄 수준 → 브레이크업 ≈ 19 kHz, 가청대역 끝에 걸림
    id: 'ti25',
    name: 'TI-25 티타늄 돔 트위터 1"',
    role: 'tweeter',
    ts: { Re: 4.8, Le: 0.05e-3, Fs: 616.4, Qms: 1.476, Qes: 0.949, Vas: 0.03e-3, Sd: 8.5e-4, Xmax: 0.0003 },
    geometry: {
      frameDiameter: 0.104,
      cutoutDiameter: 0.075,
      depth: 0.03,
      displacement: 0.08e-3,
      acousticCenterDepth: 0.002,
      diaphragm: 'dome',
    },
    sealedRear: true,
    material: { material: 'titanium', thickness: 30e-6 },
  },
  {
    // 1" 출구 압축 드라이버, 1.75" (44 mm) 코일 + 티타늄 돔. 돔 유효 지름 ≈ 39 mm (코일 위 돔만, 서라운드 제외) → Sd 12 cm².
    // Mms 0.5 g (Ti 돔 + 알루미늄 리본 코일, 1.75" 급 공개 데이터시트 0.4~0.7 g), Bl 6.0 T·m, Re 5.8 Ω 에서 역산:
    //   Cms = 1/(ωs²·Mms) = 0.203 mm/N, Vas = ρc²Sd²Cms ≈ 0.041 L, Qes = ωs·Mms·Re/Bl² ≈ 0.25.
    //   (Fs 500 Hz, Qms 3 은 1.75" 압축 드라이버 데이터시트의 흔한 값. 맨 배플 기준 효율 η₀ ≈ 2 % — 혼이 압축비로 끌어올림)
    // 압축 챔버: 돔과 위상 플러그 사이 평균 틈 0.5 mm × Sd → Vc = 0.6 cm³ (고역 한계 c·S_e/(2π·Vc) ≈ 46 kHz, 고역 롤오프는
    //   주로 질량: f ≈ (Bl²/Re + ρc·Sd²/S_e)/(2π·Mmd) ≈ 2.6 kHz 위로 −6 dB/oct — 압축 드라이버에 흔한 "CD 보정" 이 필요한 이유).
    // 위상 플러그 + 출구 보어 평균 길이 25 mm. 압축비 Sd/S_e = 12/5.07 ≈ 2.4 (types.ts 정의: 출구 면적 기준).
    id: 'cd175',
    name: 'CD-175 압축 드라이버 1" (1.75" Ti)',
    role: 'tweeter',
    ts: { Re: 5.8, Le: 0.05e-3, Fs: 500, Qms: 3, Qes: 0.25, Vas: 4.139e-5, Sd: 12e-4, Xmax: 0.0005 },
    geometry: {
      frameDiameter: 0.12,
      // 혼 목 플랜지에 볼트로 물림 → 배플 구멍은 출구 보어 정도
      cutoutDiameter: 0.03,
      depth: 0.07,
      displacement: 0.5e-3,
      acousticCenterDepth: 0.03,
      diaphragm: 'dome',
    },
    // 돔 뒤 캐비티는 자석 덮개 안에 밀폐
    sealedRear: true,
    material: { material: 'titanium', thickness: 50e-6 },
    compression: { exitDiameter: 0.0254, chamberVolume: 0.6e-6, phasePlugLength: 0.025 },
  },
  {
    // 진짜 리본: 주름 잡은 알루미늄 박 10 µm, 개구 10 × 60 mm (세로로 긴 슬롯, 박 자체가 도체 = 코일 없음) → Sd 6.0 cm².
    // 질량: 박 ρ·h·Sd = 2700 × 10 µm × 6 cm² = 16.2 mg × 주름 펼친 길이 1.3 = 21.1 mg + 가장자리 댐핑·접착 3 mg
    //   → Mmd ≈ 0.024 g, Mms = Mmd + 공기 2·8ρa³/3 (a = √(Sd/π) = 13.8 mm, 0.017 g) = 0.041 g.
    // 전기: 박 저항 ρ_e·L/(w·h) = 2.65e-8 × 78 mm/(10 mm × 10 µm) ≈ 0.021 Ω + 클램프·리드 + 트랜스 동손 (2차 환산)
    //   = 2차 전체 R₂ ≈ 0.04 Ω. 네오디뮴 막대 간극 B ≈ 0.75 T × 박 길이 60 mm → Bl₂ = 0.045 T·m.
    //   정합 트랜스 n = √(6/0.04) ≈ 12.2 : 1 로 1차에서 본 등가 Re = n²R₂ = 6 Ω, Bl = n·Bl₂ = 0.551 T·m
    //   (Bl²/Re = Bl₂²/R₂ 는 트랜스로 바뀌지 않음 → Qes = ωs·Mms·Re/Bl² = 4.07: 전기 제동이 약한 게 리본의 특징).
    // Fs 800 Hz (주름 강성 + 뒤 밀폐 공기, 대표값) → Cms = 1/(ωs²·Mms) = 0.965 mm/N, Vas = ρc²Sd²Cms = 0.049 L.
    //   Qms 1.0 (뒤 댐핑 펠트가 공진을 누름 — 리본 데이터시트의 낮은 Qts 와 같은 자릿수).
    //   η₀ ≈ 0.61 % → 2.83 V (6 Ω) 감도 ≈ 91 dB. Le 0.02 mH = 트랜스 누설 인덕턴스 (1차 환산) 대표값.
    // Xmax ±0.15 mm: 박이 간극 안 균일 자기장을 벗어나지 않고 주름이 펴지지 않는 범위 (리본은 편심이 아주 작음).
    // 한계: 트랜스 자화 인덕턴스 (1차 ≈ 3 mH) 는 T/S 로 나타낼 수 없는 병렬 소자라 넣지 않았다 — 전압 구동이면
    //   음향 출력은 그대로이고 입력 임피던스만 Re/(2π·Lm) ≈ 300 Hz 아래에서 떨어진다 (크로스오버 2 kHz 대에선 무시).
    //   코어 포화·트랜스 고역 손실, 박의 길이 방향 모드 (리본 공진) 도 없음. 브레이크업 = 강체 (materials: 리본 → 강체).
    id: 'rb60',
    name: 'RB-60 알루미늄 리본 트위터',
    role: 'tweeter',
    ts: { Re: 6, Le: 0.02e-3, Fs: 800, Qms: 1, Qes: 4.07, Vas: 0.0493e-3, Sd: 6e-4, Xmax: 0.15e-3 },
    geometry: {
      // 앞판 44 × 94 mm 가 이 원에 내접 (viewport/ribbonBody)
      frameDiameter: 0.104,
      // 사각 몸통 (32 × 82 mm) 이 지나는 구멍의 외접원 — 실제 구멍은 사각 (plates.ts)
      cutoutDiameter: 0.088,
      depth: 0.04,
      displacement: 0.1e-3,
      // 박은 앞판 슬롯 뒤 ≈ 3 mm
      acousticCenterDepth: 0.003,
      diaphragm: 'ribbon',
      ribbon: { width: 0.01, height: 0.06 },
    },
    sealedRear: true,
    material: { material: 'aluminum', thickness: 10e-6 },
    // 리본 박은 자기 틈 안을 움직이는 평평한 도체 — 코일이 철심 안팎을 드나들지 않아 Le 가 위치와 무관 (기본 곡선은 콘 코일용)
    nonlinear: { le: [1] },
  },
  {
    // AMT (에어 모션 트랜스포머, Heil 방식): 폴리이미드 25 µm 막에 알루미늄 띠 (12 µm) 를 붙여 세로 주름 20 장으로 접음.
    //   개구 25 × 40 mm (10 cm²), 주름 깊이 5 mm → 주름 벽 면적 20 × 5 mm × 40 mm = 40 cm².
    //   이웃 벽이 서로 다가가며 틈의 공기를 짜내므로 체적속도 U = (주름 벽 면적)·v → 등가 Sd = 40 cm² (개구의 4 배 —
    //   공기는 벽보다 4 배 빨리 나옴 = 속도 변환. 같은 v 에서 개구 크기 돔보다 체적속도가 커서 감도가 높다).
    // 질량: 막 1420 × 25 µm × 40 cm² = 0.142 g + 알루미늄 띠 (벽의 72 % 덮음) 0.093 g + 접착·주름 속 공기 0.05 g
    //   → Mmd ≈ 0.285 g, Mms = Mmd + 2·8ρa³/3 (a = √(Sd/π) = 35.7 mm, 0.292 g) = 0.577 g.
    // 전기 (트랜스 없이 직접 구동): 띠 길이 20 벽 × 40 mm × 3 줄 = 2.4 m, 폭 1.2 mm → Re = 2.65e-8 × 2.4/(1.2 mm × 12 µm)
    //   ≈ 4.4 Ω, 간극 B ≈ 0.55 T → Bl = 1.32 T·m → Qes = ωs·Mms·Re/Bl² = 11.9.
    // Fs 1300 Hz (AMT 데이터시트 대표 1–2 kHz) → Cms = 0.026 mm/N, Vas = 0.059 L. Qms 1.2 (뒤 흡음재).
    //   η₀ ≈ 1.06 % → 2.83 V (4.4 Ω) 감도 ≈ 95 dB (TW-25 ≈ 94 dB 보다 높음).
    // Xmax ±0.1 mm: 벽 사이 틈 (≈ 1.25 mm) 에 비해 작게 — 틈이 닫히면 공기를 못 짜냄. Le 0.015 mH (지그재그 띠, 작음).
    // 한계: 주름 틈 공기의 관 효과·고역 공진, 앞뒤 틈의 비대칭 부하, 막 변형 (주름 벽의 굽힘) 은 없다 — 강체 피스톤.
    //   방사 임피던스는 Sd 원 (실제 공기가 나오는 개구는 10 cm² 로 더 작음 — 저역 방사 저항은 같고 공기 질량만 다름).
    id: 'amt25',
    name: 'AMT-25 에어 모션 트랜스포머',
    role: 'tweeter',
    ts: { Re: 4.4, Le: 0.015e-3, Fs: 1300, Qms: 1.2, Qes: 11.9, Vas: 0.0589e-3, Sd: 40e-4, Xmax: 0.1e-3 },
    geometry: {
      // 앞판 66 × 81 mm 가 이 원에 내접 (viewport/ribbonBody)
      frameDiameter: 0.104,
      // 사각 몸통 (54 × 69 mm) 의 외접원 — 실제 구멍은 사각 (plates.ts)
      cutoutDiameter: 0.088,
      depth: 0.045,
      displacement: 0.15e-3,
      // 주름 깊이 중간 + 앞 격자
      acousticCenterDepth: 0.004,
      diaphragm: 'ribbon',
      ribbon: { width: 0.025, height: 0.04 },
    },
    sealedRear: true,
    // 주름 막의 띠 도체도 자석 틈 안 평면 운동 — Le 가 위치와 무관 (리본과 같은 이유)
    nonlinear: { le: [1] },
  },
]

function model(id: string): DriverModel {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(`unknown driver model ${id}`)
  return m
}

const IDEAL_DRIVE = { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null } as const

/** 크로스오버 코일 DCR 근사 [Ω/H] (얇은 공심 코일 ≈ 0.4 Ω/mH) — 에디터 자동 설계 기본값과 같음 */
export const XO_DCR_PER_HENRY = 400
/** 크로스오버 커패시터 ESR [Ω] (필름 커패시터 수준) — 에디터 자동 설계 기본값과 같음 */
export const XO_CAP_ESR = 0.02

/**
 * 2웨이 예제 크로스오버 설계값. 소자 값은 아래 twoWayNetwork 가 sim/crossover.ts 로 계산한다 (손으로 적은 값 없음).
 *
 * 목표: 기본 청취점 (트위터 축, 1 m) 에서 음향 교차 ≈ 2 kHz, 교차점에서 두 웨이가 각각 −6 dB·같은 위상
 * (음향 Linkwitz-Riley 2차처럼 합이 평탄). 전기 필터만 LR2 로 맞추면 안 되는 이유:
 *   - 우퍼 음향 = 전기 로우패스 × 보이스코일 Le 극 (Re/(2π·Le) = 5.6/(2π·0.45 mH) ≈ 1.98 kHz, 1차)
 *     × 종이 콘 브레이크업 (동심 링 모델: ≈ 2.3 kHz 에 +3.9 dB 혹, 그 위로 가파른 하락 (10 kHz −16 dB), 위상 지연)
 *   - 트위터 음향 = 전기 하이패스 × 자기 2차 고역 (Fs 650 Hz, Qts 0.55 → 교차 부근 위상 앞섬)
 *   - 경로차: 우퍼 음향 중심이 3.7 cm 멀다 (108 µs, 2 kHz 에서 약 −78°)
 * 그래서 전기 차단은 음향 목표에 맞춰 비대칭으로 둔다 (드라이버 자체 롤오프 포함, 1/12 oct 격자 탐색으로 고름):
 *   우퍼: Linkwitz-Riley 2차 로우패스 2.0 kHz (R = 우퍼 Re) + Zobel (Rz = Re, Cz = Le/Re² → 필터가 보는 부하 = Re)
 *   트위터: Butterworth 2차 하이패스 2.3 kHz (R = 트위터 Re) + L-pad 5.5 dB
 *     (L-pad ≈ 맨몸 감도 차: 2.83 V 에서 트위터 고원 ≈ 95 dB, 우퍼 ≈ 89 dB; 우퍼 브레이크업 혹을 감안해 0.5 dB 덜 깎음)
 *   극성: 둘 다 정상 (+). 트위터를 반전하면 교차점에 깊은 노치가 생긴다.
 * 재질 도입 전 설계 (우퍼 BW2 2.7 kHz, 트위터 BW2 3.3 kHz, 교차 ≈ 2.47 kHz) 는 강체 피스톤에서 ±0.5 dB 였지만
 *   종이 콘 브레이크업이 교차 바로 아래에 오자 폭 ≈ 3.5 dB (교차 위상차 ≈ +40°, 3.2 kHz 골) 로 무너졌다
 *   → 교차를 브레이크업 아래쪽으로 내리고 우퍼를 LR2 로 바꿔 다시 맞춤 (트위터 편심 ≈ 0.017 mm ≪ Xmax 0.3 mm).
 * 브레이크업이 2질량 → 동심 링 모델로 바뀌자 (종이 콘 2.3 kHz 혹 + 가파른 하락) 같은 설계가 폭 ≈ 4.2 dB, 교차 2.34 kHz
 *   로 밀려 다시 탐색 (우퍼 fc 1.5–2.6 kHz, 트위터 fc 1.8–3.0 kHz, L-pad 5–7.5 dB, 100 Hz·0.5 dB 격자, 우퍼 RLC 노치도
 *   시도): 교차 1.85–2.15 kHz 안에서 최소 폭 ≈ 3.0–3.2 dB — 2차 수동망으로는 혹 (2 kHz +2 dB) 과 그 위 골 (3.3 kHz) 이 남는다.
 *   고른 값: 우퍼 fc 는 실제 교차와 거의 같고 트위터 fc 만 1/4 옥타브 위 (두 직렬 LC 공진을 떼어 둬서 에디터의
 *   앰프 부하 원인 진단이 한 후보로 나옴. 같은 fc 2.3/2.3 kHz 는 폭 3.14 dB 로 비슷하지만 두 공진이 겹친다).
 * 결과 (halfSpace, physics.test 가 고정): 200 Hz–15 kHz 최대−최소 ≈ 3.17 dB (≈ ±1.6 dB),
 *   음향 교차 ≈ 1.93 kHz 에서 두 웨이 위상차 ≈ +2°, 트위터 반전 시 ≈ 39 dB 노치.
 *   freeSpace + 배플 회절: 배플 스텝 (저역 최대 −6 dB) 때문에 같은 범위 폭 ≈ 8.0 dB — 배플 스텝 보정은 넣지 않았다.
 */
export const TWO_WAY_DESIGN = {
  woofer: { alignment: 'linkwitz-riley', order: 2, fc: 2000, zobel: true },
  tweeter: { alignment: 'butterworth', order: 2, fc: 2300, lpadDb: 5.5 },
} as const

/** TWO_WAY_DESIGN → 크로스오버 소자 (노드: 우퍼 w+, Zobel 중간 wz, 트위터 하이패스 출력 t1, L-pad 뒤 t+) */
function twoWayNetwork(): SpeakerScene['network'] {
  const w = model('pb165').ts
  const t = model('tw25').ts
  const W = TWO_WAY_DESIGN.woofer
  const T = TWO_WAY_DESIGN.tweeter
  const lp = designLowPass(W.alignment, W.order, W.fc, w.Re).elements // [직렬 L, 병렬 C]
  const hp = designHighPass(T.alignment, T.order, T.fc, t.Re).elements // [직렬 C, 병렬 L]
  const z = zobel(w.Re, w.Le, 1)
  const pad = lPad(T.lpadDb, t.Re)
  return {
    ampNode: 'amp',
    parts: [
      { id: 'L1', kind: 'L', a: 'amp', b: 'w+', henries: lp[0].value, dcr: XO_DCR_PER_HENRY * lp[0].value },
      { id: 'C1', kind: 'C', a: 'w+', b: 'gnd', farads: lp[1].value, esr: XO_CAP_ESR },
      { id: 'Rz', kind: 'R', a: 'w+', b: 'wz', ohms: z.R },
      { id: 'Cz', kind: 'C', a: 'wz', b: 'gnd', farads: z.C, esr: XO_CAP_ESR },
      { id: 'C2', kind: 'C', a: 'amp', b: 't1', farads: hp[0].value, esr: XO_CAP_ESR },
      { id: 'L2', kind: 'L', a: 't1', b: 'gnd', henries: hp[1].value, dcr: XO_DCR_PER_HENRY * hp[1].value },
      { id: 'Rs', kind: 'R', a: 't1', b: 't+', ohms: pad.series },
      { id: 'Rp', kind: 'R', a: 't+', b: 'gnd', ohms: pad.parallel },
    ],
  }
}

/** 2웨이 밀폐형 북쉘프: 종이 콘 우퍼 + 알루미늄 돔 트위터, 음향 교차 ≈ 2 kHz (설계 근거는 TWO_WAY_DESIGN) */
export const TWO_WAY_SEALED: SpeakerScene = {
  version: 1,
  name: '2웨이 밀폐형 북쉘프',
  enclosures: [
    { id: 'box', name: '본체', size: [0.2, 0.34, 0.24], position: [0, 0.17, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 0.5 } }],
  connectors: [
    {
      id: 'woofer',
      name: '우퍼',
      kind: 'driver',
      modelId: 'pb165',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.06] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'w+', minus: 'gnd' },
    },
    {
      id: 'tweeter',
      name: '트위터',
      kind: 'driver',
      modelId: 'tw25',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.1] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      // 정상 극성 (TWO_WAY_DESIGN 주석: 반전하면 교차점 노치)
      terminals: { plus: 't+', minus: 'gnd' },
    },
  ],
  network: twoWayNetwork(),
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.27, 1.0] },
  driverModels: [model('pb165'), model('tw25')],
}

/**
 * 터널형 아이소배릭 서브: 칸막이로 앞 결합 챔버(작음) / 뒤 메인 챔버.
 * 앞 드라이버: 바깥 ↔ 결합 챔버, 뒤 드라이버(칸막이 장착): 결합 챔버 ↔ 메인 챔버. 두 드라이버 병렬 배선.
 * 기대: 단일 드라이버 Vas/2 처럼 동작 (같은 fc 에 박스 절반).
 */
export const ISOBARIC_TUNNEL_SUB: SpeakerScene = {
  version: 1,
  name: '터널형 아이소배릭 서브',
  enclosures: [
    {
      id: 'box',
      name: '본체',
      size: [0.34, 0.34, 0.5],
      position: [0, 0.17, 0],
      yawDeg: 0,
      wall: MDF,
      dividers: [{ id: 'div', axis: 'z', at: 0.62, thickness: MDF }],
    },
  ],
  chambers: [
    { id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 12, fraction: 0.8 } },
    { id: 'coupling', enclosureId: 'box', cell: 1 },
  ],
  connectors: [
    {
      id: 'front',
      name: '앞 드라이버',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'coupling' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
    {
      id: 'inner',
      name: '안쪽 드라이버',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'divider', enclosureId: 'box', dividerId: 'div', uv: [0, 0] },
      sideA: { kind: 'chamber', chamberId: 'coupling' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.17, 1.0] },
  driverModels: [model('sb1000')],
}

/** 4차 밴드패스: 칸막이 위 드라이버, 뒤 밀폐 챔버 + 앞 포트 챔버 */
export const BANDPASS_4TH: SpeakerScene = {
  version: 1,
  name: '4차 밴드패스 서브',
  enclosures: [
    {
      id: 'box',
      name: '본체',
      size: [0.36, 0.36, 0.6],
      position: [0, 0.18, 0],
      yawDeg: 0,
      wall: MDF,
      dividers: [{ id: 'div', axis: 'z', at: 0.45, thickness: MDF }],
    },
  ],
  chambers: [
    { id: 'sealed', enclosureId: 'box', cell: 0 },
    { id: 'ported', enclosureId: 'box', cell: 1 },
  ],
  connectors: [
    {
      id: 'sub',
      name: '서브우퍼',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'divider', enclosureId: 'box', dividerId: 'div', uv: [0, 0] },
      sideA: { kind: 'chamber', chamberId: 'ported' },
      sideB: { kind: 'chamber', chamberId: 'sealed' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
    {
      id: 'port',
      name: '포트',
      kind: 'port',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'ported' },
      crossSection: { shape: 'round', diameter: 0.075 },
      length: 0.2,
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.18, 1.0] },
  driverModels: [model('sb1000')],
}

/** 다운파이어링 밀폐 서브: 아랫면(−y) 장착, 다리 높이 0.05 m */
export const DOWNFIRING_SUB: SpeakerScene = {
  version: 1,
  name: '다운파이어링 서브',
  enclosures: [
    { id: 'box', name: '본체', size: [0.36, 0.36, 0.36], position: [0, 0.05 + 0.18, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 1 } }],
  connectors: [
    {
      id: 'sub',
      name: '서브우퍼',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'face', enclosureId: 'box', face: '-y', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.23, 1.0] },
  driverModels: [model('sb1000')],
}

// ---------------------------------------------------------------------------
// 숨은 우퍼 동축 모니터 (액티브)
// ---------------------------------------------------------------------------

/** 숨은 우퍼 모니터 상자 치수 [m] */
const HW_BOX = { width: 0.24, height: 0.38, depth: 0.31 } as const
/** 아래 슬롯 칸 (칸막이 아래) 안쪽 높이 [m] */
const HW_SLOT_CELL = 0.04
const HW_INNER_H = HW_BOX.height - 2 * MDF

/**
 * 숨은 우퍼 동축 모니터 액티브 설계값 (DSP 채널 3개, 이름·제품은 가상).
 * 구조
 *   - 상자 0.24 × 0.38 × 0.31 m, 바닥 위 y 칸막이 → 아래 높이 40 mm "슬롯 칸" (≈ 2.24 L), 위 메인 챔버 (≈ 14.6 L, 흡음재)
 *   - 5" 우퍼 2개 (LW-130) 를 칸막이에 뒤집어 달아 진동판이 슬롯 칸을 향하고 자석은 메인 챔버 → 메인 챔버가 밀폐 뒤 상자
 *     (2 × Vas 30 L / 14.6 L → 밀폐 fc ≈ 67 Hz, Qtc ≈ 0.62)
 *   - 앞면 아래 160 × 16 mm 납작 슬롯 (길이 = 앞판 두께) 이 슬롯 칸을 바깥과 잇는다 → 슬롯 칸 Ca + 슬롯 Ma 의 2차 음향
 *     로우패스, fh = portTuningFrequency ≈ 264 Hz (사각 피스톤 끝단 보정). 4차 밴드패스와 같은 꼴
 *   - 동축 유닛 (CX-110) 은 앞면 가운데, LF·HF 모두 뒤 밀폐 → 메인 챔버 압력과 분리
 * DSP (아날로그 원형, 1/12 oct 격자에서 50 Hz–15 kHz 폭 + RMS 를 패턴 탐색으로 최소화한 뒤 반올림)
 *   우퍼: LR4 LP 165 Hz + 슬롯 공진 노치 (270 Hz, −8.5 dB, Q 2.4 — fh 와 같은 자리) + 저역 보강 (50 Hz, +5.5 dB, Q 1.5), −5 dB
 *     (게인 −5 dB = 우퍼 2개 + 슬롯 칸 상승분과 동축 감도 차)
 *   동축 LF: LR4 HP 145 Hz + LR4 LP 3.3 kHz, −1 dB.  동축 HF: LR4 HP 3.3 kHz, −1.5 dB, 지연 30 µs
 * 결과 (halfSpace, 동축 축 1 m, physics.test 가 고정): 50 Hz–15 kHz 최대−최소 ≈ 1.0 dB (목표 ±2 dB),
 *   음향 교차 ≈ 170 Hz (우퍼↔LF, 위상차 ≈ −44°), ≈ 3.3 kHz (LF↔HF, ≈ −30°), −3 dB ≈ 45 Hz, 2.83 V 에서 우퍼 편심 ≈ 1.8 mm.
 *   진동판 재질 (LF 알루미늄 콘 브레이크업 ≈ 8.8 kHz +7 dB, HF 51 kHz, 우퍼 PP 1.9 kHz) 을 넣어도 DSP 는 그대로:
 *   LF 봉우리가 LR4 3.3 kHz 아래 ≈ −27 dB 로 남아 폭이 0.8 → 1.0 dB 로만 늘었다 (재조정 불필요).
 *   freeSpace + 배플 회절: 배플 스텝 보정이 없어 같은 범위 폭 ≈ 9.2 dB.
 * 근사: 슬롯 칸은 집중 정수 (안 깊이 0.27 m → 600 Hz 부터 정상파, 교차 170 Hz 보다 위라 영향 작음),
 *   동축 HF 의 웨이브가이드 효과·도플러 IMD 는 없음 (physics.ts 주석).
 */
export const HIDDEN_WOOFER_DESIGN = {
  slot: { width: 0.16, height: 0.016 },
  woofer: [
    { kind: 'lowpass', alignment: 'linkwitz-riley', order: 4, freq: 165 },
    { kind: 'peak', freq: 270, gainDb: -8.5, q: 2.4 },
    { kind: 'peak', freq: 50, gainDb: 5.5, q: 1.5 },
  ],
  wooferGainDb: -5,
  lf: [
    { kind: 'highpass', alignment: 'linkwitz-riley', order: 4, freq: 145 },
    { kind: 'lowpass', alignment: 'linkwitz-riley', order: 4, freq: 3300 },
  ],
  lfGainDb: -1,
  hf: [{ kind: 'highpass', alignment: 'linkwitz-riley', order: 4, freq: 3300 }],
  hfGainDb: -1.5,
  hfDelay: 0.03e-3,
} as const

/** 숨은 우퍼 동축 모니터: 동축 유닛 + 칸막이 속 5" 우퍼 2개 + 납작 슬롯, 액티브 3채널 (설계는 HIDDEN_WOOFER_DESIGN) */
export const HIDDEN_WOOFER_COAX: SpeakerScene = (() => {
  const D = HIDDEN_WOOFER_DESIGN
  const wooferV = (HW_BOX.depth - 2 * MDF) / 2 - model('lw130').geometry.frameDiameter / 2
  return {
    version: 1,
    name: '숨은 우퍼 동축 모니터 (액티브)',
    enclosures: [
      {
        id: 'box',
        name: '본체',
        size: [HW_BOX.width, HW_BOX.height, HW_BOX.depth],
        position: [0, HW_BOX.height / 2, 0],
        yawDeg: 0,
        wall: MDF,
        dividers: [{ id: 'floor', axis: 'y', at: (HW_SLOT_CELL + MDF / 2) / HW_INNER_H, thickness: MDF }],
      },
    ],
    chambers: [
      { id: 'slot', enclosureId: 'box', cell: 0 },
      { id: 'main', enclosureId: 'box', cell: 1, fill: { material: 'polyester', packingDensity: 10, fraction: 0.5 } },
    ],
    connectors: [
      {
        id: 'coax',
        name: '동축 유닛',
        kind: 'driver',
        modelId: 'cx110',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'lf+', minus: 'gnd' },
        hfTerminals: { plus: 'hf+', minus: 'gnd' },
      },
      ...[-1, 1].map(
        (k, i): SpeakerScene['connectors'][number] => ({
          id: `woofer${i + 1}`,
          name: `숨은 우퍼 ${i + 1}`,
          kind: 'driver',
          modelId: 'lw130',
          // 칸막이 면 좌표: u = +x, v = −z → 앞뒤로 나란히
          mount: { kind: 'divider', enclosureId: 'box', dividerId: 'floor', uv: [0, k * wooferV] },
          sideA: { kind: 'chamber', chamberId: 'main' },
          sideB: { kind: 'chamber', chamberId: 'slot' },
          // 진동판이 아래 (B면 = 슬롯 칸), 자석은 위 메인 챔버
          reversed: true,
          terminals: { plus: 'wf+', minus: 'gnd' },
        }),
      ),
      {
        id: 'slotPort',
        name: '슬롯',
        kind: 'port',
        // 앞면 아래 슬롯 칸 한가운데 (동축 바로 아래). 길이 = 앞판 두께 (그냥 뚫린 구멍)
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -HW_INNER_H / 2 + HW_SLOT_CELL / 2] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'slot' },
        crossSection: { shape: 'rect', width: D.slot.width, height: D.slot.height },
        length: MDF,
      },
    ],
    network: {
      ampNode: 'amp',
      parts: [],
      channels: [
        { id: 'chW', name: '우퍼', node: 'wf+', dsp: D.woofer, gainDb: D.wooferGainDb, delay: 0, invert: false },
        { id: 'chL', name: '동축 LF', node: 'lf+', dsp: D.lf, gainDb: D.lfGainDb, delay: 0, invert: false },
        { id: 'chH', name: '동축 HF', node: 'hf+', dsp: D.hf, gainDb: D.hfGainDb, delay: D.hfDelay, invert: false },
      ],
    },
    drive: IDEAL_DRIVE,
    // 동축 축 위 1 m (앞면에서)
    listening: { position: [0, HW_BOX.height / 2, HW_BOX.depth / 2 + 1] },
    driverModels: [model('cx110'), model('lw130')],
  }
})()

// ---------------------------------------------------------------------------
// 혼·웨이브가이드 예제
// ---------------------------------------------------------------------------

/** 혼 프리셋 하나 (id 로) */
function hornPreset(id: string): DriverHorn {
  const p = DRIVER_HORN_PRESETS.find((x) => x.id === id)
  if (!p) throw new Error(`unknown horn preset ${id}`)
  return p.horn
}

/**
 * 15" + 압축 드라이버 정지향성 혼 스튜디오 모니터 (액티브 2채널) 설계값.
 * 구조: 바깥 0.5 × 0.8 × 0.45 m 벤트 (순부피 ≈ 138 L, 100 mm 포트, fb 35 Hz — portLengthForTuning),
 *   WF-380 15" 아래, CD-175 + 정지향성 혼 (cdHorn 프리셋: 입 320 × 180 mm, 90° × 50°, 매립) 위.
 * DSP (아날로그 원형, 1/12 oct 격자에서 100 Hz–15 kHz 폭 + RMS 를 패턴 탐색으로 줄인 뒤 반올림):
 *   우퍼: LR4 LP 1.25 kHz + 1.3 kHz +6.25 dB Q 0.72 (15" 의 교차 아래 처짐: Le·브레이크업·혼 축에서 21° 벗어남 보정),
 *     지연 0.34 ms (진동판 → 혼 목 → 입 경로 ≈ 0.2 m 만큼 HF 가 늦어 우퍼를 늦춤)
 *   HF: LR4 HP 1.25 kHz + 고역 셸프 7 kHz +10 dB (압축 드라이버 질량 롤오프 보정 — "CD 보정") + 2.2 kHz −2.75 dB Q 1.5
 *     + 9.5 kHz −1 dB Q 2, −13.25 dB (압축 드라이버 + 혼 감도 ≈ 112 dB 를 우퍼 ≈ 95 dB 에 맞춤).
 *     혼 빔을 평평한 꼭대기로 바꾼 뒤 (directivity.hornBeamShape, 혼 DI ≈ 1 dB ↓) 같은 탐색으로 다시 맞춘 값
 * 결과 (halfSpace, 혼 축 1 m, scene/horn.test 가 고정): 100 Hz–15 kHz 최대−최소 ≈ 1.42 dB.
 */
export const HORN_MONITOR_DESIGN = {
  portDiameter: 0.1,
  fb: 35,
  woofer: [
    { kind: 'lowpass', alignment: 'linkwitz-riley', order: 4, freq: 1250 },
    { kind: 'peak', freq: 1300, gainDb: 6.25, q: 0.72 },
  ],
  wooferDelay: 0.34e-3,
  hf: [
    { kind: 'highpass', alignment: 'linkwitz-riley', order: 4, freq: 1250 },
    { kind: 'highshelf', freq: 7000, gainDb: 10, q: 0.7 },
    { kind: 'peak', freq: 2200, gainDb: -2.75, q: 1.5 },
    { kind: 'peak', freq: 9500, gainDb: -1, q: 2 },
  ],
  hfGainDb: -13.25,
} as const

const HM_BOX = { width: 0.5, height: 0.8, depth: 0.45 } as const

/** 15" 우퍼 + 압축 드라이버 + 정지향성 혼 2웨이 (스튜디오 혼 모니터 계열, 설계는 HORN_MONITOR_DESIGN) */
export const HORN_MONITOR: SpeakerScene = (() => {
  const D = HORN_MONITOR_DESIGN
  const base: SpeakerScene = {
    version: 1,
    name: '15" 혼 스튜디오 모니터 (액티브)',
    enclosures: [
      {
        id: 'box',
        name: '본체',
        size: [HM_BOX.width, HM_BOX.height, HM_BOX.depth],
        position: [0, HM_BOX.height / 2, 0],
        yawDeg: 0,
        wall: MDF,
        dividers: [],
      },
    ],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 0.3 } }],
    connectors: [
      {
        id: 'woofer',
        name: '우퍼',
        kind: 'driver',
        modelId: 'wf380',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.12] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'w+', minus: 'gnd' },
      },
      {
        id: 'hf',
        name: '혼 (압축 드라이버)',
        kind: 'driver',
        modelId: 'cd175',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.27] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'h+', minus: 'gnd' },
        horn: hornPreset('cdHorn'),
      },
      {
        id: 'port',
        name: '포트',
        kind: 'port',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [-0.17, -0.33] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        crossSection: { shape: 'round', diameter: D.portDiameter },
        // 길이는 아래에서 순부피로 계산
        length: 0.05,
      },
    ],
    network: {
      ampNode: 'amp',
      parts: [],
      channels: [
        { id: 'chW', name: '우퍼', node: 'w+', dsp: D.woofer, gainDb: 0, delay: D.wooferDelay, invert: false },
        { id: 'chH', name: '혼', node: 'h+', dsp: D.hf, gainDb: D.hfGainDb, delay: 0, invert: false },
      ],
    },
    drive: IDEAL_DRIVE,
    // 혼 축 위 1 m (앞면에서)
    listening: { position: [0, HM_BOX.height / 2 + 0.27, HM_BOX.depth / 2 + 1] },
    driverModels: [model('wf380'), model('cd175')],
  }
  // 포트 길이 = fb 를 주는 길이 (포트 관 부피는 길이에 따라 순부피를 바꾸므로 두 번 고정점 반복)
  let s = base
  for (let i = 0; i < 3; i++) {
    const L = portLengthForTuning(D.fb, chamberVolume(s, 'main'), { shape: 'round', diameter: D.portDiameter })
    s = { ...s, connectors: s.connectors.map((c) => (c.kind === 'port' ? { ...c, length: Math.round(L * 1000) / 1000 } : c)) }
  }
  return s
})()

/**
 * 6.5" + 돔 트위터 OS 웨이브가이드 2웨이, 1 kHz 교차 (웨이브가이드 북쉘프 계열) 설계값.
 * 구조: 바깥 0.23 × 0.38 × 0.28 m 밀폐 (흡음재 절반), PB-165 아래, TW-25 + OS 웨이브가이드 (waveguideOS 프리셋: 입 180 mm,
 *   깊이 45 mm, 90°, 매립) 위. 웨이브가이드가 1–3 kHz 에서 트위터 축상 출력을 +3~5 dB 올리고 지향성을 우퍼와 맞춰
 *   맨 돔으로는 무리인 1 kHz 교차를 가능하게 한다 (돔 편심이 같은 SPL 에서 줄어듦).
 * 수동망 (1/12 oct 격자에서 200 Hz–15 kHz 폭 + RMS 를 음향 교차 1 kHz ± 0.1 oct 조건으로 패턴 탐색, 반올림):
 *   우퍼: Linkwitz-Riley 2차 LP 1.22 kHz (R = Re) + Zobel. 전기 차단이 음향 교차보다 높은 건 우퍼 자체 롤오프 (Le, 배플 위치) 몫
 *   트위터: Butterworth 3차 HP 810 Hz (C–L–C, R = Re) + L-pad 11.5 dB (웨이브가이드 트위터 ≈ 100 dB vs 우퍼 ≈ 88 dB)
 *   (2차 트위터 하이패스는 같은 탐색에서 폭 3.6 dB 로 나빴다 — 돔 Fs 650 Hz 근처라 3차로 돔 편심과 공진을 눌러야 함)
 * 결과 (halfSpace, 트위터 축 1 m, scene/horn.test 가 고정): 200 Hz–15 kHz 최대−최소 ≈ 3.2 dB (웨이브가이드가 4–8 kHz 를
 *   +2 dB 올린 혹 — 수동 2차/3차로는 안 누름), 음향 교차 ≈ 1.0 kHz.
 */
export const WAVEGUIDE_TWO_WAY_DESIGN = {
  woofer: { alignment: 'linkwitz-riley', order: 2, fc: 1220 },
  tweeter: { alignment: 'butterworth', order: 3, fc: 810, lpadDb: 11.5 },
} as const

const WG_BOX = { width: 0.23, height: 0.38, depth: 0.28 } as const

/** WAVEGUIDE_TWO_WAY_DESIGN → 소자 (노드: 우퍼 w+, Zobel wz, 트위터 하이패스 t0·t1, L-pad 뒤 t+) */
function waveguideNetwork(): SpeakerScene['network'] {
  const w = model('pb165').ts
  const t = model('tw25').ts
  const W = WAVEGUIDE_TWO_WAY_DESIGN.woofer
  const T = WAVEGUIDE_TWO_WAY_DESIGN.tweeter
  const lp = designLowPass(W.alignment, W.order, W.fc, w.Re).elements // [직렬 L, 병렬 C]
  const hp = designHighPass(T.alignment, T.order, T.fc, t.Re).elements // [직렬 C, 병렬 L, 직렬 C]
  const z = zobel(w.Re, w.Le, 1)
  const pad = lPad(T.lpadDb, t.Re)
  return {
    ampNode: 'amp',
    parts: [
      { id: 'L1', kind: 'L', a: 'amp', b: 'w+', henries: lp[0].value, dcr: XO_DCR_PER_HENRY * lp[0].value },
      { id: 'C1', kind: 'C', a: 'w+', b: 'gnd', farads: lp[1].value, esr: XO_CAP_ESR },
      { id: 'Rz', kind: 'R', a: 'w+', b: 'wz', ohms: z.R },
      { id: 'Cz', kind: 'C', a: 'wz', b: 'gnd', farads: z.C, esr: XO_CAP_ESR },
      { id: 'C2', kind: 'C', a: 'amp', b: 't0', farads: hp[0].value, esr: XO_CAP_ESR },
      { id: 'L2', kind: 'L', a: 't0', b: 'gnd', henries: hp[1].value, dcr: XO_DCR_PER_HENRY * hp[1].value },
      { id: 'C3', kind: 'C', a: 't0', b: 't1', farads: hp[2].value, esr: XO_CAP_ESR },
      { id: 'Rs', kind: 'R', a: 't1', b: 't+', ohms: pad.series },
      { id: 'Rp', kind: 'R', a: 't+', b: 'gnd', ohms: pad.parallel },
    ],
  }
}

/** 6.5" + 돔 트위터 OS 웨이브가이드, 1 kHz 교차 (설계는 WAVEGUIDE_TWO_WAY_DESIGN) */
export const WAVEGUIDE_TWO_WAY: SpeakerScene = {
  version: 1,
  name: '웨이브가이드 2웨이 북쉘프 (1 kHz 교차)',
  enclosures: [
    {
      id: 'box',
      name: '본체',
      size: [WG_BOX.width, WG_BOX.height, WG_BOX.depth],
      position: [0, WG_BOX.height / 2, 0],
      yawDeg: 0,
      wall: MDF,
      dividers: [],
    },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 0.5 } }],
  connectors: [
    {
      id: 'woofer',
      name: '우퍼',
      kind: 'driver',
      modelId: 'pb165',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.085] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'w+', minus: 'gnd' },
    },
    {
      id: 'tweeter',
      name: '트위터 (웨이브가이드)',
      kind: 'driver',
      modelId: 'tw25',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.095] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 't+', minus: 'gnd' },
      horn: hornPreset('waveguideOS'),
    },
  ],
  network: waveguideNetwork(),
  drive: IDEAL_DRIVE,
  // 트위터 (웨이브가이드 입) 축 위 1 m
  listening: { position: [0, WG_BOX.height / 2 + 0.095, WG_BOX.depth / 2 + 1] },
  driverModels: [model('pb165'), model('tw25')],
}

/** 혼 예제 (EXAMPLE_SCENES 끝에도 들어간다 — 에디터 예제 목록에서 바로 불러 볼 수 있게) */
export const HORN_EXAMPLE_SCENES: readonly SpeakerScene[] = [HORN_MONITOR, WAVEGUIDE_TWO_WAY]

/**
 * 직접 튜닝한 작품: 에디터 내보내기 JSON 을 그대로 둔 것 (이름만 오마주로).
 * 가져오기 검증 (importSceneJson) 은 templates.test.ts 가 한다 — persist 가 editor/ops → examples 를
 * 불러오므로 여기서 부르면 순환 참조가 된다.
 *   PR_TWO_WAY: 6.5" + 1" 돔, 패시브 라디에이터 2개, 22 × 41 × 30 cm. 청취창 σ 0.76 dB
 *   BERYLLIUM_THREE_WAY: 10" + 3" 베릴륨 돔 (60 µm) + 1" 베릴륨, 밀폐 60 L, 교차 500 Hz·6 kHz, 극성 + − +
 *   BUDGET_PR_TWO_WAY: 5" 종이 콘 + 1" 실크 돔, 옆면 PR 2개, 6.7 L, 1 kHz (우퍼 LR4·트위터 LR2, 둘 다 +). 청취창 σ 1.18 dB
 *   ALUMINUM_REAR_PORT: 유닛 설계 창으로 만든 13 cm 알루미늄 콘 우퍼 (Xmax 7.7 mm, 네오디뮴·쇼팅 링·주름 엣지) + 1" 알루미늄 돔,
 *     깊은 24.5 L 상자 + 뒤 포트 Ø75 × 450 mm, f6 29 Hz. 청취창 σ 1.00 dB (대가: 감도 75.5 dB — 철의 법칙)
 */
export const PR_TWO_WAY = prTwoWayJson as unknown as SpeakerScene
export const BERYLLIUM_THREE_WAY = berylliumThreeWayJson as unknown as SpeakerScene
export const BUDGET_PR_TWO_WAY = budgetPrTwoWayJson as unknown as SpeakerScene
export const ALUMINUM_REAR_PORT = aluminumRearPortJson as unknown as SpeakerScene
export const TEMPLATE_SCENES: readonly SpeakerScene[] = [BUDGET_PR_TWO_WAY, PR_TWO_WAY, ALUMINUM_REAR_PORT, BERYLLIUM_THREE_WAY]

/** 에디터 예제 목록 전체 (기본 예제 + 직접 튜닝한 작품) */
export const EXAMPLE_SCENES: readonly SpeakerScene[] = [
  TWO_WAY_SEALED,
  ISOBARIC_TUNNEL_SUB,
  BANDPASS_4TH,
  DOWNFIRING_SUB,
  HIDDEN_WOOFER_COAX,
  ...HORN_EXAMPLE_SCENES,
  ...TEMPLATE_SCENES,
]
