/**
 * 링크위츠 변환 DSP 블록: 전달함수 성질, 저장, 편집 검사, "지금 상자 값" 이 실제 장면 응답과 맞는지,
 * 그리고 목표로 옮긴 뒤 장면 응답이 목표 공진에서 −3 dB (Q 0.707) 가 되는지.
 */
import { describe, expect, it } from 'vitest'
import { addDspBlock, checkDspBlock, defaultDspBlock, sealedBoxResonance, updateDspBlock } from '../editor/dspOps'
import { exportScene, importSceneJson } from '../editor/persist'
import { dspBlockResponse, linkwitzBoostDb } from './dsp'
import { DRIVER_LIBRARY } from './examples'
import { sceneField, solveScene } from './physics'
import type { DspBlock, SpeakerScene } from './types'

type LinkwitzBlock = Extract<DspBlock, { kind: 'linkwitz' }>
const LT = (freq: number, q: number, targetFreq: number, targetQ: number): LinkwitzBlock => ({ kind: 'linkwitz', freq, q, targetFreq, targetQ })
const w = (f: number) => 2 * Math.PI * f

/** 밀폐 상자 하나에 PB-165 하나, 액티브 채널 하나 (흡음재 없음) */
function sealed(): SpeakerScene {
  const m = DRIVER_LIBRARY.find((x) => x.id === 'pb165')!
  return {
    version: 1,
    name: '밀폐 우퍼',
    enclosures: [{ id: 'box', name: '상자', size: [0.3, 0.4, 0.3], position: [0, 0.2, 0], yawDeg: 0, wall: 0.018, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 'w',
        name: '우퍼',
        kind: 'driver',
        modelId: m.id,
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'amp', minus: 'gnd' },
      },
    ],
    network: { ampNode: 'amp', parts: [], channels: [{ id: 'ch1', name: '우퍼', node: 'amp', dsp: [], gainDb: 0, delay: 0, invert: false }] },
    drive: { voltage: 2.83, amplifier: { dampingFactor: 1000 }, cable: null },
    listening: { position: [0, 0.2, 1] },
    driverModels: [m],
  }
}

/** 장면 SPL [dB] (반공간, 회절 없음 — 상자 공진만 보려고) */
function spl(s: SpeakerScene, freqs: readonly number[]): number[] {
  const f = Float64Array.from(freqs)
  const fl = sceneField(solveScene(s, f), s.listening.position)
  return [...f.keys()].map((i) => 20 * Math.log10(Math.hypot(fl.re[i], fl.im[i])))
}

