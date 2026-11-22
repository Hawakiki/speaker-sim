import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { hornVolume } from '../sim/horn'
import { pistonR1X1 } from '../sim/radiation'
import { logFrequencies } from '../sim/sweep'
import { baffleEdgePaths } from './diffraction'
import { aperturePattern, baffledPistonDI, hornBeamShape, hornGain, makeHornBeam, pistonFactors, type Aperture } from './directivity'
import { DRIVER_LIBRARY, HORN_EXAMPLE_SCENES, HORN_MONITOR, WAVEGUIDE_TWO_WAY } from './examples'
import { bodyDisplacement, chamberVolume, footprint, geometryIssues } from './geometry'
import { hornCoverageDeg } from './hornAcoustics'
import { DRIVER_HORN_PRESETS, HORN_PASSAGE_PRESETS } from './hornPresets'
import { buildSceneCircuit, leakReferenceOmega, simulateScene, solveScene } from './physics'
import { spinorama } from './spinorama'
import type { Connector, DriverHorn, HornSpec, SpeakerScene, Vec3 } from './types'
import { validateSceneRefs } from './validate'

const model = (id: string) => {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(id)
  return m
}
const MDF = 0.018
const IDEAL = { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null } as const

/** 상자 하나 (+z 면 가운데) 에 드라이버 하나 (혼 선택) */
function single(id: string, horn?: DriverHorn, size: Vec3 = [0.5, 0.6, 0.5]): SpeakerScene {
  return {
    version: 1,
    name: id,
    enclosures: [{ id: 'box', name: 'b', size, position: [0, size[1] / 2, 0], yawDeg: 0, wall: MDF, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 'd',
        name: 'd',
        kind: 'driver',
        modelId: id,
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'amp', minus: 'gnd' },
        ...(horn ? { horn } : {}),
      },
    ],
    network: { ampNode: 'amp', parts: [] },
    drive: IDEAL,
    listening: { position: [0, size[1] / 2, size[2] / 2 + 1] },
    driverModels: [model(id)],
  }
}

/** 풀레인지 + 혼 통로 (또는 같은 치수 포트) 상자 */
function withVent(vent: Connector, size: Vec3 = [0.4, 0.9, 0.5]): SpeakerScene {
  return {
    version: 1,
    name: 'vent',
    enclosures: [{ id: 'box', name: 'b', size, position: [0, size[1] / 2, 0], yawDeg: 0, wall: MDF, dividers: [] }],
    chambers: [{ id: 'main', enclosureId: 'box', cell: 0 }],
    connectors: [
      {
        id: 'fr',
        name: 'fr',
        kind: 'driver',
        modelId: 'pb165',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.2] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        reversed: false,
        terminals: { plus: 'amp', minus: 'gnd' },
      },
      vent,
    ],
    network: { ampNode: 'amp', parts: [] },
    drive: IDEAL,
    listening: { position: [0, size[1] / 2 + 0.2, size[2] / 2 + 1] },
    driverModels: [model('pb165')],
  }
}

const passage = (spec: HornSpec, uv: readonly [number, number] = [0, -0.2]): Connector => ({
  id: 'h',
  name: 'h',
  kind: 'horn',
  mount: { kind: 'face', enclosureId: 'box', face: '+z', uv },
  sideA: { kind: 'outside' },
  sideB: { kind: 'chamber', chamberId: 'main' },
  spec,
})

const finite = (a: Float64Array) => a.every((x) => Number.isFinite(x))
const at = (f: Float64Array, hz: number) => f.findIndex((x) => x >= hz * (1 - 1e-9))

// ---------------------------------------------------------------------------

