import { describe, expect, it } from 'vitest'
import { DRIVER_LIBRARY, TWO_WAY_SEALED } from '../scene/examples'
import { sceneDriver } from '../scene/physics'
import type { DriverConnector, SpeakerScene } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { driverFromTS, movingMassWithoutAir } from '../sim/driver'
import { breakupPeak, diaphragmMass, twoMassFor } from '../sim/materials'
import {
  chooseMaterial,
  diaphragmEdited,
  diaphragmInfo,
  diaphragmLabel,
  resetDiaphragm,
  setDiaphragm,
  thicknessForMaterial,
} from './diaphragm'
import { commit, createHistory, redo, undo } from './history'
import { LIBRARY } from './library'
import { updateConnector } from './ops'
import { computeResponse, RESPONSE_F_MAX, RESPONSE_F_MAX_ULTRA, RESPONSE_PPO, responseFreqs } from './response/compute'

const air = STANDARD_AIR
const lib = (id: string) => {
  const m = DRIVER_LIBRARY.find((x) => x.id === id)
  if (!m) throw new Error(id)
  return m
}
const model = (s: SpeakerScene, id: string) => {
  const m = s.driverModels.find((x) => x.id === id)
  if (!m) throw new Error(id)
  return m
}
const tweeter = (s: SpeakerScene) => s.connectors.find((c): c is DriverConnector => c.id === 'tweeter' && c.kind === 'driver')!

describe('진동판 계산값 (diaphragmInfo) — sim/materials 와 같은 식', () => {
  it('BE-25: m_d = ρ·h·Sd (돔 계수 1), Mmd = Mms − 공기, 브레이크업 = breakupPeak (기준 ≈ 34 kHz)', () => {
    const m = lib('be25')
    const info = diaphragmInfo(m.ts, 'dome', m.material!)
    // 베릴륨 1850 kg/m³ × 25 µm × 8.5 cm² = 0.0393 g (손 계산, 부동소수점 수준)
    expect(info.md).toBeCloseTo(1850 * 25e-6 * 8.5e-4, 12)
    expect(info.Mmd).toBeCloseTo(movingMassWithoutAir(driverFromTS(m.ts, air), air), 15)
    const t = twoMassFor({ ...m.material!, shape: 'dome' }, m.ts.Sd, info.Mmd)!
    expect(info.fBu).toBe(breakupPeak(t).f)
    expect(info.peakDb).toBe(breakupPeak(t).db)
    // examples.ts 주석 "브레이크업 ≈ 34 kHz" (±3 %: 주석은 반올림 값)
    expect(info.fBu! / 34000).toBeCloseTo(1, 1)
    expect(info.error).toBeNull()
  })

  it('불가능 조합 (m_d ≥ Mmd) 은 던지지 않고 error 로', () => {
    const m = lib('be25')
    const info = diaphragmInfo(m.ts, 'dome', { material: 'ceramic', thickness: 0.2e-3 })
    expect(info.md).toBeGreaterThan(info.Mmd)
    expect(info.error).toMatch(/만들 수 없습니다/)
    expect(info.fBu).toBeNull()
  })

  it('리본은 강체: 브레이크업 없음', () => {
    const m = lib('be25')
    const info = diaphragmInfo(m.ts, 'ribbon', { material: 'aluminum', thickness: 10e-6 })
    expect(info.error).toBeNull()
    expect(info.fBu).toBeNull()
    expect(info.md).toBeCloseTo(diaphragmMass({ material: 'aluminum', thickness: 10e-6, shape: 'ribbon' }, m.ts.Sd), 15)
  })
})

