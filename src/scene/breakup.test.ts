import { describe, expect, it } from 'vitest'
import { STANDARD_AIR as air } from '../sim/air'
import { besselJ, struveH1 } from '../sim/special'
import { driverFromTS, movingMassWithoutAir, type Driver } from '../sim/driver'
import { diaphragmMass, driverRingChain, ringModeFrequencies, ringPeak, withBreakup } from '../sim/materials'
import { pistonR1X1 } from '../sim/radiation'
import { logFrequencies } from '../sim/sweep'
import { simulateClosedBox } from '../sim/systems/closedBox'
import { evaluateRealism } from '../realism/evaluate'
import { BANDPASS_4TH, DRIVER_LIBRARY, EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, ISOBARIC_TUNNEL_SUB } from './examples'
import {
  buildSceneCircuit,
  fieldSpl,
  sceneDriver,
  sceneField,
  sceneHfDriver,
  simulateScene,
  solveScene,
  withPointSources,
} from './physics'
import type { DriverConnector, DriverModel, SpeakerScene } from './types'

const model = (id: string): DriverModel => {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(id)
  return m
}

/** 라이브러리 모델 → sim 드라이버 (physics.sceneDriver 와 같은 매핑) */
function libDriver(m: DriverModel): Driver {
  const d = driverFromTS({ name: m.id, ...m.ts }, air)
  return m.material ? withBreakup(d, { ...m.material, shape: m.geometry.diaphragm }, air) : d
}

/** 회로에 들어간 링 사다리의 첫 모드 [Hz] / 자유 사다리 첫 봉우리 [dB] */
const firstMode = (d: Driver) => ringModeFrequencies(driverRingChain(d, air)!, 1)[0]
const fbu = (m: DriverModel) => firstMode(libDriver(m))
const peakDb = (m: DriverModel) => ringPeak(driverRingChain(libDriver(m), air)!).db

function rigid(s: SpeakerScene): SpeakerScene {
  return {
    ...s,
    driverModels: s.driverModels.map(({ material: _m, coaxial, ...m }) => {
      if (!coaxial) return m
      const { material: _h, ...hf } = coaxial
      return { ...m, coaxial: hf }
    }),
  }
}