describe('혼 프리셋: 모두 계산됨 (NaN·발산 없음)', () => {
  const f = logFrequencies(20, 20000, 6)
  // 프리셋 목 크기에 맞는 드라이버 (1" 출구 → 압축 드라이버, 2" 출구 → 압축 드라이버 (목 계단), 콘 미드 → 4" 콘)
  const driverFor: Record<string, string> = {
    waveguideOS: 'tw25',
    tractrixTweeter: 'cd175',
    cdHorn: 'cd175',
    exponentialMid: 'cd175',
    sphericalMid: 'mc100',
  }
  it.each(DRIVER_HORN_PRESETS.map((p) => [p.id, p] as const))('드라이버 앞 %s', (_, p) => {
    const s = single(driverFor[p.id], p.horn, [0.7, 0.6, 0.6])
    expect(validateSceneRefs(s)).toEqual([])
    expect(geometryIssues(s)).toEqual([])
    const r = simulateScene(s, f, air, { space: 'freeSpace', diffraction: true })
    expect(finite(r.splDb) && finite(r.impedanceMag)).toBe(true)
    // 손실 켠 회로도
    expect(finite(simulateScene(s, f, air, { hornWallLoss: true }).splDb)).toBe(true)
  })
  it.each(HORN_PASSAGE_PRESETS.map((p) => [p.id, p] as const))('혼 통로 %s', (_, p) => {
    const s = withVent(passage(p.spec, [0, -0.2]), [0.7, 0.9, 0.5])
    expect(geometryIssues(s)).toEqual([])
    const r = simulateScene(s, f, air, { space: 'freeSpace', diffraction: true })
    expect(finite(r.splDb) && finite(r.impedanceMag) && finite(r.ports.h.velocityPeak)).toBe(true)
  })
})

describe('혼 통로 = 포트 극한', () => {
  it('곧은 관 한 구간 혼 통로 = 같은 치수 포트 (회로: 체적속도·임피던스·누설 기준·부피, 1e-9)', () => {
    const d = 0.05
    const L = 0.12
    const port = withVent({
      id: 'h',
      name: 'h',
      kind: 'port',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.2] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      crossSection: { shape: 'round', diameter: d },
      length: L,
    })
    const horn = withVent(
      passage({
        profile: 'conical',
        throatDiameter: d,
        mouthWidth: d,
        mouthHeight: d,
        length: L,
        sections: [{ profile: 'straight', length: L, endWidth: d, endHeight: d }],
      }),
    )
    expect(Math.abs(chamberVolume(horn, 'main') / chamberVolume(port, 'main') - 1)).toBeLessThan(1e-9)
    expect(Math.abs(leakReferenceOmega(horn, 'main', air) / leakReferenceOmega(port, 'main', air) - 1)).toBeLessThan(1e-9)
    // 음장은 비교하지 않는다: 혼 통로 입에는 혼 빔 (aperture.horn) 이 붙어 지향이 포트 피스톤과 조금 다르다
    const f = logFrequencies(15, 3000, 12)
    const a = solveScene(port, f, air)
    const b = solveScene(horn, f, air)
    for (let i = 0; i < f.length; i++) {
      for (let j = 0; j < 2; j++) {
        const ua = Math.hypot(a.radiators[j].uRe[i], a.radiators[j].uIm[i])
        expect(Math.hypot(a.radiators[j].uRe[i] - b.radiators[j].uRe[i], a.radiators[j].uIm[i] - b.radiators[j].uIm[i]) / ua).toBeLessThan(1e-9)
      }
      expect(Math.abs(a.impedanceMag[i] / b.impedanceMag[i] - 1)).toBeLessThan(1e-9)
    }
    // 공기 속도 출력은 정의가 다르다 (포트 = 두 끝 중 큰 값, 혼 통로 = 목) → 챔버 쪽 끝 (목) 체적속도 분기끼리 비교
    const ca = buildSceneCircuit(port, air)
    const cb = buildSceneCircuit(horn, air)
    for (const hz of [20, 60, 400, 2000]) {
      const w = 2 * Math.PI * hz
      const ua = ca.circuit.solve(w).current(ca.probes.ports[0].ends[0])
      const ub = cb.circuit.solve(w).current(cb.probes.ports[0].ends[0])
      expect(ua.sub(ub).abs() / ua.abs()).toBeLessThan(1e-9)
    }
  })

  it('나팔 포트: 같은 목 지름·길이 곧은 포트보다 음향 질량이 작아 튜닝이 위 (∫ρ/S dx, 40 % 안)', () => {
    const flared = HORN_PASSAGE_PRESETS.find((p) => p.id === 'flaredPort')!.spec
    const h = withVent(passage(flared))
    const p = withVent({
        id: 'h',
        name: 'h',
        kind: 'port',
        mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.2] },
        sideA: { kind: 'outside' },
        sideB: { kind: 'chamber', chamberId: 'main' },
        crossSection: { shape: 'round', diameter: flared.throatDiameter },
        length: flared.length,
      })
    // 누설 기준 공진 = 이 챔버의 Helmholtz 튜닝 (포트 하나면 vented 의 fb). 나팔은 ∫ρ/S dx 가 작아 위
    const fh = leakReferenceOmega(h, 'main', air)
    const fp = leakReferenceOmega(p, 'main', air)
    expect(fh).toBeGreaterThan(fp)
    expect(fh / fp).toBeLessThan(1.4)
  })
})

