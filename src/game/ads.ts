/**
 * 과장광고 목록 (광고 문구 카탈로그). 판정 (물리로 들통) 은 핵심 워커가 judgeRelease 에서.
 * 실제 상표·제품명은 쓰지 않는다 (패러디 이름만).
 *
 * ⚠ 임시: 코디네이터가 몇 개만 넣음. 핵심 워커가 사용자 아이디어 목록 (스펙 문서) 으로 채운다.
 */
export interface AdDef {
  /** 화면 문구 ({v} = AdClaim.value 자리) */
  readonly text: string
  /** 무엇을 주장하는지 (초보자용 한 문장) */
  readonly meaning: string
  /** value 를 받는 문구면 그 단위·설명 */
  readonly valueLabel?: string
}

export const AD_CATALOG: Readonly<Record<string, AdDef>> = {
  burnIn200h: { text: '번인 200시간 필수', meaning: '새 스피커는 200시간 길들여야 제소리가 난다는 주장입니다.' },
  peakPower: { text: 'PEAK {v}W', meaning: '순간 최대 출력 숫자를 크게 적는 광고입니다.', valueLabel: 'W' },
}
