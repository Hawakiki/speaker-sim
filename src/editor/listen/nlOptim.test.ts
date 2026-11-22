/**
 * 비선형 듣기 최적화의 정확도 (같은 요소 묶기·빠른 뉴턴·FIR 묶기). 부하 표는 nlPerf.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { HIDDEN_WOOFER_COAX } from '../../scene/examples'
import { createSceneEngine, mergePlan } from '../../scene/timeDomain'
import type { SpeakerScene } from '../../scene/types'
import { NonlinearEngine, type EngineBuffers } from '../../sim/nonlinear/engine'
import { COPPER_MELT_C } from '../../sim/nonlinear/failure'
import { anechoicGroups } from './nlCompute'
import { ATC_3WAY, DOME_600W_VOLTS, DOME_NO_XOVER, PORT_ZOO } from './nlScenes'

const FS = 48000

/** 저역 사인 셋 + 3.1 kHz (트위터·Le 비선형까지 움직임) [V] */
const drive = (n: number, volts: number) =>
  Float64Array.from({ length: n }, (_, i) => {
    const t = i / FS
    return volts * ((Math.sin(2 * Math.PI * 40 * t) + Math.sin(2 * Math.PI * 63 * t) + Math.sin(2 * Math.PI * 100 * t)) / 3 + 0.2 * Math.sin(2 * Math.PI * 3100 * t))
  })

/** 오차 에너지 / 기준 에너지 [dB] (기준이 0 이면 −∞ 대신 −400) */
function diffDb(a: ArrayLike<number>, ref: ArrayLike<number>): number {
  let e = 0
  let s = 0
  for (let k = 0; k < ref.length; k++) {
    e += (a[k] - ref[k]) ** 2
    s += ref[k] ** 2
  }
  return s > 0 ? Math.max(-400, 10 * Math.log10(e / s)) : -400
}

function run(engine: NonlinearEngine, x: Float64Array): EngineBuffers {
  const buf = engine.createBuffers(x.length, 64)
  engine.process(x, buf)
  return buf
}

describe('같은 요소 묶기 계획 (mergePlan)', () => {
  it('설계 (11): 같은 원형 포트 4개 · 크로스오버를 따로 복사한 같은 우퍼 2개를 묶고, 사각 포트·PR·트위터는 혼자', () => {
    const p = mergePlan(PORT_ZOO)
    expect(p.groups.get('port-2')).toEqual(['port-2', 'port-2-2', 'port-2-3', 'port-2-3-2'])
    expect(p.groups.get('driver')).toEqual(['driver', 'driver-2'])
    for (const id of ['port', 'pr', 'driver-3']) expect(p.groups.has(id)).toBe(false)
    // 첫 복사본 부품은 임피던스 1/2, 둘째 복사본은 뺌, 트위터 부품은 그대로
    for (const s of ['L1', 'C2', 'Rs', 'Rp']) {
      expect(p.parts.get(`driver-${s}`)).toBe(2)
      expect(p.parts.get(`driver-2-${s}`)).toBe(0)
      expect(p.parts.has(`driver-3-${s}`)).toBe(false)
    }
  })

  it('설계 (19): − 단자 쪽 크로스오버 복사본 (반전 극성) 도 같은 극성끼리 묶음', () => {
    const p = mergePlan(ATC_3WAY)
    expect(p.groups.get('driver')).toEqual(['driver', 'driver-2'])
    expect(p.groups.get('port')).toEqual(['port', 'port-2'])
    expect(p.groups.has('driver-3')).toBe(false)
  })

  const withPart = (scene: SpeakerScene, id: string, f: (p: SpeakerScene['network']['parts'][number]) => SpeakerScene['network']['parts'][number]): SpeakerScene => ({
    ...scene,
    network: { ...scene.network, parts: scene.network.parts.map((p) => (p.id === id ? f(p) : p)) },
  })
  const withConnector = (scene: SpeakerScene, id: string, f: (c: SpeakerScene['connectors'][number]) => SpeakerScene['connectors'][number]): SpeakerScene => ({
    ...scene,
    connectors: scene.connectors.map((c) => (c.id === id ? f(c) : c)),
  })

  it.each<[string, SpeakerScene]>([
    ['크로스오버 값이 1 % 다름', withPart(PORT_ZOO, 'driver-2-Rs', (p) => (p.kind === 'R' ? { ...p, ohms: p.ohms * 1.01 } : p))],
    // 같은 부품 값이지만 L 과 C 자리를 바꿈 (위상 다름)
    ['크로스오버 연결이 다름', withPart(withPart(PORT_ZOO, 'driver-2-C2', (p) => ({ ...p, a: 'amp', b: 'driver-2.1' })), 'driver-2-L1', (p) => ({ ...p, a: 'driver-2.1', b: 'gnd' }))],
    ['극성 반대 (단자 바꿈)', withConnector(PORT_ZOO, 'driver-2', (c) => (c.kind === 'driver' ? { ...c, terminals: { plus: 'gnd', minus: 'driver-2.3' } } : c))],
    ['뒤집어 붙임 (reversed)', withConnector(PORT_ZOO, 'driver-2', (c) => (c.kind === 'driver' ? { ...c, reversed: true, sideA: c.sideB, sideB: c.sideA } : c))],
  ])('묶지 않음: 우퍼 둘 — %s', (_n, scene) => {
    const p = mergePlan(scene)
    expect(p.groups.has('driver')).toBe(false)
    expect([...p.parts.values()].every((v) => v === 1)).toBe(true)
    // 포트는 그대로 묶음
    expect(p.groups.get('port-2')?.length).toBe(4)
  })

  it('묶지 않음: 포트 길이가 다르면 따로', () => {
    const scene = withConnector(PORT_ZOO, 'port-2-3', (c) => (c.kind === 'port' ? { ...c, length: c.length + 0.001 } : c))
    expect(mergePlan(scene).groups.get('port-2')).toEqual(['port-2', 'port-2-2', 'port-2-3-2'])
  })
})

