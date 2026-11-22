/**
 * 서라운드 마디 (sim/materials withBreakup·driverCircuit, scene DriverModel.surround, persist) 와
 * 설계 유닛의 장면·비선형 엔진 연결 시험.
 */
import { describe, expect, it } from 'vitest'
import { DESIGN_PRESETS, designDriver } from '.'
import { exportScene, parseScene } from '../editor/persist'
import { EXAMPLE_SCENES, TEMPLATE_SCENES, TWO_WAY_SEALED } from '../scene/examples'
import { sceneField, solveScene } from '../scene/physics'
import { createSceneEngine, sceneCorrection } from '../scene/timeDomain'
import type { DriverModel, SpeakerScene } from '../scene/types'
import { patch } from './designDriver.test'
import BASELINE from './surroundBaseline.json'

const FREQS = Float64Array.from([45, 310, 1234, 2600, 7100, 15500])

/** 큰 밀폐 상자에 유닛 하나, 앰프 직결 */
function single(m: DriverModel): SpeakerScene {
  return {
    version: 1,
    name: 'single',
    enclosures: [{ id: 'box', name: '상자', size: [0.5, 0.6, 0.5], position: [0, 0.3, 0], yawDeg: 0, wall: 0.018, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 'w',
        name: '유닛',
        kind: 'driver',
        modelId: m.id,
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'amp', minus: 'gnd' },
      },
    ],
    network: { ampNode: 'amp', parts: [] },
    drive: TWO_WAY_SEALED.drive,
    listening: { position: [0, 0.3, 1.25] },
    driverModels: [m],
  }
}

const logSpace = (a: number, b: number, n: number) => Float64Array.from({ length: n }, (_, i) => a * (b / a) ** (i / (n - 1)))
const spl = (s: SpeakerScene, f: Float64Array) => {
  const fl = sceneField(solveScene(s, f), s.listening.position)
  return Float64Array.from(f, (_, i) => 20 * Math.log10(Math.hypot(fl.re[i], fl.im[i])))
}
const withoutSurround = (m: DriverModel): DriverModel => {
  const { surround: _s, ...rest } = m
  void _s
  return rest
}
/**
 * 서라운드 마디 공진의 효과 [dB] = 그대로 − 같은 마디를 단단하게 (강성 × 1e6 → 공진이 대역 밖, 질량·면적은 콘 끝에 그대로).
 * 마디가 없을 때와 비교하면 콘 끝 질량이 브레이크업을 바꾸는 몫 (2–3 kHz 에서 ±2–3 dB) 이 섞여서 공진 효과만 따로 본다.
 * 공진 위로는 서라운드가 방사를 멈춰 −20·log(1 − S_n/Sd) 만큼 계단처럼 내려가므로, 딥은 공진 둘레 창 (f 인자) 안에서 찾는다.
 */
function dip(m: DriverModel, f: Float64Array) {
  const a = spl(single(m), f)
  const b = spl(single({ ...m, surround: { ...m.surround!, stiffness: m.surround!.stiffness * 1e6 } }), f)
  let k = 0
  for (let i = 1; i < f.length; i++) if (a[i] - b[i] < a[k] - b[k]) k = i
  return { db: a[k] - b[k], f: f[k], diff: Float64Array.from(a, (x, i) => x - b[i]) }
}

const woofer = designDriver(DESIGN_PRESETS.woofer, { id: 'dw', name: '설계 우퍼' })

