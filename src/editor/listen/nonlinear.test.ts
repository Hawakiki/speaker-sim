import { describe, expect, it } from 'vitest'
import { fftConvolve } from '../../audio/fft'
import { pinkNoise } from '../../audio/signals'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { measureTone } from '../../scene/klippel'
import { solveScene } from '../../scene/physics'
import { ALPHA_CU } from '../../sim/nonlinear/curves'
import { PORT_NOISE_VELOCITY } from '../../ui/design'
import { EDITOR_HELP } from '../help/editorHelpText'
import { motionSpectra } from '../motion/transfer'
import { MOTION_PR, MOTION_VENTED } from '../motion/testScenes'
import { ROOM_PRESETS } from '../room/presets'
import { applyRoomPreset } from '../room/roomOps'
import { computeIr, type IrSet } from './compute'
import { compressionAt, computeNonlinear, roomGroups, type NonlinearSet } from './nlCompute'
import { coilRows, engineMeterValues, nonlinearPathData, reduceFrames } from './nlMeters'
import { CHUFF_AT_2X, CHUFF_GAIN, CHUFF_THRESHOLD, NonlinearRenderer, type RendererConfig } from './nlRenderer'
import { DOME_600W_VOLTS, DOME_NO_XOVER, VENTED_SUB_2PORT, wattsVolts } from './nlScenes'
import { createSceneEngine } from '../../scene/timeDomain'

const FS = 48000

function sets(scene: typeof TWO_WAY_SEALED, space: 'freeSpaceDiffraction' | 'room' = 'freeSpaceDiffraction') {
  const r = computeIr({ kind: 'ir', id: 1, scene, space, fs: FS })
  if (!r.ok) throw new Error(r.problems.join('; '))
  const t0 = performance.now()
  const nl = computeNonlinear({ kind: 'nonlinear', id: 1, scene, space, fs: FS, preDelay: r.set.preDelay, n: r.set.n })
  if (!nl.ok) throw new Error(nl.error)
  return { ir: r.set, nl: nl.set, ms: performance.now() - t0 }
}

/** 렌더러 설정 (옵션: 열 끔) */
function config(nl: NonlinearSet, opts: { thermal?: boolean } = {}): RendererConfig {
  const c = nonlinearPathData(nl).config
  return opts.thermal === false ? { ...c, blueprint: { ...c.blueprint, options: { ...c.blueprint.options, thermal: false } } } : c
}

/**
 * 비선형 경로 순수 렌더: 렌더러 (모노) → 묶음 신호 ⊗ FIR (첫 귀) 의 합. 반환 y = 청취점 음압 / k_v [Pa per FS]
 * (선형 경로 IR ⊗ x 와 같은 단위 — 디지털 배율 전).
 */
function renderNl(nl: NonlinearSet, x: Float32Array, kv: number, opts: { thermal?: boolean; chuff?: boolean } = {}) {
  const ren = new NonlinearRenderer(config(nl, opts))
  ren.chuff = opts.chuff ?? true
  ren.setKv(kv)
  // 첫 블록에서 k_v 가 0 → kv 로 오르는 것을 피하려고 0 블록 하나 먼저
  const z = new Float32Array(128)
  ren.process(z, null, nl.groups.map(() => new Float32Array(128)), nl.groups.map(() => new Float32Array(128)))
  const outs = nl.groups.map(() => new Float32Array(x.length))
  const outR = nl.groups.map(() => new Float32Array(x.length))
  const t0 = performance.now()
  ren.process(x, null, outs, outR)
  const ms = performance.now() - t0
  const meters = ren.takeMeters()
  const y = new Float64Array(x.length)
  nl.groups.forEach((g, i) => {
    const h = g.ir instanceof Float32Array ? g.ir : g.ir[0]
    const c = fftConvolve(outs[i], h)
    for (let k = 0; k < x.length; k++) y[k] += c[k]
  })
  return { y, ren, ms, meters, outs }
}

