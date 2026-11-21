import { describe, expect, it } from 'vitest'
import { fft } from '../../audio/fft'
import { DEFAULT_PRE_DELAY } from '../../audio/impulse'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { gridFreqs } from '../../audio/impulse'
import { BLOCK_CAPACITY, MAX_SPAN_S, MotionBlocks } from './blocks'
import { MOTION_F_MAX, motionFilters, motionTaper } from './filters'
import {
  AUTO_RANGE,
  AUTO_TARGET_M,
  autoScaleTarget,
  defaultMotionEnabled,
  getMotionSettings,
  XMAX_VIEW_FRACTION,
  xmaxScale,
} from './store'
import { motionSpectra, type MotionElement } from './transfer'
import { SWEEP, sweepFrequency, TONE_MAX_FS, toneAmplitude } from './tone'
import { MOTION_VENTED } from './testScenes'

const FS = 48000

/** 블록 b 의 요소 e 값으로 묶음 하나 만들기 */
function batch(frame: number, blocks: number[][][], block = 128) {
  const count = blocks[0].length
  const data = new Float32Array(blocks.length * count * 3)
  blocks.forEach((els, b) => els.forEach((v, e) => data.set(v, (b * count + e) * 3)))
  return { frame, block, count, data }
}

describe('블록 최소·최대 묶음', () => {
  const dt = 128 / FS

  it('지난 프레임 이후 블록들의 최소·최대, 지금 블록의 마지막 값', () => {
    const m = new MotionBlocks(2, FS)
    m.push(
      batch(0, [
        [[-1, 2, 0.5], [0, 0, 0]],
        [[-3, 1, -2], [0.1, 0.2, 0.15]],
        [[0, 4, 3], [-0.5, 0, -0.1]],
        [[-0.5, 0.5, 0.25], [0, 0, 0]],
      ]),
    )
    // 첫 호출: 지난 시각 없음 → t 를 담은 블록 하나만 (블록 1)
    let s = m.sample(1.5 * dt)
    expect(s.live).toBe(true)
    expect([s.min[0], s.max[0], s.last[0]]).toEqual([-3, 1, -2])
    // 다음 프레임 t = 2.5·dt: 블록 1 (끝 2·dt > 지난 1.5·dt) ~ 블록 2
    s = m.sample(2.5 * dt)
    expect([s.min[0], s.max[0], s.last[0]]).toEqual([-3, 4, 3])
    expect(s.min[1]).toBeCloseTo(-0.5, 6)
    expect(s.max[1]).toBeCloseTo(0.2, 6)
    // 들리는 시각이 받은 블록 끝을 넘으면 가장 새 블록
    s = m.sample(10 * dt)
    expect(s.last[0]).toBeCloseTo(0.25, 6)
  })

  it('멈춤 뒤 (간격 > MAX_SPAN_S) 에는 지난 범위를 버림 · 빈 버퍼는 쉼 (live = false)', () => {
    const m = new MotionBlocks(1, FS)
    expect(m.sample(0).live).toBe(false)
    const n = Math.ceil((MAX_SPAN_S * 2) / dt)
    const blocks = Array.from({ length: n }, (_, b) => [[b === 0 ? -9 : -1, b === 0 ? 9 : 1, 0]])
    m.push(batch(0, blocks))
    m.sample(0.5 * dt)
    const s = m.sample((n - 0.5) * dt) // 간격 > MAX_SPAN_S
    expect([s.min[0], s.max[0]]).toEqual([-1, 1])
  })

  it('요소 수가 다른 옛 묶음은 버리고, 버퍼는 BLOCK_CAPACITY 에서 돈다', () => {
    const m = new MotionBlocks(1, FS)
    m.push(batch(0, [[[1, 1, 1], [2, 2, 2]]]))
    expect(m.sample(0).live).toBe(false)
    const blocks = Array.from({ length: BLOCK_CAPACITY + 10 }, (_, b) => [[b, b, b]])
    m.push(batch(0, blocks))
    const last = BLOCK_CAPACITY + 9
    expect(m.sample((last + 0.5) * dt).last[0]).toBe(last)
    // 버퍼 밖으로 밀려난 처음 블록 시각을 물으면 남은 것 중 그 시각 이전이 없음 → 쉼
    m.clear()
    m.push(batch(0, blocks))
    expect(m.sample(0.5 * dt).live).toBe(false)
  })
})