describe('기하: 혼 몸통·깊이·차지 영역', () => {
  it('드라이버 앞 혼 몸통 부피 (벽 뒤 ∫S dx) 를 B면 챔버에서 뺀다', () => {
    const horn = DRIVER_HORN_PRESETS.find((p) => p.id === 'cdHorn')!.horn
    const a = single('cd175')
    const b = single('cd175', horn)
    const body = hornVolume(horn.spec, 0, horn.spec.length - MDF)
    expect(Math.abs(chamberVolume(a, 'main') - chamberVolume(b, 'main') - body)).toBeLessThan(1e-12)
    expect(bodyDisplacement(b, b.connectors[0])!.volume).toBeCloseTo(model('cd175').geometry.displacement + body, 12)
    // 전부 돌출 (protrusion = length) 이면 몸통은 드라이버뿐
    const c = single('cd175', { ...horn, protrusion: horn.spec.length })
    expect(chamberVolume(c, 'main')).toBeCloseTo(chamberVolume(a, 'main'), 12)
  })

  it('접히지 않은 혼이 반대 벽에 닿으면 형상 문제, 접으면 부피만 뺌', () => {
    const spec: HornSpec = { profile: 'exponential', throatDiameter: 0.05, mouthWidth: 0.2, mouthHeight: 0.15, length: 0.8 }
    const s = withVent(passage(spec), [0.4, 0.9, 0.5])
    expect(geometryIssues(s).some((x) => x.includes('반대쪽 벽'))).toBe(true)
    const folded = withVent(passage({ ...spec, folded: true }), [0.4, 0.9, 0.5])
    expect(geometryIssues(folded)).toEqual([])
    expect(bodyDisplacement(folded, folded.connectors[1])!.volume).toBeCloseTo(hornVolume(spec, 0, 0.8 - MDF), 12)
    // 드라이버 + 매립 혼: 드라이버 몸통이 혼 길이만큼 더 깊다
    const deep = single('cd175', { spec: { ...spec, length: 0.42 }, protrusion: 0 }, [0.5, 0.6, 0.5])
    expect(geometryIssues(deep).some((x) => x.includes('몸통 깊이'))).toBe(true)
  })

  it('차지 영역 = max(프레임, 입): 사각 입은 사각형, 둥근 입은 원', () => {
    const cd = DRIVER_HORN_PRESETS.find((p) => p.id === 'cdHorn')!.horn
    expect(footprint(single('cd175', cd), single('cd175', cd).connectors[0])).toEqual({ kind: 'rect', hu: 0.16, hv: 0.09 })
    const wg = DRIVER_HORN_PRESETS.find((p) => p.id === 'waveguideOS')!.horn
    expect(footprint(single('tw25', wg), single('tw25', wg).connectors[0])).toEqual({ kind: 'circle', r: 0.09 })
    // 작은 입이면 프레임
    const small = { spec: { ...wg.spec, mouthWidth: 0.05, mouthHeight: 0.05 }, protrusion: 0 }
    expect(footprint(single('tw25', small), single('tw25', small).connectors[0])).toEqual({ kind: 'circle', r: 0.052 })
  })
})

