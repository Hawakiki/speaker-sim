import { describe, expect, it } from 'vitest'
import { DESIGN_PRESETS, DESIGN_RANGES, designDriver, type DesignPresetId } from '.'
import { driverRealismInput } from '../editor/realism'
import { evaluateRealismWithDiaphragm } from '../realism'
import { DRIVER_LIBRARY } from '../scene/examples'
import type { DriverDesign } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { driverFromTS, movingMassWithoutAir, suspensionResistance } from '../sim/driver'
import { KLIPPEL_BL_AT_XMAX, KLIPPEL_CMS_AT_XMAX } from '../sim/nonlinear/curves'
import { nonlinearValue } from './designDriver'

const air = STANDARD_AIR
const rel = (a: number, b: number) => Math.abs(a / b - 1)
const ids = Object.keys(DESIGN_PRESETS) as DesignPresetId[]

type Patch = { [K in keyof DriverDesign]?: DriverDesign[K] extends object ? Partial<DriverDesign[K]> : DriverDesign[K] }
export const patch = (d: DriverDesign, p: Patch): DriverDesign =>
  ({
    ...d,
    ...p,
    diaphragm: { ...d.diaphragm, ...p.diaphragm },
    suspension: { ...d.suspension, ...p.suspension },
    coil: { ...d.coil, ...p.coil },
    motor: { ...d.motor, ...p.motor },
  }) as DriverDesign

const run = (d: DriverDesign) => designDriver(d, { id: 'x', name: 'x' })

describe('유닛 설계 계약', () => {
  it.each(ids)('%s 시작 설계: T/S 가 유한한 양수, 불가능 문제 없음, 모델에 design 이 붙음', (id) => {
    const d = DESIGN_PRESETS[id]
    const r = designDriver(d, { id: `my-${id}`, name: id })
    for (const [k, v] of Object.entries(r.model.ts)) expect(v > 0 && Number.isFinite(v), k).toBe(true)
    expect(r.issues.filter((x) => x.severity === 'impossible')).toEqual([])
    expect(r.model.design).toBe(d)
    expect(r.model.id).toBe(`my-${id}`)
    console.info(
      `[설계] ${id}: Fs ${r.derived.Fs.toFixed(0)} Hz, Qms ${r.derived.Qms.toFixed(2)}, Qes ${r.derived.Qes.toFixed(2)}, Qts ${r.derived.Qts.toFixed(2)}, Vas ${(r.derived.Vas * 1e3).toFixed(2)} L, Re ${r.derived.Re.toFixed(2)} Ω, Le ${(r.derived.Le * 1e3).toFixed(3)} mH, Bl ${r.derived.Bl.toFixed(2)}, B ${r.derived.Bgap.toFixed(2)} T, Mms ${(r.derived.Mms * 1e3).toFixed(2)} g, Xmax ${(r.derived.Xmax * 1e3).toFixed(2)} mm, 감도 ${r.derived.sensitivity2V83.toFixed(1)} dB, 정격 ${r.derived.powerRating.toFixed(0)} W, 서라운드 공진 ${r.derived.surroundResonance.toFixed(0)} Hz, 무게 ${r.derived.totalMass.toFixed(2)} kg`,
    )
  })

  it('시작 설계의 입력은 모두 DESIGN_RANGES 안', () => {
    for (const d of Object.values(DESIGN_PRESETS)) {
      const values: Record<string, number | undefined> = {
        'diaphragm.effectiveDiameter': d.diaphragm.effectiveDiameter,
        'diaphragm.thickness': d.diaphragm.thickness,
        'suspension.surroundWidth': d.suspension.surroundWidth,
        'suspension.surroundThickness': d.suspension.surroundThickness,
        'suspension.stiffness': d.suspension.stiffness,
        'suspension.travel': d.suspension.travel,
        'coil.diameter': d.coil.diameter,
        'coil.windingHeight': d.coil.windingHeight,
        'coil.layers': d.coil.layers,
        'coil.wireDiameter': d.coil.wireDiameter,
        'motor.magnetMass': d.motor.magnetMass,
        'motor.gapHeight': d.motor.gapHeight,
        rearChamber: d.rearChamber,
      }
      for (const [k, [lo, hi]] of Object.entries(DESIGN_RANGES)) {
        const v = values[k]
        if (v === undefined) continue
        expect(v >= lo && v <= hi, `${d.role} ${k}`).toBe(true)
      }
    }
  })
})

