/**
 * 비선형 듣기 렌더러 (순수 — AudioWorklet 'listen-nonlinear' 가 그대로 쓰고, 테스트가 FIR 과 엮어 확인한다).
 *
 *   음원 x (디지털, 채널마다 스피커 한 짝) → 앰프 전압 v = x·k_v → 엔진 (채널마다 하나, 상태 유지) → 방사체 체적속도 u_j
 *   → (+ 포트 바람 소리) → 출력 묶음 g: s_g = Σ_{j∈g} u_j / k_v.  뒤에서 s_g ⊗ (K_g × 디지털 배율) 의 합이 듣는 소리.
 *   k_v 로 다시 나누는 까닭: 선형 경로 출력 = 디지털 배율 × (IR ⊗ x) 와 같은 크기 (청취 음량 = 내 볼륨) 로 되돌려,
 *   크게 틀수록 늘어나는 것은 찌그러짐·눌림뿐이게 (귀 보호). 입력에 곱하고 출력에서 나누는 것을 같은 샘플에서 한다.
 *   k_v 변경은 블록 안에서 선형으로 (지퍼 소리 없음).
 *
 * 포트 바람 소리 (chuffing): 포트 공기 속도 |v| = |U|/S 가 문턱 v₀ = PORT_NOISE_VELOCITY (17 m/s) 를 넘는 동안
 *   체적속도 잡음 n(t) = G·S·v₀·((|v|/v₀)³ − 1)·w(t) 를 그 포트 방사체 출력에 더한다 (w = 단위 RMS 띠 제한 잡음).
 *   |v|³: 관 끝 소용돌이 떨어짐은 쌍극자 소리 (Curle) 라 음향 파워 ∝ v⁶, 음압 ∝ v³ (Roozen 등 JASA 1998 "Vortex sound
 *   in bass-reflex ports" 의 측정 기울기와 같은 차수). "− 1" 로 문턱에서 0 부터 이어 붙여 딸깍이 없다.
 *   세기 G: 측정 근거가 약해 귀로 맞춘 값 — 문턱의 2 배 속도에서 잡음 RMS = 포트 체적속도 피크의 CHUFF_AT_2X (0.1 %).
 *   잡음 대역: 1차 저역 통과 둘 (CHUFF_CORNER_HZ) — 체적속도 → 음압이 jω 라 음압 스펙트럼은 모서리에서 봉우리, 양쪽
 *   6 dB/옥타브 (포트 잡음 측정 스펙트럼이 수백 Hz 에 넓게 몰리는 모양, Salvatti·Devantier·Button AES 2002).
 *   → 벤트 서브 (튜닝 ≈ 30 Hz) 100 W 사인, 포트 1.7 배 속도: 청취점 잡음 음압 ≈ 전체의 −20 dB (튜닝 근처), −30 dB (40 Hz)
 *   — 음압으로는 작아도 귀가 예민한 수백 Hz 라 또렷하게 들린다 (시험이 보고).
 *   매 샘플 |v| 로 크기가 바뀌어 한 주기에 두 번 (앞뒤 최대 속도) 터지는 실제 "푹푹" 모양이 된다. 끌 수 있다.
 * 조용한 구간: 입력이 QUIET_SECONDS 넘게 0 이면 엔진을 멈추고 (신호 상태 0, 코일은 열 회로대로 식힘) 0 을 낸다.
 * 코일 사망·수리·보호: 엔진 (sim/nonlinear/engine) 이 한다. 여기는 두 채널에 같이 걸고 (repair·setProtection) 계기로 알린다.
 * 품질: 엔진 블록 뉴턴 예산 (engine blockBudget) 을 넘긴 샘플 수·수렴 실패를 계기로 알린다.
 */
import { NonlinearEngine, type EngineBuffers, type EngineState } from '../../sim/nonlinear/engine'
import type { NlMotionSource, NonlinearSet } from './nlCompute'