describe('링크위츠 변환', () => {
  it('저음 끝 게인 (f₀/f_p)², 고음 끝 1, 목표 = 지금이면 어디서나 1', () => {
    const b = LT(70, 1.1, 35, 0.707)
    expect(20 * Math.log10(dspBlockResponse(b, w(0.5)).abs())).toBeCloseTo(linkwitzBoostDb(b), 2)
    expect(linkwitzBoostDb(b)).toBeCloseTo(40 * Math.log10(2), 12)
    expect(dspBlockResponse(b, w(20000)).abs()).toBeCloseTo(1, 3)
    for (const f of [10, 50, 70, 200, 5000]) {
      const h = dspBlockResponse(LT(70, 1.1, 70, 1.1), w(f))
      expect(h.re).toBeCloseTo(1, 12)
      expect(h.im).toBeCloseTo(0, 12)
    }
  })

  it('편집 검사: 저음 끝 게인 ±24 dB 넘으면 막음, 기본 블록은 소리 변화 없음', () => {
    expect(() => checkDspBlock(LT(80, 1, 20, 0.707))).toThrow(/저음 끝 게인/)
    expect(() => checkDspBlock(LT(80, 1, 40, 0.707))).not.toThrow()
    const d = defaultDspBlock('linkwitz')
    expect(d).toMatchObject({ kind: 'linkwitz', freq: 60, targetFreq: 60, q: 0.707, targetQ: 0.707 })
  })

  it('저장·불러오기 왕복', () => {
    const s = addDspBlock(sealed(), 'ch1', LT(68, 1.2, 40, 0.6))
    const r = importSceneJson(exportScene(s))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.scene.network.channels![0].dsp[0]).toEqual(LT(68, 1.2, 40, 0.6))
  })

  it('"지금 상자 값" 이 장면 응답과 맞음: 공진에서 상대 레벨 ≈ 20·log(Qtc), 목표로 옮기면 목표에서 ≈ −3 dB', () => {
    const s = sealed()
    const box = sealedBoxResonance(s, s.network.channels![0])
    if (!box.ok) throw new Error(box.reason)
    expect(box.basis).toBe('box')
    const ref = (x: SpeakerScene) => spl(x, [6 * box.f])[0]
    // 변환 전: 공진에서 2차 하이패스의 Q 만큼
    const before = spl(s, [box.f])[0] - ref(s)
    console.info(`[링크위츠] 밀폐 fc ${box.f.toFixed(1)} Hz, Qtc ${box.q.toFixed(3)} → 장면 응답 fc 에서 ${before.toFixed(2)} dB (단순 공식 ${(20 * Math.log10(box.q)).toFixed(2)} dB)`)
    expect(Math.abs(before - 20 * Math.log10(box.q))).toBeLessThan(1)
    // 목표: 공진을 2/3 로, Q 0.707
    const fp = (box.f * 2) / 3
    let t = addDspBlock(s, 'ch1', defaultDspBlock('linkwitz'))
    t = updateDspBlock(t, 'ch1', 0, { freq: box.f, q: box.q })
    t = updateDspBlock(t, 'ch1', 0, { targetFreq: fp, targetQ: 0.707 })
    const after = spl(t, [fp])[0] - ref(t)
    console.info(`[링크위츠] 목표 ${fp.toFixed(1)} Hz 에서 ${after.toFixed(2)} dB`)
    expect(Math.abs(after + 3.01)).toBeLessThan(1)
  })

  it('뒤가 자체 밀폐인 유닛은 유닛 값 그대로 (fc = Fs, Q = Qts), 드라이버 없는 채널은 이유', () => {
    const s = sealed()
    const own: SpeakerScene = { ...s, driverModels: s.driverModels.map((m) => ({ ...m, sealedRear: true })) }
    const r = sealedBoxResonance(own, own.network.channels![0])
    const ts = s.driverModels[0].ts
    expect(r).toMatchObject({ ok: true, basis: 'sealedRear', f: ts.Fs })
    if (r.ok) expect(r.q).toBeCloseTo((ts.Qms * ts.Qes) / (ts.Qms + ts.Qes), 12)
    const empty = sealedBoxResonance(s, { ...s.network.channels![0], node: 'nowhere' })
    expect(empty).toMatchObject({ ok: false })
    if (!empty.ok) expect(empty.reason).toMatch(/바로 물린 드라이버가 없습니다/)
  })

  it('지금 상자 값은 밀폐형 유닛 하나가 채널에 바로 물렸을 때만 (포트가 있으면 이유)', () => {
    const s = sealed()
    const vented: SpeakerScene = {
      ...s,
      connectors: [
        ...s.connectors,
        {
          id: 'p',
          name: '포트',
          kind: 'port',
          mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.12] },
          sideA: { kind: 'outside' },
          sideB: { kind: 'chamber', chamberId: 'main' },
          crossSection: { shape: 'round', diameter: 0.05 },
          length: 0.1,
          flare: 0,
        } as SpeakerScene['connectors'][number],
      ],
    }
    const r = sealedBoxResonance(vented, vented.network.channels![0])
    expect(r).toMatchObject({ ok: false })
    if (!r.ok) expect(r.reason).toMatch(/포트/)
  })
})