describe('진동판 편집 연산 (장면 모델 사본만, T/S 그대로)', () => {
  it('재질 바꾸기: 사본만 바뀌고 라이브러리 원본·T/S 는 그대로, physics 의 브레이크업이 따라감', () => {
    const before = JSON.stringify(DRIVER_LIBRARY)
    const s = setDiaphragm(TWO_WAY_SEALED, 'tw25', 'lf', { material: 'diamond', thickness: 32e-6 })
    expect(model(s, 'tw25').material).toEqual({ material: 'diamond', thickness: 32e-6 })
    expect(model(s, 'tw25').ts).toBe(model(TWO_WAY_SEALED, 'tw25').ts)
    expect(JSON.stringify(DRIVER_LIBRARY)).toBe(before)
    expect(model(TWO_WAY_SEALED, 'tw25').material?.material).toBe('aluminum')
    // 다른 모델 사본·연결체 객체는 그대로 재사용
    expect(model(s, 'pb165')).toBe(model(TWO_WAY_SEALED, 'pb165'))
    expect(s.connectors).toBe(TWO_WAY_SEALED.connectors)
    // physics: Mms·Bl 등 T/S 유도값 동일, breakup 만 다름
    const d0 = sceneDriver(TWO_WAY_SEALED, tweeter(TWO_WAY_SEALED), air)
    const d1 = sceneDriver(s, tweeter(s), air)
    expect(d1.Mms).toBe(d0.Mms)
    expect(d1.Bl).toBe(d0.Bl)
    expect(d1.breakup!.rings[0].k).toBeGreaterThan(d0.breakup!.rings[0].k)
    expect(diaphragmEdited(s, 'tw25', 'lf')).toBe(true)
    expect(diaphragmEdited(TWO_WAY_SEALED, 'tw25', 'lf')).toBe(false)
  })

  it('같은 값이면 장면 그대로 (히스토리 안 쌓임)', () => {
    const m = model(TWO_WAY_SEALED, 'tw25')
    expect(setDiaphragm(TWO_WAY_SEALED, 'tw25', 'lf', { ...m.material! })).toBe(TWO_WAY_SEALED)
    expect(chooseMaterial(TWO_WAY_SEALED, 'tw25', 'lf', 'aluminum')).toBe(TWO_WAY_SEALED)
  })

  it('불가능 조합·잘못된 두께 거부 (오류 메시지, 장면 불변)', () => {
    expect(() => setDiaphragm(TWO_WAY_SEALED, 'tw25', 'lf', { material: 'ceramic', thickness: 0.3e-3 })).toThrow(/만들 수 없습니다/)
    expect(() => setDiaphragm(TWO_WAY_SEALED, 'tw25', 'lf', { material: 'aluminum', thickness: 0 })).toThrow(/두께/)
    expect(() => setDiaphragm(TWO_WAY_SEALED, 'tw25', 'lf', { material: 'aluminum', thickness: NaN })).toThrow(/두께/)
    expect(() => setDiaphragm(TWO_WAY_SEALED, 'tw25', 'hf', { material: 'aluminum', thickness: 40e-6 })).toThrow(/동축/)
    expect(() => setDiaphragm(TWO_WAY_SEALED, 'nope', 'lf', null)).toThrow(/모델/)
    expect(model(TWO_WAY_SEALED, 'tw25').material).toEqual({ material: 'aluminum', thickness: 40e-6 })
  })

  it('재질만 고르면 만들 수 있는 두께로: 세라믹 대표 100 µm 은 TW-25 에 무거움 → 흔한 하한 50 µm', () => {
    const tw = lib('tw25')
    // 대표 두께 √(50·200) = 100 µm: m_d = 3900·1e-4·8.5e-4 = 0.33 g > Mmd 0.176 g
    expect(diaphragmInfo(tw.ts, 'dome', { material: 'ceramic', thickness: 100e-6 }).error).not.toBeNull()
    expect(thicknessForMaterial(tw.ts, 'dome', 'ceramic')).toBeCloseTo(50e-6, 12)
    const s = chooseMaterial(TWO_WAY_SEALED, 'tw25', 'lf', 'ceramic')
    expect(model(s, 'tw25').material).toEqual({ material: 'ceramic', thickness: thicknessForMaterial(tw.ts, 'dome', 'ceramic') })
    // 'none' = 재질 지우기 (강체 피스톤)
    const r = chooseMaterial(TWO_WAY_SEALED, 'tw25', 'lf', 'none')
    expect('material' in model(r, 'tw25')).toBe(false)
    expect(sceneDriver(r, tweeter(r), air).breakup).toBeUndefined()
  })

  it('동축 HF 는 coaxial.material 만 바뀜', async () => {
    const { HIDDEN_WOOFER_COAX } = await import('../scene/examples')
    const s = chooseMaterial(HIDDEN_WOOFER_COAX, 'cx110', 'hf', 'beryllium')
    expect(model(s, 'cx110').coaxial?.material?.material).toBe('beryllium')
    expect(model(s, 'cx110').material).toBe(model(HIDDEN_WOOFER_COAX, 'cx110').material)
    expect(diaphragmEdited(s, 'cx110', 'hf')).toBe(true)
    expect(diaphragmEdited(s, 'cx110', 'lf')).toBe(false)
  })

  it('되돌리기·다시하기와 원래 재질로', () => {
    let h = createHistory(TWO_WAY_SEALED)
    h = commit(h, chooseMaterial(h.present, 'tw25', 'lf', 'beryllium'))
    expect(model(h.present, 'tw25').material?.material).toBe('beryllium')
    h = undo(h)
    expect(h.present).toBe(TWO_WAY_SEALED)
    h = redo(h)
    const back = resetDiaphragm(h.present, 'tw25', 'lf')
    expect(model(back, 'tw25').material).toEqual(lib('tw25').material)
    expect(diaphragmEdited(back, 'tw25', 'lf')).toBe(false)
  })

  it('다른 모델로 바꾸면 수정한 사본은 사라지고, 다시 고르면 라이브러리 원본', () => {
    const s = chooseMaterial(TWO_WAY_SEALED, 'tw25', 'lf', 'titanium')
    const t = updateConnector(s, 'tweeter', { modelId: 'dm25' })
    expect(t.driverModels.some((m) => m.id === 'tw25')).toBe(false)
    const u = updateConnector(t, 'tweeter', { modelId: 'tw25' })
    expect(model(u, 'tw25').material).toEqual(lib('tw25').material)
  })
})

