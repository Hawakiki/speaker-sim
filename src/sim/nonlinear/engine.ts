/**
 * 비선형 시간 영역 엔진 (블록 처리, 상태 유지, process 중 할당 없음 — AudioWorklet 에서 그대로 쓰도록).
 *
 * 선형 부분 = netlist.discretize 의 이산 상태 공간 (사다리꼴). 비선형은 직렬 전압원 q 로 넣고 매 샘플 뉴턴으로 푼다:
 *   y = y₀ + Pq·q  (y₀ = Ph·h + Pu·u: 지난 상태·이번 입력만의 프로브),  q = f(y)  →  r(q) = q − f(y₀ + Pq·q) = 0
 *   야코비안 J = I − (∂f/∂y)·Pq (q 차원 = 드라이버당 2 + 포트·PR 당 1 — 작음), 되돌림 (반 걸음) 으로 수렴을 지킨다.
 *
 * 드라이버 (전기 직렬 q_e, 기계 직렬 q_m. 선형 회로에는 작은 신호 값 Re₀·Le₀·Bl₀·Kms₀ 가 들어 있다):
 *   q_e = ΔRe(T)·i + Bl₀(b(x) − 1)·u + [ψ(x,i) − ψ₋₁]/T,   ψ = Le₀(l(x) − 1)·i   (Le 변화: 자속 미분, 후진 오일러)
 *   q_m = −Bl₀(b(x) − 1)·i + Kms₀(k(x) − 1)·x + F_w(x) − ½·i²·dLe/dx
 *   → 역기전력 Bl(x)·u, 구동력 Bl(x)·i (에너지 보존 쌍), 스프링 Kms(x)·x + 벽, 릴럭턴스 힘 ½i²·dLe/dx.
 * 포트 난류 (직렬 압력 강하, 국부 손실 계수 k):  q = ρ·k·|U|·U/(2·S²)  (= ½ρk·v², v = U/S)
 * PR 스프링:  q = [Kms₀(k(x) − 1)·x + F_w(x)] / Sd  (음향 도메인)
 * 열 (드라이버마다): P = i²·Re(T) → thermal.ts 정확 이산화, ΔRe = Re₀·α_Cu·ΔT_코일 (다음 샘플부터)
 * 도플러 (출력마다 선택): 방사체가 드라이버 변위 x 만큼 움직임 → 지연 D = D₀ − x·κ (κ = 청취 방향 성분·fs/c [샘플/m]),
 *   4점 라그랑주 분수 지연. 정지 상태 (x = 0) 에서 D = D₀ (정수) 라 보간이 정확히 항등 → 선형 응답은 z^{−D₀} 뿐.
 * 워크릿용: blueprint()/fromBlueprint (이산화한 계 + 곡선 값을 구조적 복제로), 블록 뉴턴 예산 (blockBudget),
 *   프로브 탭 (createBuffers taps), 조용한 구간 식기 (cool).
 * 코일 사망 (failure.ts): 열 갱신 뒤 코일 상승이 사망 온도 − 주위에 닿으면 그 드라이버는 다음 샘플부터 개방 회로.
 *   재이산화 없이 전기 직렬 전압원 q_e 의 식을 "코일 전류 = 0" 제약으로 바꾼다 (잔차 r_e = Re₀·i) — q_e 는 끊긴 코일 양 끝에
 *   걸리는 전압이 되고, 회로의 나머지 (패시브 크로스오버·다른 유닛) 는 그 가지가 열린 회로를 그대로 푼다 (정확한 개방).
 *   진동판은 기계 회로에 그대로 남아 상자 압력에 끌려 다닌다 (실제 죽은 유닛처럼). 수리 (repair) = 새 유닛: 상태·온도 0.
 * 유닛 보호 (setProtection, 기본 꺼짐): 실제 액티브 스피커의 보호 DSP 처럼 모델 상태 (코일 온도·진동판 변위) 를 보고
 *   그 유닛을 먹이는 입력 (앰프 채널) 의 게인을 줄인다 — 아래 PROTECT_* 주석.
 */
import { Complex } from '../complex'
import { solveComplexInPlace } from '../linalg'
import {
  ALPHA_CU,
  Curve,
  nonlinearityData,
  nonlinearityFrom,
  wallForce,
  type CurveParams,
  type DriverNonlinearity,
  type DriverNonlinearityData,
} from './curves'
import { AMBIENT_C } from './failure'
import { SosChain, type Biquad } from './iir'
import { discretize, type DiscreteSystem, type TdNetwork, type TdProbe } from './netlist'
import { thermalStep, type ThermalStep } from './thermal'

/**
 * 유닛 보호 (보호 DSP 의 흔한 두 갈래 — 코일 온도 모델 리미터 + 변위 리미터. Klippel "Active protection of loudspeakers"
 * 응용 노트, 액티브 스피커·스피커 관리 앰프 (드라이버 프리셋으로 패시브 상자를 지키는 프로 앰프) 의 공개 설명 수준).
 *   열: 코일 상승 T 가 시작점 T₀ (정격 온도, 사망이 정격보다 낮게 적혔으면 사망의 80 %) 을 넘으면
 *       g_th = (T_lim − T)/(T_lim − T₀) (0–1), T_lim = T₀ + PROTECT_THERMAL_SPAN·(T_fail − T₀).
 *       코일 전력 ∝ g² 이라 T_lim 에서 전력이 0 → 코일은 T_lim 을 넘지 못한다 (dT_v/dt = −(T_v − T_m)/(R_v C_v) ≤ 0).
 *       코일 온도는 열 시정수 (≥ 1 s) 로 느리게 변해 샘플마다 바로 계산해도 게인이 매끈하다.
 *   변위: |x| 가 PROTECT_X·xmech 를 넘는 샘플마다 g_x ← g_x·(1 − a·(1 − X_lim/|x|)) (공격 PROTECT_ATTACK_S),
 *       아래면 1 쪽으로 풀림 (PROTECT_RELEASE_S). 되먹임 리미터라 처음 한두 봉우리는 조금 넘을 수 있다 (앞보기 없음).
 *   거는 곳: 드라이버마다 요구 g = min(g_th, g_x) → 그 드라이버를 먹이는 입력 k 마다 min. 액티브 (웨이마다 앰프 채널) 면
 *     그 웨이만, 패시브 (입력 하나) 면 상자 전체가 같이 줄어든다 (앰프 쪽 보호 — 패시브 크로스오버 안에는 DSP 가 없음).
 *   보호 모델 = 엔진 상태 그대로 (모델 오차 없는 이상적 보호). 실제 제품은 모델 오차만큼 여유를 더 둔다.
 */
export const PROTECT_THERMAL_SPAN = 0.75
export const PROTECT_X = 0.8
export const PROTECT_ATTACK_S = 0.002
export const PROTECT_RELEASE_S = 1

export type SampleArray = Float32Array | Float64Array

/** 드라이버 하나의 비선형 연결 (q·프로브 번호는 TdNetwork·probes 기준) */
export interface EngineDriver {
  readonly id: string
  /** 전기·기계 비선형 전압원 번호 */
  readonly qe: number
  readonly qm: number
  /** 코일 전류 [A], 진동판 속도 [m/s], 변위 [m] 프로브 번호 */
  readonly pI: number
  readonly pU: number
  readonly pX: number
  /** 작은 신호 값 (선형 회로에 들어 있는 값) */
  readonly Re: number
  readonly Bl: number
  /** 1/Cms [N/m] */
  readonly Kms: number
  readonly Le: number
  readonly nl: DriverNonlinearity
  /**
   * 묶은 같은 드라이버 수 N (기본 1): 회로 값은 N 개 나란히 한 "큰" 드라이버 (Re/N, Le/N, Kms·N), 곡선·열 회로는
   * 한 개 값 → 코일 하나의 열 입력 = i²·(Re + ΔRe)/N (i = 묶음 전체 전류), 변위·온도는 한 개 값
   */
  readonly count?: number
}

