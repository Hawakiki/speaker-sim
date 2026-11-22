import { describe, expect, it } from 'vitest'
import { STANDARD_AIR } from '../sim/air'
import { DRIVER_LIBRARY } from '../scene/examples'
import { PENALTY, RULES } from './rules'
import { driverFromTS } from '../sim/driver'
import { logFrequencies } from '../sim/sweep'
import { simulateVented } from '../sim/systems/vented'
import {
  effectiveDiameter,
  evaluateRealism,
  evaluateRealismWithDiaphragm,
  fmt,
  pipePeakLevel,
  realismGrade,
  realismScore,
  sizeClass,
} from './evaluate'
import type { AnyFinding, RealismDriver, RealismInput, RealismInputWithDiaphragm, RealismPassiveRadiator, Severity } from './types'

const air = STANDARD_AIR

/** PB-165 (폼 기본 프리셋, 장면 예제와 같은 값) */
const WOOFER: RealismDriver = { Re: 5.6, Le: 0.45e-3, Fs: 38, Qms: 3.8, Qes: 0.42, Vas: 0.022, Sd: 0.0132, Xmax: 0.005 }
/** PR-200 (폼 기본 PR) */
const PR: RealismPassiveRadiator = { Sd: 0.022, Mmd: 0.12, Cms: 0.3e-3, Qms: 6, addedMass: 0, Xmax: 0.014, count: 1 }

const ids = (r: { findings: readonly AnyFinding[] }) => r.findings.map((f) => f.id)
const find = <F extends AnyFinding>(r: { findings: readonly F[] }, id: string) => r.findings.find((f) => f.id === id)
const sev = (r: { findings: readonly AnyFinding[] }, id: string): Severity | undefined => find(r, id)?.severity

describe('점수·등급', () => {
  it('감점 합, 0~100 자르기', () => {
    expect(realismScore([])).toBe(100)
    expect(realismScore([{ severity: 'info' }, { severity: 'minor' }])).toBe(100 - PENALTY.minor)
    expect(realismScore([{ severity: 'impossible' }, { severity: 'impossible' }, { severity: 'impossible' }])).toBe(0)
  })

  it('경계: 85/60/30 (포함)', () => {
    expect(realismGrade(100)).toBe('현실적')
    expect(realismGrade(85)).toBe('현실적')
    expect(realismGrade(84.9)).toBe('조금 의심')
    expect(realismGrade(60)).toBe('조금 의심')
    expect(realismGrade(59)).toBe('비현실적')
    expect(realismGrade(30)).toBe('비현실적')
    expect(realismGrade(29)).toBe('불가능')
  })

  it('minor 3개 = 85 현실적, 4개 = 80 조금 의심', () => {
    const m = (k: number) => Array.from({ length: k }, () => ({ severity: 'minor' as const }))
    expect(realismGrade(realismScore(m(3)), m(3))).toBe('현실적')
    expect(realismGrade(realismScore(m(4)), m(4))).toBe('조금 의심')
  })

  it('최악 심각도 상한: major 하나 → 비현실적, impossible → 불가능', () => {
    expect(realismGrade(85, [{ severity: 'major' }])).toBe('비현실적')
    expect(realismGrade(60, [{ severity: 'impossible' }])).toBe('불가능')
    expect(realismGrade(10, [{ severity: 'major' }])).toBe('불가능')
  })
})