/** 포트 바람 소리 문턱 [m/s] (ui/design PORT_NOISE_VELOCITY 와 같음 — 워크릿은 다른 모듈을 덜 끌어오게 값으로) */
export const CHUFF_THRESHOLD = 17
/** 문턱 2 배 속도에서 잡음 RMS / 포트 체적속도 피크 */
export const CHUFF_AT_2X = 0.001
/** 잡음 계수 G: 2v₀ 에서 G·S·v₀·(2³ − 1) = CHUFF_AT_2X·(2v₀·S) → G = 2·CHUFF_AT_2X/7 */
export const CHUFF_GAIN = (2 * CHUFF_AT_2X) / 7
/** 잡음 저역 통과 (1차 둘) 모서리 [Hz] — 음압 스펙트럼 봉우리 */
export const CHUFF_CORNER_HZ = 500
/** 포트 변위 적분 누설 모서리 [Hz] (직류 표류 막기 — 움직임 표시는 4 Hz 위가 중요) */
export const PORT_LEAK_HZ = 1
/** 이만큼 입력이 0 이면 엔진 쉼 [s] */
export const QUIET_SECONDS = 1

/** 렌더러 설정 (NonlinearSet 의 일부 — 구조적 복제로 워크릿에 보냄) */
export type RendererConfig = Pick<NonlinearSet, 'blueprint' | 'taps' | 'ports' | 'prs' | 'motion' | 'drivers'> & {
  readonly groups: readonly { readonly radiators: readonly number[] }[]
  /** 처음 온도 [K] (설계를 바꿔 엔진을 새로 만들 때 이어 받기) — 드라이버 순서 */
  readonly initialTemps?: { readonly coil: readonly number[]; readonly magnet: readonly number[] }
  /** 처음부터 죽어 있는 코일 (이어 받기): 채널별 드라이버 순서 사망 순간 상승 [K] (0 = 살아 있음) */
  readonly initialDead?: { readonly left: readonly number[]; readonly right: readonly number[] }
  /** 유닛 보호 켬 (기본 꺼짐) */
  readonly protection?: boolean
}

/** 계기 한 묶음 (모은 구간의 최댓값 등) */
export interface NlMeterFrame {
  /** 드라이버별 |x| 최대 [m] (두 채널 중 큰 값) */
  readonly excursion: Float32Array
  /** PR 별 |x| 최대 [m] */
  readonly prExcursion: Float32Array
  /** 포트별 |v| 최대 [m/s] */
  readonly portVelocity: Float32Array
  /** 포트별 바람 소리가 난 샘플 비율 (0–1) */
  readonly chuff: Float32Array
  /** 드라이버별 코일·자석 온도 상승 [K] (두 채널 중 큰 값, 마지막) */
  readonly coil: Float32Array
  readonly magnet: Float32Array
  /**
   * 코일 사망 [K]: [드라이버·2 + 채널 (0 왼쪽, 1 오른쪽)] = 죽은 순간의 코일 상승, 0 = 살아 있음 (마지막 상태).
   * 모노 음원이면 왼쪽 엔진이 두 스피커를 대신하므로 오른쪽 = 왼쪽.
   */
  readonly dead: Float32Array
  /** 보호 (켰을 때): 드라이버별 구간 중 가장 작은 걸린 게인 · 자기 열 요구 · 자기 변위 요구 (0–1, 꺼짐 = 1) */
  readonly protect: Float32Array
  readonly protectThermal: Float32Array
  readonly protectExcursion: Float32Array
  /** 샘플당 뉴턴 평균, 예산을 넘긴 샘플 비율, 수렴 실패 샘플 수 */
  readonly iterations: number
  readonly degraded: number
  readonly failures: number
  /** 모은 샘플 수, 엔진이 쉰 샘플 수 */
  readonly samples: number
  readonly idle: number
}

/** 렌더러 상태 사본 (NonlinearRenderer.saveState) */
export interface RendererState {
  readonly engines: readonly [EngineState, EngineState]
  /** [왼쪽 포트 x, 왼쪽 포트 v, 오른쪽 포트 x, 오른쪽 포트 v] */
  readonly port: readonly Float64Array[]
  readonly noise: Uint32Array
  readonly lp: Float64Array
  /** [k_v 지금, k_v 목표, 조용한 샘플, 스테레오, 바람 소리] */
  readonly scalars: readonly number[]
}

/** xorshift32 → [−1, 1) */
function noise(state: Uint32Array, i: number): number {
  let x = state[i]
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  state[i] = x
  return (x >>> 0) / 2147483648 - 1
}

