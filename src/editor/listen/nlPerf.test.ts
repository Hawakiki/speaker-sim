/**
 * 비선형 듣기 부하 표 (정보). 기본은 짧게 (pnpm check), NL_BENCH=1 이면 길게 (부하 표 보고용).
 *   엔진 모노: createSceneEngine 하나, 128 샘플 블록.  렌더러 스테레오: 듣기 워크릿과 같은 NonlinearRenderer (엔진 둘 + 바람 소리).
 *   입력: 저역 사인 합 (40·63·100 Hz, 피크 1) × k_v 15 V — 코디네이터 측정 조건 (10–20 V) 과 같은 크기.
 */
import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { createSceneEngine } from '../../scene/timeDomain'
import { NonlinearEngine } from '../../sim/nonlinear/engine'
import type { SpeakerScene } from '../../scene/types'
import { computeIr } from './compute'
import { computeNonlinear } from './nlCompute'
import { nonlinearPathData } from './nlMeters'
import { NonlinearRenderer } from './nlRenderer'
import { ATC_3WAY, DOME_NO_XOVER, HORN_PAIR, PORT_ZOO } from './nlScenes'

const FS = 48000
const LONG = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.NL_BENCH === '1'
const SECONDS = LONG ? 3 : 0.25
const KV = 15

const signal = (n: number, phase = 0) =>
  Float32Array.from({ length: n }, (_, i) => {
    const t = i / FS
    return (Math.sin(2 * Math.PI * 40 * t + phase) + Math.sin(2 * Math.PI * 63 * t) + Math.sin(2 * Math.PI * 100 * t + 2 * phase)) / 3
  })

const SCENES: [string, SpeakerScene][] = [
  ['2웨이 예제', TWO_WAY_SEALED],
  ['동축 예제', HIDDEN_WOOFER_COAX],
  ['(11) 포트 동물원', PORT_ZOO],
  ['(19) 3웨이 우퍼 둘', ATC_3WAY],
  ['(16) 혼 둘', HORN_PAIR],
  ['돔 600 W', DOME_NO_XOVER],
]

describe('비선형 부하 표 (정보)', () => {
  it.each(SCENES)('%s', { timeout: 120000 }, (name, scene) => {
    const n = Math.round((SECONDS * FS) / 128) * 128
    const x = signal(n)
    const v = x.map((s) => s * KV)
    // 엔진 모노: 예전 (묶기 없음·예전 뉴턴) → 빠른 뉴턴 → 빠른 뉴턴 + 묶기 (듣기 경로)
    const mono = (merge: boolean, fastNewton: boolean) => {
      const se = createSceneEngine(scene, { fs: FS, merge })
      const engine = fastNewton ? se.engine : NonlinearEngine.fromBlueprint(se.engine.blueprint(), { fastNewton: false })
      const buf = engine.createBuffers(128, 32)
      const t0 = performance.now()
      for (let o = 0; o < n; o += 128) engine.process(v.subarray(o, o + 128), buf, 128)
      const ms = performance.now() - t0
      expect(engine.stats.failures).toBe(0)
      const { ns, nq } = engine.sys
      return `${((100 * ms) / ((1000 * n) / FS)).toFixed(1)} % (상태 ${ns}·비선형 ${nq}, 뉴턴 ${(engine.stats.iterations / engine.stats.samples).toFixed(2)}·분해 ${(engine.stats.jacobians / engine.stats.samples).toFixed(2)})`
    }
    const engines = `예전 ${mono(false, false)} → 빠른 뉴턴 ${mono(false, true)} → + 묶기 ${mono(true, true)}`
    let t0 = 0
    // 렌더러 스테레오 (워크릿과 같은 경로)
    const r = computeIr({ kind: 'ir', id: 1, scene, space: 'freeSpaceDiffraction', fs: FS })
    if (!r.ok) throw new Error(r.problems.join('; '))
    const nl = computeNonlinear({ kind: 'nonlinear', id: 1, scene, space: 'freeSpaceDiffraction', fs: FS, preDelay: r.set.preDelay, n: r.set.n })
    if (!nl.ok) throw new Error(nl.error)
    const ren = new NonlinearRenderer(nonlinearPathData(nl.set).config)
    ren.setKv(KV)
    const xr = signal(n, 0.7)
    const o1 = nl.set.groups.map(() => new Float32Array(128))
    const o2 = nl.set.groups.map(() => new Float32Array(128))
    t0 = performance.now()
    for (let o = 0; o < n; o += 128) ren.process(x.subarray(o, o + 128), xr.subarray(o, o + 128), o1, o2, 128)
    const renMs = performance.now() - t0
    const m = ren.takeMeters()
    const audioMs = (1000 * n) / FS
    console.info(
      `[부하] ${name}: 방사체 ${nl.set.radiatorCount} → FIR ${nl.set.groups.length} | 엔진 모노 ${engines} | ` +
        `렌더러 스테레오 ${((100 * renMs) / audioMs).toFixed(1)} % (뉴턴 ${m.iterations.toFixed(2)}, 예산 넘김 ${(100 * m.degraded).toFixed(2)} %)`,
    )
    expect(m.failures).toBe(0)
  })
})