/** 선형 경로: IR ⊗ x [Pa per FS] */
const renderLinear = (ir: IrSet, x: Float32Array) => fftConvolve(x, ir.ir).subarray(0, x.length)

/** from 이후 오차 에너지 / 신호 에너지 [dB] */
function errDb(a: ArrayLike<number>, b: ArrayLike<number>, from: number): number {
  let e = 0
  let s = 0
  for (let k = from; k < a.length; k++) {
    e += (a[k] - b[k]) ** 2
    s += b[k] ** 2
  }
  return 10 * Math.log10(e / s)
}

/** 정수 주기 구간 DFT: 칸 bin 의 피크 진폭 */
function binAmp(x: ArrayLike<number>, start: number, N: number, bin: number): number {
  let re = 0
  let im = 0
  for (let n = 0; n < N; n++) {
    const ph = (2 * Math.PI * bin * n) / N
    re += x[start + n] * Math.cos(ph)
    im -= x[start + n] * Math.sin(ph)
  }
  return (2 * Math.hypot(re, im)) / N
}

const sine = (f: number, amp: number, n: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / FS))

describe('작은 신호: 비선형 경로 = 선형 IR 경로', () => {
  // 허용오차 −45 dB (0.56 %): 차이의 원인은 FIR 원형 겹침 (끝 1/8 에너지 −60 dB 기준), IR 끝 자르기 (−70 dB),
  // 정칙화 (|U_red| < 최대의 1e-5 칸), Float32 저장 (−140 dB). 엔진의 이산 시간 선형 응답은 보정이 정확히 나눈다 (z 영역).
  it.each([
    ['2웨이 밀폐', TWO_WAY_SEALED],
    ['단일 벤트', MOTION_VENTED],
    ['단일 PR', MOTION_PR],
    ['숨은 우퍼 동축 (액티브)', HIDDEN_WOOFER_COAX],
  ] as const)('%s: 핑크 잡음 −40 dBFS·k_v 0.01 V/FS → 오차 < −45 dB', (name, scene) => {
    const { ir, nl, ms } = sets(scene)
    const x = pinkNoise(FS, FS, 2)
    const a = renderNl(nl, x, 0.01)
    const b = renderLinear(ir, x)
    const e = errDb(a.y, b, 8000)
    console.info(`[비선형 작은 신호] ${name}: 오차 ${e.toFixed(1)} dB, FIR ${nl.groups.length}개 (N ${nl.n}), 계산 ${ms.toFixed(0)} ms`)
    expect(e).toBeLessThan(-45)
    expect(a.meters.failures).toBe(0)
    // 1 s 렌더라 전체 실행 중 CPU 가 바쁘면 기본 5 s 를 넘김
  }, 30_000)

  it('k_v 로 다시 나눔: 작은 신호에서 k_v 를 10 배 해도 출력 (= 내 볼륨 기준 크기) 이 같음 (−60 dB 안)', () => {
    const { nl } = sets(TWO_WAY_SEALED)
    const x = pinkNoise(FS / 2, FS, 4)
    const a = renderNl(nl, x, 0.001, { thermal: false })
    const b = renderNl(nl, x, 0.01, { thermal: false })
    // 남는 차이 = 비선형 몫 (변위 ∝ k_v 라 10 배 → Bl(x)·Kms(x) 2차 항 100 배, 아직 아주 작음)
    expect(errDb(b.y, a.y, 4000)).toBeLessThan(-60)
  })

  it('스테레오 같은 두 채널 = 모노 (엔진 둘이 같은 결과), 모노 출력은 두 채널 같음', () => {
    const { nl } = sets(TWO_WAY_SEALED)
    const x = pinkNoise(4096, FS, 5, 0.3)
    const mk = () => nl.groups.map(() => new Float32Array(x.length))
    const r1 = new NonlinearRenderer(config(nl))
    r1.setKv(5)
    const [l1, rr1] = [mk(), mk()]
    r1.process(x, null, l1, rr1)
    const r2 = new NonlinearRenderer(config(nl))
    r2.setKv(5)
    const [l2, rr2] = [mk(), mk()]
    r2.process(x, x.slice(), l2, rr2)
    for (let g = 0; g < nl.groups.length; g++) {
      expect(rr1[g]).toEqual(l1[g])
      expect(l2[g]).toEqual(l1[g])
      expect(rr2[g]).toEqual(l1[g])
    }
  })
})