describe('기본 프리셋·예제 = 현실적', () => {
  it('폼 기본값 (PB-165 밀폐 12 L, 2.5 mm² 3 m 구리, DF 100)', () => {
    const r = evaluateRealism({
      driver: WOOFER,
      box: { Vb: 0.012 },
      cable: { material: 'copper', length: 3, area: 2.5e-6, spacing: 6e-3, stranding: { kind: 'stranded', strands: 50 } },
      amp: { dampingFactor: 100 },
      Vg: 2.83,
    })
    expect(r.findings.filter((f) => f.severity !== 'info'), ids(r).join()).toEqual([])
    expect(r.score).toBe(100)
    expect(r.grade).toBe('현실적')
  })

  it('폼 기본 PR (PR-200) 과 벤트형 기본 포트 (50 mm × 20 cm)', () => {
    const pr = evaluateRealism({ driver: WOOFER, box: { Vb: 0.012 }, pr: PR })
    expect(pr.score, ids(pr).join()).toBeGreaterThanOrEqual(85)
    const v = evaluateRealism({ driver: WOOFER, box: { Vb: 0.012 }, port: { shape: 'round', diameter: 0.05, length: 0.2 } })
    expect(v.score, ids(v).join()).toBeGreaterThanOrEqual(85)
    expect(v.grade).toBe('현실적')
  })

  // 진동판 형태는 모델이 아는 값 그대로 (리본·AMT 는 RULES.ribbon 범위), 재질이 있으면 재질 판정까지 합친 보고서
  it.each(DRIVER_LIBRARY.map((m) => [m.name, m] as const))('장면 드라이버 %s', (_n, m) => {
    const driver = { ...m.ts, frameDiameter: m.geometry.frameDiameter, diaphragm: m.geometry.diaphragm }
    const r = evaluateRealismWithDiaphragm({
      driver,
      ...(m.material ? { diaphragm: { ...m.material, shape: m.geometry.diaphragm } } : {}),
    })
    expect(r.score, ids(r).join()).toBeGreaterThanOrEqual(85)
    expect(r.grade).toBe('현실적')
  })

  it('리본·AMT 를 형태 없이 (크기 등급으로) 보면 너무 가볍고 Qes 가 높다 → 리본 범위가 필요한 이유', () => {
    for (const id of ['rb60', 'amt25']) {
      const m = DRIVER_LIBRARY.find((x) => x.id === id)!
      const plain = evaluateRealism({ driver: { ...m.ts, frameDiameter: m.geometry.frameDiameter } })
      expect(ids(plain), id).toContain('driver.mass.low')
      expect(ids(plain), id).toContain('driver.qes.high')
      const rib = evaluateRealism({ driver: { ...m.ts, frameDiameter: m.geometry.frameDiameter, diaphragm: 'ribbon' } })
      expect(rib.score, ids(rib).join()).toBe(100)
    }
  })

  it('리본 박 두께: 알루미늄 10 µm 흔함, 80 µm major, 리본에 안 쓰는 재질 minor, 진동판 몫 규칙은 리본에 안 씀', () => {
    const m = DRIVER_LIBRARY.find((x) => x.id === 'rb60')!
    // 두께 판정만 보려고 Fs 를 낮춰 Mmd 를 키운 리본 (Fs 300 Hz → Mms ≈ 0.29 g: 80 µm 박 0.13 g 도 질량 모순 아님)
    const heavy = { ...m.ts, Fs: 300, diaphragm: 'ribbon' as const }
    const run = (material: 'aluminum' | 'paper', thickness: number, driver = heavy) =>
      evaluateRealismWithDiaphragm({ driver, diaphragm: { material, thickness, shape: 'ribbon' } })
    expect(ids(run('aluminum', 10e-6)).some((x) => x.startsWith('driver.diaphragm.thickness'))).toBe(false)
    expect(sev(run('aluminum', 30e-6), 'driver.diaphragm.thickness.high')).toBe('minor')
    expect(sev(run('aluminum', 80e-6), 'driver.diaphragm.thickness.high')).toBe('major')
    expect(sev(run('aluminum', 3e-6), 'driver.diaphragm.thickness.low')).toBe('minor')
    expect(sev(run('paper', 10e-6), 'driver.diaphragm.ribbonMaterial')).toBe('minor')
    // 진동판 몫 m_d/Mmd: RB-60 에 12.5 µm 박 = 2700 × 12.5 µm × 6 cm² = 20.3 mg ≈ Mmd 24.1 mg 의 0.84 배 (돔이면 minor)
    //   — 리본은 박이 곧 도체라 판정 안 함
    const shareRun = run('aluminum', 12.5e-6, { ...m.ts, diaphragm: 'ribbon' })
    expect(ids(shareRun)).not.toContain('driver.diaphragm.share')
    expect(ids(shareRun)).not.toContain('driver.diaphragm.mass')
    expect(ids(evaluateRealismWithDiaphragm({ driver: m.ts, diaphragm: { material: 'aluminum', thickness: 12.5e-6, shape: 'dome' } }))).toContain(
      'driver.diaphragm.share',
    )
  })

  it('폼 드라이버 프리셋들', () => {
    const presets: RealismDriver[] = [
      { Re: 5.8, Le: 0.8e-3, Fs: 30, Qms: 4.5, Qes: 0.38, Vas: 0.055, Sd: 0.022, Xmax: 0.007 },
      { Re: 6.4, Le: 0.08e-3, Fs: 80, Qms: 2.8, Qes: 0.6, Vas: 0.0035, Sd: 0.0052, Xmax: 0.0025 },
    ]
    for (const d of presets) expect(evaluateRealism({ driver: d }).score).toBe(100)
  })
})

