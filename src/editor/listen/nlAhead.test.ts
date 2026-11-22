import { describe, expect, it } from 'vitest'
import { pinkNoise } from '../../audio/signals'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { computeIr } from './compute'
import { AHEAD_CHUNK, AheadPlayer, AheadRenderer, aheadLead, AHEAD_LEAD_S, AHEAD_MAX_LEAD_S, type AheadChunk } from './nlAhead'
import { computeNonlinear, type NonlinearSet } from './nlCompute'
import { nonlinearPathData } from './nlMeters'
import { NonlinearRenderer } from './nlRenderer'
import { VENTED_SUB_2PORT } from './nlScenes'

const FS = 48000

function nlSet(scene = TWO_WAY_SEALED): NonlinearSet {
  const r = computeIr({ kind: 'ir', id: 1, scene, space: 'freeSpaceDiffraction', fs: FS })
  if (!r.ok) throw new Error(r.problems.join('; '))
  const nl = computeNonlinear({ kind: 'nonlinear', id: 1, scene, space: 'freeSpaceDiffraction', fs: FS, preDelay: r.set.preDelay, n: r.set.n })
  if (!nl.ok) throw new Error(nl.error)
  return nl.set
}

/** 실시간 렌더러로 입력 L·R 전체 (128 블록) → 묶음 g 의 왼쪽·오른쪽 */
function realtime(set: NonlinearSet, L: Float32Array, R: Float32Array, kv: number) {
  const ren = new NonlinearRenderer(nonlinearPathData(set).config)
  ren.setKv(kv)
  // k_v 를 먼저 올려 둔다 (0 입력 블록 — 엔진 상태는 0 그대로)
  const z = new Float32Array(128)
  const zo = () => set.groups.map(() => new Float32Array(128))
  ren.process(z, z, zo(), zo(), 128)
  const outL = set.groups.map(() => new Float32Array(L.length))
  const outR = set.groups.map(() => new Float32Array(L.length))
  for (let o = 0; o < L.length; o += 128) {
    const sub = (a: Float32Array[]) => a.map((x) => x.subarray(o, o + 128))
    ren.process(L.subarray(o, o + 128), R.subarray(o, o + 128), sub(outL), sub(outR), 128)
  }
  return { outL, outR }
}