export interface EnginePort {
  readonly id: string
  readonly q: number
  /** 체적속도 프로브 [m³/s] */
  readonly pU: number
  /** ρ·k/(2S²) [kg/m⁷] */
  readonly coefficient: number
}

export interface EngineSpring {
  readonly id: string
  readonly q: number
  /** 변위 프로브 [m] */
  readonly pX: number
  /** 작은 신호 강성 [N/m] */
  readonly k0: number
  /** 힘 → 압력 면적 [m²] */
  readonly area: number
  readonly xmax: number
  readonly xmech: number
  readonly kms: Curve
}

export interface EngineOutput {
  readonly id: string
  readonly probe: number
  /** 도플러: 이 드라이버 변위로 지연이 바뀜. samplesPerMetre = (앞 방향·청취 방향)·fs/c */
  readonly motion?: { readonly driver: number; readonly samplesPerMetre: number }
}

export interface EngineSpec {
  /** 회로 (이산화 전). 미리 이산화한 DiscreteSystem 을 생성자에 주면 없어도 됨 (워크릿) */
  readonly net?: TdNetwork
  readonly probes: readonly TdProbe[]
  /** 회로 입력 전압원마다 (net.source 순서): 입력 신호 → 구간 사슬 → 게인 */
  readonly inputs: readonly { readonly sections: readonly Biquad[]; readonly gain: number }[]
  readonly drivers: readonly EngineDriver[]
  readonly ports: readonly EnginePort[]
  readonly springs: readonly EngineSpring[]
  readonly outputs: readonly EngineOutput[]
  /** 드라이버마다 그 코일을 먹이는 입력 번호 (보호가 줄일 곳). 없으면 처음 보호를 켤 때 선형 응답으로 정함 (computeFeed) */
  readonly feed?: readonly (readonly number[])[]
}

export interface EngineOptions {
  readonly fs: number
  /** 코일 가열 (기본 true). false 면 온도는 setTemperature 값 그대로 */
  readonly thermal?: boolean
  /** 도플러 지연 (기본 true) */
  readonly doppler?: boolean
  /** 샘플당 뉴턴 최대 횟수 (기본 40 — 보통 2–3 회, 벽·코일 과열 같은 극단에서만 많아짐) */
  readonly maxIterations?: number
  /**
   * process 한 번 (블록) 의 뉴턴 예산 = 이 값 × 샘플 수 (기본 0 = 제한 없음). 다 쓰면 블록의 나머지 샘플은
   * degradedIterations 회까지만 (실시간 워크릿이 끊기지 않게 — 품질 저하는 stats.degraded 로 셈).
   */
  readonly blockBudget?: number
  /** 예산을 넘긴 뒤 샘플당 뉴턴 최대 횟수 (기본 3) */
  readonly degradedIterations?: number
  /**
   * 빠른 뉴턴 (기본 true): 지난 두 샘플로 외삽한 초기값 + 지난 LU 를 다시 쓰는 코드 반복 (수축이 나쁘면 새 야코비안).
   * 수렴 판정은 같다 (보정이 성분 크기의 1e-10 아래). false = 예전 방식 (매 반복 새 야코비안, 지난 q 에서 시작) — 비교용.
   */
  readonly fastNewton?: boolean
}

/** process 결과 버퍼 (길이 ≥ 블록) */
export interface EngineBuffers {
  /** 출력별 (보통 방사체 체적속도 [m³/s]) */
  readonly outputs: SampleArray[]
  /** 드라이버별 진동판 변위 [m] */
  readonly excursion: SampleArray[]
  /** 드라이버별 코일 온도 상승 [K] */
  readonly coilTemp: SampleArray[]
  /** 고른 프로브의 값 (도플러 지연 없음 — excursion 과 같은 시각). tapProbes 와 같은 순서 */
  readonly taps?: SampleArray[]
  readonly tapProbes?: Int32Array
}

/** 엔진 직렬화 (워크릿으로 보냄 — 구조적 복제 가능, 이산화는 보낸 쪽에서 끝냄) */
export interface EngineBlueprint {
  readonly sys: DiscreteSystem
  readonly inputs: EngineSpec['inputs']
  readonly drivers: readonly (Omit<EngineDriver, 'nl'> & { readonly nl: DriverNonlinearityData })[]
  readonly ports: readonly EnginePort[]
  readonly springs: readonly (Omit<EngineSpring, 'kms'> & { readonly kms: CurveParams })[]
  readonly outputs: readonly EngineOutput[]
  readonly options: EngineOptions
  readonly feed?: readonly (readonly number[])[]
}

/** 엔진 상태 사본 (saveState/loadState — 구조적 복제 가능). 통계는 넣지 않는다 */
export interface EngineState {
  /** 배열 상태: h, q, 외삽 q₋₁·q₋₂, ψ₋₁, 코일·자석 온도, ΔRe, LU, 사망, 보호 (변위 게인·입력 게인) */
  readonly arrays: readonly Float64Array[]
  readonly piv: Int32Array
  readonly chains: readonly Float64Array[]
  readonly delay: readonly Float64Array[]
  /** [외삽 이력 수, LU 유효, θ, 지름길 수, 지연선 위치, 보호 켬] */
  readonly scalars: readonly number[]
}

/** 복소 스펙트럼 */
export interface Spectrum {
  readonly re: Float64Array
  readonly im: Float64Array
}

/** 입력 → 드라이버 연결로 보는 코일 전류 몫 (computeFeed) */
const FEED_SHARE = 0.1
/** 뉴턴 상대 허용오차 */
const NEWTON_TOL = 1e-10
/** 코드 반복 최대 횟수 · 수축 한계 (넘으면 새 야코비안) */
const CHORD_MAX = 4
const CHORD_THETA = 0.5
/** 첫 걸음 지름길: 오차 배율 η₀ 하한 · θ 를 다시 재는 간격 [샘플] */
const CHORD_ETA_MIN = 1e-3
const CHORD_VERIFY = 16
/** 지난 샘플 수축이 이보다 크면 이번 샘플 첫 걸음에 야코비안을 새로 (코드 걸음 수 ↔ 분해 비용) */
const CHORD_REFRESH = 0.05

export class NonlinearEngine {
  readonly fs: number
  readonly sys: DiscreteSystem
  readonly spec: EngineSpec
  /** 도플러 기본 지연 [샘플] (모든 출력 공통, 정지 상태 지연) */
  readonly latency: number
  /** 누적 통계: 처리한 샘플, 뉴턴 반복 (잔차 계산) 합, 수렴 실패 샘플, 블록 예산을 넘겨 반복을 줄인 샘플, 야코비안 분해 수 */
  readonly stats = { samples: 0, iterations: 0, failures: 0, degraded: 0, jacobians: 0 }