describe('가짜 PR 사례 (Sd 132 cm², Mmd 30 g, Cms 10 mm/N, Qms 1.5)', () => {
  const fake: RealismPassiveRadiator = { Sd: 0.0132, Mmd: 0.03, Cms: 0.01, Qms: 1.5, addedMass: 0, Xmax: 0.014, count: 1 }
  const r = evaluateRealism({ driver: WOOFER, box: { Vb: 0.012 }, pr: fake })

  it('Cms major (불가능은 아님), Qms minor, 등급 하락', () => {
    expect(sev(r, 'pr.cms.high')).toBe('major')
    expect(sev(r, 'pr.qms.low')).toBe('minor')
    expect(r.findings.some((f) => f.severity === 'impossible')).toBe(false)
    expect(r.grade).toBe('비현실적')
    expect(r.score).toBe(100 - PENALTY.major - PENALTY.minor)
  })

  it('Vap ≈ 247 L → 이득 포화 info, fs,pr/fp 값', () => {
    // Vap = ρc²·Sd²·Cms
    const Vap = air.rho * air.c * air.c * 0.0132 ** 2 * 0.01
    expect(Vap * 1e3).toBeCloseTo(247, -1)
    const f = find(r, 'pr.vap.saturated')
    expect(f?.severity).toBe('info')
    expect(f?.value).toBeCloseTo(Vap / 0.012, 9)
    // 화면 계산값과 같은 숫자: 지금 노치 fs,pr 8.9 Hz, fp 41.5 Hz (prFreeResonance / prTuningFrequency)
    expect(f?.message).toContain('노치는 8.9 Hz')
    expect(f?.message).toContain('fp 는 41.5 Hz')
    // Cms 절반: 노치 fs,pr × √2 ≈ 12.6 Hz — 여전히 fp 한참 아래
    expect(f?.message).toContain('노치 12.6 Hz')
    expect(fmt(1 / Math.sqrt(1 + Vap / 0.012))).toBe('0.215')
  })

  it('방향 모름 → 처짐 info "x mm" (m·g·Cms ≈ 2.9 mm)', () => {
    const f = find(r, 'pr.sag.unknown')
    expect(f?.severity).toBe('info')
    // 0.03 kg × 9.80665 × 0.01 m/N = 2.94 mm (정의식 그대로)
    expect(f?.value).toBeCloseTo(0.03 * 9.80665 * 0.01 * 1e3, 9)
  })

  it('세로 장착 → 처짐 판정 (Xmax 14 mm 의 21 % → minor, Xmax 2.5 mm → impossible)', () => {
    const v = evaluateRealism({ pr: { ...fake, axis: 'vertical' } })
    expect(sev(v, 'pr.sag.vertical')).toBe('minor')
    const v2 = evaluateRealism({ pr: { ...fake, axis: 'vertical', Xmax: 0.0025 } })
    expect(sev(v2, 'pr.sag.vertical')).toBe('impossible')
    expect(v2.grade).toBe('불가능')
    expect(find(evaluateRealism({ pr: { ...fake, axis: 'horizontal' } }), 'pr.sag.unknown')).toBeUndefined()
  })
})

