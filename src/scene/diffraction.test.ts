import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { baffleEdgePaths } from './diffraction'
import { DRIVER_LIBRARY } from './examples'
import { faceFrame, geometryIssues } from './geometry'
import { simulateScene, type SceneOptions } from './physics'
import type { DriverModel, SpeakerScene, Vec3 } from './types'

/** 작은 피스톤: 돔 트위터, 음향 중심 깊이 0 (배플 평면 위 점음원 → 기하 비례 검사가 정확) */
const TW: DriverModel = {
  ...DRIVER_LIBRARY.find((d) => d.id === 'tw25')!,
  geometry: { ...DRIVER_LIBRARY.find((d) => d.id === 'tw25')!.geometry, acousticCenterDepth: 0 },
}

/** 정사각 배플 W×W (깊이 0.3 m) 중앙에 트위터, 축 위 거리 D 청취 */
function baffleScene(W: number, D: number, depth = 0.3, uv: readonly [number, number] = [0, 0]): SpeakerScene {
  return {
    version: 1,
    name: 'baffle',
    enclosures: [{ id: 'box', name: 'box', size: [W, W, depth], position: [0, 0, 0], yawDeg: 0, wall: 0.018, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 't',
        name: 't',
        kind: 'driver',
        modelId: 'tw25',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'amp', minus: 'gnd' },
      },
    ],
    network: { ampNode: 'amp', parts: [] },
    drive: { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null },
    listening: { position: [uv[0], uv[1], depth / 2 + D] },
    driverModels: [TW],
  }
}

const FD: SceneOptions = { space: 'freeSpace', diffraction: true }

/** 회절 freeSpace SPL − halfSpace SPL [dB] (같은 회로 → 체적속도가 같아 순수 기하 전달비) */
function stepRatio(s: SpeakerScene, f: Float64Array, extra: SceneOptions = {}): Float64Array {
  const hs = simulateScene(s, f, air)
  const fd = simulateScene(s, f, air, { ...FD, ...extra })
  return fd.splDb.map((x, i) => x - hs.splDb[i])
}

/** 처음으로 −3 dB 를 넘는 주파수 (로그 선형 보간) */
function f3Of(f: Float64Array, r: Float64Array): number {
  for (let i = 1; i < f.length; i++)
    if (r[i - 1] < -3 && r[i] >= -3) {
      const t = (-3 - r[i - 1]) / (r[i] - r[i - 1])
      return f[i - 1] * (f[i] / f[i - 1]) ** t
    }
  throw new Error('−3 dB 교차 없음')
}

function bandMean(f: Float64Array, r: Float64Array, lo: number, hi: number): number {
  let s = 0
  let n = 0
  for (let i = 0; i < f.length; i++)
    if (f[i] >= lo && f[i] < hi) {
      s += r[i]
      n++
    }
  return s / n
}

const F = logFrequencies(10, 20000, 96)
const SIX = 20 * Math.log10(2)