describe('묶기 = 묶지 않은 엔진 (정확한 등가)', () => {
  // 허용오차 −180 dB (진폭 1e-9): 묶은 회로는 같은 방정식 (복사본 N 개의 흐름이 같음) 이라 남는 차이는
  // 이산화 LU 의 반올림 순서 (상대 ~1e-15·조건수) 와 뉴턴 허용오차 (q 의 상대 1e-10 — 출력에는 그보다 작게) 뿐.
  it.each<[string, SpeakerScene, number]>([
    ['(11) 포트 동물원', PORT_ZOO, 25],
    ['(19) 3웨이 우퍼 둘', ATC_3WAY, 25],
    ['숨은 우퍼 동축', HIDDEN_WOOFER_COAX, 15],
  ])('%s: 큰 신호 (열·도플러 켬) 의 방사체 출력·변위·코일 온도', (name, scene, volts) => {
    const x = drive(FS / 4, volts)
    const a = createSceneEngine(scene, { fs: FS })
    const b = createSceneEngine(scene, { fs: FS, merge: true })
    expect(b.engine.sys.nq).toBeLessThan(a.engine.sys.nq)
    const ra = run(a.engine, x)
    const rb = run(b.engine, x)
    let worst = -400
    a.radiators.forEach((r, j) => {
      expect(b.radiators[j]).toEqual(r)
      worst = Math.max(worst, diffDb(rb.outputs[j], ra.outputs[j]))
    })
    a.drivers.forEach((d, i) => {
      const k = b.drivers.findIndex((x) => x.members.includes(d.id))
      expect(k).toBeGreaterThanOrEqual(0)
      worst = Math.max(worst, diffDb(rb.excursion[k], ra.excursion[i]), diffDb(rb.coilTemp[k], ra.coilTemp[i]))
    })
    console.info(`[묶기] ${name}: 상태 ${a.engine.sys.ns} → ${b.engine.sys.ns}, 비선형 ${a.engine.sys.nq} → ${b.engine.sys.nq}, 최대 차이 ${worst.toFixed(0)} dB`)
    expect(worst).toBeLessThan(-180)
    expect(b.engine.stats.failures).toBe(0)
  })

  it('작은 신호 선형 응답도 같음 (상대 1e-9)', () => {
    const f = [20, 45, 80, 300, 2000, 9000]
    const a = createSceneEngine(PORT_ZOO, { fs: FS }).engine.linearResponse(f).outputs
    const b = createSceneEngine(PORT_ZOO, { fs: FS, merge: true }).engine.linearResponse(f).outputs
    a.forEach((s, j) =>
      f.forEach((_, i) => {
        const m = Math.hypot(s.re[i], s.im[i])
        expect(Math.hypot(b[j].re[i] - s.re[i], b[j].im[i] - s.im[i])).toBeLessThan(1e-9 * m)
      }),
    )
  })
})