describe('서라운드 마디 (sim)', () => {
  it('surround 필드가 없으면 예제·템플릿 장면 결과가 바꾸기 전과 비트 단위로 같음', () => {
    const base = BASELINE as Record<string, number[]>
    // 설계 창 유닛 (surround 필드 있음) 이 든 장면은 서라운드 마디 이전 코드로 낼 수 없으니 비교 대상이 아니다
    const plain = [...EXAMPLE_SCENES, ...TEMPLATE_SCENES].filter((s) => !s.driverModels.some((m) => m.surround))
    expect(plain.length).toBeGreaterThanOrEqual(Object.keys(base).length)
    for (const s of plain) {
      const sol = solveScene(s, FREQS)
      const f = sceneField(sol, s.listening.position)
      expect([...f.re, ...f.im, ...sol.impedanceMag], s.name).toEqual(base[s.name])
    }
  })

  it('고무 반원 엣지 6.5": 서라운드 공진 0.5–2 kHz, 그 근처에서 응답 딥 (≥ 1 dB), 저역은 그대로', () => {
    expect(woofer.derived.surroundResonance).toBeGreaterThan(500)
    expect(woofer.derived.surroundResonance).toBeLessThan(2000)
    const fr = woofer.derived.surroundResonance
    const f = logSpace(0.6 * fr, 1.6 * fr, 120)
    const d = dip(woofer.model, f)
    console.info(`[서라운드] 6.5" 고무 반원: 공진 ${woofer.derived.surroundResonance.toFixed(0)} Hz, 딥 ${d.db.toFixed(1)} dB @ ${d.f.toFixed(0)} Hz`)
    expect(d.db).toBeLessThan(-1)
    expect(d.f).toBeGreaterThan(0.7 * woofer.derived.surroundResonance)
    expect(d.f).toBeLessThan(2 * woofer.derived.surroundResonance)
    // 저주파 (공진 한참 아래) 는 마디가 없을 때와 거의 같음 — 마디 질량·면적이 T/S 에 이미 들어 있음
    const lf = Float64Array.from([40, 80, 150])
    const a = spl(single(woofer.model), lf)
    const b = spl(single(withoutSurround(woofer.model)), lf)
    for (let i = 0; i < lf.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(0.1)
  })

  it('경향: 재질 손실 ↑ → 딥 얕아짐, 폭 좁게 → 공진 ↑, 여러 롤 → 대역 밖 (> 3 kHz)', () => {
    const fr = woofer.derived.surroundResonance
    const f = logSpace(0.6 * fr, 1.6 * fr, 120)
    const m = woofer.model
    const lossy = dip({ ...m, surround: { ...m.surround!, loss: 0.6 } }, f)
    const crisp = dip({ ...m, surround: { ...m.surround!, loss: 0.08 } }, f)
    expect(lossy.db).toBeGreaterThan(crisp.db)
    const narrow = designDriver(patch(DESIGN_PRESETS.woofer, { suspension: { surroundWidth: 0.008 } }), { id: 'n', name: 'n' })
    expect(narrow.derived.surroundResonance).toBeGreaterThan(1.8 * woofer.derived.surroundResonance)
    const multi = designDriver(patch(DESIGN_PRESETS.woofer, { suspension: { surroundProfile: 'multiRoll' } }), { id: 'm', name: 'm' })
    expect(multi.derived.surroundResonance).toBeGreaterThan(3000)
    // 대역 안 (공진 아래) 딥이 고무 반원보다 작음
    const lowBand = logSpace(300, 2500, 120)
    expect(dip(multi.model, lowBand).db).toBeGreaterThan(dip(woofer.model, lowBand).db)
  })

  it('비선형 듣기의 선형 보정 경로 (sceneCorrection.linear) 에도 딥이 들어감', () => {
    const f = Float64Array.from([woofer.derived.surroundResonance * 0.5, ...logSpace(600, 2500, 40)])
    const lin = (m: DriverModel) => {
      const s = single(m)
      const c = sceneCorrection(s, createSceneEngine(s, { fs: 48000 }), f)
      return Float64Array.from(f, (_, i) => 20 * Math.log10(Math.hypot(c.linear.re[i], c.linear.im[i])))
    }
    const a = lin(woofer.model)
    const b = lin({ ...woofer.model, surround: { ...woofer.model.surround!, stiffness: woofer.model.surround!.stiffness * 1e6 } })
    const worst = Math.min(...a.map((x, i) => x - b[i]))
    expect(worst).toBeLessThan(-1)
  })
})

describe('DriverModel.surround 저장 (persist)', () => {
  const scene = single(woofer.model)
  it('내보내기 → 읽기 왕복에서 값 그대로', () => {
    const r = parseScene(JSON.parse(exportScene(scene)))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.scene.driverModels[0].surround).toEqual(woofer.model.surround)
  })
  it('면적 ≥ Sd · 음수 손실은 거부', () => {
    const bad = (s: Partial<NonNullable<DriverModel['surround']>>) =>
      parseScene(JSON.parse(exportScene({ ...scene, driverModels: [{ ...woofer.model, surround: { ...woofer.model.surround!, ...s } }] })))
    expect(bad({ area: woofer.model.ts.Sd }).ok).toBe(false)
    expect(bad({ loss: -0.1 }).ok).toBe(false)
    expect(bad({ mass: 0 }).ok).toBe(false)
  })
})

describe('설계 유닛을 비선형 엔진에', () => {
  it.each(['woofer', 'tweeter'] as const)('%s: 큰 신호 사인을 돌려도 수렴 실패 없음, 변위가 Xmax 를 넘어 Xmech 근처에서 멈춤', (id) => {
    const r = designDriver(DESIGN_PRESETS[id], { id: 'd', name: id })
    const s = single(r.model)
    const fs = 48000
    const se = createSceneEngine(s, { fs })
    const f0 = id === 'woofer' ? 30 : Math.round(r.derived.Fs)
    const volts = id === 'woofer' ? 20 : 12
    const n = fs / 2
    const x = Float64Array.from({ length: n }, (_, i) => volts * Math.SQRT2 * Math.sin((2 * Math.PI * f0 * i) / fs) * Math.min(1, i / 2000))
    const buf = se.engine.createBuffers(n, 64)
    se.engine.process(x, buf)
    expect(se.engine.stats.failures).toBe(0)
    let peak = 0
    for (const v of buf.excursion[0]) {
      expect(Number.isFinite(v)).toBe(true)
      peak = Math.max(peak, Math.abs(v))
    }
    for (const v of buf.outputs[0]) expect(Number.isFinite(v)).toBe(true)
    console.info(`[엔진] ${id}: ${volts} V ${f0} Hz → 변위 ${(peak * 1e3).toFixed(2)} mm (Xmax ${(r.derived.Xmax * 1e3).toFixed(2)}, Xmech ${(r.derived.Xmech * 1e3).toFixed(2)})`)
    expect(peak).toBeGreaterThan(r.derived.Xmax)
    expect(peak).toBeLessThan(1.3 * r.derived.Xmech)
  })
})
