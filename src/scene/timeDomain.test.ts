import { describe, expect, it } from 'vitest'
import { STANDARD_AIR } from '../sim/air'
import { BANDPASS_4TH, DRIVER_LIBRARY, HIDDEN_WOOFER_COAX, HORN_MONITOR, TWO_WAY_SEALED, DOWNFIRING_SUB, ISOBARIC_TUNNEL_SUB } from './examples'
import { simulateScene, solveScene } from './physics'
import { createSceneEngine, sceneCorrection } from './timeDomain'
import type { SpeakerScene } from './types'

/**
 * 사인 정상 상태: 엔진을 settle 주기 돌린 뒤 period 주기 동안 각 출력의 기본파 복소 진폭 (피크) 을 DFT 로.
 * fs = P·f (정수 P) 라 분석 구간이 정확히 정수 주기 → 누설 없음.
 */
function sineSteady(scene: SpeakerScene, f: number, amp: number, opts: { P?: number; settle?: number; cycles?: number } = {}) {
  const P = opts.P ?? Math.max(32, Math.ceil(24000 / f))
  const fs = P * f
  const se = createSceneEngine(scene, { fs, thermal: false })
  const settle = opts.settle ?? Math.max(20, Math.ceil(0.6 * f))
  const cycles = opts.cycles ?? 4
  const N = (settle + cycles) * P
  const x = new Float64Array(N)
  for (let n = 0; n < N; n++) x[n] = amp * Math.sin((2 * Math.PI * n) / P)
  const buf = se.engine.createBuffers(N, 64)
  se.engine.process(x, buf)
  const start = settle * P
  const L = cycles * P
  const U = buf.outputs.map((o) => {
    let re = 0
    let im = 0
    for (let n = 0; n < L; n++) {
      const ph = (2 * Math.PI * (start + n)) / P
      re += o[start + n] * Math.cos(ph)
      im -= o[start + n] * Math.sin(ph)
    }
    // sin 입력 기준 위상: x = amp·sin → 복소 진폭 기준 −j
    return { re: (2 * re) / L, im: (2 * im) / L }
  })
  return { se, fs, U, buf }
}

describe('축약 시간 영역 모델 — 작은 신호 일관성', () => {
  const cases: [string, SpeakerScene, number[]][] = [
    ['2웨이 밀폐', TWO_WAY_SEALED, [40, 120, 800, 2500, 8000]],
    ['숨은 우퍼 동축 (액티브)', HIDDEN_WOOFER_COAX, [45, 150, 1000, 5000]],
    ['혼 모니터', HORN_MONITOR, [40, 300, 3000]],
    ['밴드패스', BANDPASS_4TH, [40, 80]],
    ['다운파이어링', DOWNFIRING_SUB, [30, 60]],
    ['아이소배릭', ISOBARIC_TUNNEL_SUB, [30, 60]],
  ]
  it.each(cases)('%s: 엔진 + 보정 = simulateScene (0.02 dB, 0.2°)', (_n, scene, freqs) => {
    for (const f of freqs) {
      const amp = 1e-3
      const { se, fs, U } = sineSteady(scene, f, amp)
      const fr = new Float64Array([f])
      const corr = sceneCorrection(scene, se, fr)
      // 사인 입력 amp·sin = Im(amp·e^{jωt}) → 엔진 출력 복소 진폭 X 는 선형 응답 H 에 대해 X = H·amp·(−j)
      let pr = 0
      let pi = 0
      U.forEach((u, j) => {
        pr += corr.K[j].re[0] * u.re - corr.K[j].im[0] * u.im
        pi += corr.K[j].re[0] * u.im + corr.K[j].im[0] * u.re
      })
      const ref = simulateScene(scene, fr)
      const V = scene.drive.voltage
      // 기대값: (p/V)·amp·(−j)
      const er = (ref.radiators.reduce((s, r) => s + r.im[0], 0) / V) * amp
      const ei = (-ref.radiators.reduce((s, r) => s + r.re[0], 0) / V) * amp
      const db = 20 * Math.log10(Math.hypot(pr, pi) / Math.hypot(er, ei))
      const deg = (Math.atan2(pi * er - pr * ei, pr * er + pi * ei) * 180) / Math.PI
      expect(Math.abs(db), `${f} Hz (fs ${fs})`).toBeLessThan(0.02)
      expect(Math.abs(deg), `${f} Hz`).toBeLessThan(0.2)
    }
  })
})

