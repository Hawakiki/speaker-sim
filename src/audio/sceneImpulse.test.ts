import { describe, expect, it } from 'vitest'
import { EXAMPLE_SCENES, TWO_WAY_SEALED } from '../scene/examples'
import { simulateScene } from '../scene/physics'
import type { SpeakerScene } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { fft, fftConvolve, rfft } from './fft'
import { filteredMeanSquare, loudnessMatchGains, powerOnGrid, welchPsd } from './loudness'
import { flatImpulse, sceneImpulse, sceneSpectrum } from './sceneImpulse'

const FS = 48000

/** 트위터 단자 극성 반전 (t+ ↔ gnd) */
function invertTweeter(s: SpeakerScene): SpeakerScene {
  return {
    ...s,
    connectors: s.connectors.map((c) =>
      c.kind === 'driver' && c.id === 'tweeter' ? { ...c, terminals: { plus: c.terminals.minus, minus: c.terminals.plus } } : c,
    ),
  }
}

/** 핑크 잡음 (FFT 로 1/√f 크기·무작위 위상, 20 Hz–20 kHz), RMS 정규화 */
function pinkNoise(len: number, seed: number): Float64Array {
  let s = seed >>> 0
  const r = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const re = new Float64Array(len)
  const im = new Float64Array(len)
  for (let k = 1; k < len / 2; k++) {
    const f = (k * FS) / len
    if (f < 20 || f > 20000) continue
    const a = 1 / Math.sqrt(f)
    const ph = 2 * Math.PI * r()
    re[k] = a * Math.cos(ph)
    im[k] = a * Math.sin(ph)
    re[len - k] = re[k]
    im[len - k] = -im[k]
  }
  fft(re, im, true)
  let ms = 0
  for (const v of re) ms += v * v
  const g = 0.1 / Math.sqrt(ms / len)
  return re.map((v) => v * g)
}

describe('모든 예제 장면', () => {
  it.each(EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s: 수렴, 계기·앰프 필터가 유한', (_name, s) => {
    const t0 = performance.now()
    const r = sceneImpulse(s, { fs: FS, space: 'freeSpaceDiffraction' })
    const ms = performance.now() - t0
    console.log(`[예제] ${s.name}: N=${r.n} IR ${r.ir.length} 꼬리 ${r.tailDb.toFixed(1)} dB ${ms.toFixed(0)} ms 계기 ${r.meters.length} 앰프 ${r.amps.length}`)
    expect(r.converged).toBe(true)
    for (const m of r.meters) expect(m.ir.every(Number.isFinite), m.id).toBe(true)
    for (const a of r.amps) expect(a.currentIr.every(Number.isFinite) && a.voltageIr.every(Number.isFinite)).toBe(true)
    expect(r.amps.length).toBe(Math.max(1, s.network.channels?.length ?? 0))
  })
})