  private readonly opts: EngineOptions
  private readonly thermalOn: boolean
  private readonly maxIt: number
  private readonly blockBudget: number
  private readonly degradedIt: number
  /** 이번 샘플의 뉴턴 최대 횟수 (예산 안 = maxIt) */
  private itCap: number
  private readonly chains: SosChain[]
  private readonly gains: Float64Array
  private readonly h: Float64Array
  private readonly hNew: Float64Array
  private readonly u: Float64Array
  private readonly q: Float64Array
  private readonly qPrev: Float64Array
  private readonly dq: Float64Array
  private readonly qScale: Float64Array
  /** 잔차 항 크기 (수렴 판정의 반올림 기준 — 서로 상쇄하는 큰 항이 있으면 상대 오차가 그만큼 커짐) */
  private readonly termScale: Float64Array
  private readonly normWeight: Float64Array
  /** 마지막으로 분해한 야코비안의 LU (부분 피벗) — 단순 보정·코드 반복이 다시 씀 */
  private readonly lu: Float64Array
  private readonly piv: Int32Array
  private luValid = false
  /** 빠른 뉴턴: 지난 두 샘플의 q (외삽), 받아들인 샘플 수 (리셋 뒤) */
  private readonly fast: boolean
  private readonly q1: Float64Array
  private readonly q2: Float64Array
  private history = 0
  private readonly dqBar: Float64Array
  private lambda = 1
  private normDq = 0
  private readonly y0: Float64Array
  private readonly y: Float64Array
  private readonly ctrl: Int32Array
  private readonly r: Float64Array
  private readonly J: Float64Array
  /** 드라이버 상태: ψ₋₁, 코일·자석 온도, ΔRe */
  private readonly psiPrev: Float64Array
  private readonly tVc: Float64Array
  private readonly tMag: Float64Array
  private readonly dRe: Float64Array
  private readonly thermalSteps: ThermalStep[]
  private readonly wall = new Float64Array(2)
  /** 도플러 지연선 */
  private readonly delayLen: number
  private readonly delayMask: number
  private readonly delayBuf: Float64Array[]
  private delayPos = 0
  private readonly motionDriver: Int32Array
  private readonly motionK: Float64Array
  /** 사망 문턱 상승 [K] (사망 온도 − 주위), 사망 = 0 (살아 있음) 또는 죽은 순간의 코일 상승 [K] */
  private readonly failRise: Float64Array
  private readonly dead: Float64Array
  /** 보호: 켬, 드라이버별 열 시작·한계 상승 [K], 변위 문턱 [m], 변위 게인 상태, 열 게인 (마지막), 입력별 게인 */
  private protectOn = false
  private readonly protT0: Float64Array
  private readonly protTlim: Float64Array
  private readonly protX: Float64Array
  private readonly gX: Float64Array
  private readonly gTh: Float64Array
  private readonly protGain: Float64Array
  private readonly protAttack: number
  private readonly protRelease: number
  /** 드라이버 d 가 입력 k 에서 먹으면 feedMask[d·nu + k] = 1 */
  private feedMask: Uint8Array | null = null

  /** sys: 미리 이산화한 계 (fromBlueprint) — 없으면 spec.net 을 이산화 */
  constructor(spec: EngineSpec, opts: EngineOptions, sys?: DiscreteSystem) {
    this.spec = spec
    this.fs = opts.fs
    this.opts = opts
    if (sys && sys.fs !== opts.fs) throw new Error(`이산화 fs ${sys.fs} ≠ ${opts.fs}`)
    if (!sys && !spec.net) throw new Error('회로 (net) 나 이산화한 계 (sys) 가 필요합니다')
    this.sys = sys ?? discretize(spec.net!, opts.fs, spec.probes)
    const { ns, nu, nq, np } = this.sys
    if (spec.inputs.length !== nu) throw new Error(`입력 필터 ${spec.inputs.length}개 ≠ 회로 입력 ${nu}개`)
    this.thermalOn = opts.thermal ?? true
    this.maxIt = opts.maxIterations ?? 40
    this.blockBudget = opts.blockBudget ?? 0
    this.degradedIt = Math.max(1, opts.degradedIterations ?? 3)
    this.itCap = this.maxIt
    this.chains = spec.inputs.map((x) => new SosChain(x.sections))
    this.gains = Float64Array.from(spec.inputs.map((x) => x.gain))
    this.h = new Float64Array(ns)
    this.hNew = new Float64Array(ns)
    this.u = new Float64Array(nu)
    this.q = new Float64Array(nq)
    this.qPrev = new Float64Array(nq)
    this.dq = new Float64Array(nq)
    this.r = new Float64Array(nq)
    this.J = new Float64Array(nq * nq)
    this.y0 = new Float64Array(np)
    this.y = new Float64Array(np)
    const ctrl = new Set<number>()
    this.qScale = new Float64Array(nq).fill(1e-9)
    this.termScale = new Float64Array(nq)
    this.normWeight = new Float64Array(nq)
    this.lu = new Float64Array(nq * nq)
    this.piv = new Int32Array(nq)
    this.fast = opts.fastNewton ?? true
    this.q1 = new Float64Array(nq)
    this.q2 = new Float64Array(nq)
    this.dqBar = new Float64Array(nq)
    for (const d of spec.drivers) {
      ctrl.add(d.pI).add(d.pU).add(d.pX)
      this.qScale[d.qe] = 1e-3 * d.Re
      this.qScale[d.qm] = 1e-3 * d.Bl
    }
    for (const p of spec.ports) {
      ctrl.add(p.pU)
      this.qScale[p.q] = 1e-3
    }
    for (const s of spec.springs) {
      ctrl.add(s.pX)
      this.qScale[s.q] = (1e-3 * s.k0 * Math.max(s.xmax, 1e-4)) / s.area
    }
    this.ctrl = Int32Array.from(ctrl)
    const nd = spec.drivers.length
    this.psiPrev = new Float64Array(nd)
    this.tVc = new Float64Array(nd)
    this.tMag = new Float64Array(nd)
    this.dRe = new Float64Array(nd)
    this.thermalSteps = spec.drivers.map((d) => thermalStep(d.nl.thermal, 1 / opts.fs))
    // 사망 문턱 (사망 온도가 없는 옛 직렬화 값이면 사망 없음)
    this.failRise = Float64Array.from(spec.drivers, (d) => (d.nl.coilFailC > AMBIENT_C ? d.nl.coilFailC - AMBIENT_C : Infinity))
    this.dead = new Float64Array(nd)
    this.protT0 = Float64Array.from(spec.drivers, (d, i) => {
      const rated = Number.isFinite(d.nl.coilRatedC) ? d.nl.coilRatedC - AMBIENT_C : Infinity
      return Math.min(rated, 0.8 * this.failRise[i])
    })
    this.protTlim = Float64Array.from(spec.drivers, (_d, i) => this.protT0[i] + PROTECT_THERMAL_SPAN * (this.failRise[i] - this.protT0[i]))
    this.protX = Float64Array.from(spec.drivers, (d) => (Number.isFinite(d.nl.xmech) && d.nl.xmech > 0 ? PROTECT_X * d.nl.xmech : Infinity))
    this.gX = new Float64Array(nd).fill(1)
    this.gTh = new Float64Array(nd).fill(1)
    this.protGain = new Float64Array(nu).fill(1)
    this.protAttack = 1 - Math.exp(-1 / (PROTECT_ATTACK_S * opts.fs))
    this.protRelease = 1 - Math.exp(-1 / (PROTECT_RELEASE_S * opts.fs))
    if (spec.feed) this.setFeed(spec.feed)

    // 도플러: 기본 지연 = 최대 변위 (벽 넘침 여유 1.5·xmech) 에서의 지연 변화 + 보간 여유 2
    const doppler = opts.doppler ?? true
    const moving = doppler ? spec.outputs.filter((o) => o.motion && o.motion.samplesPerMetre !== 0) : []
    let maxShift = 0
    for (const o of moving) {
      const d = spec.drivers[o.motion!.driver]
      const xm = Number.isFinite(d.nl.xmech) ? d.nl.xmech : 0.05
      maxShift = Math.max(maxShift, Math.abs(o.motion!.samplesPerMetre) * 1.5 * xm)
    }
    this.latency = moving.length > 0 ? Math.ceil(maxShift) + 2 : 0
    let len = 4
    while (len < 2 * this.latency + 8) len *= 2
    this.delayLen = len
    this.delayMask = len - 1
    this.delayBuf = spec.outputs.map(() => new Float64Array(this.latency > 0 ? len : 0))
    this.motionDriver = Int32Array.from(spec.outputs.map((o) => (doppler && o.motion ? o.motion.driver : -1)))
    this.motionK = Float64Array.from(spec.outputs.map((o) => (doppler && o.motion ? o.motion.samplesPerMetre : 0)))
  }