describe('라이브러리 진동판', () => {
  it('리본 외 모든 드라이버에 재질이 있고, 진동판 질량 < Mmd (T/S 와 모순 없음), 현실성 검사 통과', () => {
    for (const m of DRIVER_LIBRARY) {
      if (m.geometry.diaphragm === 'ribbon') {
        // 리본·AMT: 박이 곧 도체라 진동판 몫이 20~65 % (코일·보빈 몫) 범위를 벗어나는 게 정상이고, AMT 의 폴리이미드 막은
        // 재질표에 없어 재질 없이 (강체) 둔다 → 재질·몫 검사는 건너뛰고, 현실성은 리본 범위 (RULES.ribbon) 로 따로 확인
        const r = evaluateRealism({ driver: { ...m.ts, frameDiameter: m.geometry.frameDiameter, diaphragm: 'ribbon' } })
        expect(r.grade, m.id).toBe('현실적')
        continue
      }
      const parts: { ts: DriverModel['ts']; shape: DriverModel['geometry']['diaphragm']; spec: DriverModel['material'] }[] = [
        { ts: m.ts, shape: m.geometry.diaphragm, spec: m.material },
      ]
      if (m.coaxial) parts.push({ ts: m.coaxial.ts, shape: m.coaxial.diaphragm, spec: m.coaxial.material })
      for (const p of parts) {
        expect(p.spec, m.id).toBeDefined()
        const d = driverFromTS({ name: m.id, ...p.ts }, air)
        const md = diaphragmMass({ ...p.spec!, shape: p.shape }, d.Sd)
        // 진동판은 진동 질량의 일부: 20~65 % (나머지는 코일·보빈·서스펜션)
        const frac = md / movingMassWithoutAir(d, air)
        expect(frac, m.id).toBeGreaterThan(0.1)
        expect(frac, m.id).toBeLessThan(0.65)
      }
      const r = evaluateRealism({ driver: { ...m.ts, frameDiameter: m.geometry.frameDiameter } })
      expect(r.grade, m.id).toBe('현실적')
    }
  })

  /*
   * 기준점 (정확히): TW-25 알루미늄 1" 돔 = 25 kHz (돔 기준점과 같은 진동판·Mmd → 0.5 % 안), AL-165 = 5.5 kHz (Mmd 21.98 vs 22 g).
   * 예측 (공개 경향 범위): 베릴륨 1" 30–40 kHz, 다이아몬드 1" 55–75 kHz, 알루미늄 6.5" 콘 4–7 kHz, 케블라 6.5" 3–5 kHz,
   *   종이 6.5" 1.5–3 kHz. 티타늄 1" 은 무거운 진동판 + 알루미늄 수준 c_p → 15–22 kHz (가청대역 끝).
   */
  it('브레이크업 주파수: 기준점 재현 + 나머지는 공개 경향 범위 안', () => {
    expect(Math.abs(fbu(model('tw25')) / 25000 - 1)).toBeLessThan(0.005)
    expect(Math.abs(fbu(model('al165')) / 5500 - 1)).toBeLessThan(0.005)
    const range = (id: string, lo: number, hi: number) => {
      const f = fbu(model(id))
      expect(f, id).toBeGreaterThan(lo)
      expect(f, id).toBeLessThan(hi)
    }
    range('be25', 30000, 40000)
    range('dm25', 55000, 75000)
    range('al165', 4000, 7000)
    range('pb165', 1500, 3000)
    range('ti25', 15000, 22000)
    // 케블라: PB-165 와 같은 모터·크기에 아라미드 복합 0.3 mm (라이브러리 밖, 경향 확인용)
    const kev = { ...model('pb165'), material: { material: 'kevlar', thickness: 0.3e-3 } } as const
    expect(fbu(kev)).toBeGreaterThan(3000)
    expect(fbu(kev)).toBeLessThan(5000)
  })

  /*
   * 링 모델: 테두리 손실이 서라운드 쪽에 몰려 첫 모드 (변형이 코일 근처) 는 거의 재질 η 만 받는다 →
   * 종이·PP 도 자유 사다리 봉우리 ≈ +4~6 dB (2질량 시절 ≤ +4). 금속·세라믹·다이아몬드는 ≥ +10 dB 로 여전히 3 dB 이상 높다.
   */
  it('봉우리 높이: 금속·다이아몬드는 날카롭고 (≥ +9 dB), 종이·PP·실크는 완만 (≤ +6.5 dB, 금속보다 3 dB 이상 낮음)', () => {
    const hard = ['al165', 'tw25', 'be25', 'dm25', 'ti25'].map((id) => peakDb(model(id)))
    const soft = ['pb165', 'sb1000', 'md75', 'wf380', 'lw130'].map((id) => peakDb(model(id)))
    for (const x of hard) expect(x).toBeGreaterThan(9)
    for (const x of soft) expect(x).toBeLessThan(6.5)
    expect(Math.max(...soft) + 3).toBeLessThan(Math.min(...hard))
    // 다이아몬드: 손실이 가장 작아 가장 날카로움
    expect(peakDb(model('dm25'))).toBeGreaterThan(peakDb(model('be25')))
  })

  it('장면 매핑: sceneDriver / sceneHfDriver 가 모델·동축 HF 재질을 각각 넣는다', () => {
    const s = HIDDEN_WOOFER_COAX
    const coax = s.connectors.find((c) => c.id === 'coax') as DriverConnector
    const lf = sceneDriver(s, coax, air)
    const hf = sceneHfDriver(s, coax, air)!
    expect(lf.breakup).toBeDefined()
    expect(hf.breakup).toBeDefined()
    expect(firstMode(hf)).toBeGreaterThan(40000)
    const lfF = firstMode(lf)
    expect(lfF).toBeGreaterThan(7000)
    expect(lfF).toBeLessThan(11000)
  })
})

/*
 * 재질이 없으면 이전과 비트 단위로 같아야 한다. 기준값은 재질 도입 직전 develop (cd3b3d1) 코드로
 * 같은 장면 (재질 없음) 을 계산해 toPrecision(17) 로 적은 것 — 왕복이 정확한 자릿수라 toBe 로 비교.
 * BP·HW 는 포트가 전송선 (관 공명·관 공기 압축성) 이 된 뒤 같은 방식으로 다시 적음 (BP 2 kHz 이상은 관 배음).
 */