describe('빠른 뉴턴 (외삽 초기값 + 지난 LU 코드 반복) = 예전 뉴턴', () => {
  // 두 방식 모두 q 를 상대 1e-10 안으로 푼다 → 출력 차이 ≤ 그 크기 (−200 dB). 여유 두고 −160 dB.
  // 돔 600 W 는 사망 온도 (기본 260 °C) 에 0.2 s 쯤 닿아 끊긴다 → 벽·과열 구간을 비교하려고 사망을 구리 녹는점으로 미룸
  const domeNoDeath: SpeakerScene = {
    ...DOME_NO_XOVER,
    driverModels: DOME_NO_XOVER.driverModels.map((m) => ({ ...m, nonlinear: { ...m.nonlinear, coilFailC: COPPER_MELT_C } })),
  }
  it.each<[string, SpeakerScene, number]>([
    ['(11) 포트 동물원 (묶음)', PORT_ZOO, 25],
    ['돔 600 W (벽·코일 과열)', domeNoDeath, DOME_600W_VOLTS * Math.SQRT2],
  ])('%s', (name, scene, volts) => {
    const x = drive(FS / 4, volts)
    const se = createSceneEngine(scene, { fs: FS, merge: true })
    const ref = NonlinearEngine.fromBlueprint(se.engine.blueprint(), { fastNewton: false })
    const ra = run(ref, x)
    const rb = run(se.engine, x)
    let worst = -400
    ra.outputs.forEach((o, j) => (worst = Math.max(worst, diffDb(rb.outputs[j], o))))
    ra.excursion.forEach((o, j) => (worst = Math.max(worst, diffDb(rb.excursion[j], o))))
    const s0 = ref.stats
    const s1 = se.engine.stats
    console.info(
      `[뉴턴] ${name}: 잔차 계산 ${(s0.iterations / s0.samples).toFixed(2)} → ${(s1.iterations / s1.samples).toFixed(2)} 회/샘플, ` +
        `야코비안 분해 ${(s0.jacobians / s0.samples).toFixed(2)} → ${(s1.jacobians / s1.samples).toFixed(3)} 회/샘플, 최대 차이 ${worst.toFixed(0)} dB`,
    )
    expect(worst).toBeLessThan(-160)
    expect(s1.failures).toBe(0)
    expect(se.engine.isDead(0)).toBe(false)
    // 벽에 부딪히는 극단 (돔 600 W) 은 야코비안이 자주 바뀌어 새로 분해하는 샘플이 늘지만 그래도 예전의 1/4 아래
    expect(s1.jacobians).toBeLessThan(0.3 * s0.jacobians)
  })

  it('코일 사망 뒤 (개방 회로) 도 빠른 뉴턴 = 예전 뉴턴, 같은 샘플에서 죽음', () => {
    const x = drive(FS / 4, DOME_600W_VOLTS * Math.SQRT2)
    const se = createSceneEngine(DOME_NO_XOVER, { fs: FS, merge: true })
    const ref = NonlinearEngine.fromBlueprint(se.engine.blueprint(), { fastNewton: false })
    const ra = run(ref, x)
    const rb = run(se.engine, x)
    expect(se.engine.isDead(0)).toBe(true)
    // 같은 샘플에서 넘음 (넘은 값은 뉴턴 허용오차만큼 다를 수 있음)
    expect(se.engine.deathRise(0)).toBeCloseTo(ref.deathRise(0), 6)
    const first = (b: EngineBuffers) => b.coilTemp[0].findIndex((t) => t >= se.engine.failureRise(0))
    expect(first(rb)).toBe(first(ra))
    expect(diffDb(rb.outputs[0], ra.outputs[0])).toBeLessThan(-160)
    expect(se.engine.stats.failures).toBe(0)
  })

  it('작은 신호 (선형 구간) 는 한 걸음 지름길: 샘플당 잔차 계산 < 1.3 회', () => {
    const se = createSceneEngine(PORT_ZOO, { fs: FS, merge: true })
    run(se.engine, drive(FS / 4, 1e-3))
    const s = se.engine.stats
    expect(s.iterations / s.samples).toBeLessThan(1.3)
  })
})

describe('FIR 묶기 (무향): 엔진 출력이 같은 방사체만', () => {
  it('설계 (11): 방사체 9 → 6 (같은 원형 포트 4개 하나), 도플러가 다른 우퍼 둘은 따로 — 묶음 안 출력은 비트 단위로 같음', () => {
    const se = createSceneEngine(PORT_ZOO, { fs: FS, merge: true })
    const g = anechoicGroups(se)
    expect(g.length).toBe(6)
    const ids = (k: number[]) => k.map((j) => se.radiators[j].connectorId)
    expect(g.map(ids)).toContainEqual(['port-2', 'port-2-2', 'port-2-3', 'port-2-3-2'])
    expect(g.map(ids)).toContainEqual(['driver'])
    expect(g.map(ids)).toContainEqual(['driver-2'])
    const r = run(se.engine, drive(4096, 25))
    for (const k of g) for (const j of k) expect(r.outputs[j]).toEqual(r.outputs[k[0]])
  })
})