describe('큰 신호: THD 가 클리펠식 측정 (scene/klippel measureTone) 과 같은 크기', () => {
  // 같은 엔진·같은 보정 (K_j) 이라 기대값은 거의 같다. 차이: 표본률 (measureTone 은 fs = P·f, 50 Hz 면 24 kHz — 쌍선형 워핑이
  // 저역에서 몇 ‰), FIR 자르기, 열 (둘 다 끔). 허용: 고조파 합 비 (THD) 10 % 안, 2·3차 각각 1 dB 안 (0.1 % 넘는 것만).
  it.each([
    ['2웨이 밀폐 우퍼 50 Hz 10 W', TWO_WAY_SEALED, 50, 10],
    ['2웨이 밀폐 우퍼 50 Hz 100 W', TWO_WAY_SEALED, 50, 100],
    ['2웨이 밀폐 트위터까지 2 kHz 30 W', TWO_WAY_SEALED, 2000, 30],
    ['단일 벤트 40 Hz 50 W (포트 난류)', MOTION_VENTED, 40, 50],
  ] as const)('%s', (name, scene, f, watts) => {
    const { nl } = sets(scene)
    const amp = Math.SQRT2 * wattsVolts(watts)
    const n = FS
    const y = renderNl(nl, sine(f, 1, n), amp, { thermal: false, chuff: false }).y
    // 정수 주기 분석 구간 (끝 0.25 s)
    const per = FS / f
    const cycles = Math.floor((0.25 * FS) / per)
    const L = Math.round(cycles * per)
    const start = n - L
    const nh = Math.min(9, Math.floor(20000 / f))
    const h = Array.from({ length: nh }, (_, k) => amp * binAmp(y, start, L, (k + 1) * cycles))
    const thd = Math.sqrt(h.slice(1).reduce((s, v) => s + v * v, 0)) / h[0]
    const ref = measureTone(scene, f, [amp], { space: 'freeSpaceDiffraction' }).levels[0]
    const rh = ref.harmonics.map((c) => Math.hypot(c.re, c.im))
    const thdRef = Math.sqrt(rh.slice(1, nh).reduce((s, v) => s + v * v, 0)) / rh[0]
    console.info(
      `[비선형 THD] ${name}: 듣기 경로 ${(thd * 100).toFixed(2)} % vs 클리펠 ${(thdRef * 100).toFixed(2)} % · 기본파 ${(20 * Math.log10(h[0] / rh[0])).toFixed(2)} dB 차 · ` +
        `HD2 ${(h[1] / h[0] * 100).toFixed(2)}/${(rh[1] / rh[0] * 100).toFixed(2)} % HD3 ${(h[2] / h[0] * 100).toFixed(2)}/${(rh[2] / rh[0] * 100).toFixed(2)} %`,
    )
    expect(Math.abs(thd / thdRef - 1)).toBeLessThan(0.1)
    expect(Math.abs(20 * Math.log10(h[0] / rh[0]))).toBeLessThan(0.1)
    for (const k of [1, 2])
      if (rh[k] / rh[0] > 1e-3) expect(Math.abs(20 * Math.log10(h[k] / rh[k]))).toBeLessThan(1)
  })
})