describe('회귀: 재질 없으면 이전 결과와 비트 단위 동일', () => {
  const F = Float64Array.of(20, 200, 2000, 20000, 45000)
  const golden: Record<string, { spl: number[]; z: number[] }> = {
    ISO: {
      spl: [79.774733535656509, 90.048040675665092, 75.166258831902383, 55.256546305181338, 48.213669722009122],
      z: [3.6481432545476111, 1.7959919382757341, 10.150488110814333, 100.5407335941990, 226.19901279611875],
    },
    BP: {
      spl: [79.782733880953003, 65.769142352409176, 26.677847578710168, -30.361992339018688, -51.684956163720493],
      z: [5.3737296286085865, 3.5769560321889728, 20.302212944734826, 201.08160972971547, 452.39808902265804],
    },
    HW: {
      spl: [67.752335772280631, 86.443103319469827, 86.461101317293128, 84.820901689747728, 80.005323329598014],
      z: [3.7526291370840585, 3.0115930184830040, 4.1046809385857284, 31.526512257509054, 70.735052257360095],
    },
  }
  it('simulateClosedBox (재질 없는 Driver)', () => {
    const d = driverFromTS({ name: 'g', Re: 5.6, Le: 0.45e-3, Fs: 38, Qms: 3.8, Qes: 0.42, Vas: 0.022, Sd: 0.0132 }, air)
    const r = simulateClosedBox({ driver: d, Vb: 0.012 }, F, air)
    expect(Array.from(r.splDb)).toEqual([67.733388352821493, 88.242449025958564, 85.663770739871694, 68.465609869920655, 61.453190519127709])
    expect(Array.from(r.impedanceMag)).toEqual([6.3902442529191958, 6.1966991870168933, 7.7797571400873435, 56.798903183158814, 127.34590996572464])
  })
  for (const [k, s] of [['ISO', ISOBARIC_TUNNEL_SUB], ['BP', BANDPASS_4TH], ['HW', HIDDEN_WOOFER_COAX]] as const)
    it(`${k}: 재질 뺀 예제 장면`, () => {
      const r = simulateScene(rigid(s), F, air)
      // 골든 값은 피스톤 지향성 도입 전 (점음원) → withPointSources 로 비교 (D ≡ 1 이라 비트 단위 같음).
      // HW 는 청취점이 슬롯·동축 축에서 조금 벗어나 있어 지향성을 켜면 값이 바뀐다 (20 Hz 에서도 3e-7 dB).
      const point = fieldSpl(sceneField(withPointSources(solveScene(rigid(s), F, air)), s.listening.position))
      expect(Array.from(point)).toEqual(golden[k].spl)
      expect(Array.from(r.impedanceMag)).toEqual(golden[k].z)
    })
})

