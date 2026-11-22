/**
 * 듣기 경로의 코일 사망: 실시간 렌더러 = 미리 계산 (사망 시점 포함), 수리, 사망 이어 받기 (설계 바꿈), 사건 찾기, 보호 계기.
 */
import { describe, expect, it } from 'vitest'
import { pinkNoise } from '../../audio/signals'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { wattsToVolts } from '../../scene/klippel'
import { computeIr } from './compute'
import { AHEAD_CHUNK, AheadRenderer, type AheadChunk } from './nlAhead'
import { computeNonlinear, type NonlinearSet } from './nlCompute'
import { coilRows, deadArray, newDeaths, nonlinearPathData, rememberDead } from './nlMeters'
import { NonlinearRenderer } from './nlRenderer'
import { DOME_NO_XOVER } from './nlScenes'

const FS = 48000

function nlSet(scene = DOME_NO_XOVER): NonlinearSet {
  const r = computeIr({ kind: 'ir', id: 1, scene, space: 'freeSpaceDiffraction', fs: FS })
  if (!r.ok) throw new Error(r.problems.join('; '))
  const nl = computeNonlinear({ kind: 'nonlinear', id: 1, scene, space: 'freeSpaceDiffraction', fs: FS, preDelay: r.set.preDelay, n: r.set.n })
  if (!nl.ok) throw new Error(nl.error)
  return nl.set
}

/** 입력 (모노, 128 블록) → 묶음 0 출력, 블록마다 죽었는지 */
function render(ren: NonlinearRenderer, groups: number, x: Float32Array) {
  const out = new Float32Array(x.length)
  const o1 = Array.from({ length: groups }, () => new Float32Array(128))
  const o2 = Array.from({ length: groups }, () => new Float32Array(128))
  let deadBlock = -1
  for (let o = 0; o < x.length; o += 128) {
    ren.process(x.subarray(o, o + 128), null, o1, o2, 128)
    out.set(o1[0], o)
    if (deadBlock < 0 && ren.engines[0].isDead(0)) deadBlock = o / 128
  }
  return { out, deadBlock }
}

function errDb(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let e = 0
  let s = 0
  for (let k = 0; k < b.length; k++) {
    e += (a[k] - b[k]) ** 2
    s += b[k] ** 2
  }
  return s > 0 ? 10 * Math.log10(e / s + 1e-40) : -400
}