/** 덩어리들 → 묶음별 왼쪽·오른쪽 이어 붙임 */
function joined(chunks: readonly AheadChunk[], groups: number) {
  const n = chunks.reduce((s, c) => s + c.n, 0)
  const L = Array.from({ length: groups }, () => new Float32Array(n))
  const R = Array.from({ length: groups }, () => new Float32Array(n))
  for (const c of chunks)
    for (let g = 0; g < groups; g++) {
      L[g].set(c.data.subarray(2 * g * c.stride, 2 * g * c.stride + c.n), c.index)
      R[g].set(c.data.subarray((2 * g + 1) * c.stride, (2 * g + 1) * c.stride + c.n), c.index)
    }
  return { L, R }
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

describe('미리 계산 렌더러 (작업 스레드)', () => {
  it('음원 위치·반복 접기·시작 페이드를 재생기처럼 따라가고, 결과 = 같은 입력의 실시간 렌더러 (−150 dB)', () => {
    // 허용오차: 두 경로는 같은 렌더러·같은 입력이고 다른 것은 뉴턴 이력 (외삽 시작점) 뿐 → 둘 다 q 상대 1e-10 안 (−200 dB)
    const set = nlSet(VENTED_SUB_2PORT)
    const src = { L: pinkNoise(FS, FS, 3, 0.5), R: pinkNoise(FS, FS, 4, 0.5) }
    const at = 30000
    const loop = { start: 20000, end: 36000 }
    const fade = 576
    const ar = new AheadRenderer(nonlinearPathData(set).config)
    ar.setSource(src)
    ar.start({ gen: 1, at, loop, fade, kv: 30, chuff: false })
    const chunks: AheadChunk[] = []
    for (let k = 0; k < 12; k++) chunks.push(ar.render())
    const n = 12 * AHEAD_CHUNK
    // 재생기가 내는 입력: at 부터, 36000 에서 20000 으로 접고, 처음 fade 샘플 동안 올림
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    let pos = at
    for (let t = 0; t < n; t++) {
      if (pos >= loop.end) pos = loop.start
      const g = Math.min(1, t / fade)
      L[t] = src.L[pos] * g
      R[t] = src.R[pos] * g
      pos++
    }
    const ref = realtime(set, L, R, 30)
    const got = joined(chunks, set.groups.length)
    for (let g = 0; g < set.groups.length; g++) {
      expect(errDb(got.L[g], ref.outL[g])).toBeLessThan(-150)
      expect(errDb(got.R[g], ref.outR[g])).toBeLessThan(-150)
    }
    expect(chunks.every((c) => !c.last)).toBe(true)
  })

  it('음량 바꿈: 저장 상태로 되돌려 다시 계산 = 처음부터 그 위치에서 음량을 바꾼 계산 (비트 단위)', () => {
    const set = nlSet()
    const src = { L: pinkNoise(FS / 2, FS, 5, 0.5), R: null }
    const mk = () => {
      const ar = new AheadRenderer(nonlinearPathData(set).config)
      ar.setSource(src)
      ar.start({ gen: 1, at: 0, loop: null, fade: 576, kv: 5, chuff: true })
      return ar
    }
    // A: 4 덩어리를 k_v 5 로 계산해 둔 뒤, 재생 위치 1000 + 여유 → 덩어리 2 경계부터 k_v 20 으로 다시
    const a = mk()
    for (let k = 0; k < 4; k++) a.render()
    a.setPlayed(1000)
    const from = a.change(AHEAD_CHUNK + 1, (r) => r.setKv(20))
    expect(from).toBe(2 * AHEAD_CHUNK)
    const ra = [a.render(), a.render()]
    // B: 덩어리 0·1 은 k_v 5, 그다음부터 k_v 20
    const b = mk()
    b.render()
    b.render()
    b.ren.setKv(20)
    const rb = [b.render(), b.render()]
    ra.forEach((c, i) => {
      expect(c.index).toBe(rb[i].index)
      expect(c.data).toEqual(rb[i].data)
    })
  })

  it('반복 없음: 음원 끝 뒤 꼬리까지 계산하면 마지막 덩어리 표시 후 멈춤, 너무 앞서면 쉼', () => {
    const set = nlSet()
    const ar = new AheadRenderer(nonlinearPathData(set).config)
    ar.setSource({ L: new Float32Array(10000).fill(0.1), R: null })
    ar.start({ gen: 1, at: 0, loop: null, fade: 1, kv: 1, chuff: true })
    let last: AheadChunk | null = null
    for (let k = 0; k < 100 && ar.needed; k++) last = ar.render()
    expect(last?.last).toBe(true)
    expect(ar.needed).toBe(false)
    // 1 s 꼬리 + 10000 샘플 → 덩어리 ⌈(10000 + 48000)/2048⌉
    expect(last!.index / AHEAD_CHUNK + 1).toBe(Math.ceil((10000 + FS) / AHEAD_CHUNK))
    // 반복 재생은 앞섬 한도에서 쉰다
    ar.start({ gen: 2, at: 0, loop: { start: 0, end: 10000 }, fade: 1, kv: 1, chuff: true })
    let k = 0
    while (ar.needed && k++ < 1000) ar.render()
    expect(ar.lead).toBeGreaterThanOrEqual(AHEAD_MAX_LEAD_S)
    expect(ar.lead).toBeLessThan(AHEAD_MAX_LEAD_S + AHEAD_CHUNK / FS + 1e-9)
    ar.setPlayed(FS)
    expect(ar.needed).toBe(true)
  })

  it('시작 지연: 계산이 실시간보다 넉넉히 빠르면 0.25 s, 느리면 앞으로 30 초를 끊기지 않게 (한도 안)', () => {
    expect(aheadLead(null)).toBe(AHEAD_LEAD_S)
    expect(aheadLead(0.4)).toBe(AHEAD_LEAD_S)
    expect(aheadLead(1.1)).toBeCloseTo(AHEAD_LEAD_S + 30 * 0.1 + 0.25, 9)
    expect(aheadLead(5)).toBe(AHEAD_MAX_LEAD_S - 1)
  })
})

/** 시험용 덩어리: 묶음 하나, 값 = 시간선 위치 (왼쪽), −위치 (오른쪽) */
function ramp(gen: number, index: number, n: number, last = false): AheadChunk {
  const data = new Float32Array(2 * n)
  for (let i = 0; i < n; i++) {
    data[i] = index + i
    data[n + i] = -(index + i)
  }
  const meter = {} as AheadChunk['meter']
  return { kind: 'chunk', gen, index, n, stride: n, data, motion: new Float32Array(0), meter, ms: 1, last }
}

function play(p: AheadPlayer, from: number, n: number) {
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  for (let o = 0; o < n; o += 128) p.render(from + o, 128, [L.subarray(o, o + 128)], [R.subarray(o, o + 128)])
  return { L, R }
}

describe('미리 계산 재생기 (워크릿)', () => {
  it('시작 프레임에 시간선 0 을 맞춰 내보내고, 모자라면 0·모자람 셈, 다 재생한 덩어리는 계기로', () => {
    const p = new AheadPlayer(1, 64)
    p.push(ramp(1, 0, 256)) // 시작 메시지보다 먼저 온 덩어리
    p.play(1, 1000)
    const { L, R } = play(p, 896, 512)
    // 1000 전은 0, 1000 부터 0,1,2,… (256 개), 그 뒤는 모자람
    expect(L[103]).toBe(0)
    expect(L[104]).toBe(0)
    expect(L[105]).toBe(1)
    expect(R[105 + 200]).toBe(-201)
    expect(L[104 + 256]).toBe(0)
    expect(p.underrun).toBe(512 - 104 - 256)
    const t = p.take()
    expect(t.started.map((s) => s.frame)).toEqual([1000])
    expect(t.finished.map((s) => s.frame)).toEqual([1000])
  })

  it('다시 계산한 덩어리는 같은 세대의 겹치는 뒤쪽을 갈아 끼움', () => {
    const p = new AheadPlayer(1, 64)
    p.play(1, 0)
    p.push(ramp(1, 0, 512))
    const fresh = ramp(1, 300, 512)
    fresh.data.fill(7, 0, 512)
    p.push(fresh)
    const { L } = play(p, 0, 1024)
    expect(L[299]).toBe(299)
    expect(L[300]).toBe(7)
    expect(L[811]).toBe(7)
    expect(p.underrun).toBe(1024 - 812)
  })

  it('탐색: 옛 재생은 멈춤 프레임부터 fade 샘플 동안 내려가고 새 재생이 새 시작 프레임부터 더해짐, 마지막 덩어리 뒤는 모자람 아님', () => {
    const p = new AheadPlayer(1, 100)
    p.play(1, 0)
    p.push(ramp(1, 0, 4096))
    p.stop(1000)
    p.play(2, 1050)
    const c2 = ramp(2, 0, 512, true)
    c2.data.fill(1000, 0, 512)
    p.push(c2)
    const { L } = play(p, 0, 2048)
    expect(L[999]).toBe(999)
    expect(L[1000]).toBeCloseTo(1000, 3)
    expect(L[1049]).toBeCloseTo(1049 * (1 - 49 / 100), 2)
    expect(L[1050]).toBeCloseTo(1050 * (1 - 50 / 100) + 1000, 2)
    expect(L[1100]).toBe(1000)
    expect(L[1050 + 512]).toBe(0)
    expect(p.underrun).toBe(0)
    expect(p.gen).toBe(2)
  })
})