describe('고주파 (40~50 kHz) 수치 안정', () => {
  it('피스톤 방사 임피던스: ka 150 (15" 콘 50 kHz) 까지 Bessel·Struve 점근식과 일치', () => {
    // 큰 x: J1(x) ≈ √(2/πx)·[cos(x − 3π/4) − (3/8x)·sin(x − 3π/4)] (오차 O(x^−5/2)),
    //       H1(x) − Y1(x) ≈ 2/π + 2/(πx²) (Abramowitz–Stegun 12.1.31), Y1(x) ≈ √(2/πx)·[sin(x − 3π/4) + (3/8x)·cos(x − 3π/4)] (A&S 9.2.5–9.2.10)
    for (const x of [50, 120, 300]) {
      const ph = x - (3 * Math.PI) / 4
      const amp = Math.sqrt(2 / (Math.PI * x))
      const j1 = amp * (Math.cos(ph) - (3 / (8 * x)) * Math.sin(ph))
      const y1 = amp * (Math.sin(ph) + (3 / (8 * x)) * Math.cos(ph))
      expect(Math.abs(besselJ(1, x) - j1)).toBeLessThan(2 * amp * x ** -2)
      expect(Math.abs(struveH1(x) - (y1 + 2 / Math.PI + 2 / (Math.PI * x * x)))).toBeLessThan(2 * amp * x ** -2 + 1e-9)
    }
    // R1 → 1, X1 → 4/(π·2ka) (ka 큰 극한)
    const { R1, X1 } = pistonR1X1(150)
    expect(Math.abs(R1 - 1)).toBeLessThan(0.001)
    expect(Math.abs(X1 / (4 / (Math.PI * 300)) - 1)).toBeLessThan(0.1)
  })

  it('모든 예제 + 새 드라이버: 10 Hz–50 kHz 스윕이 유한 (halfSpace, freeSpace + 회절)', () => {
    const f = logFrequencies(10, 50000, 24)
    for (const s of EXAMPLE_SCENES)
      for (const opt of [{}, { space: 'freeSpace', diffraction: true }] as const) {
        const r = simulateScene(s, f, air, opt)
        for (const arr of [r.splDb, r.splPhase, r.impedanceMag]) for (const x of arr) expect(Number.isFinite(x), s.name).toBe(true)
      }
    for (const m of DRIVER_LIBRARY) {
      const r = simulateClosedBox({ driver: libDriver(m), Vb: null }, f, air)
      for (const x of r.splDb) expect(Number.isFinite(x), m.id).toBe(true)
    }
  })

  it('다이아몬드 돔 봉우리 (≈ 65 kHz, Q ≈ 30) 도 80 kHz 까지 회로 = 자유 링 사다리 예측 (봉우리 주파수 ±2 %)', () => {
    const d = libDriver(model('dm25'))
    const { breakup: _b, ...rd } = d
    const f = logFrequencies(30000, 80000, 400)
    const a = simulateClosedBox({ driver: d, Vb: null }, f, air)
    const b = simulateClosedBox({ driver: rd, Vb: null }, f, air)
    let k = 0
    for (let i = 0; i < f.length; i++) if (a.splDb[i] - b.splDb[i] > a.splDb[k] - b.splDb[k]) k = i
    // 남는 차이: 방사 질량·저항이 링에 실림 (ka ≈ 20 → 작음)
    expect(Math.abs(f[k] / ringPeak(driverRingChain(d, air)!).f - 1)).toBeLessThan(0.02)
  })

  it('장면 시뮬레이션 기본 스윕은 그대로 (호출자가 넘긴 주파수만 계산)', () => {
    const f = Float64Array.of(1000, 40000)
    const r = simulateScene(EXAMPLE_SCENES[0], f, air)
    expect(Array.from(r.freqs)).toEqual([1000, 40000])
    expect(buildSceneCircuit(EXAMPLE_SCENES[0], air).circuit.size).toBeGreaterThan(0)
  })
})

/*
 * 풍자 확인: 가청대역 (≤ 20 kHz) 에서 베릴륨 vs 알루미늄 트위터 차이.
 *   재질만: TW-25 T/S 그대로 진동판만 베릴륨으로 → 브레이크업이 25 → 33 kHz 로 올라가는 효과만
 *   제품: BE-25 (가벼워 감도 +2.6 dB, Fs 754 Hz) vs TW-25 — 대부분이 진동판 질량 (감도) 차, 레벨을 맞추면 작음
 */