describe('설계 (16): 크로스오버 없는 돔 + 600 W', () => {
  it('50 Hz 사인 → 벽 (xmech) 에서 멈춤, 코일이 달궈져 출력이 눌림, 발산 없음', () => {
    const { nl } = sets(DOME_NO_XOVER)
    const amp = Math.SQRT2 * DOME_600W_VOLTS
    const n = 2 * FS
    const r = renderNl(nl, sine(50, 1, n), amp)
    const d = nl.drivers[0]
    const xm = r.meters.excursion[0]
    const dT = r.meters.coil[0]
    const comp = compressionAt(d.compressionDb, dT)
    let peak = 0
    for (const v of r.y) peak = Math.max(peak, Math.abs(v))
    console.info(
      `[설계 16] 50 Hz ${DOME_600W_VOLTS.toFixed(1)} V RMS: 최대 편심 ${(xm * 1000).toFixed(2)} mm = Xmax ${((xm / d.Xmax) * 100).toFixed(0)} % ` +
        `(벽 xmech ${(d.xmech * 1000).toFixed(2)} mm), 2 s 뒤 코일 +${dT.toFixed(0)} K (${(20 + dT).toFixed(0)} °C, 사망 ${d.coilFailC} °C${r.meters.dead[0] > 0 ? ' — 죽음' : ''}) → 눌림 ${comp.toFixed(1)} dB, ` +
        `뉴턴 ${r.meters.iterations.toFixed(1)} 회/샘플, 예산 넘김 ${(r.meters.degraded * 100).toFixed(2)} %, 렌더 ${((r.ms / 2000) * 100).toFixed(0)} % 실시간`,
    )
    expect(xm).toBeGreaterThan(d.xmech)
    expect(xm).toBeLessThan(1.5 * d.xmech)
    expect(dT).toBeGreaterThan(50)
    expect(comp).toBeLessThan(-1)
    expect(r.y.every(Number.isFinite)).toBe(true)
  })

  it('코일 눌림: 한 주파수에서 엔진 = |Z_in| / |Z_in + ΔRe| (전압 구동, 전체 모델 입력 임피던스), 표는 0 → 단조 감소', () => {
    // 전압 구동 한 드라이버: 진동판 속도 ∝ 전류 = V/Z_in, 코일이 ΔT 오르면 Z_in → Z_in + Re·α·ΔT.
    // 허용 0.1 dB: 축약 모델의 방사 부하 맞춤 (M ‖ Rp) 이 고역에서 전체 모델과 조금 다름 (Z_in 의 운동 임피던스 몫)
    const { nl } = sets(DOME_NO_XOVER)
    const se = createSceneEngine(DOME_NO_XOVER, { fs: FS })
    const pU = se.engine.spec.drivers[0].pU
    const Re = se.drivers[0].Re
    for (const f of [1500, 4000, 8000]) {
      const fr = new Float64Array([f])
      const sol = solveScene(DOME_NO_XOVER, fr)
      const zr = sol.impedanceMag[0] * Math.cos(sol.impedancePhase[0])
      const zi = sol.impedanceMag[0] * Math.sin(sol.impedancePhase[0])
      for (const dT of [50, 150]) {
        const a = se.engine.linearResponse(fr, [0]).probes[pU]
        const b = se.engine.linearResponse(fr, [dT]).probes[pU]
        const eng = 20 * Math.log10(Math.hypot(b.re[0], b.im[0]) / Math.hypot(a.re[0], a.im[0]))
        const ref = 20 * Math.log10(Math.hypot(zr, zi) / Math.hypot(zr + Re * ALPHA_CU * dT, zi))
        expect(Math.abs(eng - ref), `${f} Hz ${dT} K`).toBeLessThan(0.1)
      }
    }
    const t = nl.drivers[0].compressionDb
    const pure = -20 * Math.log10(1 + ALPHA_CU * 150)
    expect(pure).toBeCloseTo(-4.03, 2)
    expect(t[0]).toBe(0)
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeLessThan(t[i - 1])
    // 가중 평균이라 Re 만의 극한보다 덜 눌림 (공진·Le 쪽은 Z_in 이 커서 ΔRe 몫이 작음)
    const db = compressionAt(t, 150)
    expect(db).toBeGreaterThan(pure)
    expect(db).toBeLessThan(0.5 * pure)
  })
})