describe('움직임 보기 기본값 (WCAG 2.3.3)', () => {
  it('prefers-reduced-motion: reduce 면 꺼짐, 아니면 켬, matchMedia 가 없거나 실패하면 켬', () => {
    const mm = (reduce: boolean) => (q: string) => ({ matches: reduce && q === '(prefers-reduced-motion: reduce)' })
    expect(defaultMotionEnabled(mm(true))).toBe(false)
    expect(defaultMotionEnabled(mm(false))).toBe(true)
    expect(defaultMotionEnabled(undefined)).toBe(true)
    expect(
      defaultMotionEnabled(() => {
        throw new Error('x')
      }),
    ).toBe(true)
  })
})

describe('자동 배율', () => {
  const el = (kind: MotionElement['kind'], xmax = 0, radius = 0.05): MotionElement => ({
    id: kind,
    connectorId: kind,
    kind,
    label: kind,
    xmax,
    radius,
    exposed: true,
    localSign: 1,
  })
  it('Xmax 기준 (기본): 반지름이 가장 큰 진동판이 Xmax 에서 반지름 × XMAX_VIEW_FRACTION, 포트·Xmax 없음은 기준 아님', () => {
    expect(getMotionSettings().scale).toBe('xmax')
    // 6.5" 우퍼 (r 0.065 m, Xmax 5 mm) + 트위터 (r 0.013 m, Xmax 0.3 mm) + 포트 → 우퍼 기준 0.15·0.065/0.005 = ×1.95
    const els = [el('driver', 0.005, 0.065), { ...el('driver', 0.0003, 0.013), id: 'tw' }, el('port', 0, 0.04)]
    expect(xmaxScale(els)).toBeCloseTo((XMAX_VIEW_FRACTION * 0.065) / 0.005, 12)
    expect(xmaxScale([el('port', 0, 0.04)])).toBeNull()
  })
  it('가장 크게 움직이는 진동판이 AUTO_TARGET_M 이 되게 (포트는 진동판이 멈췄을 때만), 범위 안으로', () => {
    expect(autoScaleTarget([el('driver'), el('port')], [1e-3, 0.05])).toBeCloseTo(AUTO_TARGET_M / 1e-3, 9)
    expect(autoScaleTarget([el('driver'), el('port')], [0, 0.005])).toBeCloseTo(AUTO_TARGET_M / 0.005, 9)
    expect(autoScaleTarget([el('driver')], [0])).toBeNull()
    expect(autoScaleTarget([el('driver')], [1e-6])).toBe(AUTO_RANGE[1])
    expect(autoScaleTarget([el('driver')], [1])).toBe(AUTO_RANGE[0])
  })
})