interface Channel {
  readonly engine: NonlinearEngine
  readonly buf: EngineBuffers
  /** 포트 변위 적분 상태 (움직임 요소별) */
  readonly portX: Float64Array
  readonly portV: Float64Array
}

export class NonlinearRenderer {
  readonly fs: number
  readonly block: number
  readonly cfg: RendererConfig
  /** 포트 바람 소리 켬 */
  chuff = true
  private readonly ch: [Channel, Channel]
  private kvNow = 0
  private kvTarget = 0
  private quiet = 0
  private readonly quietLimit: number
  private stereoLast = true
  private readonly nState: Uint32Array
  private readonly nLp: Float64Array
  private readonly lpB: number
  private readonly lpNorm: number
  private readonly leak: number
  private readonly scratch: Float64Array
  /** 앰프 전압 블록 */
  private readonly vin: Float32Array
  // 계기 누적
  private readonly mExc: Float32Array
  private readonly mPr: Float32Array
  private readonly mPort: Float32Array
  private readonly mChuff: Float32Array
  private readonly mProt: Float32Array
  private readonly mProtTh: Float32Array
  private readonly mProtX: Float32Array
  private mSamples = 0
  private mIdle = 0
  private mIt0 = 0
  private mDeg0 = 0
  private mFail0 = 0
  /** 움직임: 요소별 [최소, 최대, 마지막] (마지막 블록) */
  readonly motion: Float32Array

  constructor(cfg: RendererConfig, block = 128) {
    this.cfg = cfg
    this.block = block
    this.fs = cfg.blueprint.sys.fs
    const mk = (side: 'left' | 'right'): Channel => {
      const engine = NonlinearEngine.fromBlueprint(cfg.blueprint)
      const t = cfg.initialTemps
      if (t) cfg.drivers.forEach((_, d) => engine.setTemperature(d, t.coil[d] ?? 0, t.magnet[d] ?? 0))
      const dead = cfg.initialDead?.[side]
      if (dead) cfg.drivers.forEach((_, d) => (dead[d] ?? 0) > 0 && engine.kill(d, dead[d]))
      if (cfg.protection) engine.setProtection(true)
      const nm = cfg.motion.sources.length
      return { engine, buf: engine.createBuffers(block, 32, cfg.taps), portX: new Float64Array(nm), portV: new Float64Array(nm) }
    }
    this.ch = [mk('left'), mk('right')]
    this.quietLimit = Math.round(QUIET_SECONDS * this.fs)
    const np = cfg.ports.length
    this.nState = Uint32Array.from({ length: np }, (_, i) => 0x9e3779b9 ^ ((i + 1) * 0x85ebca6b))
    this.nLp = new Float64Array(2 * np)
    this.lpB = 1 - Math.exp((-2 * Math.PI * CHUFF_CORNER_HZ) / this.fs)
    // 두 단 저역 통과의 백색 잡음 전력 이득 = Σh² (임펄스 응답 합), 균일 잡음 RMS 1/√3 → 단위 RMS 로
    const b = this.lpB
    let y1 = 1
    let y2 = 0
    let e = 0
    for (let k = 0; k < 1 << 16; k++) {
      const x = k === 0 ? 1 : 0
      y1 = k === 0 ? b : y1 + b * (x - y1)
      y2 += b * (y1 - y2)
      e += y2 * y2
    }
    this.lpNorm = 1 / (Math.sqrt(e) / Math.sqrt(3))
    this.leak = Math.exp((-2 * Math.PI * PORT_LEAK_HZ) / this.fs)
    this.scratch = new Float64Array(cfg.blueprint.outputs.length)
    this.vin = new Float32Array(block)
    this.mExc = new Float32Array(cfg.drivers.length)
    this.mPr = new Float32Array(cfg.prs.length)
    this.mPort = new Float32Array(np)
    this.mChuff = new Float32Array(np)
    const nd = cfg.drivers.length
    this.mProt = new Float32Array(nd).fill(1)
    this.mProtTh = new Float32Array(nd).fill(1)
    this.mProtX = new Float32Array(nd).fill(1)
    this.motion = new Float32Array(cfg.motion.sources.length * 3)
  }