describe('규칙별 극단 입력', () => {
  const drv = (p: Partial<RealismDriver>) => evaluateRealism({ driver: { ...WOOFER, ...p } })

  it('공기 부하 > Mms → impossible', () => {
    // Vas 를 키우면 Cms ↑ → Mms = 1/(ωs²Cms) ↓. 6.5" 공기 부하 ≈ 2·8ρa³/3 ≈ 1.7 g
    const r = drv({ Vas: 0.4 })
    expect(sev(r, 'driver.mass.air')).toBe('impossible')
    expect(r.grade).toBe('불가능')
  })

  it('면밀도: 너무 가벼움 major / 무거움 minor', () => {
    // Vas 0.15 → Cms 6.1 mm/N, Mms ≈ 2.9 g → 0.22 kg/m² (< 0.25), 공기 부하 1.75 g 보다는 무거움
    expect(sev(drv({ Vas: 0.15 }), 'driver.mass.low')).toBe('major')
    // Vas 0.003 → Mms ≈ 145 g → 11 kg/m² (6 < · < 15)
    expect(sev(drv({ Vas: 0.003 }), 'driver.mass.high')).toBe('minor')
  })

  it('Fs: 크기별', () => {
    expect(sev(drv({ Fs: 10 }), 'driver.fs.low')).toBe('major')
    expect(sev(drv({ Fs: 90 }), 'driver.fs.high')).toBe('minor')
    // 같은 1 kHz 라도 트위터 크기면 정상
    const tw = DRIVER_LIBRARY[1].ts
    expect(find(evaluateRealism({ driver: { ...tw, Fs: 1000 } }), 'driver.fs.high')).toBeUndefined()
  })

  it('Qms, Qes', () => {
    expect(sev(drv({ Qms: 40 }), 'driver.qms.high')).toBe('major')
    expect(sev(drv({ Qms: 1.2 }), 'driver.qms.low')).toBe('minor')
    expect(sev(drv({ Qes: 0.05 }), 'driver.qes.low')).toBe('major')
  })

  it('η₀ > 7 % → major', () => {
    // η₀ ∝ Fs³·Vas/Qes. Qes 0.1 + Vas 0.08 → 큰 값
    const r = drv({ Qes: 0.12, Vas: 0.08, Fs: 50 })
    expect(sev(r, 'driver.eta0.high')).toBe('major')
  })

  it('Xmax/d 단계', () => {
    const d = effectiveDiameter(WOOFER.Sd)
    expect(sev(drv({ Xmax: 0.1 * d }), 'driver.xmax.ratio')).toBe('minor')
    expect(sev(drv({ Xmax: 0.2 * d }), 'driver.xmax.ratio')).toBe('major')
    expect(sev(drv({ Xmax: 0.3 * d }), 'driver.xmax.ratio')).toBe('impossible')
  })

  it('Le 시정수, Re', () => {
    expect(sev(drv({ Le: 40e-3 }), 'driver.le.high')).toBe('major')
    expect(find(drv({ Le: 0 }), 'driver.le.low')).toBeUndefined() // 0 = 모델에서 끔
    expect(sev(drv({ Re: 0.2 }), 'driver.re.low')).toBe('major')
  })

  it('프레임보다 큰 진동판 → impossible', () => {
    expect(sev(evaluateRealism({ driver: { ...WOOFER, frameDiameter: 0.12 } }), 'driver.frame.fit')).toBe('impossible')
    expect(sev(evaluateRealism({ driver: { ...WOOFER, frameDiameter: 0.135 } }), 'driver.frame.fit')).toBe('major')
  })

  it('PR 배제량 < 1 → major, < 1.5 → minor', () => {
    const base = { driver: WOOFER, box: { Vb: 0.012 } }
    // 드라이버 132 cm² × 5 mm = 66 cm³
    expect(sev(evaluateRealism({ ...base, pr: { ...PR, Sd: 0.0132, Xmax: 0.004 } }), 'pr.displacement')).toBe('major')
    expect(sev(evaluateRealism({ ...base, pr: { ...PR, Sd: 0.0132, Xmax: 0.006 } }), 'pr.displacement')).toBe('minor')
  })

  it('PR 면밀도', () => {
    expect(sev(evaluateRealism({ pr: { ...PR, Mmd: 0.005 } }), 'pr.mass.low')).toBe('major')
  })

  it('포트: 관이 상자보다 큼 → impossible, 안 들어감 → 치수 알면 minor/major', () => {
    const port = { shape: 'round', diameter: 0.1, length: 1.5 } as const
    expect(sev(evaluateRealism({ box: { Vb: 0.01 }, port }), 'port.volume')).toBe('impossible')
    const inner = [0.2, 0.3, 0.25] as const
    const p40 = { shape: 'round', diameter: 0.05, length: 0.4 } as const
    expect(sev(evaluateRealism({ box: { Vb: 0.015, innerSize: inner }, port: p40 }), 'port.fit')).toBe('minor')
    const p80 = { shape: 'round', diameter: 0.05, length: 0.8 } as const
    expect(sev(evaluateRealism({ box: { Vb: 0.015, innerSize: inner }, port: p80 }), 'port.fit')).toBe('major')
    // 치수 모름 → 한 단계 약하게
    expect(sev(evaluateRealism({ box: { Vb: 0.015 }, port: p40 }), 'port.fit')).toBe('info')
  })

  it('포트 파이프 공명 f1 = c/(2·Leff)', () => {
    const port = { shape: 'round', diameter: 0.05, length: 0.4 } as const
    const r = evaluateRealism({ driver: WOOFER, box: { Vb: 0.05 }, port })
    const f = find(r, 'port.pipe')
    // Leff = L + (0.6133 + 0.8488)·a (vented.ts 끝단 보정)
    expect(f?.value).toBeCloseTo(air.c / (2 * (0.4 + (0.6133 + 8 / (3 * Math.PI)) * 0.025)), 6)
    expect(f?.severity).toBe('minor')
    // 서브우퍼 (12" 급 Sd 500 cm²) 는 감점 없음
    const sub = evaluateRealism({ driver: { ...DRIVER_LIBRARY[2].ts, Sd: 0.05 }, box: { Vb: 0.05 }, port })
    expect(sev(sub, 'port.pipe')).toBe('info')
  })

  it('관 공명 문구: 응답 없으면 식 + "그래프의 포트 소리", 있으면 계산된 봉우리와 우퍼 대비 dB', () => {
    const port = { shape: 'round', diameter: 0.05, length: 0.4 } as const
    const plain = find(evaluateRealism({ driver: WOOFER, box: { Vb: 0.05 }, port }), 'port.pipe')
    expect(plain?.detail).toContain('f1 ≈ c/(2·Leff)')
    expect(plain?.detail).toContain('그래프의 포트 소리에 이 공명이 봉우리로 보입니다')
    expect(plain?.detail).not.toContain('넣지 않음')
    // 실제 벤트형 응답 (전송선 포트) → 봉우리 레벨
    const f1 = plain?.value ?? NaN
    const freqs = logFrequencies(20, 2000, 96)
    const r = simulateVented({ driver: driverFromTS({ name: 'w', ...WOOFER }, air), Vb: 0.05, port }, freqs, air)
    const input = { driver: WOOFER, box: { Vb: 0.05 }, port, response: { freqs, portSplDb: r.portSplDb, frontSplDb: r.frontSplDb } }
    const peak = pipePeakLevel(input, f1)
    expect(peak).not.toBeNull()
    // 첫 봉우리는 f1 의 0~3 % 위 (vented 관 공명 테스트), 1/96 옥타브 격자 한 칸 (0.7 %) 여유
    expect(peak!.f / f1).toBeGreaterThan(0.99)
    expect(peak!.f / f1).toBeLessThan(1.04)
    const k = freqs.indexOf(peak!.f)
    expect(peak!.belowDb).toBeCloseTo(r.frontSplDb[k] - r.portSplDb[k], 12)
    const withLevel = find(evaluateRealism(input), 'port.pipe')
    expect(withLevel?.detail).toContain(`계산된 봉우리 ${fmt(peak!.f)} Hz`)
    expect(withLevel?.detail).toContain(`${fmt(Math.abs(peak!.belowDb))} dB`)
    expect(withLevel?.message).toContain('그래프의 포트 소리에 이 봉우리가 보입니다')
    // 대역을 못 덮는 응답 → 식만
    const narrow = { freqs: Float64Array.of(20, 30, 40), portSplDb: Float64Array.of(1, 2, 3), frontSplDb: Float64Array.of(4, 5, 6) }
    expect(pipePeakLevel({ ...input, response: narrow }, f1)).toBeNull()
  })

  it('포트 속도 > 17 minor, > 34 major', () => {
    const freqs = new Float64Array([30, 40])
    const port = { shape: 'round', diameter: 0.05, length: 0.1 } as const
    const r = (v: number) =>
      evaluateRealism({ box: { Vb: 0.02 }, port, response: { freqs, portVelocityPeak: new Float64Array([v, 1]) } })
    expect(find(r(16), 'port.velocity')).toBeUndefined()
    expect(sev(r(20), 'port.velocity')).toBe('minor')
    expect(sev(r(40), 'port.velocity')).toBe('major')
  })

  it('응답 편심: 20 Hz 미만은 무시, 2배 초과 minor', () => {
    const freqs = new Float64Array([10, 30])
    const r = (x10: number, x30: number) =>
      evaluateRealism({ driver: WOOFER, response: { freqs, excursionPeak: new Float64Array([x10, x30]) } })
    expect(find(r(0.05, 0.004), 'response.excursion')).toBeUndefined()
    expect(sev(r(0, 0.006), 'response.excursion')).toBe('info')
    expect(sev(r(0, 0.012), 'response.excursion')).toBe('minor')
  })

  it('흡음재 밀도: 재질별, 섬유 겹침 → impossible, 벤트 과충전 minor', () => {
    expect(sev(evaluateRealism({ fill: { material: 'polyester', packingDensity: 30, fraction: 0.5 } }), 'fill.density.high')).toBe('minor')
    expect(sev(evaluateRealism({ fill: { material: 'polyester', packingDensity: 80, fraction: 0.5 } }), 'fill.density.high')).toBe('major')
    // 같은 30 kg/m³ 라도 유리섬유는 정상
    expect(evaluateRealism({ fill: { material: 'fiberglass', packingDensity: 30, fraction: 0.5 } }).findings).toEqual([])
    expect(sev(evaluateRealism({ fill: { material: 'wool', packingDensity: 900, fraction: 0.5 } }), 'fill.density.impossible')).toBe('impossible')
    const port = { shape: 'round', diameter: 0.05, length: 0.1 } as const
    const v = evaluateRealism({ box: { Vb: 0.02 }, port, fill: { material: 'polyester', packingDensity: 10, fraction: 1 } })
    expect(sev(v, 'fill.fraction.port')).toBe('minor')
  })

  it('케이블: 크기·틈. 순도·동결은 info (감점 없음)', () => {
    const base = { material: 'copper', length: 3, area: 2.5e-6, spacing: 6e-3, stranding: { kind: 'solid' } } as const
    expect(sev(evaluateRealism({ cable: { ...base, area: 0.03e-6 } }), 'cable.area.low')).toBe('major')
    expect(sev(evaluateRealism({ cable: { ...base, length: 500 } }), 'cable.length.high')).toBe('major')
    expect(sev(evaluateRealism({ cable: { ...base, spacing: 1.85e-3 } }), 'cable.gap')).toBe('minor')
    const exotic = evaluateRealism({ cable: { ...base, material: 'ofc', purity: '7N', cryoTreated: true } })
    expect(exotic.findings.map((f) => f.severity)).toEqual(['info', 'info'])
    expect(exotic.score).toBe(100)
    expect(exotic.grade).toBe('현실적')
  })

  it('앰프 DF: 아주 큼 info, 아주 작음 minor', () => {
    expect(sev(evaluateRealism({ amp: { dampingFactor: 1e6 } }), 'amp.df.high')).toBe('info')
    expect(sev(evaluateRealism({ amp: { dampingFactor: 0.2 } }), 'amp.df.low')).toBe('minor')
    expect(evaluateRealism({ amp: { dampingFactor: 1e6 } }).score).toBe(100)
  })

  it('잘못된 입력 (0·NaN) 은 throw 없이 건너뜀', () => {
    const bad: RealismInput = { driver: { ...WOOFER, Fs: 0 }, pr: { ...PR, Cms: Number.NaN }, box: { Vb: 0 } }
    expect(evaluateRealism(bad).findings).toEqual([])
  })
})