describe('듣기: 코일 사망', () => {
  // TW-25 크로스오버 없이 100 W (8 Ω) 분홍 잡음 — k_v = V RMS / 음원 RMS
  const V = wattsToVolts(100)
  const src = pinkNoise(FS, FS, 11, 0.25)
  const kv = V / 0.25

  it('실시간 렌더러 = 미리 계산 (같은 덩어리에서 죽고 그 뒤 소리 0, −150 dB)', () => {
    const set = nlSet()
    const ren = new NonlinearRenderer(nonlinearPathData(set).config)
    ren.setKv(kv)
    ren.loadState({ ...ren.saveState(), scalars: [kv, kv, 0, 0, 1] })
    // 미리 계산의 시작 올림 (fade 1 샘플 = 첫 샘플 0) 과 같은 입력
    const x = src.slice()
    x[0] = 0
    const rt = render(ren, set.groups.length, x)
    expect(rt.deadBlock).toBeGreaterThan(0)
    const ar = new AheadRenderer(nonlinearPathData(set).config)
    ar.setSource({ L: src, R: null })
    ar.start({ gen: 1, at: 0, loop: null, fade: 1, kv, chuff: true })
    const chunks: AheadChunk[] = []
    while (ar.index < src.length) chunks.push(ar.render())
    const ah = new Float32Array(src.length)
    for (const c of chunks) ah.set(c.data.subarray(0, Math.min(c.n, src.length - c.index)), c.index)
    expect(errDb(ah, rt.out)).toBeLessThan(-150)
    // 죽은 덩어리의 계기에 사망이 실림
    const k = chunks.findIndex((c) => c.meter.dead[0] > 0)
    expect(k).toBe(Math.floor((rt.deadBlock * 128) / AHEAD_CHUNK))
    expect(chunks[k].meter.dead[1]).toBe(chunks[k].meter.dead[0])
    // 죽고 50 ms 뒤부터 소리 ≈ 0
    const after = rt.out.subarray((rt.deadBlock + 20) * 128)
    expect(Math.max(...after.map(Math.abs))).toBeLessThan(1e-7 * Math.max(...rt.out.map(Math.abs)))
  })

  it('수리 = 새 유닛: 살아나 소리가 다시 나고, 미리 계산도 같은 위치부터 같은 결과', () => {
    const set = nlSet()
    const ren = new NonlinearRenderer(nonlinearPathData(set).config)
    ren.setKv(kv)
    render(ren, set.groups.length, src)
    expect(ren.engines[0].isDead(0)).toBe(true)
    ren.repair()
    expect(ren.engines.every((e) => !e.isDead(0) && e.coilTemperature(0) === 0)).toBe(true)
    const quiet = pinkNoise(128 * 94, FS, 12, 0.25)
    ren.setKv(kv / 30)
    const r = render(ren, set.groups.length, quiet)
    expect(r.deadBlock).toBe(-1)
    expect(Math.max(...r.out.map(Math.abs))).toBeGreaterThan(0)
    // 미리 계산: 수리 명령은 재생 위치 + 여유 뒤 덩어리 경계부터 (그 앞은 이미 계산한 죽은 소리)
    const ar = new AheadRenderer(nonlinearPathData(set).config)
    ar.setSource({ L: src, R: null })
    ar.start({ gen: 1, at: 0, loop: null, fade: 1, kv, chuff: true })
    for (let i = 0; i < 20; i++) ar.render()
    ar.setPlayed(15 * AHEAD_CHUNK)
    const from = ar.change(16 * AHEAD_CHUNK, (x) => x.repair())
    expect(from).toBe(16 * AHEAD_CHUNK)
    const next = ar.render()
    expect(next.meter.dead[0]).toBe(0)
  })

  it('설계를 바꿔도 탄 코일은 그대로 (사망 기억 → 새 엔진 initialDead), 앞 상태와 비교해 새 사건만', () => {
    const set = nlSet()
    const ren = new NonlinearRenderer(nonlinearPathData(set).config)
    ren.setKv(kv)
    render(ren, set.groups.length, src)
    const f = ren.takeMeters()
    expect(newDeaths(set, null, f)).toEqual([{ index: 0, side: 'both', rise: f.dead[0] }])
    expect(newDeaths(set, f.dead, f)).toEqual([])
    const mem = rememberDead(new Map(), set, f)
    expect(mem.get('tweeter')?.[0]).toBe(f.dead[0])
    const data = nonlinearPathData(set, null, mem)
    expect(data.config.initialDead?.left[0]).toBe(f.dead[0])
    const again = new NonlinearRenderer(data.config)
    expect(again.engines[0].isDead(0)).toBe(true)
    // 새 엔진의 첫 묶음: 기억 (deadArray) 과 같으면 새 사건 아님
    again.setKv(kv)
    render(again, set.groups.length, src.subarray(0, 1280))
    expect(newDeaths(set, deadArray(set, mem), again.takeMeters())).toEqual([])
    const row = coilRows(set, f)[0]
    expect(row.state).toBe('dead')
    expect(row.deathC).toBeCloseTo(row.failC, 1)
  })

  it('보호를 켜면 같은 입력에서 죽지 않고, 계기가 줄인 양과 까닭 (편심·열) 을 알림', () => {
    const set = nlSet()
    const ren = new NonlinearRenderer({ ...nonlinearPathData(set).config, protection: true })
    expect(ren.protection).toBe(true)
    ren.setKv(kv)
    const r = render(ren, set.groups.length, src)
    expect(r.deadBlock).toBe(-1)
    const f = ren.takeMeters()
    expect(f.protect[0]).toBeLessThan(0.9)
    expect(Math.min(f.protectThermal[0], f.protectExcursion[0])).toBeLessThanOrEqual(f.protect[0] + 1e-6)
    ren.setProtection(false)
    expect(ren.takeMeters().protect[0]).toBe(1)
  })

  it('2웨이 패시브 보호: 입력이 하나라 상자 전체를 같이 줄임 (우퍼 줄임 = 트위터 줄임)', () => {
    const set = nlSet(TWO_WAY_SEALED)
    expect(set.blueprint.feed).toEqual([[0], [0]])
    const ren = new NonlinearRenderer({ ...nonlinearPathData(set).config, protection: true })
    const ti = set.drivers.findIndex((d) => d.id === 'tweeter')
    for (const e of ren.engines) e.setTemperature(ti, 200, 0)
    ren.setKv(1)
    render(ren, set.groups.length, pinkNoise(1280, FS, 3, 0.1))
    const f = ren.takeMeters()
    expect(f.protect[ti]).toBeLessThan(1)
    expect(f.protect[1 - ti]).toBeCloseTo(f.protect[ti], 9)
    expect(f.protectThermal[1 - ti]).toBe(1)
  })
})