  /** 모든 상태 0 (온도·사망·보호 포함 — 새 유닛들) */
  reset(): void {
    this.resetSignal()
    this.tVc.fill(0)
    this.tMag.fill(0)
    this.dRe.fill(0)
    this.dead.fill(0)
    this.gX.fill(1)
    this.gTh.fill(1)
    this.protGain.fill(1)
  }

  /** 드라이버가 죽었는지 */
  isDead(driver: number): boolean {
    return this.dead[driver] > 0
  }

  /** 죽은 순간의 코일 상승 [K] (살아 있으면 0) */
  deathRise(driver: number): number {
    return this.dead[driver]
  }

  /** 사망 문턱 코일 상승 [K] (사망 온도 − 주위, 없으면 Infinity) */
  failureRise(driver: number): number {
    return this.failRise[driver]
  }

  /**
   * 코일을 끊는다 (다음 샘플부터 개방 회로). rise = 기록할 사망 순간 상승 [K] (기본: 지금 코일 상승, 0 이하면 아주 작은 값).
   * 뉴턴 이력 (외삽·LU) 은 식이 바뀌어 버린다.
   */
  kill(driver: number, rise = this.tVc[driver]): void {
    this.dead[driver] = Math.max(rise, 1e-6)
    this.luValid = false
    this.history = 0
  }

  /** 수리 = 새 유닛으로 교체: 살리고 코일·자석 온도와 보호 상태를 0 으로 */
  repair(driver: number): void {
    this.dead[driver] = 0
    this.tVc[driver] = 0
    this.tMag[driver] = 0
    this.dRe[driver] = 0
    this.gX[driver] = 1
    this.gTh[driver] = 1
    this.luValid = false
    this.history = 0
  }

  /** 유닛 보호 켬·끔 (처음 켤 때 입력 → 드라이버 연결을 정함). 끄면 게인 1 로 */
  setProtection(on: boolean): void {
    if (on && !this.feedMask) this.computeFeed()
    this.protectOn = on
    if (!on) {
      this.gX.fill(1)
      this.gTh.fill(1)
      this.protGain.fill(1)
    }
  }

  get protection(): boolean {
    return this.protectOn
  }

  /** 드라이버 d 에 지금 걸린 보호 게인 (그 드라이버를 먹이는 입력 게인 중 가장 작은 값, 0–1) */
  appliedGain(driver: number): number {
    const m = this.feedMask
    if (!this.protectOn || !m) return 1
    const nu = this.sys.nu
    let g = 1
    for (let k = 0; k < nu; k++) if (m[driver * nu + k] && this.protGain[k] < g) g = this.protGain[k]
    return g
  }

  /** 드라이버 d 자신의 보호 요구 게인 [열, 변위] (0–1) */
  protectionDemand(driver: number): readonly [number, number] {
    return [this.gTh[driver], this.gX[driver]]
  }

  /** 입력 → 드라이버 연결 (드라이버마다 입력 번호 목록) */
  get feed(): readonly (readonly number[])[] | null {
    const m = this.feedMask
    if (!m) return null
    const nu = this.sys.nu
    return this.spec.drivers.map((_d, d) => Array.from({ length: nu }, (_x, k) => k).filter((k) => m[d * nu + k] === 1))
  }

  private setFeed(feed: readonly (readonly number[])[]): void {
    const nu = this.sys.nu
    const m = new Uint8Array(this.spec.drivers.length * nu)
    feed.forEach((ks, d) => {
      for (const k of ks) if (k >= 0 && k < nu) m[d * nu + k] = 1
    })
    this.feedMask = m
  }

  /**
   * 입력 → 드라이버 연결을 선형 응답으로 정한다: 입력 k 하나만 켰을 때 코일 전류 |I_d,k(f)| 의 최댓값 (20 Hz–20 kHz,
   * 1/3 옥타브) 이 그 드라이버의 가장 센 입력의 FEED_SHARE 이상이면 먹인다고 본다. 입력이 하나면 (패시브) 계산 없이 전부.
   */
  computeFeed(): readonly (readonly number[])[] {
    const nu = this.sys.nu
    const nd = this.spec.drivers.length
    if (nu === 1) {
      this.setFeed(this.spec.drivers.map(() => [0]))
      return this.feed!
    }
    const freqs = Float64Array.from({ length: 31 }, (_v, i) => 20 * 2 ** (i / 3))
    const saved = this.gains.slice()
    const peak: number[][] = Array.from({ length: nd }, () => new Array<number>(nu).fill(0))
    try {
      for (let k = 0; k < nu; k++) {
        for (let j = 0; j < nu; j++) this.gains[j] = j === k ? saved[j] : 0
        const pr = this.linearResponse(freqs, this.spec.drivers.map(() => 0)).probes
        this.spec.drivers.forEach((dr, d) => {
          const p = pr[dr.pI]
          for (let i = 0; i < freqs.length; i++) peak[d][k] = Math.max(peak[d][k], Math.hypot(p.re[i], p.im[i]))
        })
      }
    } finally {
      this.gains.set(saved)
    }
    this.setFeed(peak.map((row) => {
      const mx = Math.max(...row)
      return row.flatMap((v, k) => (mx > 0 && v >= FEED_SHARE * mx ? [k] : []))
    }))
    return this.feed!
  }

  /** 신호 상태만 0 (회로·필터·지연선), 온도는 그대로 — 조용한 구간을 건너뛸 때 */
  resetSignal(): void {
    this.h.fill(0)
    this.q.fill(0)
    this.q1.fill(0)
    this.q2.fill(0)
    this.history = 0
    this.luValid = false
    this.psiPrev.fill(0)
    for (const c of this.chains) c.reset()
    for (const b of this.delayBuf) b.fill(0)
    this.delayPos = 0
  }

  /**
   * 입력 없이 n 샘플 동안 식기 (열 회로만 P = 0 으로 정확히 진행, 신호 상태는 건드리지 않음).
   * 신호가 다 사라진 조용한 구간에서 process 대신 불러 계산을 아낀다 (P = i²·Re 이 0 이라 같은 결과).
   */
  cool(n: number): void {
    if (!this.thermalOn) return
    const drivers = this.spec.drivers
    for (let d = 0; d < drivers.length; d++) {
      const st = this.thermalSteps[d]
      let tv = this.tVc[d]
      let tm = this.tMag[d]
      for (let k = 0; k < n; k++) {
        const a = st.f11 * tv + st.f12 * tm
        tm = st.f21 * tv + st.f22 * tm
        tv = a
      }
      this.tVc[d] = tv
      this.tMag[d] = tm
      this.dRe[d] = drivers[d].Re * ALPHA_CU * tv
    }
  }

  private stateArrays(): Float64Array[] {
    return [this.h, this.q, this.q1, this.q2, this.psiPrev, this.tVc, this.tMag, this.dRe, this.lu, this.dead, this.gX, this.gTh, this.protGain]
  }

  /** 지금 상태의 사본 (신호·열·뉴턴 이력) — loadState 로 되돌리면 그 뒤 출력이 비트 단위로 같다 */
  saveState(): EngineState {
    return {
      arrays: this.stateArrays().map((a) => a.slice()),
      piv: this.piv.slice(),
      chains: this.chains.map((c) => c.saveState()),
      delay: this.delayBuf.map((b) => b.slice()),
      scalars: [this.history, this.luValid ? 1 : 0, this.theta, this.sinceVerify, this.delayPos, this.protectOn ? 1 : 0],
    }
  }

  loadState(s: EngineState): void {
    this.stateArrays().forEach((a, i) => a.set(s.arrays[i]))
    this.piv.set(s.piv)
    this.chains.forEach((c, i) => c.loadState(s.chains[i]))
    this.delayBuf.forEach((b, i) => b.set(s.delay[i]))
    const [history, luValid, theta, sinceVerify, delayPos, protect] = s.scalars
    this.history = history
    this.luValid = luValid === 1
    this.theta = theta
    this.sinceVerify = sinceVerify
    this.delayPos = delayPos
    if (protect === 1 && !this.feedMask) this.computeFeed()
    this.protectOn = protect === 1
  }