describe('보조', () => {
  it('크기 등급 경계', () => {
    expect(sizeClass(DRIVER_LIBRARY[1].ts.Sd)).toBe('tweeter')
    expect(sizeClass(0.0052)).toBe('midrange')
    expect(sizeClass(0.033)).toBe('woofer') // 10" (유효 지름 20.5 cm)
    expect(sizeClass(0.05)).toBe('subwoofer')
  })

  it('규칙 표: common ⊂ plausible', () => {
    const ranges = [
      ...Object.values(RULES.driverMass),
      ...Object.values(RULES.driverFs),
      ...Object.values(RULES.driverQms),
      RULES.driverQes,
      RULES.driverEfficiency,
      RULES.driverCoil.tau,
      RULES.driverCoil.Re,
      RULES.prCms,
      RULES.prQms,
      RULES.prMass,
      RULES.fillDensity.polyester,
      RULES.fillDensity.wool,
      RULES.fillDensity.fiberglass,
      RULES.cableSize.area,
      RULES.cableSize.length,
      RULES.cableSize.spacing,
    ]
    for (const r of ranges) {
      expect(r.plausible[0]).toBeLessThanOrEqual(r.common[0])
      expect(r.plausible[1]).toBeGreaterThanOrEqual(r.common[1])
    }
  })
})

