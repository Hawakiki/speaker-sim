/**
 * 코일 사망 (sim/nonlinear/failure + engine): 문턱 기본값·설계 값·저장 왕복, 결정적 사망 시각, 개방 회로 (패시브 2웨이),
 * 수리, 측정 표시, 보호.
 */
import { describe, expect, it } from 'vitest'
import { pinkNoise } from '../audio/signals'
import { DESIGN_PRESETS, designDriver } from '../design/designDriver'
import { designCoilFailC, FORMER, WIRE } from '../design/parts'
import { DOME_NO_XOVER } from '../editor/listen/nlScenes'
import { exportScene, importSceneJson } from '../editor/persist'
import { ALPHA_CU, COIL_TAU, defaultThermal, RATED_TEMP_RISE, resolveNonlinearity, THERMAL_SPLIT } from '../sim/nonlinear/curves'
import { AMBIENT_C, ALUMINUM_MELT_C, COPPER_MELT_C, DEFAULT_FAIL_MARGIN } from '../sim/nonlinear/failure'
import { ALUMINUM_REAR_PORT, DRIVER_LIBRARY, HORN_MONITOR, TWO_WAY_SEALED } from './examples'
import { measureDistortion, sineDeathVolts, wattsToVolts } from './klippel'
import { createSceneEngine } from './timeDomain'
import type { SpeakerScene } from './types'

const FS = 48000

function errDb(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let e = 0
  let s = 0
  for (let k = 0; k < b.length; k++) {
    e += (a[k] - b[k]) ** 2
    s += b[k] ** 2
  }
  return s > 0 ? 10 * Math.log10(e / s + 1e-40) : -400
}

const rms = (a: ArrayLike<number>) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * a[i]
  return Math.sqrt(s / a.length)
}

/** 엔진에 입력 전체를 128 블록으로 → 출력별 이어 붙인 값, 처음 죽은 샘플 (드라이버별) */
function run(engine: ReturnType<typeof createSceneEngine>['engine'], x: ArrayLike<number>) {
  const n = x.length
  const buf = engine.createBuffers(128, 64)
  const outs = engine.spec.outputs.map(() => new Float64Array(n))
  const death = engine.spec.drivers.map(() => -1)
  let maxRise = 0
  const xin = new Float64Array(128)
  for (let o = 0; o < n; o += 128) {
    const m = Math.min(128, n - o)
    for (let i = 0; i < m; i++) xin[i] = x[o + i]
    engine.process(xin, buf, m)
    outs.forEach((a, j) => a.set(buf.outputs[j].subarray(0, m), o))
    engine.spec.drivers.forEach((_d, d) => {
      for (let i = 0; i < m; i++) {
        maxRise = Math.max(maxRise, buf.coilTemp[d][i])
        if (death[d] < 0 && engine.isDead(d) && buf.coilTemp[d][i] >= engine.failureRise(d)) death[d] = o + i
      }
    })
  }
  return { outs, death, maxRise }
}

const tone = (n: number, parts: readonly (readonly [number, number])[]) =>
  Float64Array.from({ length: n }, (_v, i) => parts.reduce((s, [f, a]) => s + a * Math.sin((2 * Math.PI * f * i) / FS), 0))

