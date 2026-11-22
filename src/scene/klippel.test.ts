import { describe, expect, it } from 'vitest'
import { besselJ } from '../sim/special'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from './examples'
import { measureDistortion, measureImd, measureTone } from './klippel'

describe('계단 사인 고조파', () => {
  it('아주 작은 입력 (1 mV) 은 THD ≈ 0 이고 기본파 = 선형 모델 (0.01 dB)', () => {
    for (const f of [50, 1000]) {
      const r = measureTone(TWO_WAY_SEALED, f, [1e-3])
      const L = r.levels[0]
      const h = L.harmonics.map((c) => Math.hypot(c.re, c.im))
      expect(Math.abs(20 * Math.log10(h[0] / L.linearPa))).toBeLessThan(0.01)
      for (let k = 1; k < h.length; k++) expect(h[k] / h[0]).toBeLessThan(1e-4)
    }
  })
})

describe('클리펠식 측정 (2웨이 예제)', () => {
  const r = measureDistortion(TWO_WAY_SEALED)
  const at = (f: number) => r.tones.indexOf(f)

  it('계산 시간 (정보) 과 결과 모양', () => {
    console.info(`2웨이 왜곡 창 계산 ${r.ms.toFixed(0)} ms`)
    for (const L of r.levels)
      console.info(
        `${L.watts} W: THD 50 Hz ${(100 * L.thd[at(50)]).toFixed(2)} %, 100 Hz ${(100 * L.thd[at(100)]).toFixed(2)} %, 1 kHz ${(100 * L.thd[at(1000)]).toFixed(3)} %`,
      )
    expect(r.levels.map((l) => l.watts)).toEqual([1, 10, 100])
    expect(r.ms).toBeLessThan(20000)
  })

  it('THD 는 레벨이 클수록 크다 (저역은 편심이 지배)', () => {
    for (const f of [50, 100]) {
      expect(r.levels[1].thd[at(f)]).toBeGreaterThan(r.levels[0].thd[at(f)])
      expect(r.levels[2].thd[at(f)]).toBeGreaterThan(r.levels[1].thd[at(f)])
    }
    // 1 W 중역은 1 % 아래 (보통 북쉘프)
    expect(r.levels[0].thd[at(1000)]).toBeLessThan(0.01)
    // 100 W 50 Hz 는 Xmax 를 넘어 크게 일그러짐
    expect(r.levels[2].excursionRatio[0][at(50)]).toBeGreaterThan(1)
  })

  it('출력 눌림: 비선형·열 몫 모두 0 이하, 큰 레벨에서 더 큼', () => {
    for (const i of [at(50), at(1000)]) {
      for (const L of r.levels) {
        expect(L.compressionThermal[i]).toBeLessThanOrEqual(1e-9)
      }
      expect(r.levels[2].compressionThermal[i]).toBeLessThan(r.levels[0].compressionThermal[i])
    }
    expect(r.levels[2].compressionNl[at(50)]).toBeLessThan(-0.5)
    // 코일 온도는 레벨과 함께 오름
    for (let d = 0; d < r.drivers.length; d++) expect(r.levels[2].coilTempC[d]).toBeGreaterThan(r.levels[0].coilTempC[d])
  })

  it('최대 음압 = 한계들의 최솟값, 먼저 걸린 한계가 표시됨', () => {
    const m = r.maxSpl
    for (let i = 0; i < r.tones.length; i++) {
      const lim = m.limits[m.limiting[i]]
      expect(lim.spl[i]).toBeCloseTo(m.envelope[i], 9)
      for (const l of m.limits) expect(l.spl[i]).toBeGreaterThanOrEqual(m.envelope[i] - 1e-9)
      expect(Number.isFinite(m.engine[i])).toBe(true)
    }
    // 밀폐 우퍼 저역은 편심이 먼저
    expect(m.limits[m.limiting[at(31.5)]].kind).toBe('excursion')
  })
})

describe('혼변조 (동축 도플러)', () => {
  it('동축 예제: HF 옆띠 ≈ 도플러 해석식 J₁(β)/J₀(β) (2 dB 안), 도플러를 끄면 줄어듦', () => {
    const r = measureImd(HIDDEN_WOOFER_COAX, 10, 200, 4000)
    expect(r.doppler?.wayId).toBe('coax#hf')
    const beta = r.doppler!.beta
    const pred = 20 * Math.log10(besselJ(1, beta) / besselJ(0, beta))
    const f2 = r.lines.find((l) => l.k === 0)!.db
    for (const k of [-1, 1]) {
      const side = r.lines.find((l) => l.k === k)!.db - f2
      // 허용오차: 도플러 밖의 비선형 혼변조 (Bl·Le, 도플러 끈 d₂ ≈ −42 dB) 가 위상에 따라 ± 로 더해짐
      expect(Math.abs(side - pred), `k = ${k}`).toBeLessThan(2)
    }
    expect(r.d2NoDoppler).toBeLessThan(0.5 * r.d2)
    console.info(`동축 IMD 10 W, f1 200 Hz, f2 ${r.f2} Hz: d2 ${(100 * r.d2).toFixed(2)} % (도플러 끔 ${(100 * r.d2NoDoppler).toFixed(2)} %), β = ${beta.toFixed(4)}, 예측 옆띠 ${pred.toFixed(1)} dB`)
  })
})