describe('베릴륨 vs 알루미늄 (가청대역)', () => {
  const f = logFrequencies(2000, 20000, 48)
  const resp = (d: Driver) => simulateClosedBox({ driver: d, Vb: null }, f, air).splDb

  it('재질만 바꾸면 2–20 kHz 차이 ≤ 2 dB, 10 kHz 아래 ≤ 0.6 dB (브레이크업 아래 꼬리 (f/f_bu)² 차)', () => {
    const base = driverFromTS({ name: 'tw', ...model('tw25').ts }, air)
    const al = resp(withBreakup(base, { material: 'aluminum', thickness: 40e-6, shape: 'dome' }, air))
    const be = resp(withBreakup(base, { material: 'beryllium', thickness: 25e-6, shape: 'dome' }, air))
    const d = al.map((x, i) => x - be[i])
    const maxAll = Math.max(...d.map(Math.abs))
    const max10k = Math.max(...d.filter((_, i) => f[i] <= 10000).map(Math.abs))
    console.info(`[be-vs-al] 재질만: 2–20 kHz 최대 ${maxAll.toFixed(2)} dB, ≤10 kHz ${max10k.toFixed(2)} dB, 20 kHz ${d[d.length - 1].toFixed(2)} dB`)
    expect(maxAll).toBeLessThan(2)
    expect(max10k).toBeLessThan(0.6)
  })

  it('제품 (BE-25 vs TW-25): 1 kHz 레벨을 맞추면 2–20 kHz 차이 ≤ 2.5 dB', () => {
    const al = resp(libDriver(model('tw25')))
    const be = resp(libDriver(model('be25')))
    const r1 = (m: string) => simulateClosedBox({ driver: libDriver(model(m)), Vb: null }, Float64Array.of(5000), air).splDb[0]
    const gain = r1('be25') - r1('tw25')
    const d = al.map((x, i) => x - (be[i] - gain))
    const maxAll = Math.max(...d.map(Math.abs))
    console.info(`[be-vs-al] 제품: 5 kHz 감도 차 ${gain.toFixed(2)} dB, 레벨 맞춘 뒤 2–20 kHz 최대 ${maxAll.toFixed(2)} dB`)
    expect(gain).toBeGreaterThan(1.5)
    expect(maxAll).toBeLessThan(2.5)
  })
})

/*
 * 동심 링 (기본 N) vs 2질량 (N = 2): 무한 배플 축상, 강체 대비 dB.
 *   딥 회복 = 첫 봉우리 위 20 kHz 까지 "어느 점 뒤에 다시 올라오는 최대 폭" — 단일 반공진 구멍 + 회복의 크기.
 *   목표 (작업 P): AL-165 첫 봉우리 위치 ±10 %·높이 ±2 dB 유지, 깊은 딥·회복이 사라짐, 종이는 매끈한 하락, 돔 봉우리 위치 유지.
 */