describe('고장 문턱', () => {
  it('기본값: 정격 온도 = 주위 + 정격 입력 정상 상태 상승, 사망 = 정격 + 여유 (설계 표의 가장 좁은 종이 보빈 여유와 같음)', () => {
    const tw = DRIVER_LIBRARY.find((m) => m.id === 'tw25')!
    const nl = resolveNonlinearity(tw.nonlinear, tw.ts)
    expect(nl.coilRatedC).toBeCloseTo(AMBIENT_C + RATED_TEMP_RISE, 9)
    expect(nl.coilFailC).toBeCloseTo(AMBIENT_C + RATED_TEMP_RISE + DEFAULT_FAIL_MARGIN, 9)
    expect(nl.defaults.coilFail).toBe(true)
    // 근거: 종이 보빈 정격 (주위 + 허용 상승) → 단기 한계 여유
    expect(FORMER.paper.failC - (AMBIENT_C + FORMER.paper.allowedRise)).toBe(DEFAULT_FAIL_MARGIN)
    // 적어 둔 값은 그대로 (구리 녹는점 이하로 자르지 않음 — 저장 검사에서 거름)
    const given = resolveNonlinearity({ coilFailC: 238 }, tw.ts)
    expect(given.coilFailC).toBe(238)
    expect(given.defaults.coilFail).toBe(false)
  })

  it('유닛 설계: 보빈·접착 단기 한계와 선재 녹는점 중 낮은 것 (구리 1085 °C·알루미늄·CCAW 660 °C 는 절대 상한)', () => {
    expect(WIRE.copper.meltC).toBe(COPPER_MELT_C)
    expect(WIRE.ccaw.meltC).toBe(ALUMINUM_MELT_C)
    for (const f of Object.keys(FORMER) as (keyof typeof FORMER)[])
      for (const w of Object.keys(WIRE) as (keyof typeof WIRE)[]) {
        const c = designCoilFailC({ former: f, wire: w })
        expect(c).toBe(Math.min(FORMER[f].failC, WIRE[w].meltC))
        // 정격 (허용 상승) 보다 위
        expect(c).toBeGreaterThan(AMBIENT_C + FORMER[f].allowedRise)
      }
    for (const role of ['woofer', 'midrange', 'tweeter'] as const) {
      const d = DESIGN_PRESETS[role]
      const m = designDriver(d, { id: role, name: role }).model
      expect(m.nonlinear?.coilFailC).toBe(designCoilFailC(d.coil))
    }
  })

  it('저장본에 사망 온도가 없는 설계 유닛 (예전 템플릿) 은 설계의 보빈·선재로 채움', () => {
    const se = createSceneEngine(ALUMINUM_REAR_PORT, { fs: FS })
    const designed = ALUMINUM_REAR_PORT.driverModels.find((m) => m.design)!
    expect(designed.nonlinear?.coilFailC).toBeUndefined()
    const d = se.drivers.find((x) => ALUMINUM_REAR_PORT.connectors.some((c) => c.id === x.id && c.kind === 'driver' && c.modelId === designed.id))!
    expect(d.nl.coilFailC).toBe(designCoilFailC(designed.design!.coil))
    expect(d.nl.defaults.coilFail).toBe(false)
  })

  it('저장 왕복: coilFailC 그대로, 주위 이하·구리 녹는점 초과는 거부', () => {
    const withFail = (c: number): SpeakerScene => ({
      ...TWO_WAY_SEALED,
      driverModels: TWO_WAY_SEALED.driverModels.map((m) => (m.id === 'tw25' ? { ...m, nonlinear: { ...m.nonlinear, coilFailC: c } } : m)),
    })
    const s = withFail(238)
    expect(importSceneJson(exportScene(s))).toEqual({ ok: true, scene: s })
    expect(importSceneJson(exportScene(withFail(AMBIENT_C))).ok).toBe(false)
    expect(importSceneJson(exportScene(withFail(COPPER_MELT_C + 1))).ok).toBe(false)
  })
})