describe('시작 설계 (프리셋)', () => {
  it.each(ids)('%s: 기존 현실성 판정 "현실적", major 이상 설계 문제 없음', (id) => {
    const r = run(DESIGN_PRESETS[id])
    const rep = evaluateRealismWithDiaphragm(driverRealismInput(r.model, 'lf', 'horizontal'))
    expect(rep.grade, rep.findings.map((f) => f.id).join(',')).toBe('현실적')
    expect(r.issues.filter((x) => x.severity === 'major' || x.severity === 'impossible')).toEqual([])
  })

  it('역할별 목표 범위 (우퍼 6.5" · 미드 4" · 트위터 1" 자성유체)', () => {
    const w = run(DESIGN_PRESETS.woofer).derived
    expect(w.Fs).toBeGreaterThan(35)
    expect(w.Fs).toBeLessThan(55)
    expect(w.Qts).toBeGreaterThan(0.3)
    expect(w.Qts).toBeLessThan(0.5)
    expect(w.Re).toBeGreaterThan(5.5)
    expect(w.Re).toBeLessThan(6.5)
    expect(w.Xmax).toBeGreaterThan(4e-3)
    expect(w.Xmax).toBeLessThan(6e-3)
    const m = run(DESIGN_PRESETS.midrange).derived
    expect(m.Fs).toBeGreaterThan(60)
    expect(m.Fs).toBeLessThan(120)
    const t = run(DESIGN_PRESETS.tweeter)
    expect(DESIGN_PRESETS.tweeter.motor.ferrofluid).toBe(true)
    expect(t.derived.Fs).toBeGreaterThan(500)
    expect(t.derived.Fs).toBeLessThan(1000)
    expect(t.derived.Re).toBeGreaterThan(4.7)
    expect(t.derived.Re).toBeLessThan(6)
    // 자성유체 트위터 Qms 1–3
    expect(t.derived.Qms).toBeGreaterThan(1)
    expect(t.derived.Qms).toBeLessThan(3)
    expect(t.model.sealedRear).toBe(true)
  })
})

describe('왕복: driverFromTS(model.ts) ↔ derived', () => {
  it.each(ids)('%s: Mms·Cms·Bl·Rms·Mmd 상대 1e-9', (id) => {
    const r = run(DESIGN_PRESETS[id])
    const d = driverFromTS(r.model.ts, air)
    expect(rel(d.Mms, r.derived.Mms)).toBeLessThan(1e-9)
    expect(rel(d.Cms, r.derived.Cms)).toBeLessThan(1e-9)
    expect(rel(d.Bl, r.derived.Bl)).toBeLessThan(1e-9)
    expect(rel(d.Rms, r.derived.Rms)).toBeLessThan(1e-9)
    expect(rel(movingMassWithoutAir(d, air), r.derived.Mmd)).toBeLessThan(1e-9)
    // 회로가 쓰는 서스펜션 저항 = 방사 손실을 뺀 기계 손실 (> 0)
    expect(suspensionResistance(d, air)).toBeGreaterThan(0)
    expect(suspensionResistance(d, air)).toBeLessThan(r.derived.Rms)
    const m = r.derived.masses
    expect(rel(m.diaphragm + m.coil + m.former + m.suspension + m.other, r.derived.Mmd)).toBeLessThan(1e-12)
  })
})