  /** 죽은 코일을 모두 새 유닛으로 (두 채널, 온도·보호 상태 0) */
  repair(): void {
    for (const c of this.ch) this.cfg.drivers.forEach((_, d) => c.engine.isDead(d) && c.engine.repair(d))
  }

  /** 유닛 보호 켬·끔 (두 채널) */
  setProtection(on: boolean): void {
    for (const c of this.ch) c.engine.setProtection(on)
  }

  get protection(): boolean {
    return this.ch[0].engine.protection
  }

  /** 상태 사본 (엔진 둘·잡음·포트 적분·k_v·쉼) — 계기 누적은 넣지 않는다 (미리 계산 재생의 되감기) */
  saveState(): RendererState {
    return {
      engines: [this.ch[0].engine.saveState(), this.ch[1].engine.saveState()],
      port: this.ch.flatMap((c) => [c.portX.slice(), c.portV.slice()]),
      noise: this.nState.slice(),
      lp: this.nLp.slice(),
      scalars: [this.kvNow, this.kvTarget, this.quiet, this.stereoLast ? 1 : 0, this.chuff ? 1 : 0],
    }
  }

  loadState(s: RendererState): void {
    this.ch.forEach((c, i) => {
      c.engine.loadState(s.engines[i])
      c.portX.set(s.port[2 * i])
      c.portV.set(s.port[2 * i + 1])
    })
    this.nState.set(s.noise)
    this.nLp.set(s.lp)
    const [kvNow, kvTarget, quiet, stereoLast, chuff] = s.scalars
    this.kvNow = kvNow
    this.kvTarget = kvTarget
    this.quiet = quiet
    this.stereoLast = stereoLast === 1
    this.chuff = chuff === 1
  }

  /** 신호 상태만 0 (엔진 둘·포트 적분, 온도는 그대로) — 미리 계산 재생에서 새 위치부터 다시 시작할 때 */
  resetSignal(): void {
    for (const c of this.ch) {
      c.engine.resetSignal()
      c.portX.fill(0)
      c.portV.fill(0)
    }
    this.nLp.fill(0)
    this.quiet = 0
  }

  /** 앰프 배율 k_v [V/FS] (다음 블록에서 선형으로 따라감) */
  setKv(kv: number): void {
    this.kvTarget = Number.isFinite(kv) && kv > 0 ? kv : 0
  }

  get engines(): readonly NonlinearEngine[] {
    return [this.ch[0].engine, this.ch[1].engine]
  }

  /**
   * 한 블록. inR = null 이면 모노 (왼쪽 엔진만 돌리고 두 채널에 같은 값).
   * outL/outR[g] = 묶음 g 신호 [m³/s ÷ k_v] (길이 ≥ n).
   */
  process(inL: Float32Array, inR: Float32Array | null, outL: Float32Array[], outR: Float32Array[], n = inL.length): void {
    if (n > this.block) {
      // 블록보다 길면 나눠서 (워크릿은 128 이라 안 옴 — 시험·오프라인용)
      for (let o = 0; o < n; o += this.block) {
        const m = Math.min(this.block, n - o)
        const sub = (a: Float32Array[]) => a.map((x) => x.subarray(o, o + m))
        this.processBlock(inL.subarray(o, o + m), inR ? inR.subarray(o, o + m) : null, sub(outL), sub(outR), m)
      }
    } else this.processBlock(inL, inR, outL, outR, n)
  }