describe('사망 (결정적)', () => {
  it('TW-25 에 크로스오버 없이 100 W (8 Ω, 28.3 V) 분홍 잡음: 0.19–0.56 s 사이 같은 샘플에서 사망, 그 뒤 출력 0', () => {
    // 근거 범위: 아래 = 식지 않고 찬 Re 로 V²/Re 를 다 받는 경우 t ≥ C_v·r_f·Re/V², 위 = 그 3 배 (Re 가 r_f 에서 1.94 배
    // + Le·움직임 임피던스로 전력이 줄어드는 몫)
    const tw = DRIVER_LIBRARY.find((m) => m.id === 'tw25')!
    const P = resolveNonlinearity(tw.nonlinear, tw.ts).powerRating
    const th = defaultThermal(P, tw.ts.Sd)
    const tau = Math.min(COIL_TAU.max, Math.max(COIL_TAU.min, COIL_TAU.seconds * (tw.ts.Sd / COIL_TAU.sd) ** COIL_TAU.exponent))
    expect(th.cthVc).toBeCloseTo(tau / ((RATED_TEMP_RISE / P) * THERMAL_SPLIT), 9)
    const V = wattsToVolts(100)
    const rf = 240
    const tMin = (th.cthVc * rf * tw.ts.Re) / (V * V)
    const x = pinkNoise(FS * 0.8, FS, 7, V)
    const a = run(createSceneEngine(DOME_NO_XOVER, { fs: FS }).engine, x)
    const b = run(createSceneEngine(DOME_NO_XOVER, { fs: FS }).engine, x)
    expect(a.death[0]).toBe(b.death[0])
    const t = a.death[0] / FS
    expect(t).toBeGreaterThan(tMin)
    expect(t).toBeLessThan(3 * tMin)
    // 죽은 뒤 (꼬리 10 ms 지나) 출력은 살아 있던 구간보다 −150 dB 아래, 코일은 문턱 위로 더 오르지 않음
    const d = a.death[0] + 480
    const live = rms(a.outs[0].subarray(0, a.death[0]))
    expect(20 * Math.log10(rms(a.outs[0].subarray(d)) / live)).toBeLessThan(-150)
    expect(a.maxRise).toBeLessThan(rf + 1)
  })

  it('2웨이 패시브: 트위터가 죽으면 트위터 출력 0, 우퍼는 그대로 — 트위터 앞에 1 GΩ 를 단 (사실상 개방) 회로와 같음 (앰프 출력 저항으로 부하 변화가 보임)', () => {
    // 앰프 DF 8 (출력 저항 1 Ω) → 트위터 가지가 열리면 앰프 단자 전압·우퍼 소리가 바뀐다
    const scene: SpeakerScene = { ...TWO_WAY_SEALED, drive: { ...TWO_WAY_SEALED.drive, amplifier: { dampingFactor: 8 } } }
    // 기준: 연결체를 빼면 상자 안 트위터 몸통 부피까지 바뀌므로, 유닛은 두고 1 GΩ 직렬 (전류 ~1e−9 배) 로 끊는다
    const noTweeter: SpeakerScene = {
      ...scene,
      connectors: scene.connectors.map((c) => (c.id === 'tweeter' && c.kind === 'driver' ? { ...c, terminals: { plus: 'open', minus: 'gnd' } } : c)),
      network: { ...scene.network, parts: [...scene.network.parts, { id: 'Ropen', kind: 'R', a: 't+', b: 'open', ohms: 1e9 }] },
    }
    const x = tone(FS / 4, [
      [180, 4],
      [2600, 3],
    ])
    const dead = createSceneEngine(scene, { fs: FS })
    const ti = dead.drivers.findIndex((d) => d.id === 'tweeter')
    const wj = dead.radiators.findIndex((r) => r.wayId === 'woofer')
    const tj = dead.radiators.findIndex((r) => r.wayId === 'tweeter')
    dead.engine.kill(ti, 1)
    const rd = run(dead.engine, x)
    const ref = createSceneEngine(noTweeter, { fs: FS })
    const rr = run(ref.engine, x)
    const alive = run(createSceneEngine(scene, { fs: FS }).engine, x)
    // 개방 회로 = 1 GΩ 기준 (그 저항의 남은 전류 몫 ≈ −170 dB 와 뉴턴 허용오차 안)
    expect(errDb(rd.outs[wj], rr.outs[wj])).toBeLessThan(-140)
    expect(20 * Math.log10(rms(rr.outs[tj]) / rms(alive.outs[tj]))).toBeLessThan(-140)
    expect(20 * Math.log10(rms(rd.outs[tj]) / rms(alive.outs[tj]))).toBeLessThan(-150)
    // 부하 변화: 우퍼 소리가 트위터가 살아 있을 때와 달라짐 (교차 근처 앰프 단자 전압 — 우퍼 소리 대부분인 180 Hz 에서는
    // 트위터 가지가 거의 열려 있어 차이는 −63 dB 쯤, 그래도 수치 오차 −140 dB 보다 한참 위)
    expect(errDb(rd.outs[wj], alive.outs[wj])).toBeGreaterThan(-90)
    // 선형 응답도 같은 개방 회로
    const f = [500, 2600, 8000]
    const lin = dead.engine.linearResponse(f).outputs[wj]
    const linRef = ref.engine.linearResponse(f).outputs[wj]
    for (let i = 0; i < f.length; i++) expect(Math.hypot(lin.re[i] - linRef.re[i], lin.im[i] - linRef.im[i])).toBeLessThan(1e-7 * Math.hypot(linRef.re[i], linRef.im[i]))
    expect(dead.engine.linearResponse(f).outputs[tj].re.every((v) => Math.abs(v) < 1e-12)).toBe(true)
  })

  it('수리 = 새 유닛: 살리고 온도 0 → 처음 엔진과 같은 출력 (뉴턴 허용오차)', () => {
    const x = tone(FS / 8, [
      [300, 3],
      [3000, 2],
    ])
    const a = createSceneEngine(TWO_WAY_SEALED, { fs: FS })
    a.engine.setTemperature(1, 200, 30)
    a.engine.kill(1)
    run(a.engine, x)
    a.engine.repair(1)
    expect(a.engine.isDead(1)).toBe(false)
    expect(a.engine.coilTemperature(1)).toBe(0)
    expect(a.engine.magnetTemperature(1)).toBe(0)
    a.engine.resetSignal()
    a.engine.setTemperature(0, 0, 0)
    const ra = run(a.engine, x)
    const rb = run(createSceneEngine(TWO_WAY_SEALED, { fs: FS }).engine, x)
    ra.outs.forEach((o, j) => expect(errDb(o, rb.outs[j])).toBeLessThan(-150))
  })

  it('저장 상태 (saveState/loadState) 에 사망이 들어가 되감아도 같은 샘플에서 죽음', () => {
    const V = wattsToVolts(100)
    const x = pinkNoise(FS * 0.6, FS, 9, V)
    const e = createSceneEngine(DOME_NO_XOVER, { fs: FS }).engine
    const s0 = e.saveState()
    const first = run(e, x)
    expect(e.isDead(0)).toBe(true)
    e.loadState(s0)
    expect(e.isDead(0)).toBe(false)
    const again = run(e, x)
    expect(again.death[0]).toBe(first.death[0])
  })
})