/**
 * 보정: 라이브러리 가상 제품을 흔한 실제 구조값으로 설계해 본다.
 *   PB-165 6.5": 1.5" 코일 2층 구리 0.225 mm, 감은 15 / 틈 6 mm, 페라이트 0.6 kg (≈ 116×65×17), 종이 0.45 mm, 쇼팅 링
 *   SB-1000 10": 2" 코일 4층 구리 0.48 mm, 30 / 8 mm, 유리섬유 보빈, 페라이트 2 kg (≈ 170×90×24), PP 0.6 mm, 쇼팅 링
 *   TW-25 1": 1" 코일 2층 CCAW 0.12 mm, 1.8 / 2.5 mm, 네오디뮴 6 g, 알루미늄 돔 40 µm, 천 엣지, 자성유체, 뒤 40 cm³
 * 서스펜션 강성은 데이터시트 Vas 에서 (스파이더 사양 = 입력값).
 */
const CAL: Readonly<Record<'pb165' | 'sb1000' | 'tw25', DriverDesign>> = {
  pb165: {
    version: 1,
    role: 'woofer',
    diaphragm: { shape: 'cone', effectiveDiameter: 0.1296, material: 'paper', thickness: 0.45e-3 },
    suspension: { surround: 'rubber', surroundProfile: 'halfRoll', surroundWidth: 0.012, surroundThickness: 1e-3, stiffness: 1124, travel: 0.01 },
    coil: { diameter: 0.0381, windingHeight: 0.015, layers: 2, wire: 'copper', wireDiameter: 0.225e-3, former: 'kapton' },
    motor: { magnet: 'ferrite', magnetMass: 0.6, gapHeight: 0.006, shortingRing: true, ferrofluid: false },
  },
  sb1000: {
    version: 1,
    role: 'subwoofer',
    diaphragm: { shape: 'cone', effectiveDiameter: 0.205, material: 'polypropylene', thickness: 0.6e-3 },
    suspension: { surround: 'rubber', surroundProfile: 'halfRoll', surroundWidth: 0.025, surroundThickness: 1.5e-3, stiffness: 2574, travel: 0.022 },
    coil: { diameter: 0.0508, windingHeight: 0.03, layers: 4, wire: 'copper', wireDiameter: 0.48e-3, former: 'glassFiber' },
    motor: { magnet: 'ferrite', magnetMass: 2, gapHeight: 0.008, shortingRing: true, ferrofluid: false },
  },
  tw25: {
    version: 1,
    role: 'tweeter',
    diaphragm: { shape: 'dome', effectiveDiameter: 0.0329, material: 'aluminum', thickness: 40e-6 },
    suspension: { surround: 'cloth', surroundProfile: 'halfRoll', surroundWidth: 0.004, surroundThickness: 0.15e-3, stiffness: 1000, travel: 1e-3 },
    coil: { diameter: 0.0254, windingHeight: 0.0018, layers: 2, wire: 'ccaw', wireDiameter: 0.12e-3, former: 'kapton' },
    motor: { magnet: 'neodymium', magnetMass: 0.006, gapHeight: 0.0025, shortingRing: false, ferrofluid: true },
    rearChamber: 4e-5,
  },
}