  /** 드라이버 자석 온도 상승 [K] */
  magnetTemperature(driver: number): number {
    return this.tMag[driver]
  }

  /** 직렬화 (fromBlueprint 로 같은 엔진을 다시 만든다 — 상태는 새로) */
  blueprint(): EngineBlueprint {
    const s = this.spec
    return {
      sys: this.sys,
      inputs: s.inputs,
      drivers: s.drivers.map((d) => ({ ...d, nl: nonlinearityData(d.nl) })),
      ports: s.ports,
      springs: s.springs.map((x) => ({ ...x, kms: x.kms.params })),
      outputs: s.outputs,
      options: this.opts,
      ...(this.feed ? { feed: this.feed } : {}),
    }
  }

  /** 직렬화 값 → 엔진 (곡선 객체는 새로 — 엔진끼리 상태를 나누지 않음). opts 는 blueprint 의 옵션을 덮어씀 */
  static fromBlueprint(bp: EngineBlueprint, opts: Partial<EngineOptions> = {}): NonlinearEngine {
    const spec: EngineSpec = {
      probes: [],
      inputs: bp.inputs,
      drivers: bp.drivers.map((d) => ({ ...d, nl: nonlinearityFrom(d.nl) })),
      ports: bp.ports,
      springs: bp.springs.map((x) => ({ ...x, kms: Curve.from(x.kms) })),
      outputs: bp.outputs,
      ...(bp.feed ? { feed: bp.feed } : {}),
    }
    return new NonlinearEngine(spec, { ...bp.options, ...opts, fs: bp.sys.fs }, bp.sys)
  }

  /** 드라이버 코일·자석 온도 상승 [K] 설정 (열 정상 상태 분석·시험용) */
  setTemperature(driver: number, coilRise: number, magnetRise = 0): void {
    this.tVc[driver] = coilRise
    this.tMag[driver] = magnetRise
    this.dRe[driver] = this.spec.drivers[driver].Re * ALPHA_CU * coilRise
  }

  /** 드라이버 코일 온도 상승 [K] */
  coilTemperature(driver: number): number {
    return this.tVc[driver]
  }

  /** 블록 크기 n 의 결과 버퍼 (Float32 = AudioWorklet, Float64 = 분석). taps: 값을 받을 프로브 번호 */
  createBuffers(n: number, precision: 32 | 64 = 32, taps: readonly number[] = []): EngineBuffers {
    const mk = () => (precision === 32 ? new Float32Array(n) : new Float64Array(n))
    for (const p of taps) if (!(p >= 0 && p < this.sys.np)) throw new Error(`프로브 번호 ${p} 가 범위 밖`)
    return {
      outputs: this.spec.outputs.map(mk),
      excursion: this.spec.drivers.map(mk),
      coilTemp: this.spec.drivers.map(mk),
      ...(taps.length > 0 ? { taps: taps.map(mk), tapProbes: Int32Array.from(taps) } : {}),
    }
  }

  /** 입력 전압 [V] 블록 → out (상태 유지, 할당 없음) */
  process(input: ArrayLike<number>, out: EngineBuffers, n = input.length): void {
    const { ns, nu, nq, np, A, B, Cq, Ph, Pu, Pq } = this.sys
    const { h, hNew, u, q, y0, y } = this
    const spec = this.spec
    const drivers = spec.drivers
    const nd = drivers.length
    const outs = spec.outputs
    const T = 1 / this.fs
    const budget = this.blockBudget > 0 ? this.blockBudget * n : Infinity
    const it0 = this.stats.iterations
    const taps = out.taps
    const tapP = out.tapProbes
    for (let t = 0; t < n; t++) {
      // 블록 예산: 다 쓰면 남은 샘플은 반복을 줄인다
      if (this.stats.iterations - it0 > budget) {
        this.itCap = this.degradedIt
        this.stats.degraded++
      } else this.itCap = this.maxIt
      const x = input[t]
      for (let k = 0; k < nu; k++) u[k] = this.gains[k] * this.chains[k].tick(x)
      if (this.protectOn) for (let k = 0; k < nu; k++) u[k] *= this.protGain[k]
      // y₀ = Ph·h + Pu·u (모든 프로브)
      for (let p = 0; p < np; p++) {
        let s = 0
        const oh = p * ns
        for (let j = 0; j < ns; j++) s += Ph[oh + j] * h[j]
        const ou = p * nu
        for (let k = 0; k < nu; k++) s += Pu[ou + k] * u[k]
        y0[p] = s
      }
      if (nq > 0) this.solveNonlinear(T)
      // 최종 프로브
      for (let p = 0; p < np; p++) {
        let s = y0[p]
        const oq = p * nq
        for (let k = 0; k < nq; k++) s += Pq[oq + k] * q[k]
        y[p] = s
      }
      // 출력 (도플러 지연)
      if (this.latency > 0) {
        const pos = this.delayPos
        for (let o = 0; o < outs.length; o++) {
          const buf = this.delayBuf[o]
          buf[pos] = y[outs[o].probe]
          const di = this.motionDriver[o]
          let D = this.latency
          if (di >= 0) {
            D -= this.motionK[o] * y[drivers[di].pX]
            if (D < 1) D = 1
            else if (D > this.delayLen - 3) D = this.delayLen - 3
          }
          const m = Math.floor(D)
          const mu = D - m
          const mask = this.delayMask
          const ym1 = buf[(pos - m + 1) & mask]
          const y0v = buf[(pos - m) & mask]
          const y1 = buf[(pos - m - 1) & mask]
          const y2 = buf[(pos - m - 2) & mask]
          const v =
            (-mu * (mu - 1) * (mu - 2) * ym1) / 6 +
            ((mu + 1) * (mu - 1) * (mu - 2) * y0v) / 2 -
            ((mu + 1) * mu * (mu - 2) * y1) / 2 +
            ((mu + 1) * mu * (mu - 1) * y2) / 6
          out.outputs[o][t] = v
        }
        this.delayPos = (pos + 1) & this.delayMask
      } else {
        for (let o = 0; o < outs.length; o++) out.outputs[o][t] = y[outs[o].probe]
      }
      // 드라이버 상태: ψ, 열
      for (let d = 0; d < nd; d++) {
        const dr = drivers[d]
        const i = y[dr.pI]
        const xd = y[dr.pX]
        if (dr.Le > 0 && dr.nl.le.varies) {
          dr.nl.le.at(dr.nl.xmax > 0 ? xd / dr.nl.xmax : 0)
          this.psiPrev[d] = dr.Le * (dr.nl.le.v - 1) * i
        } else if (dr.Le > 0) this.psiPrev[d] = dr.Le * (dr.nl.le.rest - 1) * i
        if (this.thermalOn) {
          const P = (i * i * (dr.Re + this.dRe[d])) / (dr.count ?? 1)
          const st = this.thermalSteps[d]
          const tv = this.tVc[d]
          const tm = this.tMag[d]
          this.tVc[d] = st.f11 * tv + st.f12 * tm + st.g1 * P
          this.tMag[d] = st.f21 * tv + st.f22 * tm + st.g2 * P
          this.dRe[d] = dr.Re * ALPHA_CU * this.tVc[d]
          // 사망 문턱 (다음 샘플부터 개방 회로)
          if (this.tVc[d] >= this.failRise[d] && this.dead[d] === 0) this.kill(d)
        }
        out.excursion[d][t] = xd
        out.coilTemp[d][t] = this.tVc[d]
      }
      if (this.protectOn) this.updateProtection(y)
      if (taps && tapP) for (let k = 0; k < taps.length; k++) taps[k][t] = y[tapP[k]]
      // 상태 갱신 h' = A·h + B·u + Cq·q
      for (let s = 0; s < ns; s++) {
        let v = 0
        const oa = s * ns
        for (let j = 0; j < ns; j++) v += A[oa + j] * h[j]
        const ob = s * nu
        for (let k = 0; k < nu; k++) v += B[ob + k] * u[k]
        const oc = s * nq
        for (let k = 0; k < nq; k++) v += Cq[oc + k] * q[k]
        hNew[s] = v
      }
      h.set(hNew)
      this.stats.samples++
    }
  }