describe('진동판 재질 (질량·두께·브레이크업)', () => {
  const lib = (id: string) => {
    const m = DRIVER_LIBRARY.find((x) => x.id === id)
    if (!m?.material) throw new Error(id)
    return m
  }
  const inputOf = (id: string, over: Partial<{ material: RealismInputWithDiaphragm['diaphragm'] }> = {}): RealismInputWithDiaphragm => {
    const m = lib(id)
    return { driver: { ...m.ts }, diaphragm: over.material ?? { ...m.material!, shape: m.geometry.diaphragm } }
  }

  it('라이브러리 재질은 모두 감점 없음 (info 만)', () => {
    for (const m of DRIVER_LIBRARY) {
      if (!m.material) continue
      const r = evaluateRealismWithDiaphragm({ driver: { ...m.ts }, diaphragm: { ...m.material, shape: m.geometry.diaphragm } })
      const extra = r.findings.filter((f) => f.rule === 'diaphragmMass' || f.rule === 'diaphragmThickness' || f.rule === 'breakup')
      expect(extra.every((f) => f.severity === 'info'), m.id).toBe(true)
      expect(extra.filter((f) => f.rule === 'breakup')).toHaveLength(1)
    }
  })

  it('DM-25: 브레이크업 ≈ 65 kHz 가청대역 밖 info (20 kHz 의 2배 넘어 "한참 위"), 스캠 판정 없음', () => {
    const r = evaluateRealismWithDiaphragm(inputOf('dm25'))
    const f = find(r, 'driver.breakup.ultrasonic')
    expect(f?.severity).toBe('info')
    // examples.ts 주석 "≈ 65 kHz" (±2 %)
    expect(f!.value / 65000).toBeCloseTo(1, 1)
    expect(f!.message).toMatch(/^브레이크업 64\.9 kHz — 사람 귀\(20 kHz\)보다 한참 위라/)
    expect(f!.message).not.toMatch(/스캠/)
    expect(r.score).toBe(100)
  })

  it('BE-25 34 kHz 는 "한참" 없이 밖, AL-165 5.4 kHz 는 가청대역 안 info', () => {
    const be = find(evaluateRealismWithDiaphragm(inputOf('be25')), 'driver.breakup.ultrasonic')
    expect(be?.value).toBeGreaterThan(RULES.breakup.audibleLimit)
    expect(be?.value).toBeLessThan(RULES.breakup.audibleLimit * RULES.breakup.farAbove)
    expect(be?.message).not.toMatch(/한참/)
    const al = find(evaluateRealismWithDiaphragm(inputOf('al165')), 'driver.breakup.audible')
    expect(al?.severity).toBe('info')
    // 기준점 콘 5.5 kHz 근처 (al165 Mmd 가 기준점 22 g 과 같음, ±2 %)
    expect(al!.value / 5500).toBeCloseTo(1, 1)
  })

  it('진동판 질량 ≥ Mmd → impossible (등급 불가능), 80 % 넘으면 minor', () => {
    const tw = DRIVER_LIBRARY.find((x) => x.id === 'tw25')!
    // 세라믹 0.2 mm 돔: 3900 × 0.2e-3 × 8.5e-4 = 0.663 g ≫ Mmd 0.176 g
    const bad = evaluateRealismWithDiaphragm({ driver: { ...tw.ts }, diaphragm: { material: 'ceramic', thickness: 0.2e-3, shape: 'dome' } })
    expect(sev(bad, 'driver.diaphragm.mass')).toBe('impossible')
    expect(bad.grade).toBe('불가능')
    // 질량이 모순이면 두께·브레이크업 판정은 하지 않음 (twoMassFor 가 던지는 조합)
    expect(ids(bad).some((x) => x.startsWith('driver.breakup'))).toBe(false)
    // 세라믹 50 µm: 0.166 g / 0.176 g = 94 % → minor
    const heavy = evaluateRealismWithDiaphragm({ driver: { ...tw.ts }, diaphragm: { material: 'ceramic', thickness: 50e-6, shape: 'dome' } })
    const share = find(heavy, 'driver.diaphragm.share')
    expect(share?.severity).toBe('minor')
    expect(share!.value).toBeCloseTo(((3900 * 50e-6 * 8.5e-4) / 0.17624e-3) * 100, 0)
  })

  it('두께: 흔한 범위 밖 minor, 만들 수 있는 범위 밖 major (값은 µm)', () => {
    const tw = DRIVER_LIBRARY.find((x) => x.id === 'tw25')!
    const at = (h: number) => evaluateRealismWithDiaphragm({ driver: { ...tw.ts }, diaphragm: { material: 'aluminum', thickness: h, shape: 'dome' } })
    expect(ids(at(40e-6)).some((x) => x.startsWith('driver.diaphragm.thickness'))).toBe(false)
    expect(sev(at(20e-6), 'driver.diaphragm.thickness.low')).toBe('minor')
    expect(sev(at(10e-6), 'driver.diaphragm.thickness.low')).toBe('major')
    expect(sev(at(70e-6), 'driver.diaphragm.thickness.high')).toBe('minor') // 80 µm 는 0.184 g > Mmd 0.176 g 라 불가능 쪽
    expect(find(at(10e-6), 'driver.diaphragm.thickness.low')?.value).toBeCloseTo(10, 9)
    expect(find(at(10e-6), 'driver.diaphragm.thickness.low')?.typicalRange).toEqual([25, 60])
  })

  it('리본은 두께 판정 없이 "강체" info, 재질 없으면 진동판 판정 없음', () => {
    const tw = DRIVER_LIBRARY.find((x) => x.id === 'tw25')!
    const r = evaluateRealismWithDiaphragm({ driver: { ...tw.ts }, diaphragm: { material: 'aluminum', thickness: 10e-6, shape: 'ribbon' } })
    expect(sev(r, 'driver.breakup.ribbon')).toBe('info')
    expect(ids(r).some((x) => x.startsWith('driver.diaphragm.thickness'))).toBe(false)
    const none = evaluateRealismWithDiaphragm({ driver: { ...tw.ts } })
    expect(none.findings.some((f) => f.rule === 'breakup' || f.rule === 'diaphragmMass')).toBe(false)
    // 재질이 없으면 공통 평가와 똑같은 보고서 (폼 결과 불변)
    expect(none).toEqual(evaluateRealism({ driver: { ...tw.ts } }))
  })

  it('합친 보고서: 점수·등급은 공통 + 진동판 발견으로 다시 계산 (impossible 하나 = 감점 40, 등급 불가능)', () => {
    const tw = DRIVER_LIBRARY.find((x) => x.id === 'tw25')!
    const base = evaluateRealism({ driver: { ...tw.ts } })
    const r = evaluateRealismWithDiaphragm({ driver: { ...tw.ts }, diaphragm: { material: 'ceramic', thickness: 0.2e-3, shape: 'dome' } })
    expect(r.score).toBe(Math.max(0, base.score - PENALTY.impossible))
    expect(r.findings.slice(0, 1).map((f) => f.severity)).toEqual(['impossible'])
  })
})

describe('그릴 규칙 표 (RULES.grille) 와 투과 모델의 정합', () => {
  it('막힌 판 기본값은 1 kHz 에서 기준을 한참 넘고, 구멍 있는 재질 기본값은 기준 아래 (판정 경계가 애매하지 않음)', async () => {
    const { GRILLE_MATERIAL_IDS, insertionLossDb, resolveGrilleMaterial } = await import('../scene/grille')
    const g = RULES.grille
    for (const id of GRILLE_MATERIAL_IDS) {
      const loss = insertionLossDb(resolveGrilleMaterial({ material: id }), g.blockedAtHz, 0.015, STANDARD_AIR)
      if ((g.blockedMaterials as readonly string[]).includes(id)) expect(loss, id).toBeGreaterThan(5 * g.blockedDb)
      else expect(loss, id).toBeLessThan(g.blockedDb / 2)
    }
    // 순금 메쉬 = info 만 (감점 0)
    expect(PENALTY.info).toBe(0)
    expect(g.noEffect).toEqual(['goldMesh'])
  })
})