describe('장면 연결', () => {
  it('방사체 = 입 중심 (장착점 + 법선 × protrusion), 돌출 입은 배플 없음, 매립 입은 배플·혼 빔', () => {
    const sp = DRIVER_HORN_PRESETS.find((p) => p.id === 'sphericalMid')!.horn
    const s = single('mc100', sp, [0.7, 0.6, 0.6])
    const r = buildSceneCircuit(s, air).probes.radiators
    expect(r.length).toBe(1)
    expect(r[0].position[2]).toBeCloseTo(0.3 + 0.4, 12)
    expect(r[0].baffle).toBeNull()
    expect(r[0].aperture).toMatchObject({ kind: 'circle', radius: 0.275 })
    const cd = single('cd175', DRIVER_HORN_PRESETS.find((p) => p.id === 'cdHorn')!.horn)
    const rc = buildSceneCircuit(cd, air).probes.radiators[0]
    expect(rc.baffle).not.toBeNull()
    expect(rc.position[2]).toBeCloseTo(0.25, 12)
    expect(rc.aperture.kind === 'rect' && rc.aperture.horn).toBeTruthy()
  })

  it('압축 드라이버를 혼 없이 쓰면 출구 구멍 (1") 이 배플 피스톤으로 방사', () => {
    const s = single('cd175')
    const r = buildSceneCircuit(s, air).probes.radiators[0]
    expect(r.aperture).toEqual({ kind: 'circle', radius: 0.0127 })
    const f = logFrequencies(200, 20000, 6)
    expect(finite(simulateScene(s, f, air).splDb)).toBe(true)
  })

  it('압축 드라이버 감도 (CD 혼 위, 2.83 V, 축 1 m): 1.5–3 kHz ≈ 110–115 dB, 교차 아래 차단 쪽으로 감소', () => {
    // 대표 1" 압축 드라이버 + 90°×50° 혼의 데이터시트 감도 108–112 dB/2.83 V (1 m). 여기 혼 축상 = 파워 + DI (≈ 10 dB)
    const s = single('cd175', DRIVER_HORN_PRESETS.find((p) => p.id === 'cdHorn')!.horn)
    const f = Float64Array.from([500, 1500, 2000, 3000, 8000])
    const r = simulateScene(s, f, air)
    for (const hz of [1500, 2000, 3000]) {
      expect(r.splDb[at(f, hz)]).toBeGreaterThan(110)
      expect(r.splDb[at(f, hz)]).toBeLessThan(115)
    }
    expect(r.splDb[0]).toBeLessThan(r.splDb[1] - 12)
    // 질량 롤오프: 8 kHz 는 3 kHz 보다 낮다 (−6 dB/oct 에서 DI 증가분을 뺀 만큼)
    expect(r.splDb[4]).toBeLessThan(r.splDb[3] - 3)
  })
})