/** 사용자 설계 (16) 재현: 크로스오버 없이 1" 돔 트위터를 앰프에 바로, 600 W */
export const DOME_NO_XOVER: SpeakerScene = {
  ...TWO_WAY_SEALED,
  name: '크로스오버 없는 돔',
  connectors: TWO_WAY_SEALED.connectors
    .filter((c) => c.id === 'tweeter')
    .map((c) => (c.kind === 'driver' ? { ...c, terminals: { plus: 'amp', minus: 'gnd' } } : c)),
  network: { ampNode: 'amp', parts: [] },
  driverModels: TWO_WAY_SEALED.driverModels.filter((m) => m.id === 'tw25'),
}

describe('큰 신호 안정성 (장면)', () => {
  it('크로스오버 없는 돔 + 600 W (Re 기준 53.7 V): 발산 없이 기계 한계 (벽) 에서 멈춤', () => {
    const fs = 48000
    const se = createSceneEngine(DOME_NO_XOVER, { fs })
    const V = Math.sqrt(600 * 4.8)
    const N = fs // 1 s
    const f = 50
    const x = new Float64Array(N).map((_, n) => Math.SQRT2 * V * Math.sin((2 * Math.PI * f * n) / fs))
    // 선형 모델 (처리 전 = 찬 코일) 의 변위 — 처리 뒤에는 코일이 사망 온도에 닿아 개방 회로라 선형 응답이 0
    const lin = se.engine.linearResponse([f]).probes[se.engine.spec.drivers[0].pX]
    const xLin = Math.SQRT2 * V * Math.hypot(lin.re[0], lin.im[0])
    const buf = se.engine.createBuffers(N, 32)
    se.engine.process(x, buf)
    const xmech = se.drivers[0].nl.xmech
    let xm = 0
    for (let n = 0; n < N; n++) {
      expect(Number.isFinite(buf.outputs[0][n])).toBe(true)
      xm = Math.max(xm, Math.abs(buf.excursion[0][n]))
    }
    // 선형 모델은 Xmax 의 여러 배 (TW-25 50 Hz: ≈ 620 %) 를 말하지만, 엔진은 xmech 를 조금 넘는 곳 (벽 강성 100·Kms₀) 에서 멈춘다
    expect(xLin / se.drivers[0].Xmax).toBeGreaterThan(5)
    expect(xm).toBeGreaterThan(xmech)
    expect(xm).toBeLessThan(1.5 * xmech)
    expect(se.engine.stats.failures).toBe(0)
    // 코일은 정격 (기본 추정 ≈ 5 W) 의 백 배 넘는 입력으로 몇십 ms 만에 사망 온도에 닿아 끊긴다 (그 뒤 식는 중)
    expect(se.engine.isDead(0)).toBe(true)
    expect(buf.coilTemp[0][N - 1]).toBeGreaterThan(100)
  })
})

describe('실시간 비용 (정보, N2 AudioWorklet 용)', () => {
  it.each([
    ['2웨이 밀폐', TWO_WAY_SEALED],
    ['숨은 우퍼 동축 (액티브 3채널)', HIDDEN_WOOFER_COAX],
    ['혼 모니터', HORN_MONITOR],
  ] as const)('%s: 48 kHz 128 샘플 블록, 1 W 분홍 비슷한 잡음 1 초', (name, scene) => {
    const fs = 48000
    const se = createSceneEngine(scene, { fs })
    const block = 128
    const buf = se.engine.createBuffers(block, 32)
    const x = new Float32Array(block)
    let seed = 3
    let lp = 0
    const t0 = performance.now()
    for (let b = 0; b < fs / block; b++) {
      for (let n = 0; n < block; n++) {
        seed = (seed * 16807) % 2147483647
        lp = 0.97 * lp + 0.03 * (seed / 2147483647 - 0.5) * 40
        x[n] = lp
      }
      se.engine.process(x, buf)
    }
    const ms = performance.now() - t0
    const { ns, nq, np } = se.engine.sys
    console.info(
      `${name}: 상태 ${ns}, 비선형 ${nq}, 프로브 ${np}, 1 초 처리 ${ms.toFixed(0)} ms (실시간 대비 ${(ms / 10).toFixed(1)} %), 뉴턴 평균 ${(se.engine.stats.iterations / se.engine.stats.samples).toFixed(2)} 회`,
    )
    expect(se.engine.stats.failures).toBe(0)
  })
})

/** 2웨이 예제의 트위터를 리본·AMT 로 바꾼 장면 */
function withTweeter(id: string, xover = true): SpeakerScene {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)!
  const base = xover ? TWO_WAY_SEALED : DOME_NO_XOVER
  return {
    ...base,
    connectors: base.connectors.map((c) => (c.kind === 'driver' && c.id === 'tweeter' ? { ...c, modelId: id } : c)),
    driverModels: [...base.driverModels.filter((d) => d.id !== 'tw25'), m],
  }
}