describe('보정: 라이브러리 유닛을 실제 구조값으로 설계', () => {
  it.each(Object.keys(CAL) as (keyof typeof CAL)[])('%s: Fs·Qms·Qes·Qts·Vas·Re 가 ±25 % 안', (id) => {
    const r = run(CAL[id])
    const lib = DRIVER_LIBRARY.find((m) => m.id === id)!.ts
    const got = r.model.ts
    const qts = (q: { Qms: number; Qes: number }) => (q.Qms * q.Qes) / (q.Qms + q.Qes)
    const err = {
      Fs: got.Fs / lib.Fs - 1,
      Qms: got.Qms / lib.Qms - 1,
      Qes: got.Qes / lib.Qes - 1,
      Qts: qts(got) / qts(lib) - 1,
      Vas: got.Vas / lib.Vas - 1,
      Re: got.Re / lib.Re - 1,
      Le: got.Le / lib.Le - 1,
      Xmax: got.Xmax / lib.Xmax - 1,
    }
    console.info(`[보정] ${id}: ` + Object.entries(err).map(([k, v]) => `${k} ${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)} %`).join(', '))
    for (const k of ['Fs', 'Qms', 'Qes', 'Qts', 'Vas', 'Re'] as const) expect(Math.abs(err[k]), k).toBeLessThan(0.25)
    // Le 는 쇼팅 링을 넣은 구조 기준 (없으면 PB-165·SB-1000 은 2 배쯤 — 라이브러리 값이 쇼팅 링급으로 낮음)
    expect(Math.abs(err.Le), 'Le').toBeLessThan(0.35)
    // Xmax: 콘은 ±25 %. TW-25 의 0.3 mm 는 기하 행정 (|1.8 − 2.5|/2 = 0.35) 급 값이고 여기 Xmax 는 Klippel 정의
    // (언더행 코일이 가장자리 자속 속으로 나가며 Bl 이 82 % 까지 떨어지는 변위) 라 2 배 남짓 나온다
    if (id === 'tw25') expect(r.derived.XmaxGeometric! / lib.Xmax).toBeCloseTo(1.17, 1)
    else expect(Math.abs(err.Xmax), 'Xmax').toBeLessThan(0.25)
  })
})

describe('경향 (철의 법칙)', () => {
  const W = DESIGN_PRESETS.woofer
  const T = DESIGN_PRESETS.tweeter
  it.each([
    ['페라이트 우퍼', W, [0.3, 0.45, 0.6, 0.8]],
    ['네오디뮴 트위터', T, [0.004, 0.007, 0.01, 0.015]],
  ] as const)('%s: 자석 ↑ → Bl ↑, Qes ↓, 감도 ↑', (_n, base, masses) => {
    const rs = masses.map((m) => run(patch(base, { motor: { magnetMass: m } })).derived)
    for (let i = 1; i < rs.length; i++) {
      expect(rs[i].Bl).toBeGreaterThan(rs[i - 1].Bl)
      expect(rs[i].Qes).toBeLessThan(rs[i - 1].Qes)
      expect(rs[i].sensitivity1W).toBeGreaterThan(rs[i - 1].sensitivity1W)
    }
  })

  it('철 포화: 같은 배수로 자석을 키워도 Bl 이 늘어나는 폭이 줄어듦 (값 꺾임 + info)', () => {
    const bl = [0.3, 0.6, 1.2, 2.4].map((m) => run(patch(W, { motor: { magnetMass: m } })))
    const gain = bl.slice(1).map((r, i) => r.derived.Bl / bl[i].derived.Bl)
    for (let i = 1; i < gain.length; i++) expect(gain[i]).toBeLessThan(gain[i - 1])
    expect(bl[3].derived.ironPeakB!).toBeGreaterThan(1.6)
    expect(bl[3].issues.some((x) => x.severity === 'info' && x.field === 'motor.magnetMass')).toBe(true)
  })

  it('오버행 길게 → Xmax ↑, 진동 질량 ↑, 효율 ↓', () => {
    const rs = [0.01, 0.014, 0.018, 0.022].map((h) => run(patch(W, { coil: { windingHeight: h }, suspension: { travel: 0.02 } })).derived)
    for (let i = 1; i < rs.length; i++) {
      expect(rs[i].Xmax).toBeGreaterThan(rs[i - 1].Xmax)
      expect(rs[i].Mmd).toBeGreaterThan(rs[i - 1].Mmd)
      expect(rs[i].sensitivity1W).toBeLessThan(rs[i - 1].sensitivity1W)
    }
  })

  it('진동판 무겁게 → Fs ↓, 감도 ↓', () => {
    const rs = [0.3e-3, 0.5e-3, 0.8e-3].map((t) => run(patch(W, { diaphragm: { thickness: t } })).derived)
    for (let i = 1; i < rs.length; i++) {
      expect(rs[i].Fs).toBeLessThan(rs[i - 1].Fs)
      expect(rs[i].sensitivity2V83).toBeLessThan(rs[i - 1].sensitivity2V83)
    }
  })

  it('알루미늄 보빈: 맴돌이 댐핑으로 Qms ↓ (B² 비례), 자성유체: Qms ↓·코일 열저항 ↓', () => {
    const k = run(W).derived
    const al = run(patch(W, { coil: { former: 'aluminum' } })).derived
    expect(al.Qms).toBeLessThan(0.8 * k.Qms)
    const dry = run(patch(T, { motor: { ferrofluid: false } })).derived
    const wet = run(T).derived
    expect(wet.Qms).toBeLessThan(0.6 * dry.Qms)
    expect(wet.rthVc!).toBeLessThan(dry.rthVc!)
    expect(wet.powerRating).toBeGreaterThan(dry.powerRating)
  })

  it('뒤 밀폐 공기 스프링: 뒤 방이 작을수록 Fs ↑ (Kms 에 ρc²Sd²/V)', () => {
    const big = run(patch(T, { rearChamber: 4e-5 })).derived
    const small = run(patch(T, { rearChamber: 5e-6 })).derived
    expect(small.Fs).toBeGreaterThan(big.Fs)
    expect(rel(small.Kms - big.Kms, air.rho * air.c ** 2 * small.Sd ** 2 * (1 / 5e-6 - 1 / 4e-5))).toBeLessThan(1e-9)
  })
})