describe('포트 바람 소리 (chuffing)', () => {
  it('상수: 문턱 = PORT_NOISE_VELOCITY (17 m/s), 2 배 속도에서 1 % — 설명 글과 같음', () => {
    expect(CHUFF_THRESHOLD).toBe(PORT_NOISE_VELOCITY)
    expect(CHUFF_GAIN * (2 ** 3 - 1)).toBeCloseTo(2 * CHUFF_AT_2X, 12)
    expect(EDITOR_HELP.listenChuff.effect).toContain(`${CHUFF_THRESHOLD} m/s`)
    expect(EDITOR_HELP.listenMeterCoil.effect).toContain('사망 온도')
  })

  it('벤트 서브 (포트 2개) 100 W: 문턱 아래는 끔과 비트 단위로 같고, 넘으면 광대역 잡음이 더해짐', () => {
    const { nl } = sets(VENTED_SUB_2PORT)
    expect(nl.ports.length).toBe(2)
    const amp = Math.SQRT2 * wattsVolts(100)
    const rows: string[] = []
    let start: number | null = null
    for (const f of [20, 25, 31.5, 40, 50, 63, 80]) {
      const x = sine(f, 1, FS / 2)
      const on = renderNl(nl, x, amp, { thermal: false, chuff: true })
      const off = renderNl(nl, x, amp, { thermal: false, chuff: false })
      const v = Math.max(...on.meters.portVelocity)
      const frac = Math.max(...on.meters.chuff)
      // 잡음 몫 (켬 − 끔) 의 청취점 음압 RMS / 끔 RMS [dB]
      let e = 0
      let s = 0
      for (let k = FS / 8; k < on.y.length; k++) {
        e += (on.y[k] - off.y[k]) ** 2
        s += off.y[k] ** 2
      }
      const noiseDb = 10 * Math.log10(e / s)
      if (v <= CHUFF_THRESHOLD) expect(on.outs).toEqual(off.outs)
      else {
        start ??= f
        expect(frac).toBeGreaterThan(0)
        expect(e).toBeGreaterThan(0)
      }
      // 튜닝 근처 (콘·포트가 서로 지우지 않는 곳) 1.7 배 속도: 들리지만 음악보다 훨씬 작게 (설계 목표 −20 dB 안팎)
      if (f === 31.5) {
        expect(noiseDb).toBeGreaterThan(-30)
        expect(noiseDb).toBeLessThan(-12)
      }
      rows.push(`${f} Hz ${v.toFixed(1)} m/s${frac > 0 ? ` (바람 ${(frac * 100).toFixed(0)} % 시간, 잡음 ${noiseDb.toFixed(0)} dB)` : ''}`)
    }
    console.info(`[바람 소리] 벤트 서브 2포트 100 W (${wattsVolts(100).toFixed(1)} V RMS) 사인: ${rows.join(', ')} → 시작 ${start ?? '없음'} Hz`)
  })
})

