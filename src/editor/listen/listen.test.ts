import { describe, expect, it } from 'vitest'
import { pinkNoisePsd, powerOnGrid } from '../../audio/loudness'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { P_REF } from '../../sim/air'
import { EDITOR_HELP } from '../help/editorHelpText'
import { PORT_NOISE_VELOCITY } from '../../ui/design'
import { sceneImpulse } from '../../audio/sceneImpulse'
import { filteredKMeanSquare } from '../../audio/loudness'
import { ROOM_PRESETS } from '../room/presets'
import { applyRoomPreset } from '../room/roomOps'
import { computeIr, LISTEN_PRE_DELAY, listenSpace, listenTransfer, representativeSegment, type ListenStage } from './compute'
import { flatPath, meterLevel, METER_WARN, pathGains, VIRTUAL_SPL_DEFAULT, voltageScale } from './levels'
import { swapFade, SWAP_FADE_S } from './graph'
import { formatTime, playPosition } from './player'
import { motionFilters } from '../motion/filters'
import { MOTION_VENTED } from '../motion/testScenes'
import { solveScene } from '../../scene/physics'

/** 사인 톤 정상 상태 계기 값 = 자른 IR 의 이산 시간 푸리에 변환 크기 |Σ h[i]·e^{−jωi/fs}| */
function toneGain(ir: ArrayLike<number>, f: number): number {
  let re = 0
  let im = 0
  for (let i = 0; i < ir.length; i++) {
    const ph = (-2 * Math.PI * f * i) / FS
    re += ir[i] * Math.cos(ph)
    im += ir[i] * Math.sin(ph)
  }
  return Math.hypot(re, im)
}

const FS = 48000
const LIVING = applyRoomPreset(TWO_WAY_SEALED, ROOM_PRESETS.find((p) => p.id === 'apartment')!)

describe('방 듣기 (아파트 거실 + 2웨이)', () => {
  const steps: { stage: ListenStage; fraction: number }[] = []
  const t0 = performance.now()
  const r = computeIr({ kind: 'ir', id: 3, scene: LIVING, space: 'room', fs: FS }, (stage, fraction) => steps.push({ stage, fraction }))
  const ms = performance.now() - t0

  it('지금 설계 = 실내 IR, 방 없이 = 같은 앞 지연의 무향 IR (sceneImpulse 와 같음), 계기는 무향 계산 것', () => {
    if (!r.ok) throw new Error(r.problems.join('; '))
    const s = r.set
    expect(s.space).toBe('room')
    expect(s.dry).not.toBeNull()
    expect(s.preDelay).toBeGreaterThanOrEqual(LISTEN_PRE_DELAY)
    const an = sceneImpulse(LIVING, { fs: FS, space: 'freeSpaceDiffraction', preDelay: s.preDelay })
    expect(s.dry!.ir).toEqual(Float32Array.from(an.ir))
    expect(s.meters.map((m) => m.id)).toEqual(an.meters.map((m) => m.id))
    // 편심 계기는 움직임 필터 (같은 앞 지연·같은 시작 N) — 방과 무관
    const mf = motionFilters(LIVING, { fs: FS, n: an.n, preDelay: an.preDelay })
    expect(s.meters[0].ir).toEqual(Float32Array.from(mf.irs[0]))
    // 실내 IR 은 무향보다 훨씬 길다 (거실 RT60 ≈ 0.8 s)
    expect(s.ir.length / FS).toBeGreaterThan(0.6)
    expect(s.ir.length).toBeGreaterThan(5 * s.dry!.ir.length)
    expect(s.ir.every(Number.isFinite)).toBe(true)
    // 넘길 버퍼에 방 없이 경로 포함
    const tr = listenTransfer(r)
    expect(tr).toContain(s.dry!.ir.buffer)
    expect(tr).toContain(s.dry!.power.buffer)
    console.log(
      `[방 듣기] 거실 2웨이: IR ${s.ir.length} (${((s.ir.length / FS) * 1000).toFixed(0)} ms), 앞 지연 ${s.preDelay}, N 저역 ${s.room!.loN} · 초기 ${s.room!.earlyN} · 꼬리 ${s.room!.tailN}, ` +
        `계산 ${ms.toFixed(0)} ms (저역 ${s.room!.ms.lo.toFixed(0)} · 초기 ${s.room!.ms.early.toFixed(0)} · 꼬리 ${s.room!.ms.tail.toFixed(0)} · 무향 ${s.room!.ms.anechoic.toFixed(0)}), ` +
        `메모리 IR ${((s.ir.length + s.dry!.ir.length) * 4 / 1e6).toFixed(2)} MB`,
    )
  })

  it('진행률: 단계가 순서대로, 값은 줄지 않고 1 에서 끝남', () => {
    expect(steps.length).toBeGreaterThan(3)
    for (let i = 1; i < steps.length; i++) expect(steps[i].fraction).toBeGreaterThanOrEqual(steps[i - 1].fraction)
    expect(steps[steps.length - 1].fraction).toBe(1)
    expect(steps.map((s) => s.stage)).toEqual(expect.arrayContaining(['modes', 'early', 'tail', 'mix', 'anechoic']))
  })

  it('음량 맞춤: 실내 IR 도 K 음량을 평탄 기준과 같게 (잔향 에너지 포함) — 맞춘 뒤 방 안·방 없이 K 음량 같음', () => {
    if (!r.ok) throw new Error('계산 실패')
    const s = r.set
    const psd = pinkNoisePsd(FS)
    const flat = flatPath(s)
    const g = pathGains(psd, FS, { current: s.power, snapshot: null, flat: flat.power, dry: s.dry!.power }, true)
    const kc = filteredKMeanSquare(psd, s.power, FS) * g.current ** 2
    const kd = filteredKMeanSquare(psd, s.dry!.power, FS) * g.dry ** 2
    expect(10 * Math.log10(kc / kd)).toBeCloseTo(0, 9)
    const roomVsDry = 20 * Math.log10(g.current / g.dry)
    console.log(`[방 듣기] 음량 맞춤 (핑크 잡음): 방 안 ${(20 * Math.log10(g.current)).toFixed(2)} dB, 방 없이 ${(20 * Math.log10(g.dry)).toFixed(2)} dB → 방 안/방 없이 ${roomVsDry.toFixed(2)} dB`)
    // 1 m 청취라 방 울림이 더하는 에너지는 몇 dB — 맞춤 이득은 음수 (방 안이 더 큼), −10 dB 보다는 작은 크기
    expect(roomVsDry).toBeLessThan(0)
    expect(roomVsDry).toBeGreaterThan(-10)
  })

  it('IR 교체 페이드: 긴 IR 은 길게 (최대 0.5 s), 짧으면 기본', () => {
    expect(swapFade(0.04)).toBe(SWAP_FADE_S)
    expect(swapFade(1)).toBe(0.5)
    expect(swapFade(0.4)).toBeCloseTo(0.2, 12)
  })
})