describe('비선형 곡선', () => {
  const all = [...ids.map((id) => run(DESIGN_PRESETS[id])), ...Object.values(CAL).map(run)]
  it('다항식이 persist nlPoly 제약 (c₀ = 1, 1–9 항, |c| ≤ 1e3, 유한) 을 지킴', () => {
    for (const r of all) {
      const nl = r.model.nonlinear!
      for (const c of [nl.bl!, nl.kms!, nl.le!]) {
        expect(c[0]).toBe(1)
        expect(c.length).toBeGreaterThanOrEqual(1)
        expect(c.length).toBeLessThanOrEqual(9)
        for (const x of c) expect(Number.isFinite(x) && Math.abs(x) <= 1e3).toBe(true)
      }
      expect(nl.xmech).toBe(r.derived.Xmech)
      expect(nl.xmech! <= 0.2).toBe(true)
    }
  })

  it('Xmax 정의: Bl(±Xmax)/Bl₀ ≥ 0.82 와 Cms(±Xmax)/Cms₀ ≥ 0.75 중 먼저 닿는 쪽 (다항식 ±0.01)', () => {
    for (const r of all) {
      const nl = r.model.nonlinear!
      const bl = Math.min(nonlinearValue(nl.bl!, 1), nonlinearValue(nl.bl!, -1))
      const cms = Math.min(1 / nonlinearValue(nl.kms!, 1), 1 / nonlinearValue(nl.kms!, -1))
      expect(bl).toBeGreaterThan(KLIPPEL_BL_AT_XMAX - 0.01)
      expect(cms).toBeGreaterThan(KLIPPEL_CMS_AT_XMAX - 0.01)
      expect(Math.min(Math.abs(bl - KLIPPEL_BL_AT_XMAX), Math.abs(cms - KLIPPEL_CMS_AT_XMAX))).toBeLessThan(0.01)
    }
  })

  it('Le(x): 쇼팅 링 없으면 앞 (+) 으로 ↓ 뒤로 ↑, 쇼팅 링이면 거의 평평', () => {
    const W = DESIGN_PRESETS.woofer
    const plain = run(W).model.nonlinear!.le!
    expect(nonlinearValue(plain, 1)).toBeLessThan(0.95)
    expect(nonlinearValue(plain, -1)).toBeGreaterThan(1.05)
    const ring = run(patch(W, { motor: { shortingRing: true } }))
    const le = ring.model.nonlinear!.le!
    expect(Math.abs(nonlinearValue(le, 1) - 1)).toBeLessThan(0.05)
    expect(Math.abs(nonlinearValue(le, -1) - 1)).toBeLessThan(0.05)
    expect(ring.derived.Le).toBeLessThan(0.7 * run(W).derived.Le)
  })

  it('반원 롤 서라운드: Kms 가 뒤 (−x) 로 더 단단 (홀수 항 음수), 안쪽 롤은 반대, 납작 띠는 대칭', () => {
    const W = DESIGN_PRESETS.woofer
    const k = (p: DriverDesign['suspension']['surroundProfile']) => run(patch(W, { suspension: { surroundProfile: p } })).model.nonlinear!.kms!
    const up = k('halfRoll')
    expect(nonlinearValue(up, -1)).toBeGreaterThan(nonlinearValue(up, 1))
    const down = k('invertedRoll')
    expect(nonlinearValue(down, 1)).toBeGreaterThan(nonlinearValue(down, -1))
    const flat = k('flat')
    expect(nonlinearValue(flat, 1)).toBeCloseTo(nonlinearValue(flat, -1), 12)
  })

  it('열 회로: 정격 입력의 정상 상태 코일 상승 = 보빈 등급 허용 상승', () => {
    for (const r of all) {
      const t = r.model.nonlinear!.thermal!
      const rise = r.model.nonlinear!.powerRating! * (t.rthVc + t.rthMag)
      expect(rise).toBeGreaterThan(110)
      expect(rise).toBeLessThan(170)
      // 코일 τ 수 초, 자석 τ 수십 분 (Klippel 측정 자릿수)
      expect(t.rthVc * t.cthVc).toBeGreaterThan(0.3)
      expect(t.rthVc * t.cthVc).toBeLessThan(60)
      expect(t.rthMag * t.cthMag).toBeGreaterThan(60)
    }
  })
})