describe('라이브러리 카드 재질 표시', () => {
  it('"베릴륨 돔", 동축은 LF·HF 둘 다', () => {
    expect(diaphragmLabel('dome', { material: 'beryllium', thickness: 25e-6 })).toBe('베릴륨 돔')
    expect(diaphragmLabel('cone', undefined)).toBe('콘 (재질 미지정)')
    expect(LIBRARY.find((x) => x.id === 'driver:be25')?.detail).toMatch(/^베릴륨 돔 · /)
    expect(LIBRARY.find((x) => x.id === 'driver:dm25')?.detail).toMatch(/^다이아몬드 돔 · /)
    expect(LIBRARY.find((x) => x.id === 'driver:al165')?.detail).toMatch(/^알루미늄 콘 · /)
    expect(LIBRARY.find((x) => x.id === 'driver:cx110')?.detail).toMatch(/^동축 LF \S+ 콘 \+ HF \S+ 돔/)
  })
})

describe('응답 주파수 범위 (가청대역 / 초음파까지)', () => {
  it('격자: 10 Hz ~ 20 kHz / 48 kHz, 1/24 옥타브', () => {
    const a = responseFreqs('audible')
    const u = responseFreqs('ultrasonic')
    expect(a[a.length - 1]).toBeCloseTo(RESPONSE_F_MAX, 6)
    expect(u[u.length - 1]).toBeCloseTo(RESPONSE_F_MAX_ULTRA, 6)
    // 점 수 = 옥타브 수 × 24 + 1 (끝점 포함, 반올림)
    expect(u.length).toBe(Math.round(Math.log2(RESPONSE_F_MAX_ULTRA / 10) * RESPONSE_PPO) + 1)
    // 간격은 둘 다 ≈ 1/24 옥타브 (양끝 포함 균등 로그 격자라 몇 ppm 차이)
    expect(Math.log2(u[1] / u[0]) * RESPONSE_PPO).toBeCloseTo(1, 2)
    expect(Math.log2(a[1] / a[0]) * RESPONSE_PPO).toBeCloseTo(1, 2)
    expect(responseFreqs()).toEqual(a)
  })

  it('2웨이 트위터 BE-25 → DM-25: 초음파 범위에서 차이가 20 kHz 위에 몰림 (재질 차이는 대부분 가청대역 밖)', () => {
    const be = updateConnector(TWO_WAY_SEALED, 'tweeter', { modelId: 'be25' })
    const dm = updateConnector(TWO_WAY_SEALED, 'tweeter', { modelId: 'dm25' })
    const rb = computeResponse({ id: 1, scene: be, space: 'halfSpace', band: 'ultrasonic' })
    const rd = computeResponse({ id: 2, scene: dm, space: 'halfSpace', band: 'ultrasonic' })
    if (!rb.ok || !rd.ok) throw new Error('계산 실패')
    expect(rb.band).toBe('ultrasonic')
    const f = rb.response.freqs
    expect(f[f.length - 1]).toBeCloseTo(RESPONSE_F_MAX_ULTRA, 6)
    let below = 0
    let above = 0
    for (let i = 0; i < f.length; i++) {
      const d = Math.abs(rb.response.splDb[i] - rd.response.splDb[i])
      if (f[i] >= 3000 && f[i] <= 15000) below = Math.max(below, d)
      if (f[i] > 30000) above = Math.max(above, d)
    }
    // BE-25 봉우리 34 kHz (+11.6 dB) 가 초음파 띠에 보임. 3~15 kHz 차이는 T/S 차(감도 ≈ 2.6 dB, 두 모델 Mms 다름)가 지배
    expect(above).toBeGreaterThan(below + 3)
    // 가청 범위 계산은 20 kHz 에서 끝 (예전 결과와 같은 격자)
    const ra = computeResponse({ id: 3, scene: be, space: 'halfSpace' })
    if (!ra.ok) throw new Error('계산 실패')
    expect(ra.band).toBe('audible')
    expect(ra.response.freqs.length).toBe(responseFreqs('audible').length)
  })
})