describe('가장자리 경로 (baffleEdgePaths)', () => {
  it('음원이 면 안이면 Σ(Δθ/2π) = 1 → 가중치 합 ½ (중앙·치우친 위치 모두)', () => {
    for (const uv of [
      [0, 0],
      [0.07, -0.11],
    ] as const) {
      const s = baffleScene(0.4, 3, 0.3, uv)
      expect(geometryIssues(s)).toEqual([])
      const frame = faceFrame(s.enclosures[0], '+z')
      const src: Vec3 = [uv[0], uv[1], 0.15]
      const e = baffleEdgePaths(frame, src, s.listening.position)
      expect(e.totalWeight).toBeCloseTo(0.5, 12)
      expect(e.visible).toBe(true)
    }
  })

  it('저주파 극한 (k → 0): 직접음 1/(2πd) − ½·1/(2πd) = 1/(4πd)', () => {
    const s = baffleScene(0.4, 4)
    const e = baffleEdgePaths(faceFrame(s.enclosures[0], '+z'), [0, 0, 0.15], s.listening.position)
    const g = e.transfer(1e-6, e.direct)
    const got = Math.hypot(g.re, g.im) * 4 * Math.PI * e.direct
    // 정확한 극한: 2·(1 − Σ|w_j|·d/l_j)
    let edge = 0
    for (let j = 0; j < e.weight.length; j++) edge += (Math.abs(e.weight[j]) * e.direct) / e.toListener[j]
    expect(got).toBeCloseTo(2 * (1 - edge), 9)
    // l_j > d 라 회절음이 조금 약함: 1 − d/l ≤ (W/√2)²/(2D²) = 0.25 % → 1 에 0.5% 이내
    expect(Math.abs(got - 1)).toBeLessThan(0.005)
  })

  it('이산화 수렴: 요소 1 cm vs 2.5 mm, 20 kHz 까지 0.1 dB 이내 (요소 내 sinc 적분)', () => {
    const s = baffleScene(0.4, 2)
    const f = logFrequencies(100, 20000, 24)
    const a = stepRatio(s, f)
    const b = stepRatio(s, f, { edges: { segmentLength: 0.0025 } })
    for (let i = 0; i < f.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(0.1)
  })
})

describe('배플 스텝 (freeSpace + 회절)', () => {
  it('회절 끔: freeSpace = halfSpace − 6.02 dB (Ω 4π vs 2π, 전 대역)', () => {
    const s = baffleScene(0.4, 3)
    const hs = simulateScene(s, F, air)
    const fs = simulateScene(s, F, air, { space: 'freeSpace' })
    for (let i = 0; i < F.length; i++) expect(hs.splDb[i] - fs.splDb[i]).toBeCloseTo(SIX, 9)
  })

  it('저역 −6 dB → 고역 0 dB: 스텝 ≈ +6 dB (옥타브 평균 ±1 dB)', () => {
    // 저역 띠: f3/8 ~ f3/4 (회절음과 직접음 위상차 < 0.2 rad → −6 dB 에 0.2 dB 이내)
    // 고역 띠: 8·f3 ~ 32·f3 (가장자리 경로 위상이 흩어져 평균 0; 중앙 정사각 배치라 기복이 크므로 옥타브 평균)
    for (const W of [0.3, 0.6]) {
      const s = baffleScene(W, 4)
      const r = stepRatio(s, F)
      const f3 = f3Of(F, r)
      const low = bandMean(F, r, f3 / 8, f3 / 4)
      expect(Math.abs(low + SIX)).toBeLessThan(0.5)
      for (const k of [8, 16]) {
        const high = bandMean(F, r, k * f3, 2 * k * f3)
        expect(Math.abs(high)).toBeLessThan(1)
        expect(Math.abs(high - low - SIX)).toBeLessThan(1)
      }
    }
  })

  it('전이 주파수 ∝ 1/배플 폭', () => {
    // (a) 모든 길이 (배플·깊이·청취 거리·요소 길이) 를 2배 → 식에 k·길이 만 나오므로 f3 가 정확히 ½ (격자 보간 ±0.3%)
    const r1 = stepRatio(baffleScene(0.3, 2, 0.3), F, { edges: { segmentLength: 0.005 } })
    const r2 = stepRatio(baffleScene(0.6, 4, 0.6), F, { edges: { segmentLength: 0.01 } })
    expect(Math.abs((f3Of(F, r1) * 0.3) / (f3Of(F, r2) * 0.6) - 1)).toBeLessThan(0.003)
    // (b) 청취 거리 고정 4 m, 폭만 바꿈: f3·W 거의 일정 (가장자리–청취 거리 차이로 ±5%)
    const fw = [0.25, 0.4, 0.6].map((W) => f3Of(F, stepRatio(baffleScene(W, 4), F)) * W)
    for (const x of fw) expect(Math.abs(x / fw[0] - 1)).toBeLessThan(0.05)
    // 이 모델 (얇은 가장자리 −½, 중앙 음원, 정사각) 의 f3·W ≈ 0.2·c.
    // 원형 배플 해석 |1 − ½e^{−jkR}| 의 −3 dB 점 kR = 0.72 → f3 = 0.23·c/W 와 같은 크기. (경험식 115/W ≈ 0.34·c/W 는
    // 구·실제 상자 측정 기반이라 더 높다 — 모델 한계)
    expect(fw[0] / air.c).toBeGreaterThan(0.17)
    expect(fw[0] / air.c).toBeLessThan(0.23)
  })

  it('그림자 (청취 위치가 배플 뒤): 저역은 무지향 (앞과 같은 레벨), 고역은 크게 감쇠', () => {
    const D = 4
    const front = baffleScene(0.4, D)
    const back: SpeakerScene = { ...front, listening: { position: [0, 0, 0.15 - D] } }
    const f = Float64Array.of(20, 5000)
    const a = simulateScene(front, f, air, FD)
    const b = simulateScene(back, f, air, FD)
    // 20 Hz: 앞 = (1 − ½)·직접, 뒤 = 회절음만 +½ → 같은 크기 (경로 길이 차이 l_j vs d 로 ±0.1 dB)
    expect(Math.abs(a.splDb[0] - b.splDb[0])).toBeLessThan(0.1)
    // 위상도 같아야 한다 (저주파 단극). 그림자 쪽 회절 부호가 틀리면 180° 차이가 남.
    // 남는 차이는 가장자리 경로 길이(r_j + l_j ≠ d) 때문 — k·0.2 m ≈ 0.07 rad 수준이라 0.5 rad 로 판정
    const dPhase = Math.abs(((a.splPhase[0] - b.splPhase[0] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
    expect(dPhase).toBeLessThan(0.5)
    expect(a.splDb[1] - b.splDb[1]).toBeGreaterThan(10)
  })

  it('그림자 경계 연속 (저주파): 장착면 평면 바로 앞·뒤 청취점의 전달 함수가 거의 같다', () => {
    // 모든 가장자리에 같은 ±½ 를 쓰는 근사라 연속성은 저주파 극한(둘 다 → ½·직접음)에서만 성립.
    // 중간 주파수에서는 실제 가장자리마다 각도 의존 계수가 달라 이 모델로는 경계에서 불연속이 남는다 (한계)
    const e = baffleScene(0.4, 3).enclosures[0]
    const frame = faceFrame(e, '+z')
    const src: Vec3 = [0, 0, 0.15]
    // 20 Hz 만 돼도 가장자리 경로차 k·Δ ≈ 0.1 rad 가 앞·뒤에서 반대 부호로 남아 ~16% 벡터 차 → 극한(2 Hz)에서 검사
    const k = (2 * Math.PI * 2) / air.c
    // 배플 평면(z = 0.15) 을 스치듯 옆으로 3 m, 평면 앞 1 mm / 뒤 1 mm
    const lit = baffleEdgePaths(frame, src, [3, 0, 0.151]).transfer(k, 3)
    const shadow = baffleEdgePaths(frame, src, [3, 0, 0.149]).transfer(k, 3)
    expect(Math.hypot(lit.re - shadow.re, lit.im - shadow.im) / Math.hypot(lit.re, lit.im)).toBeLessThan(0.05)
  })

  it('뒷면 방사체 + 앞면 드라이버 저역 합이 회절을 켜도 패이지 않는다 (위상 반전 회귀)', () => {
    // 앞면 트위터 대신 같은 상자 뒷면(-z)에 같은 드라이버를 하나 더: 저역에선 두 단극이 같은 위상
    const base = baffleScene(0.4, 3)
    const [t] = base.connectors
    const s: SpeakerScene = {
      ...base,
      connectors: [t, { ...t, id: 'back', mount: { kind: 'face', enclosureId: 'box', face: '-z', uv: [0, 0] } }],
    }
    const f = Float64Array.of(30, 50)
    const nod = simulateScene(s, f, air, { space: 'freeSpace' })
    const dif = simulateScene(s, f, air, FD)
    // 회절 없는 4π 단극 합과 회절 켠 합이 저역에서 1 dB 안 (위상 반전이면 수십 dB 패임)
    for (let i = 0; i < f.length; i++) expect(Math.abs(dif.splDb[i] - nod.splDb[i])).toBeLessThan(1)
  })

  it('halfSpace 에서 diffraction 을 켜면 오류', () => {
    expect(() => simulateScene(baffleScene(0.4, 3), F, air, { diffraction: true })).toThrow()
  })
})