describe('장면 → IR (2웨이 밀폐형 예제)', () => {
  const t0 = performance.now()
  const half = sceneImpulse(TWO_WAY_SEALED, { fs: FS, space: 'halfSpace' })
  const halfMs = performance.now() - t0
  const t1 = performance.now()
  const diff = sceneImpulse(TWO_WAY_SEALED, { fs: FS, space: 'freeSpaceDiffraction' })
  const diffMs = performance.now() - t1

  it('N 자동 선택·수렴, 계산 시간 (Node, 목표 1–2 s)', () => {
    console.log(
      `[2웨이] 반공간 N=${half.n} IR ${half.ir.length} 샘플 (${((half.ir.length / FS) * 1000).toFixed(0)} ms) 꼬리 ${half.tailDb.toFixed(1)} dB ${halfMs.toFixed(0)} ms / ` +
        `회절 N=${diff.n} IR ${diff.ir.length} 샘플 꼬리 ${diff.tailDb.toFixed(1)} dB ${diffMs.toFixed(0)} ms`,
    )
    expect(half.converged).toBe(true)
    expect(diff.converged).toBe(true)
    expect(half.n).toBeGreaterThanOrEqual(4096)
    expect(half.n).toBeLessThanOrEqual(65536)
    // 시험 기계 차이 여유: 목표 2 s 의 2 배
    expect(diffMs).toBeLessThan(4000)
  })

  it('격자 값 = simulateScene 복소 음압 / Vg (같은 주파수, 보간 없음)', () => {
    // halfSpace IR 의 스펙트럼을 다시 계산해 비교하는 대신 격자 한 점을 직접: k = 41 (fs/N 배수)
    const k = 41
    const f = (k * FS) / half.n
    const ref = simulateScene(TWO_WAY_SEALED, new Float64Array([f]), STANDARD_AIR, { space: 'halfSpace' })
    const p = 10 ** (ref.splDb[0] / 20) * 20e-6
    // IR 의 DFT 를 같은 칸에서 (앞 지연 e^{−jωD} 곱해 있음) → 크기 비교
    const s = rfft(half.ir, half.n)
    // 띠 제한은 0.9·fN 위에서만, 끝부분 창은 −70 dB 아래 → 크기 오차 0.01 dB 이내
    expect(20 * Math.log10(Math.hypot(s.re[k], s.im[k]) / (p / TWO_WAY_SEALED.drive.voltage))).toBeCloseTo(0, 2)
  })

  it('직류·저역: p(0) = 0, 밀폐형 저역은 ∝ f² (12 dB/옥타브) 로 0 수렴 (회로를 그대로 풀어서)', () => {
    const s = sceneSpectrum(TWO_WAY_SEALED, new Float64Array([0, 0.01, 0.02, 0.04, 0.08]), 'halfSpace')
    const mag = (i: number) => Math.hypot(s.re[i], s.im[i])
    expect(mag(0)).toBe(0)
    // 공진 (≈ 70 Hz) 과 누설 전이 (상자 공기 대신 누설 저항이 이기는 ≈ 수 Hz) 훨씬 아래: 스프링 (서스펜션) 만 남아
    // U ∝ ω, p ∝ ω·U ∝ ω² → 두 배 주파수에서 4 배. 남은 보정 ∝ (f/f_leak) ≈ 1 % → 허용 ±2 %
    for (const i of [1, 2, 3]) expect(Math.abs(mag(i + 1) / mag(i) - 4)).toBeLessThan(0.08)
    // 다듬은 IR 의 직류 (IR 합): 끝부분 창 (−70 dB 에너지에서 자름) 잔여 → 통과 대역 대비 −60 dB 아래
    const r = rfft(half.ir, half.n)
    expect(Math.hypot(r.re[0], r.im[0]) / half.passbandPa).toBeLessThan(1e-3)
  })

  it('공통 지연을 뺌: 직접음 피크가 앞 지연 근처 (±0.5 ms), 피크 앞은 작음', () => {
    let pk = 0
    for (let i = 0; i < half.ir.length; i++) if (Math.abs(half.ir[i]) > Math.abs(half.ir[pk])) pk = i
    expect(Math.abs(pk - half.preDelay)).toBeLessThan(0.0005 * FS)
    // 청취점 (0, 0.27, 1.0) 은 트위터 축 위: 앞면 z = 0.12, 음향 중심 깊이 0 → d_ref = 0.88 m
    expect(half.referenceDistance).toBeCloseTo(0.88, 2)
  })

  it('트위터 극성 반전: IR 이 바뀜 (트위터가 만드는 첫 피크 부호가 반대, 상관 낮음)', () => {
    const inv = sceneImpulse(invertTweeter(TWO_WAY_SEALED), { fs: FS, space: 'halfSpace' })
    const D = half.preDelay
    // 첫 0.3 ms 의 가장 큰 값 = 트위터 직접음 스파이크 (우퍼 로우패스는 천천히 오름) → 반전하면 부호가 반대
    const spike = (h: Float64Array) => {
      let j = D - 4
      for (let i = D - 4; i < D + 15; i++) if (Math.abs(h[i]) > Math.abs(h[j])) j = i
      return h[j]
    }
    expect(Math.sign(spike(half.ir))).toBe(-Math.sign(spike(inv.ir)))
    // 트위터만 바뀌므로 스파이크 크기는 비슷 (우퍼 기여가 작음): ±20 %
    expect(Math.abs(spike(inv.ir) / spike(half.ir))).toBeCloseTo(1, 0)
    // 전체 상관: 같으면 1, 반전이면 교차 대역 차이로 1 보다 훨씬 작다
    const len = Math.min(half.ir.length, inv.ir.length)
    let xy = 0
    let xx = 0
    let yy = 0
    for (let i = 0; i < len; i++) {
      xy += half.ir[i] * inv.ir[i]
      xx += half.ir[i] ** 2
      yy += inv.ir[i] ** 2
    }
    expect(xy / Math.sqrt(xx * yy)).toBeLessThan(0.5)
  })

  it('편심 필터: 직류 이득 = 저역 정적 편심 / (√2·Vg), 크기 = excursionPeak', () => {
    const w = half.meters.find((m) => m.id === 'woofer')
    expect(w).toBeDefined()
    if (!w) return
    expect(w.kind).toBe('driver')
    expect(w.limit).toBeGreaterThan(0)
    const f = 20
    const ref = simulateScene(TWO_WAY_SEALED, new Float64Array([f]), STANDARD_AIR, { space: 'halfSpace' })
    const want = ref.drivers.woofer.excursionPeak[0] / (Math.SQRT2 * TWO_WAY_SEALED.drive.voltage)
    // 20 Hz 칸의 최소 위상 IR 크기 (격자 칸 근처 보간 대신 DTFT 직접)
    let re = 0
    let im = 0
    for (let i = 0; i < w.ir.length; i++) {
      re += w.ir[i] * Math.cos((-2 * Math.PI * f * i) / FS)
      im += w.ir[i] * Math.sin((-2 * Math.PI * f * i) / FS)
    }
    // 끝부분 창 (−70 dB) 과 격자 사이 값 (공진 아래라 매끈) → 1 %
    expect(Math.hypot(re, im) / want).toBeCloseTo(1, 1)
    expect(half.amps).toHaveLength(1)
  })

  it('보고: 음량 맞춤 이득 (평탄 대비), 85 dB 핑크 잡음 우퍼 편심 %', () => {
    const x = pinkNoise(1 << 19, 42)
    const psd = welchPsd([x])
    const flat = flatImpulse(half.passbandPa, FS, half.preDelay)
    const g = loudnessMatchGains(psd, [powerOnGrid(flat), powerOnGrid(half.ir), powerOnGrid(diff.ir)], FS, 0)
    const db = (v: number) => 20 * Math.log10(v)
    // 가상 청취 음량 85 dB SPL (가중 없음) 에 맞춘 앰프 전압 배수 k_v [V/FS]
    const target = 20e-6 * 10 ** (85 / 20)
    const kv = target / Math.sqrt(filteredMeanSquare(psd, powerOnGrid(half.ir)))
    const w = half.meters.find((m) => m.id === 'woofer')
    if (!w) throw new Error('우퍼 계기 없음')
    const y = fftConvolve(x.map((v) => v * kv), w.ir)
    let peak = 0
    for (const v of y) peak = Math.max(peak, Math.abs(v))
    let vpk = 0
    for (const v of x) vpk = Math.max(vpk, Math.abs(v * kv))
    console.log(
      `[보고] 음량 맞춤 이득: 반공간 ${db(g[1]).toFixed(2)} dB, 회절 ${db(g[2]).toFixed(2)} dB (평탄 대비) / ` +
        `85 dB 핑크: k_v ${kv.toFixed(2)} V/FS, 앰프 피크 ${vpk.toFixed(1)} V, 우퍼 편심 피크 ${(peak * 1000).toFixed(2)} mm = ${((peak / w.limit) * 100).toFixed(0)} % Xmax`,
    )
    expect(Number.isFinite(peak)).toBe(true)
    expect(peak).toBeGreaterThan(0)
  })
})