  private processBlock(inL: Float32Array, inR: Float32Array | null, outL: Float32Array[], outR: Float32Array[], n: number): void {
    const k0 = this.kvNow
    const k1 = this.kvTarget
    this.kvNow = k1
    let silent = !(k1 > 0 || k0 > 0)
    if (!silent) {
      silent = true
      for (let i = 0; i < n && silent; i++) if (inL[i] !== 0 || (inR !== null && inR[i] !== 0)) silent = false
    }
    this.quiet = silent ? this.quiet + n : 0
    this.mSamples += n
    if (this.quiet > this.quietLimit) {
      // 쉼: 신호 상태는 이미 다 사라짐 → 0 으로 맞추고 코일만 식힘
      if (this.quiet - n <= this.quietLimit) for (const c of this.ch) c.engine.resetSignal()
      for (const c of this.ch) c.engine.cool(n)
      for (const o of [...outL, ...outR]) o.fill(0, 0, n)
      this.motion.fill(0)
      this.mIdle += n
      return
    }
    const stereo = inR !== null
    if (stereo && !this.stereoLast) {
      // 모노 → 스테레오: 오른쪽 엔진은 쉬던 상태 → 신호 0, 온도·사망은 왼쪽 것을 이어 받음 (모노 동안 두 스피커 = 왼쪽 엔진)
      const L = this.ch[0].engine
      const R = this.ch[1].engine
      R.resetSignal()
      this.cfg.drivers.forEach((_, d) => {
        if (R.isDead(d) && !L.isDead(d)) R.repair(d)
        R.setTemperature(d, L.coilTemperature(d), L.magnetTemperature(d))
        if (L.isDead(d) && !R.isDead(d)) R.kill(d, L.deathRise(d))
      })
    }
    this.stereoLast = stereo
    this.runChannel(this.ch[0], inL, outL, n, k0, k1)
    if (stereo) this.runChannel(this.ch[1], inR, outR, n, k0, k1)
    else for (let g = 0; g < outL.length; g++) outR[g].set(outL[g].subarray(0, n))
    this.updateMotion(stereo, n)
  }