describe('형상 (DesignDrawing 실척이 서로 맞음)', () => {
  it.each([...ids, 'pb165', 'sb1000', 'tw25'] as const)('%s', (id) => {
    const r = run(id in CAL ? CAL[id as keyof typeof CAL] : DESIGN_PRESETS[id as DesignPresetId])
    const g = r.derived.drawing
    // 코일이 틈 안: 극 < 보빈 < 코일 < 윗판
    const inner = g.coilRadius - g.windingBuild! / 2
    expect(inner).toBeCloseTo(r.model.design!.coil.diameter / 2, 12)
    expect(g.poleRadius).toBeLessThan(inner - g.formerThickness!)
    expect(g.coilRadius + g.windingBuild! / 2).toBeLessThan(g.poleRadius + g.gapWidth)
    // 코일 중심 = 틈 중심, 목이 코일보다 앞, 윗판과 목 사이 행정 여유
    expect(g.coilZ! + g.coilHeight / 2).toBeCloseTo(g.topPlateZ! + g.gapHeight / 2, 12)
    expect(g.neckZ!).toBeLessThanOrEqual(g.coilZ!)
    expect(g.topPlateZ! - g.neckZ!).toBeGreaterThan(r.derived.Xmech)
    // 진동판 < 프레임, 자석·모터 < 프레임, 깊이 = 모터 뒤
    expect(g.diaphragmRadius + g.surroundWidth).toBeLessThan(g.frameRadius)
    expect(g.motorRadius!).toBeLessThan(g.frameRadius)
    if (g.magnet.inside) expect(g.magnet.outerRadius).toBeLessThanOrEqual(g.poleRadius + 1e-12)
    else expect(g.magnet.innerRadius).toBeGreaterThan(g.poleRadius + g.gapWidth)
    // 모터 뒤끝 = 윗판 + 자석 + 뒤판 (= totalDepth, D2 단면도가 이 식으로 윗판 자리를 잡음)
    const back = g.topPlateZ! + g.topPlateThickness + g.magnet.height + g.backPlateThickness
    expect(g.totalDepth).toBeCloseTo(back, 12)
    const geo = r.model.geometry
    expect(geo.depth).toBeCloseTo(g.totalDepth + (g.rearChamber ? g.rearChamber.depth + 1e-3 : 0), 12)
    expect(geo.cutoutDiameter).toBeLessThan(geo.frameDiameter)
    expect(geo.displacement).toBeGreaterThan(0)
    expect(r.derived.totalMass).toBeGreaterThan(r.derived.Mmd)
  })

  it('크기 자릿수: 6.5" 프레임 14–18 cm, 깊이 5–9 cm, 무게 1–3 kg / 1" 트위터 무게 < 0.3 kg', () => {
    const w = run(DESIGN_PRESETS.woofer)
    expect(w.model.geometry.frameDiameter).toBeGreaterThan(0.14)
    expect(w.model.geometry.frameDiameter).toBeLessThan(0.18)
    expect(w.model.geometry.depth).toBeGreaterThan(0.05)
    expect(w.model.geometry.depth).toBeLessThan(0.09)
    expect(w.derived.totalMass).toBeGreaterThan(1)
    expect(w.derived.totalMass).toBeLessThan(3)
    expect(run(DESIGN_PRESETS.tweeter).derived.totalMass).toBeLessThan(0.3)
  })
})