describe('혼 지향성', () => {
  const beam = makeHornBeam([90, 50], [0.32, 0.18], 0.0254, air)
  const ap: Aperture = { kind: 'rect', width: 0.32, height: 0.18, u: [1, 0, 0], v: [0, 1, 0], horn: beam }
  const piston: Aperture = { kind: 'rect', width: 0.32, height: 0.18, u: [1, 0, 0], v: [0, 1, 0] }
  const src = { axis: [0, 0, 1] as Vec3, aperture: ap }
  const D = (dir: Vec3, hz: number, a: Aperture = ap) => {
    const [s1, s2] = pistonFactors({ axis: [0, 0, 1], aperture: a }, dir)
    return aperturePattern(a, s1, s2, (2 * Math.PI * hz) / air.c)
  }
  const dirH = (deg: number): Vec3 => [Math.sin((deg * Math.PI) / 180), 0, Math.cos((deg * Math.PI) / 180)]
  const dirV = (deg: number): Vec3 => [0, Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)]

  it('저주파 (입 ≪ 파장) = 입 피스톤 (100 Hz, 0.3 %)', () => {
    // 남는 차이: 빔 몫 α = 1/(1 + (f_l/f)⁴) ≈ 2e-4 와 정규화 g 의 사각 피스톤 근사 (면적 등가 원 R₁ — 회로의 사각 입
    // 방사 저항과 같은 근사라 회로 파워와는 일관) ≈ 0.1 %
    for (const deg of [0, 30, 60, 89]) expect(Math.abs(D(dirH(deg), 100) / D(dirH(deg), 100, piston) - 1)).toBeLessThan(3e-3)
  })

  it('빔 영역: 덮는 각 절반에서 축 대비 −6 dB (가로 45° @ 3–4 kHz, 세로 25° @ 8–10 kHz, ±0.5 dB)', () => {
    // 오차: 피스톤 몫 (세로 8 kHz 에서 1 − α ≈ 1.5 %) 과 목 상한의 좁아짐 (세로 10 kHz: θ_h 가 (1 + (f/f_u)⁴)^¼ − 1 ≈ 1.6 %
    // 좁음). 평평한 꼭대기 빔은 t = 1 의 기울기 (−4·ln2) 가 가우스의 두 배라 1.6 % 가 ≈ 0.39 dB (측정 8 kHz 0.32, 10 kHz 0.43)
    // 가로 f_l = 2.5e4/(90·0.32) ≈ 868 Hz, f_u = 2.5e4/(90·0.0254) ≈ 10.9 kHz → 3–4 kHz 가 빔 영역 가운데
    // 세로 f_l ≈ 2.8 kHz, f_u ≈ 19.7 kHz → 8–10 kHz
    for (const hz of [3000, 4000]) expect(Math.abs(20 * Math.log10(D(dirH(45), hz) / D([0, 0, 1], hz)) + 6.02), `${hz}`).toBeLessThan(0.5)
    for (const hz of [8000, 10000]) expect(Math.abs(20 * Math.log10(D(dirV(25), hz) / D([0, 0, 1], hz)) + 6.02), `${hz}`).toBeLessThan(0.5)
    // 상한 위 (20 kHz 가로): 목이 좁아져 45° 는 −6 dB 보다 훨씬 아래
    expect(20 * Math.log10(D(dirH(45), 20000) / D([0, 0, 1], 20000))).toBeLessThan(-9)
  })

  it('에너지 정규화: 반구 ∫D² dΩ = 입 피스톤의 배플 파워 4π²R₁/(k²S) (모든 주파수, 1 %)', () => {
    for (const hz of [200, 900, 2000, 5000, 12000]) {
      const k = (2 * Math.PI * hz) / air.c
      const g = hornGain(ap, k)
      let I = 0
      const n = 180
      for (let i = 0; i < n; i++) {
        const th = ((i + 0.5) / n) * (Math.PI / 2)
        for (let j = 0; j < 2 * n; j++) {
          const ph = ((j + 0.5) / (2 * n)) * 2 * Math.PI
          const d = D([Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], hz)
          I += d * d * Math.sin(th) * (Math.PI / 2 / n) * (Math.PI / n)
        }
      }
      // 기준: 사각 피스톤 (면적 등가 원 R₁) — directivity.hornGain 주석. 적분은 중점 규칙 180×360 (hornGain 의 GL 과 독립)
      const R1 = pistonR1X1(k * Math.sqrt((0.32 * 0.18) / Math.PI)).R1
      expect(Math.abs(I / ((4 * Math.PI * Math.PI * R1) / (k * k * 0.32 * 0.18)) - 1), `${hz}`).toBeLessThan(0.01)
      expect(g).toBeGreaterThan(0)
    }
  })

  /*
   * 빔 DI (5 kHz, 90°×50°) 를 두 닫힌식 사이로:
   *   하한 Molloy Q = 180°/asin(sin(θh/2)·sin(θv/2)) → 10.15 dB — 덮는 각 안 균일·밖 0 인 (벽돌) 빔
   *   상한 가우스 빔 작은 각 근사 Q = 8·ln2/(θ_h·θ_v) (반폭 rad) → 12.1 dB (예전 모델, 같은 자리에서 12.97 dB)
   * 지금 빔 (평평한 꼭대기 + 지수 꼬리, directivity.hornBeamShape) 은 순수 빔 영역에서 Molloy + 1.4 dB. 여기 5 kHz 는
   * 세로가 아직 피스톤과 섞이고 (f_l ≈ 2.8 kHz) 가로가 목 상한 근처라 조금 좁아 11.88 dB (Molloy + 1.7) → 상한 + 2.0.
   */
  it('빔 DI: Molloy (벽돌 빔) 이상 Molloy + 2 dB 이하, 가우스 빔 닫힌식보다 낮음', () => {
    const k = (2 * Math.PI * 5000) / air.c
    const on = hornGain(ap, k) * 1
    // 반공간 DI = 10·log₁₀(4π·D(0)²/∫_반구 D²), ∫ = 4π²R₁/(k²S)
    const R1 = pistonR1X1(k * Math.sqrt((0.32 * 0.18) / Math.PI)).R1
    const di = 10 * Math.log10((4 * Math.PI * on * on) / ((4 * Math.PI * Math.PI * R1) / (k * k * 0.32 * 0.18)))
    const Q = 180 / ((Math.asin(Math.sin(Math.PI / 4) * Math.sin((25 * Math.PI) / 180)) * 180) / Math.PI)
    expect(di).toBeGreaterThan(10 * Math.log10(Q))
    expect(di).toBeLessThan(10 * Math.log10(Q) + 2)
    const Qg = (8 * Math.LN2) / ((Math.PI / 4) * ((25 * Math.PI) / 180))
    expect(di).toBeLessThan(10 * Math.log10(Qg))
  })

  it('빔 모양: G(1) = ½ (−6 dB), ½ 덮는 각에서 −0.4 dB, t = 1 에서 기울기 연속, 밖은 θ_h 의 ¼ 마다 −6 dB', () => {
    expect(hornBeamShape(1)).toBeCloseTo(0.5, 14)
    expect(20 * Math.log10(hornBeamShape(0.5))).toBeCloseTo(-6.02 / 16, 3)
    // 수치 미분 (중앙 차분 h = 1e-6 → 오차 1e-10 수준) 양쪽 같음
    const d = (t: number) => (hornBeamShape(t + 1e-6) - hornBeamShape(t - 1e-6)) / 2e-6
    expect(d(1 - 1e-5)).toBeCloseTo(d(1 + 1e-5), 3)
    expect(hornBeamShape(1.25) / hornBeamShape(1)).toBeCloseTo(0.5, 12)
    expect(hornBeamShape(-0.7)).toBe(hornBeamShape(0.7))
  })

  /*
   * 순수 빔 영역 (α = 1, 상한 무시) 의 DI − Molloy: 덮는 각과 무관하게 ≈ 1.4 dB (가우스는 2.5 dB).
   * 반구 수치 적분 (μ 200 × φ 800 중점 규칙, 적분 오차 < 0.01 dB) — 허용 1.2–1.6 dB
   */
  it.each([
    [90, 40],
    [60, 40],
    [90, 90],
    [120, 60],
    [40, 20],
  ])('빔 모양 DI − Molloy (%i°×%i°) ≈ 1.4 dB', (cu, cv) => {
    const hu = ((cu / 2) * Math.PI) / 180
    const hv = ((cv / 2) * Math.PI) / 180
    const n = 200
    let I = 0
    for (let i = 0; i < n; i++) {
      const mu = (i + 0.5) / n
      const sn = Math.sqrt(1 - mu * mu)
      for (let j = 0; j < 4 * n; j++) {
        const ph = ((j + 0.5) / (4 * n)) * 2 * Math.PI
        const tu = Math.atan2(Math.abs(sn * Math.cos(ph)), mu)
        const tv = Math.atan2(Math.abs(sn * Math.sin(ph)), mu)
        const g = hornBeamShape(tu / hu) * hornBeamShape(tv / hv)
        I += (g * g * 2 * Math.PI) / (n * 4 * n)
      }
    }
    const di = 10 * Math.log10((4 * Math.PI) / I)
    const molloy = 10 * Math.log10(180 / ((Math.asin(Math.sin(hu) * Math.sin(hv)) * 180) / Math.PI))
    expect(di - molloy).toBeGreaterThan(1.2)
    expect(di - molloy).toBeLessThan(1.6)
  })

  it('덮는 각 기본값: 지정 없으면 목·입·길이의 평균 벽 각', () => {
    const spec: HornSpec = { profile: 'exponential', throatDiameter: 0.05, mouthWidth: 0.4, mouthHeight: 0.25, length: 0.45 }
    const [h, v] = hornCoverageDeg(spec)
    expect(h).toBeCloseTo((2 * Math.atan((0.2 - 0.025) / 0.45) * 180) / Math.PI, 10)
    expect(v).toBeCloseTo((2 * Math.atan((0.125 - 0.025) / 0.45) * 180) / Math.PI, 10)
    expect(hornCoverageDeg({ ...spec, coverage: [80, 40] })).toEqual([80, 40])
  })

  it('웨이브가이드는 배플 회절을 저절로 줄인다: 가장자리 세기 × D(θ_edge) (2–8 kHz 회절/직접 비가 맨 돔의 1/3 아래)', () => {
    // 0.23 × 0.38 m 배플 가운데: 맨 25 mm 돔 (Sd 8.5 cm² → a = 16.4 mm 피스톤) vs 같은 돔 + OS 웨이브가이드 (입 180 mm, 90°)
    const frame = { center: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 1, 0] as Vec3, halfExtents: [0.115, 0.19] as const }
    const wgBeam = makeHornBeam([90, 90], [0.18, 0.18], 0.028, air)
    const wg: Aperture = { kind: 'circle', radius: 0.09, horn: wgBeam }
    const pist: Aperture = { kind: 'circle', radius: Math.sqrt(8.5e-4 / Math.PI) }
    const listener: Vec3 = [0, 0, 2]
    const ratio = (a: Aperture, hz: number) => {
      const p = baffleEdgePaths(frame, [0, 0, 0], listener, {}, { axis: [0, 0, 1], aperture: a })
      const k = (2 * Math.PI * hz) / air.c
      const tot = p.transfer(k, 2)
      const dir = aperturePattern(a, 0, 0, k) / (2 * Math.PI * 2)
      return Math.hypot(tot.re - dir, tot.im) / dir
    }
    for (const hz of [2000, 4000, 8000]) expect(ratio(wg, hz), `${hz}`).toBeLessThan(ratio(pist, hz) / 3)
    // 패턴 유지 하한 (≈ 1.5 kHz) 아래 (500 Hz) 는 둘 다 넓어 회절이 비슷
    expect(ratio(wg, 500) / ratio(pist, 500)).toBeGreaterThan(0.5)
    void src
  })
})