  /** 보호 게인 갱신 (이번 샘플 상태 → 다음 샘플 입력 게인, 머리 주석 PROTECT_*) */
  private updateProtection(y: Float64Array): void {
    const drivers = this.spec.drivers
    const nd = drivers.length
    const nu = this.sys.nu
    const g = this.protGain
    g.fill(1)
    const m = this.feedMask
    for (let d = 0; d < nd; d++) {
      if (this.dead[d] > 0) continue
      // 열
      const T = this.tVc[d]
      const T0 = this.protT0[d]
      let gt = 1
      if (T > T0) {
        gt = (this.protTlim[d] - T) / (this.protTlim[d] - T0)
        if (!(gt > 0)) gt = 0
        else if (gt > 1) gt = 1
      }
      this.gTh[d] = gt
      // 변위
      const X = this.protX[d]
      let gx = this.gX[d]
      if (X < Infinity) {
        const ax = Math.abs(y[drivers[d].pX])
        if (ax > X) gx *= 1 - this.protAttack * (1 - X / ax)
        else gx += (1 - gx) * this.protRelease
        this.gX[d] = gx
      }
      const gd = gt < gx ? gt : gx
      if (m) for (let k = 0; k < nu; k++) if (m[d * nu + k] && gd < g[k]) g[k] = gd
    }
  }

  /**
   * 잔차 r = q − f(y) 와 (jac 이면) 야코비안 J = I − (∂f/∂y)·Pq 를 채운다.
   * y 의 제어 프로브는 y₀ + Pq·q 로 다시 계산한다.
   */
  private residual(T: number, jac = true): void {
    const { nq, Pq } = this.sys
    const { q, y0, y, ctrl, r, J } = this
    for (let c = 0; c < ctrl.length; c++) {
      const p = ctrl[c]
      let s = y0[p]
      const oq = p * nq
      for (let k = 0; k < nq; k++) s += Pq[oq + k] * q[k]
      y[p] = s
    }
    if (jac) {
      J.fill(0)
      for (let k = 0; k < nq; k++) J[k * nq + k] = 1
    }
    const sub = this.subJ
    const drivers = this.spec.drivers
    for (let d = 0; d < drivers.length; d++) {
      const dr = drivers[d]
      const nl = dr.nl
      const i = y[dr.pI]
      const v = y[dr.pU]
      const x = y[dr.pX]
      const X = nl.xmax > 0 ? nl.xmax : 1
      const uN = nl.xmax > 0 ? x / X : 0
      nl.bl.at(uN)
      nl.kms.at(uN)
      const b = nl.bl.v
      const b1 = nl.bl.d1 / X
      const k = nl.kms.v
      const k1 = nl.kms.d1 / X
      let l = 1
      let l1 = 0
      let l2 = 0
      if (dr.Le > 0) {
        nl.le.at(uN)
        l = nl.le.v
        l1 = nl.le.d1 / X
        l2 = nl.le.d2 / (X * X)
      }
      const w = this.wall
      if (Number.isFinite(nl.xmech)) wallForce(x, nl.xmech, dr.Kms, w)
      else {
        w[0] = 0
        w[1] = 0
      }
      const Bl0 = dr.Bl
      const Le0 = dr.Le
      const dRe = this.dRe[d]
      const fm = -Bl0 * (b - 1) * i + dr.Kms * (k - 1) * x + w[0] - 0.5 * i * i * Le0 * l1
      const open = this.dead[d] > 0
      if (open) {
        // 끊긴 코일: q_e 는 전류를 0 으로 만드는 전압 (잔차 Re₀·i — 전압 단위로 맞춤)
        r[dr.qe] = dr.Re * i
        this.termScale[dr.qe] = 0
      } else {
        const psi = Le0 * (l - 1) * i
        const fe = dRe * i + Bl0 * (b - 1) * v + (psi - this.psiPrev[d]) / T
        r[dr.qe] = q[dr.qe] - fe
        // 항 크기 (반올림 기준): ψ/T 와 ψ₋₁/T 는 크고 서로 거의 상쇄된다
        this.termScale[dr.qe] = Math.abs(dRe * i) + Math.abs(Bl0 * (b - 1) * v) + (Math.abs(psi) + Math.abs(this.psiPrev[d])) / T
      }
      r[dr.qm] = q[dr.qm] - fm
      this.termScale[dr.qm] = Math.abs(Bl0 * (b - 1) * i) + Math.abs(dr.Kms * (k - 1) * x) + Math.abs(w[0]) + Math.abs(0.5 * i * i * Le0 * l1)
      if (!jac) continue
      if (open) {
        // ∂r_e/∂q = Re₀·Pq[i,:] (항등 몫 없음)
        this.J[dr.qe * this.sys.nq + dr.qe] = 0
        sub(dr.qe, dr.pI, -dr.Re)
      } else {
        sub(dr.qe, dr.pI, dRe + (Le0 * (l - 1)) / T)
        sub(dr.qe, dr.pU, Bl0 * (b - 1))
        sub(dr.qe, dr.pX, Bl0 * b1 * v + (Le0 * l1 * i) / T)
      }
      sub(dr.qm, dr.pI, -Bl0 * (b - 1) - i * Le0 * l1)
      sub(dr.qm, dr.pX, -Bl0 * b1 * i + dr.Kms * (k - 1 + k1 * x) + w[1] - 0.5 * i * i * Le0 * l2)
    }
    const ports = this.spec.ports
    for (let pi = 0; pi < ports.length; pi++) {
      const p = ports[pi]
      const U = y[p.pU]
      r[p.q] = q[p.q] - p.coefficient * Math.abs(U) * U
      this.termScale[p.q] = p.coefficient * U * U
      if (jac) sub(p.q, p.pU, 2 * p.coefficient * Math.abs(U))
    }
    const springs = this.spec.springs
    for (let si = 0; si < springs.length; si++) {
      const s = springs[si]
      const x = y[s.pX]
      const X = s.xmax > 0 ? s.xmax : 1
      s.kms.at(s.xmax > 0 ? x / X : 0)
      const w = this.wall
      if (Number.isFinite(s.xmech)) wallForce(x, s.xmech, s.k0, w)
      else {
        w[0] = 0
        w[1] = 0
      }
      r[s.q] = q[s.q] - (s.k0 * (s.kms.v - 1) * x + w[0]) / s.area
      this.termScale[s.q] = (Math.abs(s.k0 * (s.kms.v - 1) * x) + Math.abs(w[0])) / s.area
      if (jac) sub(s.q, s.pX, (s.k0 * (s.kms.v - 1 + (s.kms.d1 / X) * x) + w[1]) / s.area)
    }
  }

  /** J[row,:] −= g·Pq[p,:] (화살표 함수 필드 — 샘플마다 새 클로저를 만들지 않음) */
  private readonly subJ = (row: number, p: number, g: number): void => {
    if (g === 0) return
    const { nq, Pq } = this.sys
    const J = this.J
    const oq = p * nq
    const oj = row * nq
    for (let k = 0; k < nq; k++) J[oj + k] -= g * Pq[oq + k]
  }

  /** 가중 노름² (가중치 = 기준점 성분 크기의 역수) */
  private wnorm(v: Float64Array): number {
    let s = 0
    for (let k = 0; k < v.length; k++) s += (v[k] * this.normWeight[k]) ** 2
    return s
  }