describe('계기·움직임: 엔진 실제 변위', () => {
  it.each([
    ['단일 벤트', MOTION_VENTED, 40],
    ['단일 PR', MOTION_PR, 35],
    ['2웨이 밀폐', TWO_WAY_SEALED, 60],
  ] as const)('%s: 작은 사인 %d Hz 움직임 진폭 = 움직임 필터 |X| (3 % 안), 계기 값 = 같은 진폭', (_n, scene, f) => {
    // 3 %: 축약 모델 vs 전체 모델의 저역 차이 (timeDomain.test 의 ka < 0.4 편심 비교와 같은 기준)
    const { nl } = sets(scene)
    const amp = 0.5
    const ren = new NonlinearRenderer(config(nl, { thermal: false }))
    ren.setKv(amp)
    const n = FS
    const x = sine(f, 1, n)
    const outs = nl.groups.map(() => new Float32Array(128))
    const outR = nl.groups.map(() => new Float32Array(128))
    const ne = nl.motion.sources.length
    const lo = new Float64Array(ne).fill(Infinity)
    const hi = new Float64Array(ne).fill(-Infinity)
    for (let b = 0; b < n / 128; b++) {
      ren.process(x.subarray(b * 128, (b + 1) * 128), null, outs, outR, 128)
      if (b * 128 < n / 2) continue
      for (let e = 0; e < ne; e++) {
        lo[e] = Math.min(lo[e], ren.motion[3 * e])
        hi[e] = Math.max(hi[e], ren.motion[3 * e + 1])
      }
    }
    ren.takeMeters()
    const spec = motionSpectra(scene, new Float64Array([f]))
    nl.motion.elements.forEach((el, e) => {
      const want = amp * Math.hypot(spec[e].re[0], spec[e].im[0])
      const got = (hi[e] - lo[e]) / 2
      expect(spec[e].element.id).toBe(el.id)
      expect(Math.abs(got / want - 1), `${el.id}`).toBeLessThan(0.03)
    })
  })

  it('부호: 움직임 필터와 같은 방향 (포트형 fb 아래에서 콘과 포트가 반대로)', () => {
    const { nl } = sets(MOTION_VENTED)
    const f = 15
    const spec = motionSpectra(MOTION_VENTED, new Float64Array([f]))
    const ren = new NonlinearRenderer(config(nl, { thermal: false }))
    ren.setKv(0.5)
    const n = FS
    const x = sine(f, 1, n)
    const outs = nl.groups.map(() => new Float32Array(128))
    const vals = nl.motion.sources.map(() => new Float64Array(n / 128))
    for (let b = 0; b < n / 128; b++) {
      ren.process(x.subarray(b * 128, (b + 1) * 128), null, outs, outs, 128)
      for (let e = 0; e < vals.length; e++) vals[e][b] = ren.motion[3 * e + 2]
    }
    // 마지막 반의 상관 부호 = 필터 위상 차의 cos 부호
    const half = Math.floor(vals[0].length / 2)
    const corr = (a: Float64Array, b: Float64Array) => a.slice(half).reduce((s, v, i) => s + v * b[half + i], 0)
    const ph = (s: (typeof spec)[number]) => Math.atan2(s.im[0], s.re[0])
    const want = Math.sign(Math.cos(ph(spec[0]) - ph(spec[1])))
    expect(Math.sign(corr(vals[0], vals[1]))).toBe(want)
    expect(want).toBe(-1)
  })

  it('engineMeterValues · coilRows: 계기 행 순서·드라이버 짝', () => {
    const { ir, nl } = sets(MOTION_VENTED)
    const ren = new NonlinearRenderer(config(nl))
    ren.setKv(10)
    const x = sine(40, 1, 4096)
    const o = nl.groups.map(() => new Float32Array(4096))
    ren.process(x, null, o, o)
    const f = reduceFrames([ren.takeMeters()])
    const v = engineMeterValues(ir.meters, nl, f)
    expect(v.length).toBe(ir.meters.length)
    ir.meters.forEach((m, i) => {
      expect(v[i]).toBeGreaterThan(0)
      if (m.kind === 'port') expect(v[i]).toBe(f!.portVelocity[0])
    })
    const c = coilRows(nl, f)
    expect(c[0].celsius).toBeCloseTo(20 + f!.coil[0], 6)
  })
})