describe('측정: 코일 사망 표시', () => {
  it('크로스오버 없는 TW-25: 100 W 계속 틀면 사망 (THD 대신), 1 W 는 삶. 최대 음압 한계에 열 사망', () => {
    const r = measureDistortion(DOME_NO_XOVER, { levels: [1, 100], tones: [2000, 5000], imdLevels: [] })
    expect(Array.from(r.levels[0].coilDeath)).toEqual([-1, -1])
    expect(Array.from(r.levels[1].coilDeath)).toEqual([0, 0])
    const lim = r.maxSpl.limits.find((l) => l.kind === 'coilDeath')
    expect(lim?.id).toBe('tweeter')
    // 열 사망 입력 > 정격 (열) 입력 — 사망 온도가 정격 온도보다 높으므로
    const rated = r.maxSpl.limits.find((l) => l.kind === 'thermal')!
    lim!.spl.forEach((v, i) => expect(v).toBeGreaterThan(rated.spl[i]))
    expect(r.drivers[0].coilFailC).toBe(260)
    expect(r.drivers[0].coilRatedC).toBeCloseTo(170, 9)
  })

  it('문턱 전압: 그 전압의 정상 상태 고정점 = 사망 상승 (선형 응답 고정점으로 확인)', () => {
    const se = createSceneEngine(DOME_NO_XOVER, { fs: FS, thermal: false })
    const f = [3000]
    const V = sineDeathVolts(se, f)[0][0]
    const d = se.drivers[0]
    const rth = d.nl.thermal.rthVc + d.nl.thermal.rthMag
    // r = V²·|I(r)|²·Re(1 + αr)·Rth 의 고정점 (반복)
    let r = 0
    for (let k = 0; k < 200; k++) {
      const p = se.engine.linearResponse(f, [r]).probes[se.engine.spec.drivers[0].pI]
      r = 0.5 * r + 0.5 * V * V * (p.re[0] ** 2 + p.im[0] ** 2) * se.engine.spec.drivers[0].Re * (1 + ALPHA_CU * r) * rth
    }
    expect(r).toBeCloseTo(se.engine.failureRise(0), 3)
  })
})

describe('유닛 보호', () => {
  it('같은 100 W 분홍 잡음에서 보호를 켜면 죽지 않고 소리가 눌림 (게인 < 1)', () => {
    const V = wattsToVolts(100)
    const x = pinkNoise(FS * 2, FS, 7, V)
    const e = createSceneEngine(DOME_NO_XOVER, { fs: FS }).engine
    e.setProtection(true)
    const r = run(e, x)
    expect(r.death[0]).toBe(-1)
    expect(e.isDead(0)).toBe(false)
    expect(r.maxRise).toBeLessThan(e.failureRise(0))
    const off = run(createSceneEngine(DOME_NO_XOVER, { fs: FS }).engine, x)
    // 같은 0.3 s 구간 (아직 안 죽음): 보호 쪽이 작다
    const n = Math.round(0.3 * FS)
    expect(rms(r.outs[0].subarray(0, n))).toBeLessThan(rms(off.outs[0].subarray(0, n)))
  })

  it('열 보호는 정격 온도부터 줄이기 시작해 한계에서 0 → 코일이 사망 온도에 못 감 (사인, 변위 문턱 밖)', () => {
    const V = wattsToVolts(100)
    const x = tone(FS * 2, [[6000, V * Math.SQRT2]])
    const e = createSceneEngine(DOME_NO_XOVER, { fs: FS }).engine
    e.setProtection(true)
    const r = run(e, x)
    const [gt, gx] = e.protectionDemand(0)
    expect(gx).toBe(1)
    expect(gt).toBeLessThan(1)
    expect(r.maxRise).toBeGreaterThan(RATED_TEMP_RISE)
    expect(r.maxRise).toBeLessThan(e.failureRise(0))
  })

  it('액티브: 그 웨이의 앰프 채널만 줄임 (혼 모니터 — 혼 코일이 뜨거우면 우퍼 채널 게인은 1)', () => {
    const se = createSceneEngine(HORN_MONITOR, { fs: FS })
    const e = se.engine
    const hf = se.drivers.findIndex((d) => d.id === 'hf')
    const wf = se.drivers.findIndex((d) => d.id === 'woofer')
    expect(e.computeFeed()).toEqual(se.drivers.map((_d, i) => (i === hf ? [1] : [0])))
    e.setProtection(true)
    e.setTemperature(hf, 0.5 * (RATED_TEMP_RISE + e.failureRise(hf)), 0)
    run(e, tone(256, [[2000, 1]]))
    expect(e.appliedGain(hf)).toBeLessThan(1)
    expect(e.appliedGain(wf)).toBe(1)
  })
})
