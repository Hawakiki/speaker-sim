import { P_REF, type Air } from './air'
import { pistonAirMassMechanical, pistonR1X1 } from './radiation'

/**
 * 드라이버 물리 파라미터 (SI 단위).
 * Mms 는 T/S 관례대로 양면 공기 부하를 포함한다 (무한 배플 기준).
 * 회로에서는 공기 부하를 방사/박스 임피던스가 따로 더하므로 Mmd(공기 제외)를 쓴다.
 */
export interface Driver {
  readonly name: string
  /** 보이스코일 DC 저항 [Ω] */
  readonly Re: number
  /** 보이스코일 직렬 인덕턴스 [H] */
  readonly Le: number
  /** LR-2 모델 병렬 인덕턴스 [H] (0 = 미사용) */
  readonly L2: number
  /** LR-2 모델 병렬 저항 [Ω] */
  readonly R2: number
  /** 힘 계수 [T·m] */
  readonly Bl: number
  /** 진동계 질량, 양면 공기 부하 포함 [kg] */
  readonly Mms: number
  /** 서스펜션 컴플라이언스 [m/N] */
  readonly Cms: number
  /** 서스펜션 기계 저항 [N·s/m] */
  readonly Rms: number
  /** 유효 진동판 면적 [m²] */
  readonly Sd: number
  /** 선형 최대 편심 (한쪽, peak) [m] */
  readonly Xmax: number
  /** 분할 진동(브레이크업) 동심 링 모델. 없으면 강체 피스톤 (materials.ts withBreakup 이 채움) */
  readonly breakup?: BreakupParams
}

/**
 * 분할 진동 동심 링 사다리 (공기 제외 질량 기준).
 *   링 0 = 코일 링 (코일·보빈 + 코일 쪽 진동판 몫): 질량 Mmd − Σm_i, 면적 Sd − ΣS_i
 *   링 i (i ≥ 1) = rings[i − 1]: 질량 m_i, 방사 면적 S_i, 링 i−1 과 스프링 Zk_i = k_i(1 + jη_i)/(jω) 로 연결
 * 저주파 (Zk → ∞) 에서 모든 링이 같이 움직여 강체 피스톤 (Mmd, Sd) 과 같다. 링 1개 = 예전 2질량 (m2, S2, k, η).
 */
export interface BreakupParams {
  /** 코일에서 먼 쪽으로 차례대로 (콘: 안쪽 → 서라운드, 돔: 테두리 → 꼭지) */
  readonly rings: readonly BreakupRing[]
  /** 서스펜션 (1/Cms, Rms) 중 마지막 링에 걸리는 몫 0~1 (콘의 서라운드). 없으면 0 = 모두 코일 링 */
  readonly outerSuspensionShare?: number
  /** 서라운드 자체 진동 마디 (없으면 서라운드는 위 강성 몫뿐 — 예전 결과 그대로) */
  readonly surround?: SurroundNode
}

/**
 * 서라운드 마디: 질량 m·방사 면적 S 가 굽힘 스프링 k(1 + jη)/(jω) 하나로 붙음 마디에 매달린 동흡진기 꼴.
 *   붙음 마디 = 콘이면 마지막 링 (콘 끝), 돔이면 링 0 (코일 테두리 — 돔 서라운드는 코일 쪽 끝에 붙음).
 * 저주파에서는 붙음 마디와 같이 움직여 m 은 Mmd 에, S 는 Sd 에 이미 들어 있다 (링 0 이 그만큼 덜 가짐).
 * 서라운드의 정적 강성 (Kms 몫) 은 여기 없고 outerSuspensionShare·코일 쪽 서스펜션에 그대로 있다.
 * 자체 공진 √(k/m)/2π 위로 마디가 붙음 마디와 반대 위상 → 체적속도 상쇄 = 서라운드 딥.
 */
export interface SurroundNode {
  readonly m: number
  readonly S: number
  readonly k: number
  readonly eta: number
  /** true = 링 0 (코일) 에 붙음 (돔), false = 마지막 링 (콘 끝) */
  readonly atCoil: boolean
}

export interface BreakupRing {
  /** 링 질량 [kg] */
  readonly m: number
  /** 링 방사 면적 [m²] */
  readonly S: number
  /** 안쪽 이웃 링과의 결합 강성 [N/m] */
  readonly k: number
  /** 결합 손실계수 (구조 감쇠) */
  readonly eta: number
}