describe('방 모드: 방사체별 실내 FIR (두 귀)', () => {
  const LIVING = applyRoomPreset(TWO_WAY_SEALED, ROOM_PRESETS.find((p) => p.id === 'apartment')!)
  it('거실 2웨이: 작은 신호에서 비선형 경로 = 실내 IR 경로 (−35 dB), 묶음 = 방사체 하나씩', () => {
    // −35 dB: 저역·초기 반사는 U 에 선형이라 정확, 잔향 꼬리 몫 나누기 (|T_g|/Σ|T_h|) 는 묶음마다 자른 길이가 달라
    //   (trimImpulse) 작은 차이, K = R/U 의 원형 겹침 (격자 = 가장 긴 부분의 2 배). 남는 차이는 잔향 꼬리 (−35 dB 아래).
    const { ir, nl, ms } = sets(LIVING, 'room')
    expect(nl.space).toBe('room')
    expect(nl.groups.length).toBe(2)
    expect(nl.grouped).toBe(false)
    const x = pinkNoise(FS, FS, 2)
    const a = renderNl(nl, x, 0.01)
    const b = renderLinear(ir, x)
    const e = errDb(a.y, b, 8000)
    const firLen = nl.groups.map((g) => (g.ir instanceof Float32Array ? g.ir.length : g.ir[0].length))
    console.info(`[방 비선형] 거실 2웨이: 오차 ${e.toFixed(1)} dB, FIR ${firLen.join('·')} 탭 ×2 귀, 계산 ${ms.toFixed(0)} ms`)
    expect(e).toBeLessThan(-35)
  }, 60000)

  it('묶음: 방사체가 한도 넘으면 같은 신호 (같은 모델·단자·면) 끼리', () => {
    const base = VENTED_SUB_2PORT
    const extra = (id: string, u: number) => ({ ...base.connectors[0], id, name: id, mount: { ...base.connectors[0].mount, uv: [u, 0.15] as [number, number] } })
    const scene = {
      ...base,
      enclosures: [{ ...base.enclosures[0], size: [0.9, 0.6, 0.4] as [number, number, number] }],
      connectors: [base.connectors[0], extra('sub2', -0.3), extra('sub3', 0.3), ...base.connectors.slice(1)],
    }
    const se = createSceneEngine(scene, { fs: FS })
    expect(se.radiators.length).toBe(5)
    const g = roomGroups(scene, se)
    // 우퍼 셋 (같은 모델·단자, 앞면) 하나 + 같은 챔버 포트 둘 하나
    expect(g.length).toBe(2)
    expect(g.map((x) => x.length).sort()).toEqual([2, 3])
  })
})

describe('실시간 비용 (정보): 렌더러 블록 처리 ms / 블록 길이 (128 @ 48 kHz = 2.67 ms)', () => {
  it.each([
    ['2웨이 밀폐', TWO_WAY_SEALED],
    ['숨은 우퍼 동축 (액티브)', HIDDEN_WOOFER_COAX],
    ['벤트 서브 2포트', VENTED_SUB_2PORT],
  ] as const)('%s: 핑크 잡음 85 dB 쯤 (k_v 20), 스테레오 2 s', { timeout: 60000 }, (name, scene) => {
    const { nl } = sets(scene)
    const ren = new NonlinearRenderer(config(nl))
    ren.setKv(20)
    const x = pinkNoise(2 * FS, FS, 7)
    const xr = pinkNoise(2 * FS, FS, 8)
    const o = nl.groups.map(() => new Float32Array(128))
    const o2 = nl.groups.map(() => new Float32Array(128))
    const blocks = x.length / 128
    const t0 = performance.now()
    for (let b = 0; b < blocks; b++) ren.process(x.subarray(b * 128, b * 128 + 128), xr.subarray(b * 128, b * 128 + 128), o, o2, 128)
    const ms = (performance.now() - t0) / blocks
    const m = ren.takeMeters()
    console.info(
      `[비용] ${name}: 블록 ${ms.toFixed(3)} ms / 2.667 ms = ${((ms / (128 / 48)) * 100).toFixed(1)} % (엔진 둘, 뉴턴 ${m.iterations.toFixed(2)} 회/샘플)`,
    )
    expect(m.failures).toBe(0)
  })
})