describe('움직임 필터 IR', () => {
  it('IR 의 스펙트럼 = 복소 변위 전달 × e^{−jωD} (MOTION_F_MAX 아래, 위상까지)', () => {
    const f = motionFilters(MOTION_VENTED, { fs: FS, n: 8192, preDelay: DEFAULT_PRE_DELAY })
    const n = f.n
    const freqs = gridFreqs(n, FS)
    const ref = motionSpectra(MOTION_VENTED, freqs)
    f.irs.forEach((ir, j) => {
      const re = new Float64Array(n)
      const im = new Float64Array(n)
      re.set(ir.subarray(0, Math.min(n, ir.length)))
      fft(re, im)
      let peak = 0
      for (let k = 1; k < n / 2; k++) peak = Math.max(peak, Math.hypot(ref[j].re[k], ref[j].im[k]))
      for (const target of [20, 40, 80, 300, 1000]) {
        const k = Math.round((target * n) / FS)
        const ph = (-2 * Math.PI * k * DEFAULT_PRE_DELAY) / n
        const er = ref[j].re[k] * Math.cos(ph) - ref[j].im[k] * Math.sin(ph)
        const ei = ref[j].re[k] * Math.sin(ph) + ref[j].im[k] * Math.cos(ph)
        // 끝부분 창 (−70 dB 에너지 뒤 반 Hann) 과 원형 겹침이 남기는 오차: 봉우리 대비 1e-3 (−60 dB)
        expect(Math.hypot(re[k] - er, im[k] - ei) / peak).toBeLessThan(1e-3)
      }
    })
    expect(f.elements.map((e) => e.id)).toEqual(['w', 'port'])
  })

  it('벤트 fb 의 콘 변위 골: 긴 울림이 다 담기게 N 을 늘려 톤 응답 = 해석값 (±1 %)', () => {
    // 듣기 IR N = 8192 (170 ms) 로는 상자·포트 공진 울림 (τ = QL/(π·fb) ≈ 67 ms) 이 원형 겹침돼 골이 0.65 → 0.79 mm 로 메워졌다
    const f = motionFilters(MOTION_VENTED, { fs: FS, n: 8192, preDelay: DEFAULT_PRE_DELAY })
    expect(f.n).toBeGreaterThan(8192)
    expect(f.tailDb).toBeLessThanOrEqual(-50)
    const fb = 33.44
    const [cone] = motionSpectra(MOTION_VENTED, Float64Array.of(fb))
    const want = Math.hypot(cone.re[0], cone.im[0])
    // 자른 IR 의 이산 시간 푸리에 변환 (사인 톤 정상 상태 응답)
    const ir = f.irs[0]
    let re = 0
    let im = 0
    for (let i = 0; i < ir.length; i++) {
      const ph = (-2 * Math.PI * fb * i) / FS
      re += ir[i] * Math.cos(ph)
      im += ir[i] * Math.sin(ph)
    }
    expect(Math.hypot(re, im) / want).toBeGreaterThan(0.99)
    expect(Math.hypot(re, im) / want).toBeLessThan(1.01)
  })

  it('상한 창: MOTION_F_MAX 까지 1, 위로 0 (2웨이 트위터도 계산됨)', () => {
    expect(motionTaper(MOTION_F_MAX)).toBe(1)
    expect(motionTaper(MOTION_F_MAX * 2)).toBe(0)
    const f = motionFilters(TWO_WAY_SEALED, { fs: FS, n: 4096, preDelay: DEFAULT_PRE_DELAY })
    expect(f.irs.length).toBe(2)
    for (const ir of f.irs) expect(ir.some((v) => v !== 0)).toBe(true)
  })
})

describe('사인 톤', () => {
  it('앰프 전압 → 디지털 진폭 a = √2·V/k_v, 상한이면 줄이고 실제 전압', () => {
    expect(toneAmplitude(2.83, 20).fs).toBeCloseTo((Math.SQRT2 * 2.83) / 20, 12)
    const c = toneAmplitude(40, 20)
    expect(c.clipped).toBe(true)
    expect(c.fs).toBe(TONE_MAX_FS)
    expect(c.volts).toBeCloseTo((TONE_MAX_FS * 20) / Math.SQRT2, 12)
    expect(toneAmplitude(1, 0).volts).toBeNull()
  })
  it('스윕은 지수: 시작·끝·가운데 = 기하 평균', () => {
    expect(sweepFrequency(0)).toBe(SWEEP.from)
    expect(sweepFrequency(SWEEP.seconds)).toBeCloseTo(SWEEP.to, 9)
    expect(sweepFrequency(SWEEP.seconds / 2)).toBeCloseTo(Math.sqrt(SWEEP.from * SWEEP.to), 9)
  })
})