describe('듣기 계산 (작업 스레드 경로)', () => {
  const r = computeIr({ kind: 'ir', id: 1, scene: TWO_WAY_SEALED, space: 'room', fs: FS })

  it('방 모드: 장면에 방이 없으면 자유 공간 + 회절 (무향과 같은 IR, 방 없이 경로 없음), 있으면 방', () => {
    expect(listenSpace(TWO_WAY_SEALED, 'halfSpace')).toBe('halfSpace')
    expect(listenSpace(TWO_WAY_SEALED, 'room')).toBe('freeSpaceDiffraction')
    expect(listenSpace(LIVING, 'room')).toBe('room')
    expect(r.ok).toBe(true)
    const a = computeIr({ kind: 'ir', id: 2, scene: TWO_WAY_SEALED, space: 'freeSpaceDiffraction', fs: FS })
    if (!r.ok || !a.ok) throw new Error('계산 실패')
    expect(r.set.space).toBe('freeSpaceDiffraction')
    expect(r.set.dry).toBeNull()
    expect(r.set.ir).toEqual(a.set.ir)
    expect(r.set.preDelay).toBe(LISTEN_PRE_DELAY)
  })

  it('평탄 기준 = 지금 설계 통과 대역 레벨, 음량 맞춤 뒤 K 음량이 같음 (평탄 = 1)', () => {
    if (!r.ok) throw new Error('계산 실패')
    const flat = flatPath(r.set)
    const psd = pinkNoisePsd(FS)
    const g = pathGains(psd, FS, { current: r.set.power, snapshot: null, flat: flat.power }, true)
    expect(g.flat).toBe(1)
    // 2웨이 예제는 거의 평탄 → 맞춤 이득 ±1 dB 안
    expect(Math.abs(20 * Math.log10(g.current))).toBeLessThan(1)
    expect(pathGains(psd, FS, { current: r.set.power, snapshot: null, flat: flat.power }, false)).toEqual({
      current: 1,
      snapshot: 1,
      flat: 1,
      dry: 1,
    })
  })

  it('가상 청취 음량: k_v 로 키운 신호의 청취 위치 음압 RMS = 목표 dB SPL', () => {
    if (!r.ok) throw new Error('계산 실패')
    const psd = pinkNoisePsd(FS)
    const kv = voltageScale(psd, r.set.power, VIRTUAL_SPL_DEFAULT)
    // Σ P·|k_v·H|² = p_target² (정의 그대로 다시 계산)
    const ir = r.set.ir.map((v) => v * kv)
    let ms = 0
    const pw = powerOnGrid(ir)
    for (let k = 0; k < psd.length; k++) ms += psd[k] * pw[k]
    expect(20 * Math.log10(Math.sqrt(ms) / P_REF)).toBeCloseTo(VIRTUAL_SPL_DEFAULT, 6)
    // 10 dB 올리면 전압 √10 배
    expect(voltageScale(psd, r.set.power, VIRTUAL_SPL_DEFAULT + 10) / kv).toBeCloseTo(Math.sqrt(10), 9)
  })
})