  /** 지금 r·J 로 새 뉴턴 걸음: J 를 LU 로 분해해 두고 (lu), Δq = −J⁻¹r, 기준점 qPrev ← q, q += Δq. 반환: 이미 수렴 */
  private newtonStep(): boolean {
    const { nq } = this.sys
    const { q, qPrev, dq, r, lu, piv } = this
    lu.set(this.J)
    this.stats.jacobians++
    if (!luFactor(nq, lu, piv)) {
      this.luValid = false
      dq.fill(0)
      return false
    }
    this.luValid = true
    for (let k = 0; k < nq; k++) dq[k] = -r[k]
    luSolve(nq, lu, piv, dq)
    let conv = true
    for (let k = 0; k < nq; k++) {
      const s = Math.abs(q[k]) + this.qScale[k] + this.termScale[k]
      this.normWeight[k] = 1 / s
      if (!(Math.abs(dq[k]) <= NEWTON_TOL * s)) conv = false
      qPrev[k] = q[k]
      q[k] += dq[k]
    }
    this.normDq = this.wnorm(dq)
    this.lambda = 1
    return conv
  }

  /**
   * 코드 (chord) 반복: 지난 LU 그대로 Δq = −J₀⁻¹·r(q), q += Δq (선형 수렴, 수축 θ = ‖Δq_m‖/‖Δq_{m−1}‖).
   * 수렴 판정 (허용오차는 뉴턴과 같은 1e-10·크기_k): 고친 점의 남은 오차 추정 η·|Δq_k| ≤ 1e-10·크기_k,
   *   η = θ/(1 − θ) (수축 사상의 오차 한계 — Hairer·Wanner 의 간이 뉴턴 판정). 뉴턴 판정 |Δq| ≤ 허용오차 는
   *   "고치기 전 점" 의 오차라 한 걸음 더 쓴다 — 여기선 고친 점의 오차로 같은 허용오차를 지킨다.
   * 첫 걸음 (θ 를 아직 못 잼) 은 지난 측정 θ 로 η₀ = max(2θ, CHORD_ETA_MIN): 거의 선형인 구간 (θ ≈ 0) 이면
   *   한 걸음 = 선형 한 단계로 끝난다. 이 지름길은 CHORD_VERIFY 샘플마다 한 번 막아 θ 를 다시 잰다.
   * θ 가 CHORD_THETA 를 넘거나 CHORD_MAX 번 안에 못 끝나면 false (→ 새 야코비안 뉴턴).
   */
  private chord(T: number, prevNorm = 0): boolean {
    const { nq } = this.sys
    const { q, dq, r, lu, piv } = this
    // prevNorm > 0: 이번 샘플에서 방금 새 야코비안 뉴턴 걸음을 했다 (그 걸음 크기로 첫 θ 를 잰다)
    let prev = prevNorm
    this.chordIt = 0
    const cap = Math.min(CHORD_MAX, this.itCap)
    const shortcut = this.sinceVerify < CHORD_VERIFY
    for (let m = prevNorm > 0 ? 1 : 0; m < cap; m++) {
      this.residual(T, false)
      this.chordIt++
      for (let k = 0; k < nq; k++) dq[k] = -r[k]
      luSolve(nq, lu, piv, dq)
      let nrm = 0
      for (let k = 0; k < nq; k++) {
        const a = dq[k] / (Math.abs(q[k]) + this.qScale[k] + this.termScale[k])
        nrm += a * a
      }
      if (!Number.isFinite(nrm)) return false
      let eta: number
      if (m > 0) {
        const th = prev > 0 ? Math.sqrt(nrm / prev) : 0
        this.theta = th
        this.sinceVerify = 0
        if (th > CHORD_THETA) return false
        eta = th / (1 - th)
      } else eta = shortcut ? Math.max(2 * this.theta, CHORD_ETA_MIN) : Infinity
      let conv = true
      for (let k = 0; k < nq; k++) {
        q[k] += dq[k]
        if (!(eta * Math.abs(dq[k]) <= NEWTON_TOL * (Math.abs(q[k]) + this.qScale[k] + this.termScale[k]))) conv = false
      }
      if (conv) {
        if (m === 0) this.sinceVerify++
        return true
      }
      prev = nrm
    }
    return false
  }

  /** 코드 반복의 최근 수축 θ · 이번 샘플 코드 잔차 계산 수 · θ 를 잰 뒤 지름길로 끝낸 샘플 수 */
  private theta = 1
  private chordIt = 0
  private sinceVerify = 0

  /**
   * 한 샘플의 비선형 풀이. 빠른 뉴턴이면 초기값 = 지난 두 샘플 q 의 선형 외삽, 먼저 지난 LU 로 코드 반복,
   * 안 되면 아래 감쇠 뉴턴 (그 결과 LU 를 다음 샘플이 다시 씀).
   * 감쇠 뉴턴, 아핀 불변 단조성 시험 (Deuflhard): 시도점 q + λ·Δq 에서 같은 (옛) 야코비안으로 푼 단순 보정 Δq̄ 가
   * ‖Δq̄‖ ≤ (1 − λ/4)·‖Δq‖ 면 받아들이고, 아니면 λ 를 반으로. 노름은 q 공간 (성분마다 자기 크기로 나눔) 이라
   * 잔차의 단위 (V·N·Pa) 와 큰 항이 섞여도 잣대가 흔들리지 않는다. 수렴: 뉴턴 보정이 성분 크기의 1e-10 아래.
   */
  private solveNonlinear(T: number): void {
    const { nq } = this.sys
    const { q, qPrev, dq, r } = this
    const bar = this.dqBar
    let it = 0
    let ok = false
    let used = 0
    if (this.fast) {
      const { q1, q2 } = this
      if (this.history >= 2) for (let k = 0; k < nq; k++) q[k] = 2 * q1[k] - q2[k]
      let prevNorm = 0
      if (this.luValid && this.theta > CHORD_REFRESH) {
        // 지난 샘플에서 수축이 나빴다 → 이번 샘플 첫 걸음은 새 야코비안 (LU 를 새로 해 두고 나머지는 코드)
        this.residual(T)
        used = 1
        if (this.newtonStep()) ok = true
        else prevNorm = this.normDq
      }
      if (!ok && this.luValid) {
        ok = this.chord(T, prevNorm)
        used += this.chordIt
        // 코드가 벌어졌으면 지난 해에서 다시 (발산한 점에서 뉴턴을 시작하지 않게)
        if (!ok && !(this.theta <= 1)) q.set(q1)
      }
    }
    if (!ok) {
      this.residual(T)
      if (this.newtonStep()) ok = true
      for (it = 1; !ok && it < this.itCap; it++) {
        this.residual(T)
        // 옛 야코비안 (분해해 둔 LU) 으로 단순 보정
        for (let k = 0; k < nq; k++) bar[k] = -r[k]
        let nb = NaN
        if (this.luValid) {
          luSolve(nq, this.lu, this.piv, bar)
          nb = this.wnorm(bar)
        }
        if (Number.isFinite(nb) && (nb <= (1 - this.lambda / 4) ** 2 * this.normDq || this.lambda < 1 / 64)) {
          if (this.newtonStep()) {
            ok = true
            it++
          }
        } else {
          this.lambda *= 0.5
          for (let k = 0; k < nq; k++) q[k] = qPrev[k] + this.lambda * dq[k]
        }
      }
      // 새 야코비안으로 풀었으면 다음 샘플의 첫 코드 걸음은 수축을 다시 잰 뒤에만 받아들인다
      this.theta = 1
    }
    this.stats.iterations += it + used
    if (!ok) {
      this.stats.failures++
      for (let k = 0; k < nq; k++) if (!Number.isFinite(q[k])) q[k] = 0
      this.luValid = false
    }
    if (this.fast) {
      this.q2.set(this.q1)
      this.q1.set(q)
      this.history++
    }
  }