describe('리본·AMT (Xmax 0.1–0.15 mm, Qes 4–12)', () => {
  it.each(['rb60', 'amt25'])('%s: 작은 신호 일관성 + 크로스오버 없이 100 V 사인·잡음에서 발산 없음', (id) => {
    for (const f of [3000, 10000]) {
      const scene = withTweeter(id)
      const { se, U } = sineSteady(scene, f, 1e-3)
      const corr = sceneCorrection(scene, se, new Float64Array([f]))
      let pr = 0
      let pi = 0
      U.forEach((u, j) => {
        pr += corr.K[j].re[0] * u.re - corr.K[j].im[0] * u.im
        pi += corr.K[j].re[0] * u.im + corr.K[j].im[0] * u.re
      })
      const ref = simulateScene(scene, new Float64Array([f]))
      const p = Math.hypot(...[ref.radiators.reduce((s, r) => s + r.re[0], 0), ref.radiators.reduce((s, r) => s + r.im[0], 0)])
      expect(Math.abs(20 * Math.log10(Math.hypot(pr, pi) / ((p / scene.drive.voltage) * 1e-3)))).toBeLessThan(0.02)
    }
    const scene = withTweeter(id, false)
    const fs = 48000
    const se = createSceneEngine(scene, { fs })
    const N = fs / 2
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
    const x = new Float64Array(N).map((_, n) => (n < N / 2 ? 140 * Math.sin((2 * Math.PI * 300 * n) / fs) : 140 * rnd()))
    const buf = se.engine.createBuffers(N, 32)
    se.engine.process(x, buf)
    let xm = 0
    for (let n = 0; n < N; n++) {
      expect(Number.isFinite(buf.outputs[0][n])).toBe(true)
      xm = Math.max(xm, Math.abs(buf.excursion[0][n]))
    }
    expect(se.engine.stats.failures).toBe(0)
    expect(xm).toBeLessThan(1.5 * se.drivers[0].nl.xmech)
  })
})

/** 웨이 id → 진동판 면적 */
function sdOf(scene: SpeakerScene, wayId: string): number {
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const m = scene.driverModels.find((x) => x.id === c.modelId)!
    if (c.id === wayId) return m.ts.Sd
    if (m.coaxial && `${c.id}#hf` === wayId) return m.coaxial.ts.Sd
  }
  throw new Error(wayId)
}

describe('축약 모델이 저역에서 전체 모델과 같은 물리 (보정 없이)', () => {
  it.each([
    ['2웨이 밀폐', TWO_WAY_SEALED],
    ['숨은 우퍼 동축', HIDDEN_WOOFER_COAX],
    ['밴드패스', BANDPASS_4TH],
    ['혼 모니터', HORN_MONITOR],
  ] as const)('%s: 20–200 Hz (ka < 0.4) 진동판 편심 3 % 안', (_n, scene) => {
    // 비교 범위: 방사 임피던스 맞춤 (M ‖ Rp) 은 저주파 극한이 정확하고 ka ≈ 0.4 위로 공기 질량이 줄어드는 것을 모른다
    // (큰 콘은 공기 질량이 Mms 의 10 % 이상이라 편심이 몇 % 달라짐). 편심이 입력 1 V 에 Xmax 의 1e-4 도 안 되는 곳
    // (액티브 하이패스 뒤 HF — 디지털 DSP 의 쌍선형 워핑이 저지 대역에서 몇 % 차이) 은 비선형과 무관해 뺀다.
    const freqs = new Float64Array([20, 35, 50, 80, 120, 200])
    const se = createSceneEngine(scene, { fs: 48000 })
    const lin = se.engine.linearResponse(freqs)
    const full = solveScene(scene, freqs, STANDARD_AIR)
    const V = scene.drive.voltage
    se.drivers.forEach((d, k) => {
      const ex = full.drivers[d.id].excursionPeak
      const p = se.engine.spec.drivers[k].pX
      const radius = Math.sqrt(sdOf(scene, d.id) / Math.PI)
      freqs.forEach((f, i) => {
        // 엔진: 입력 1 V 피크당 변위 피크. 전체: Vg RMS 에서 피크 → 1 V RMS 당 피크 = ex/V, 1 V 피크당 = ex/(V√2)
        const red = Math.hypot(lin.probes[p].re[i], lin.probes[p].im[i])
        const ref = ex[i] / (V * Math.SQRT2)
        if ((2 * Math.PI * f * radius) / STANDARD_AIR.c > 0.4 || ref < 1e-4 * d.Xmax) return
        expect(Math.abs(red / ref - 1), `${d.id} ${freqs[i]} Hz`).toBeLessThan(0.03)
      })
    })
  })
})