describe('듣기 계기 편심 (벤트 fb 의 콘 변위 골)', () => {
  it('계기 편심 = SceneResponse 편심 (fb 와 그 둘레, ±1 %)', () => {
    const r = computeIr({ kind: 'ir', id: 9, scene: MOTION_VENTED, space: 'halfSpace', fs: FS })
    if (!r.ok) throw new Error(r.problems.join('; '))
    const vg = MOTION_VENTED.drive.voltage
    const cone = r.set.meters.find((m) => m.id === 'w')!
    // 예전 계기 (크기 배열 + 최소 위상, 듣기 IR 의 N) — 보고용
    const old = sceneImpulse(MOTION_VENTED, { fs: FS, space: 'halfSpace', preDelay: LISTEN_PRE_DELAY }).meters.find((m) => m.id === 'w')!
    const freqs = [20, 28, 33.44, 40, 60, 100]
    const sol = solveScene(MOTION_VENTED, Float64Array.from(freqs))
    freqs.forEach((f, i) => {
      // SceneResponse 규약: excursionPeak = 앰프 Vg (RMS) 사인의 변위 진폭 → 1 V 진폭당 = excursionPeak/(√2·Vg)
      const want = sol.drivers.w.excursionPeak[i] / (Math.SQRT2 * vg)
      // 허용오차 1 %: Float32 반올림 (1e-7) 과 −50 dB 꼬리 기준 (진폭 0.3 %) 의 원형 겹침, 4 kHz 상한 창 (저역 영향 ≪ 0.1 %)
      expect(toneGain(cone.ir, f) / want).toBeGreaterThan(0.99)
      expect(toneGain(cone.ir, f) / want).toBeLessThan(1.01)
      if (f === 33.44) {
        const mm = (g: number) => (g * Math.SQRT2 * vg * 1000).toFixed(3)
        console.log(`[계기 편심] 벤트 fb ${f} Hz @ ${vg} V: 정확 ${mm(want)} mm, 예전 계기 ${mm(toneGain(old.ir, f))} mm, 지금 계기 ${mm(toneGain(cone.ir, f))} mm`)
      }
    })
  })
})

describe('계기·재생 보조', () => {
  it('계기 단계: 80 % 넘으면 주의, 100 % 넘으면 넘침 (설명창 숫자와 같음)', () => {
    expect(METER_WARN).toBe(0.8)
    expect(meterLevel(0.5)).toBe('ok')
    expect(meterLevel(0.81)).toBe('warn')
    expect(meterLevel(1.01)).toBe('over')
    expect(EDITOR_HELP.listenMeterExcursion.effect).toContain('80 %')
    expect(PORT_NOISE_VELOCITY).toBe(17)
    expect(EDITOR_HELP.listenMeterPort.effect).toContain('17 m/s')
    expect(EDITOR_HELP.listenVirtualSpl.typical).toContain(`${VIRTUAL_SPL_DEFAULT} dB`)
  })

  it('재생 위치: 반복 구간 안으로 접기', () => {
    expect(playPosition(1, 2, 10, null)).toBe(3)
    expect(playPosition(9, 5, 10, null)).toBe(10)
    // 2–4 s 반복, 3 s 에서 시작해 3 s 지남 → 6 → 4 를 2 넘음 → 2 + (2 mod 2) = 2
    expect(playPosition(3, 3, 10, { start: 2, end: 4 })).toBeCloseTo(2, 12)
    expect(playPosition(3, 2.5, 10, { start: 2, end: 4 })).toBeCloseTo(3.5, 12)
    expect(formatTime(83.44)).toBe('1:23.4')
    expect(formatTime(-1)).toBe('0:00.0')
  })

  it('대표 구간: 가운데 30 s', () => {
    const x = new Float32Array(FS * 60).map((_, i) => i)
    const [seg] = representativeSegment([x], FS)
    expect(seg.length).toBe(FS * 30)
    expect(seg[0]).toBe(FS * 15)
  })
})