  /**
   * 정지 상태 (x = 0) 에서 선형화한 전달 함수 (입력 1 V 당): 모든 프로브와 출력 (출력은 도플러 기본 지연 z^{−D₀} 포함).
   * coilRise 를 주면 그 코일 온도 상승 [K] 의 ΔRe 로 (열 출력 눌림), 없으면 지금 엔진 온도. 죽은 코일은 개방 회로.
   * Le 변화의 후진 오일러 항은 (1 − z⁻¹)/T 로 정확히 선형화한다.
   */
  linearResponse(freqs: ArrayLike<number>, coilRise?: readonly number[]): { probes: Spectrum[]; outputs: Spectrum[] } {
    const { ns, nu, nq, np, A, B, Cq, Ph, Pu, Pq, fs } = this.sys
    const nf = freqs.length
    const probes: Spectrum[] = Array.from({ length: np }, () => ({ re: new Float64Array(nf), im: new Float64Array(nf) }))
    const outputs: Spectrum[] = this.spec.outputs.map(() => ({ re: new Float64Array(nf), im: new Float64Array(nf) }))
    const T = 1 / fs
    const n = ns + nq
    const aRe = new Float64Array(n * n)
    const aIm = new Float64Array(n * n)
    const bRe = new Float64Array(n)
    const bIm = new Float64Array(n)
    const uRe = new Float64Array(nu)
    const uIm = new Float64Array(nu)
    // 정지점 야코비안 g[row] = [(probe, re, im)] (Le 항만 주파수 의존)
    const dRe = this.spec.drivers.map((d, i) => (coilRise ? d.Re * ALPHA_CU * coilRise[i] : this.dRe[i]))
    for (let fi = 0; fi < nf; fi++) {
      const w = 2 * Math.PI * freqs[fi]
      const zr = Math.cos(w * T)
      const zi = Math.sin(w * T)
      // 1 − z⁻¹
      const omr = 1 - zr
      const omi = zi
      for (let k = 0; k < nu; k++) {
        const H = this.chains[k].response(w, fs)
        uRe[k] = H.re * this.gains[k]
        uIm[k] = H.im * this.gains[k]
      }
      aRe.fill(0)
      aIm.fill(0)
      bRe.fill(0)
      bIm.fill(0)
      // 상태 행: (zI − A)h − Cq·q = B·u
      for (let s = 0; s < ns; s++) {
        for (let j = 0; j < ns; j++) aRe[s * n + j] = -A[s * ns + j]
        aRe[s * n + s] += zr
        aIm[s * n + s] += zi
        for (let k = 0; k < nq; k++) aRe[s * n + ns + k] = -Cq[s * nq + k]
        for (let k = 0; k < nu; k++) {
          bRe[s] += B[s * nu + k] * uRe[k]
          bIm[s] += B[s * nu + k] * uIm[k]
        }
      }
      // 비선형 행: q − Σ g·(Ph·h + Pq·q) = Σ g·Pu·u
      for (let k = 0; k < nq; k++) aRe[(ns + k) * n + ns + k] = 1
      const stamp = (row: number, p: number, gr: number, gi: number) => {
        if (gr === 0 && gi === 0) return
        const R = (ns + row) * n
        for (let j = 0; j < ns; j++) {
          aRe[R + j] -= gr * Ph[p * ns + j]
          aIm[R + j] -= gi * Ph[p * ns + j]
        }
        for (let k = 0; k < nq; k++) {
          aRe[R + ns + k] -= gr * Pq[p * nq + k]
          aIm[R + ns + k] -= gi * Pq[p * nq + k]
        }
        for (let k = 0; k < nu; k++) {
          const c = Pu[p * nu + k]
          bRe[ns + row] += c * (gr * uRe[k] - gi * uIm[k])
          bIm[ns + row] += c * (gr * uIm[k] + gi * uRe[k])
        }
      }
      this.spec.drivers.forEach((dr, d) => {
        const b0 = restValue(dr.nl.bl)
        const k0 = restValue(dr.nl.kms)
        const l0 = dr.Le > 0 ? restValue(dr.nl.le) : 1
        const le = (dr.Le * (l0 - 1)) / T
        if (this.dead[d] > 0) {
          // 끊긴 코일: 행 = "코일 전류 0" (항등 몫을 지우고 y_i = 0)
          aRe[(ns + dr.qe) * n + ns + dr.qe] = 0
          stamp(dr.qe, dr.pI, -1, 0)
        } else {
          stamp(dr.qe, dr.pI, dRe[d] + le * omr, le * omi)
          stamp(dr.qe, dr.pU, dr.Bl * (b0 - 1), 0)
        }
        stamp(dr.qm, dr.pI, -dr.Bl * (b0 - 1), 0)
        stamp(dr.qm, dr.pX, dr.Kms * (k0 - 1), 0)
      })
      for (const s of this.spec.springs) stamp(s.q, s.pX, (s.k0 * (restValue(s.kms) - 1)) / s.area, 0)
      solveComplexInPlace(n, aRe, aIm, bRe, bIm)
      for (let p = 0; p < np; p++) {
        let re = 0
        let im = 0
        for (let j = 0; j < ns; j++) {
          re += Ph[p * ns + j] * bRe[j]
          im += Ph[p * ns + j] * bIm[j]
        }
        for (let k = 0; k < nq; k++) {
          re += Pq[p * nq + k] * bRe[ns + k]
          im += Pq[p * nq + k] * bIm[ns + k]
        }
        for (let k = 0; k < nu; k++) {
          re += Pu[p * nu + k] * uRe[k]
          im += Pu[p * nu + k] * uIm[k]
        }
        probes[p].re[fi] = re
        probes[p].im[fi] = im
      }
      const delay = Complex.polar(1, -w * T * this.latency)
      this.spec.outputs.forEach((o, oi) => {
        const re = probes[o.probe].re[fi]
        const im = probes[o.probe].im[fi]
        outputs[oi].re[fi] = re * delay.re - im * delay.im
        outputs[oi].im[fi] = re * delay.im + im * delay.re
      })
    }
    return { probes, outputs }
  }
}

/** 곡선의 u = 0 값 */
function restValue(c: Curve): number {
  c.at(0)
  return c.v
}

/** 작은 밀집 LU 분해 (부분 피벗, A 를 L·U 로 덮어씀 — L 은 단위 하삼각, piv[col] = 바꾼 행). 특이면 false */
function luFactor(n: number, A: Float64Array, piv: Int32Array): boolean {
  for (let col = 0; col < n; col++) {
    let p = col
    let best = Math.abs(A[col * n + col])
    for (let i = col + 1; i < n; i++) {
      const v = Math.abs(A[i * n + col])
      if (v > best) {
        best = v
        p = i
      }
    }
    if (!(best > 1e-300)) return false
    piv[col] = p
    if (p !== col)
      for (let k = 0; k < n; k++) {
        const t = A[p * n + k]
        A[p * n + k] = A[col * n + k]
        A[col * n + k] = t
      }
    const inv = 1 / A[col * n + col]
    for (let i = col + 1; i < n; i++) {
      const f = A[i * n + col] * inv
      A[i * n + col] = f
      if (f === 0) continue
      for (let k = col + 1; k < n; k++) A[i * n + k] -= f * A[col * n + k]
    }
  }
  return true
}

/** luFactor 결과로 A·x = b (b 덮어씀) */
function luSolve(n: number, LU: Float64Array, piv: Int32Array, b: Float64Array): void {
  for (let col = 0; col < n; col++) {
    const p = piv[col]
    if (p !== col) {
      const t = b[p]
      b[p] = b[col]
      b[col] = t
    }
    const v = b[col]
    if (v !== 0) for (let i = col + 1; i < n; i++) b[i] -= LU[i * n + col] * v
  }
  for (let col = n - 1; col >= 0; col--) {
    let v = b[col]
    for (let k = col + 1; k < n; k++) v -= LU[col * n + k] * b[k]
    b[col] = v / LU[col * n + col]
  }
}