describe('설계 문제 (DesignIssue)', () => {
  const W = DESIGN_PRESETS.woofer
  const has = (d: DriverDesign, sev: string, field: string) => run(d).issues.some((x) => x.severity === sev && x.field === field)
  it('코일 > 진동판 → impossible', () => expect(has(patch(W, { coil: { diameter: 0.12 } }), 'impossible', 'coil.diameter')).toBe(true))
  it('코일을 반지름보다 두껍게 감음 → major', () =>
    expect(has(patch(W, { coil: { diameter: 0.006, layers: 8, wireDiameter: 0.5e-3 } }), 'major', 'coil.layers')).toBe(true))
  it('Xmech < Xmax → major', () => expect(has(patch(W, { suspension: { travel: 0.002 } }), 'major', 'suspension.travel')).toBe(true))
  it('Re 너무 낮음 → major', () => expect(has(patch(W, { coil: { wireDiameter: 1e-3, layers: 1 } }), 'major', 'coil.wireDiameter')).toBe(true))
  it('자석이 크기에 비해 터무니없음 → major', () => expect(has(patch(W, { motor: { magnetMass: 8 } }), 'major', 'motor.magnetMass')).toBe(true))
  it('역할 대역 밖 Fs → minor', () => expect(has(patch(W, { suspension: { stiffness: 20000 } }), 'minor', 'suspension.stiffness')).toBe(true))
  it('두께가 재질 범위 밖 → minor / major', () => {
    expect(has(patch(W, { diaphragm: { thickness: 1.2e-3 } }), 'minor', 'diaphragm.thickness')).toBe(true)
    expect(has(patch(W, { diaphragm: { thickness: 3e-3 } }), 'major', 'diaphragm.thickness')).toBe(true)
  })
  it('문장은 존댓말 한두 문장', () => {
    const r = run(patch(W, { coil: { diameter: 0.12 }, suspension: { travel: 0.002, stiffness: 20000 }, diaphragm: { thickness: 3e-3 } }))
    expect(r.issues.length).toBeGreaterThan(2)
    for (const x of r.issues) {
      expect(x.text).toMatch(/(니다|세요)( \([^)]*\))?\.$/)
      expect(x.text.split(/(?<=\.) /).length).toBeLessThanOrEqual(2)
    }
  })
})