/** 데이터시트식 T/S 파라미터 (SI 단위, Vas [m³]). */
export interface TSParams {
  readonly name?: string
  readonly Re: number
  readonly Le?: number
  readonly L2?: number
  readonly R2?: number
  readonly Fs: number
  readonly Qms: number
  readonly Qes: number
  readonly Vas: number
  readonly Sd: number
  readonly Xmax?: number
}

export function driverFromTS(p: TSParams, air: Air): Driver {
  const ws = 2 * Math.PI * p.Fs
  const Cms = p.Vas / (air.rho * air.c * air.c * p.Sd * p.Sd)
  const Mms = 1 / (ws * ws * Cms)
  const Rms = (ws * Mms) / p.Qms
  const Bl = Math.sqrt((ws * Mms * p.Re) / p.Qes)
  return {
    name: p.name ?? 'driver',
    Re: p.Re,
    Le: p.Le ?? 0,
    L2: p.L2 ?? 0,
    R2: p.R2 ?? 0,
    Bl,
    Mms,
    Cms,
    Rms,
    Sd: p.Sd,
    Xmax: p.Xmax ?? 0,
  }
}

export interface ThieleSmall {
  readonly Fs: number
  readonly Qms: number
  readonly Qes: number
  readonly Qts: number
  /** [m³] */
  readonly Vas: number
  /** 기준 효율 η₀ (무한 배플, 반공간) */
  readonly eta0: number
  /** 1 W(Re 기준) / 1 m 반공간 감도 [dB SPL] */
  readonly sensitivity1W: number
  /** 2.83 V / 1 m 반공간 감도 [dB SPL] */
  readonly sensitivity2V83: number
}

export function thieleSmall(d: Driver, air: Air): ThieleSmall {
  const ws = 1 / Math.sqrt(d.Mms * d.Cms)
  const Fs = ws / (2 * Math.PI)
  const Qms = (ws * d.Mms) / d.Rms
  const Qes = (ws * d.Mms * d.Re) / (d.Bl * d.Bl)
  const Qts = (Qms * Qes) / (Qms + Qes)
  const Vas = air.rho * air.c * air.c * d.Sd * d.Sd * d.Cms
  const eta0 = ((4 * Math.PI * Math.PI) / air.c ** 3) * (Fs ** 3 * Vas) / Qes
  // 반공간 1 m: p² = η·W·ρc / (2π r²)
  const splPerWatt = (w: number) => 10 * Math.log10((eta0 * w * air.rho * air.c) / (2 * Math.PI) / (P_REF * P_REF))
  return {
    Fs,
    Qms,
    Qes,
    Qts,
    Vas,
    eta0,
    sensitivity1W: splPerWatt(1),
    sensitivity2V83: splPerWatt((2.83 * 2.83) / d.Re),
  }
}

/** 진동판 유효 반경 [m] */
export function coneRadius(d: Driver): number {
  return Math.sqrt(d.Sd / Math.PI)
}

/** 공기 부하를 뺀 진동계 질량 Mmd = Mms − 2·(8ρa³/3) [kg] */
export function movingMassWithoutAir(d: Driver, air: Air): number {
  const mmd = d.Mms - 2 * pistonAirMassMechanical(coneRadius(d), air)
  if (!(mmd > 0)) throw new Error(`${d.name}: Mms(${d.Mms}) 가 공기 부하 질량보다 작음`)
  return mmd
}

/**
 * 서스펜션 손실만의 기계 저항 [N·s/m].
 * 실측 Qms 에는 방사 손실이 섞여 있으므로 Fs 에서의 양면 방사 저항을 뺀다
 * (회로에서는 방사 임피던스가 따로 더함 → 무한 배플에서 T/S 값이 그대로 재현됨).
 */
export function suspensionResistance(d: Driver, air: Air): number {
  const fs = 1 / (2 * Math.PI * Math.sqrt(d.Mms * d.Cms))
  const ka = ((2 * Math.PI * fs) / air.c) * coneRadius(d)
  const rrad = air.rho * air.c * d.Sd * pistonR1X1(ka).R1
  return Math.max(0, d.Rms - 2 * rrad)
}