  private runChannel(c: Channel, x: Float32Array, out: Float32Array[], n: number, k0: number, k1: number): void {
    const v = this.vin
    const dk = (k1 - k0) / n
    for (let i = 0; i < n; i++) v[i] = x[i] * (k0 + dk * (i + 1))
    c.engine.process(v, c.buf, n)
    const cfg = this.cfg
    const buf = c.buf
    const ports = cfg.ports
    if (c.engine.protection)
      for (let d = 0; d < this.mProt.length; d++) {
        const g = c.engine.appliedGain(d)
        const [gt, gx] = c.engine.protectionDemand(d)
        if (g < this.mProt[d]) this.mProt[d] = g
        if (gt < this.mProtTh[d]) this.mProtTh[d] = gt
        if (gx < this.mProtX[d]) this.mProtX[d] = gx
      }
    // 계기: 변위·속도 최대
    for (let d = 0; d < this.mExc.length; d++) {
      const e = buf.excursion[d]
      let m = this.mExc[d]
      for (let i = 0; i < n; i++) {
        const a = e[i] < 0 ? -e[i] : e[i]
        if (a > m) m = a
      }
      this.mExc[d] = m
    }
    const taps = buf.taps
    for (let p = 0; p < cfg.prs.length; p++) {
      const e = taps![cfg.prs[p].tap]
      let m = this.mPr[p]
      for (let i = 0; i < n; i++) {
        const a = e[i] < 0 ? -e[i] : e[i]
        if (a > m) m = a
      }
      this.mPr[p] = m
    }
    for (let p = 0; p < ports.length; p++) {
      const e = taps![ports[p].tap]
      const inv = 1 / ports[p].area
      let m = this.mPort[p]
      for (let i = 0; i < n; i++) {
        const a = (e[i] < 0 ? -e[i] : e[i]) * inv
        if (a > m) m = a
      }
      this.mPort[p] = m
    }
    // 포트 바람 소리 (방사체 출력 — 도플러 기본 지연이 걸린 같은 시각의 체적속도로 세기)
    const s = this.scratch
    const groups = cfg.groups
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < s.length; j++) s[j] = buf.outputs[j][i]
      if (this.chuff)
        for (let p = 0; p < ports.length; p++) {
          const o = ports[p].output
          if (o < 0) continue
          const S = ports[p].area
          const vel = Math.abs(s[o]) / S
          const lp = this.nLp
          lp[2 * p] += this.lpB * (noise(this.nState, p) - lp[2 * p])
          lp[2 * p + 1] += this.lpB * (lp[2 * p] - lp[2 * p + 1])
          const w = lp[2 * p + 1]
          if (vel > CHUFF_THRESHOLD) {
            const r = vel / CHUFF_THRESHOLD
            s[o] += CHUFF_GAIN * S * CHUFF_THRESHOLD * (r * r * r - 1) * w * this.lpNorm
            this.mChuff[p] += 1
          }
        }
      const kv = k0 + dk * (i + 1)
      const inv = kv > 0 ? 1 / kv : 0
      for (let g = 0; g < groups.length; g++) {
        const rs = groups[g].radiators
        let sum = 0
        for (let r = 0; r < rs.length; r++) sum += s[rs[r]]
        out[g][i] = sum * inv
      }
    }
  }

  /** 움직임 요소별 블록 [최소, 최대, 마지막] (두 채널 평균 — 선형 움직임 필터의 모노 입력과 같음) */
  private updateMotion(stereo: boolean, n: number): void {
    const src = this.cfg.motion.sources
    const L = this.ch[0]
    const R = this.ch[1]
    const m = this.motion
    for (let e = 0; e < src.length; e++) {
      m[3 * e] = Infinity
      m[3 * e + 1] = -Infinity
    }
    for (let i = 0; i < n; i++)
      for (let e = 0; e < src.length; e++) {
        const v = stereo ? 0.5 * (this.elementValue(L, src[e], e, i) + this.elementValue(R, src[e], e, i)) : this.elementValue(L, src[e], e, i)
        if (v < m[3 * e]) m[3 * e] = v
        if (v > m[3 * e + 1]) m[3 * e + 1] = v
        m[3 * e + 2] = v
      }
    if (!stereo) for (let e = 0; e < src.length; e++) R.portX[e] = L.portX[e]
  }

  /** 요소 e 의 샘플 i 값 [m] (포트는 체적속도를 누설 적분: x = ∫U/S dt) */
  private elementValue(c: Channel, s: NlMotionSource, e: number, i: number): number {
    if (s.kind === 'driver') return s.sign * c.buf.excursion[s.index][i]
    const t = c.buf.taps![s.tap][i]
    if (s.kind === 'pr') return s.sign * t
    const v = (s.sign * t) / s.area
    // 사다리꼴 적분 + 누설
    const x = this.leak * c.portX[e] + (0.5 / this.fs) * (v + c.portV[e])
    c.portX[e] = x
    c.portV[e] = v
    return x
  }

  /** 지금까지 모은 계기 값을 돌려주고 비운다 */
  takeMeters(): NlMeterFrame {
    const engs = this.engines
    const nd = this.cfg.drivers.length
    const coil = new Float32Array(nd)
    const magnet = new Float32Array(nd)
    const dead = new Float32Array(2 * nd)
    for (let d = 0; d < nd; d++) {
      coil[d] = Math.max(engs[0].coilTemperature(d), this.stereoLast ? engs[1].coilTemperature(d) : 0)
      magnet[d] = Math.max(engs[0].magnetTemperature(d), this.stereoLast ? engs[1].magnetTemperature(d) : 0)
      dead[2 * d] = engs[0].deathRise(d)
      dead[2 * d + 1] = this.stereoLast ? engs[1].deathRise(d) : engs[0].deathRise(d)
    }
    const it = engs[0].stats.iterations + engs[1].stats.iterations
    const deg = engs[0].stats.degraded + engs[1].stats.degraded
    const fail = engs[0].stats.failures + engs[1].stats.failures
    const ran = Math.max(1, (this.mSamples - this.mIdle) * (this.stereoLast ? 2 : 1))
    const frame: NlMeterFrame = {
      excursion: this.mExc.slice(),
      prExcursion: this.mPr.slice(),
      portVelocity: this.mPort.slice(),
      chuff: this.mChuff.map((v) => v / Math.max(1, (this.mSamples - this.mIdle) * (this.stereoLast ? 2 : 1))),
      coil,
      magnet,
      dead,
      protect: this.mProt.slice(),
      protectThermal: this.mProtTh.slice(),
      protectExcursion: this.mProtX.slice(),
      iterations: this.mSamples > this.mIdle ? (it - this.mIt0) / ran : 0,
      degraded: this.mSamples > this.mIdle ? (deg - this.mDeg0) / ran : 0,
      failures: fail - this.mFail0,
      samples: this.mSamples,
      idle: this.mIdle,
    }
    this.mExc.fill(0)
    this.mPr.fill(0)
    this.mPort.fill(0)
    this.mChuff.fill(0)
    this.mProt.fill(1)
    this.mProtTh.fill(1)
    this.mProtX.fill(1)
    this.mSamples = 0
    this.mIdle = 0
    this.mIt0 = it
    this.mDeg0 = deg
    this.mFail0 = fail
    return frame
  }
}