describe('동심 링 vs 2질량 (라이브러리)', () => {
  const f = logFrequencies(500, 40000, 96)
  function stats(id: string, N?: number) {
    const m = model(id)
    const d0 = driverFromTS({ name: id, ...m.ts }, air)
    const d = withBreakup(d0, { ...m.material!, shape: m.geometry.diaphragm }, air, N)
    const a = simulateClosedBox({ driver: d, Vb: null }, f, air).splDb
    const b = simulateClosedBox({ driver: d0, Vb: null }, f, air).splDb
    const x = Array.from(a, (v, i) => v - b[i])
    let k = 0
    for (let i = 0; i < f.length; i++) if (f[i] <= 30000 && x[i] > x[k]) k = i
    let low = Infinity
    let rec = 0
    let lowOct = Infinity
    for (let i = k; i < f.length && f[i] <= 20000; i++) {
      low = Math.min(low, x[i])
      rec = Math.max(rec, x[i] - low)
      if (f[i] <= 2 * f[k]) lowOct = Math.min(lowOct, x[i])
    }
    const at = (q: number) => x[f.findIndex((v) => v >= q * 0.9999)]
    return { peakF: f[k], peakDb: x[k], lowOct, recovery: rec, at10k: at(10000), at20k: at(20000) }
  }

  it('비교표 + 목표 (AL-165, PB-165, MC-100, TW-25, BE-25)', () => {
    const rows: string[] = []
    const r: Record<string, { two: ReturnType<typeof stats>; ring: ReturnType<typeof stats> }> = {}
    for (const id of ['al165', 'pb165', 'mc100', 'tw25', 'be25']) {
      r[id] = { two: stats(id, 2), ring: stats(id) }
      for (const [k, s] of Object.entries(r[id]))
        rows.push(
          `${id} ${k}: 봉우리 ${s.peakDb.toFixed(1)} dB @ ${(s.peakF / 1000).toFixed(2)} kHz, 봉우리~2배 최저 ${s.lowOct.toFixed(1)}, ` +
            `회복 ${s.recovery.toFixed(1)}, 10 kHz ${s.at10k.toFixed(1)}, 20 kHz ${s.at20k.toFixed(1)}`,
        )
    }
    console.info(`[multiring]\n${rows.join('\n')}`)
    const al = r.al165
    expect(Math.abs(al.ring.peakF / al.two.peakF - 1)).toBeLessThan(0.1)
    expect(Math.abs(al.ring.peakDb - al.two.peakDb)).toBeLessThan(2)
    // 2질량: 7.2 kHz 구멍 뒤 ≈ 9.4 dB 회복 / 링: 10 kHz 위 잔물결 ≈ 2.4 dB 만 (고차 모드), 봉우리 위 한 옥타브 최저도 덜 깊음
    expect(al.two.recovery).toBeGreaterThan(6)
    expect(al.ring.recovery).toBeLessThan(3)
    expect(al.ring.lowOct).toBeGreaterThan(al.two.lowOct + 2)
    // 종이·PP: 봉우리 뒤 매끈한 하락 (회복 < 1 dB)
    for (const id of ['pb165', 'mc100']) expect(r[id].ring.recovery, id).toBeLessThan(1)
    // 돔: 봉우리 위치 2 % 안
    for (const id of ['tw25', 'be25']) expect(Math.abs(r[id].ring.peakF / r[id].two.peakF - 1), id).toBeLessThan(0.02)
  })

  it('수렴: 라이브러리 전체 20 Hz–20 kHz, 기본 N vs N = 128 이 강체 −20 dB 위에서 ±0.25 dB (N = 6·12·24 는 기록만)', () => {
    // 집중 질량 현 이산화 오차 ∝ (k·Δx)² — 감쇠가 큰 종이·PP 대형 우퍼의 바깥 링 (높은 η) 이 가장 느림
    const ff = logFrequencies(20, 20000, 24)
    const rows: string[] = []
    for (const m of DRIVER_LIBRARY) {
      const parts = [{ id: m.id, ts: m.ts, shape: m.geometry.diaphragm, spec: m.material }]
      if (m.coaxial) parts.push({ id: `${m.id}.hf`, ts: m.coaxial.ts, shape: m.coaxial.diaphragm, spec: m.coaxial.material })
      for (const p of parts) {
        if (!p.spec || p.shape === 'ribbon') continue
        const d0 = driverFromTS({ name: p.id, ...p.ts }, air)
        const run = (N?: number) =>
          simulateClosedBox({ driver: withBreakup(d0, { ...p.spec!, shape: p.shape }, air, N), Vb: null }, ff, air).splDb
        const rig = simulateClosedBox({ driver: d0, Vb: null }, ff, air).splDb
        const ref = run(128)
        const err = (y: Float64Array) => {
          let e = 0
          for (let i = 0; i < ff.length; i++) if (ref[i] - rig[i] > -20) e = Math.max(e, Math.abs(y[i] - ref[i]))
          return e
        }
        const e = err(run())
        rows.push(`${p.id}: ${[6, 12, 24].map((N) => `N${N} ${err(run(N)).toFixed(2)}`).join(', ')}, 기본 ${e.toFixed(2)} dB`)
        expect(e, p.id).toBeLessThan(0.25)
      }
    }
    console.info(`[multiring] 수렴 (N = 128 대비 최대 차)\n${rows.join('\n')}`)
  })

  it('스윕 시간: 예제 장면 에디터 격자 (10 Hz–20 kHz, 1/24 oct) — 링 사다리는 2포트로 줄여 링 수와 무관', () => {
    const ff = logFrequencies(10, 20000, 24)
    const rows: string[] = []
    let worst = 0
    for (const s of EXAMPLE_SCENES) {
      simulateScene(s, ff, air)
      const ts: number[] = []
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now()
        simulateScene(s, ff, air)
        ts.push(performance.now() - t0)
      }
      const t = ts.sort((a, b) => a - b)[1]
      worst = Math.max(worst, t)
      rows.push(`${s.name} ${t.toFixed(1)} ms`)
    }
    console.info(`[multiring] 스윕 ${ff.length} 점\n${rows.join('\n')}`)
    // 목표 < 100 ms (개발 기기 ≈ 50 ms). 느린 CI 를 감안한 느슨한 상한
    expect(worst).toBeLessThan(400)
  })
})