// ---------------------------------------------------------------------------
// 예제
// ---------------------------------------------------------------------------

describe('혼 예제', () => {
  it.each(HORN_EXAMPLE_SCENES.map((s) => [s.name, s] as const))('%s: 참조·형상 문제 없음', (_, s) => {
    expect(validateSceneRefs(s)).toEqual([])
    expect(geometryIssues(s)).toEqual([])
  })

  const spread = (y: Float64Array) => Math.max(...y) - Math.min(...y)
  /** 두 웨이 크기가 같은 주파수 (교차) */
  const crossover = (r: ReturnType<typeof simulateScene>, a: string, b: string) => {
    const wa = r.radiators.filter((x) => x.wayId === a)
    const wb = r.radiators.find((x) => x.wayId === b)!
    let k = -1
    let best = Infinity
    for (let i = 0; i < r.freqs.length; i++) {
      const pa = Math.hypot(...[wa.reduce((s, x) => s + x.re[i], 0), wa.reduce((s, x) => s + x.im[i], 0)])
      const d = Math.abs(20 * Math.log10(pa / Math.hypot(wb.re[i], wb.im[i])))
      if (d < best) {
        best = d
        k = i
      }
    }
    return r.freqs[k]
  }

  /*
   * (a) 혼 모니터 (examples.ts HORN_MONITOR_DESIGN). 고정값 (측정 → 허용):
   *   halfSpace 100 Hz–15 kHz 폭 ≈ 2.13 dB (< 2.3, 아래 주석), 음향 교차 ≈ 1.25 kHz (1.1–1.45 kHz).
   *   스피노라마 (freeSpace + 회절, 2 m → 1 m) SP DI: 1 kHz ≈ 7.0, 3 kHz ≈ 10.3, 8 kHz ≈ 10.6 dB (±0.7 dB)
   *   — 15" 콘이 1 kHz 에서 이미 좁고 혼이 3 kHz 위를 90°×50° 로 이어받는 혼 모니터의 전형 (DI 가 교차에서 매끈).
   */
  it('(a) 혼 모니터: 축상 평탄, 교차 ≈ 1.25 kHz, SP DI', () => {
    const f = logFrequencies(100, 15000, 24)
    const r = simulateScene(HORN_MONITOR, f, air)
    // 2.13 dB: 혼 빔을 평평한 꼭대기로 바꾼 뒤 (directivity.hornBeamShape) 혼 DI 가 ≈ 1 dB 내려가 3–15 kHz 축상이
    // 우퍼 대역보다 ≈ 1 dB 낮다 (예제 HF 이득·셸프는 가우스 빔에 맞춰 둔 값 — 다시 맞추기 전까지 여유 2.3)
    expect(spread(r.splDb)).toBeLessThan(2.3)
    const xo = crossover(simulateScene(HORN_MONITOR, logFrequencies(600, 3000, 96), air), 'woofer', 'hf')
    expect(xo).toBeGreaterThan(1100)
    expect(xo).toBeLessThan(1450)
    const pts = Float64Array.from([1000, 3000, 8000])
    const sp = spinorama(solveScene(HORN_MONITOR, pts, air), {
      center: [0, 0.4 + 0.27, 0.225],
      forward: [0, 0, 1],
    })
    const want = [7.0, 10.3, 10.6]
    for (let i = 0; i < 3; i++) expect(Math.abs(sp.spDi[i] - want[i]), `${pts[i]} Hz DI ${sp.spDi[i]}`).toBeLessThan(0.7)
  })

  /*
   * (b) 웨이브가이드 2웨이 (examples.ts WAVEGUIDE_TWO_WAY_DESIGN): halfSpace 200 Hz–15 kHz 폭 ≈ 3.19 dB (< 3.5),
   *   음향 교차 ≈ 1.0 kHz (0.93–1.15 kHz). SP DI 1 kHz ≈ 5.1, 3 kHz ≈ 8.9, 8 kHz ≈ 9.0 dB (±0.7 dB).
   *   트위터 편심 (2.83 V) < Xmax 0.3 mm.
   */
  it('(b) 웨이브가이드 2웨이: 축상 평탄, 교차 ≈ 1 kHz, SP DI, 돔 편심 안전', () => {
    const f = logFrequencies(200, 15000, 24)
    const r = simulateScene(WAVEGUIDE_TWO_WAY, f, air)
    expect(spread(r.splDb)).toBeLessThan(3.5)
    const xo = crossover(simulateScene(WAVEGUIDE_TWO_WAY, logFrequencies(500, 2500, 96), air), 'woofer', 'tweeter')
    expect(xo).toBeGreaterThan(930)
    expect(xo).toBeLessThan(1150)
    expect(Math.max(...r.drivers.tweeter.excursionPeak)).toBeLessThan(0.3e-3)
    const pts = Float64Array.from([1000, 3000, 8000])
    const sp = spinorama(solveScene(WAVEGUIDE_TWO_WAY, pts, air), { center: [0, 0.19 + 0.095, 0.14], forward: [0, 0, 1] })
    const want = [5.1, 8.9, 9.0]
    for (let i = 0; i < 3; i++) expect(Math.abs(sp.spDi[i] - want[i]), `${pts[i]} Hz DI ${sp.spDi[i]}`).toBeLessThan(0.7)
  })

  it('웨이브가이드 유무 (같은 TW-25, 같은 배플): 1–3 kHz 에서 DI 와 축상 레벨이 모두 높다', () => {
    const bare: SpeakerScene = {
      ...WAVEGUIDE_TWO_WAY,
      connectors: WAVEGUIDE_TWO_WAY.connectors.map((c) => (c.kind === 'driver' && c.id === 'tweeter' ? { ...c, horn: undefined } : c)),
    }
    // 트위터만 직접 구동 (크로스오버 빼고) — 비교는 드라이버 자체
    const only = (s: SpeakerScene): SpeakerScene => ({
      ...s,
      connectors: s.connectors.filter((c) => c.id === 'tweeter').map((c) => (c.kind === 'driver' ? { ...c, terminals: { plus: 'amp', minus: 'gnd' } } : c)),
      network: { ampNode: 'amp', parts: [] },
    })
    const f = Float64Array.from([1000, 1500, 2000, 3000])
    const center: Vec3 = [0, 0.19 + 0.095, 0.14]
    const a = spinorama(solveScene(only(bare), f, air), { center, forward: [0, 0, 1] })
    const b = spinorama(solveScene(only(WAVEGUIDE_TWO_WAY), f, air), { center, forward: [0, 0, 1] })
    for (let i = 0; i < f.length; i++) {
      expect(b.spDi[i], `${f[i]} DI`).toBeGreaterThan(a.spDi[i] + 1.5)
      expect(b.onAxis[i], `${f[i]} 축상`).toBeGreaterThan(a.onAxis[i] + 1)
    }
    // 피스톤 DI (33 mm 돔, 3 kHz ka ≈ 0.9 → 반공간 ≈ 4 dB) 대비 웨이브가이드는 90° 빔 쪽 (≈ 8 dB)
    void baffledPistonDI
  })
})
