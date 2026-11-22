/**
 * 보이스 코일 고장 모델 (열 사망). 온도는 열 회로 (thermal.ts) 의 코일 평균 온도 = 주위 + 상승.
 *
 * 단계
 *   정상 → 과열 경고: 코일이 정격 온도 (주위 + 정격 입력에서의 정상 상태 상승 P_rated·(R_v + R_m)) 를 넘음.
 *     정격 = AES2 류 "분홍 잡음 2 시간을 견디는" 연속 입력 → 그 위는 오래 버티지 못하는 영역 ("타는 냄새").
 *   → 사망: 코일 온도가 사망 온도 coilFailC 에 닿는 그 샘플. 코일·보빈 접착 이음이나 에나멜이 몇 초 안에 무너지는
 *     온도라 머무는 시간은 따지지 않는다 (결정적 — 같은 입력이면 같은 샘플에서 죽는다). 죽은 코일은 개방 회로
 *     (전류 0) — 열은 계속 식지만 되살아나지 않는다 (수리 = 새 유닛).
 *
 * 누적 손상 (절연 수명 10 °C 법칙, Montsinger — IEC 60216 열 내구성 시험의 아레니우스 외삽) 은 넣지 않았다:
 *   절연 등급 온도에서 수명 2만 시간 (IEC 60085 등급 정의의 관례) 이면 그보다 100 K 위에서도 2만/2¹⁰ ≈ 20 시간이라
 *   듣는 몇 분 동안에는 순간 문턱 (접착 파괴) 이 먼저 온다.
 *
 * 사망 온도 기본값
 *   유닛 설계 (src/design): 보빈·접착 등급의 단기 한계 (parts.FORMER.failC) 와 선재 녹는점 (parts.WIRE.meltC) 중 낮은 것.
 *   그 밖 (T/S 만 있는 유닛): 정격 온도 + DEFAULT_FAIL_MARGIN. 여유는 설계 표에서 가장 좁은 종이 보빈 + 일반 접착제
 *   (정격 140 °C → 단기 230 °C, 90 K) 를 그대로 — 재질을 모를 때 가장 약한 쪽으로 (기본 정격 170 °C → 260 °C).
 *   어느 쪽이든 구리 녹는점이 절대 상한.
 */
import type { ThermalParams } from './curves'

/** 주위 온도 [°C] (측정·듣기 공통) */
export const AMBIENT_C = 20
/** 녹는점 [°C] (순수 금속 표준값 — CRC Handbook): 구리 1084.6, 알루미늄 660.3. CCAW 는 알루미늄 심이 먼저 녹는다 */
export const COPPER_MELT_C = 1085
export const ALUMINUM_MELT_C = 660
/** 재질을 모를 때 정격 온도 → 사망 온도 여유 [K] (위 머리 주석) */
export const DEFAULT_FAIL_MARGIN = 90
/** 이 온도 넘게 버티는 코일이면 "구리 녹는점 근처" 장난 문구 (녹는점의 90 %) */
export const NEAR_MELT_C = 0.9 * COPPER_MELT_C

/** 정격 입력에서의 정상 상태 코일 온도 [°C] */
export function coilRatedC(powerRating: number, thermal: ThermalParams): number {
  return AMBIENT_C + powerRating * (thermal.rthVc + thermal.rthMag)
}

/** 재질을 모를 때 사망 온도 [°C] */
export function defaultCoilFailC(ratedC: number): number {
  return Math.min(COPPER_MELT_C, ratedC + DEFAULT_FAIL_MARGIN)
}

export type CoilState = 'ok' | 'hot' | 'dead'

/** 코일 상태: 죽었으면 dead, 정격 온도를 넘으면 hot */
export function coilState(celsius: number, ratedC: number, dead: boolean): CoilState {
  return dead ? 'dead' : celsius > ratedC ? 'hot' : 'ok'
}

/** 온도 상승 [K] → [°C] */
export const coilCelsius = (rise: number): number => AMBIENT_C + rise
