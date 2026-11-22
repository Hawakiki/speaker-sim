/**
 * 브라우저 확인용 (vitest 는 Web Audio 가 없음): OfflineAudioContext 에 실제 듣기 그래프 (컨볼버 경로 + 계기 워크릿) 를
 * 만들고 코드로 만든 핑크 잡음 1 s 를 렌더해 경로별 RMS 와 계기 값을 돌려준다. 앱은 이 모듈을 import 하지 않는다 —
 * 개발 서버에서 `await import('/src/editor/listen/selfTest.ts')` 로 불러 runListenSelfTest() 를 부른다 (헤드리스 Edge).
 * room = true: 2웨이 예제를 아파트 거실 프리셋 (가구 포함) 에 넣고 방 모드로 — 실내 IR · 방 없이 경로 · 렌더 속도 (CPU) 까지.
 */
import { pinkNoise } from '../../audio/signals'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { ROOM_PRESETS } from '../room/presets'
import { applyRoomPreset } from '../room/roomOps'
import { computeIr } from './compute'
import { ListenGraph, type MeterFrame } from './graph'
import { DIGITAL_SCALE, flatPath, pathGains, PATHS, voltageScale, type PathId } from './levels'
import { pinkNoisePsd } from '../../audio/loudness'
import meterWorkletUrl from './meter.worklet.ts?worker&url'

export interface SelfTestResult {
  readonly fs: number
  readonly space: string
  readonly n: number
  readonly irLength: number
  readonly irMs: number
  /** 경로별 출력 RMS [dBFS] (맞춤 없음) */
  readonly rmsDb: Readonly<Record<PathId, number>>
  /** 음량 맞춤 이득 [dB] (핑크 잡음 기준, 평탄 = 0) */
  readonly matchDb: Readonly<Record<PathId, number>>
  /** 계기 프레임 수, 우퍼 편심 최대 [mm], 앰프 전압 피크 [V] */
  readonly meterFrames: number
  readonly wooferMm: number
  readonly ampPeakV: number
  /** 경로 넷 + 계기를 모두 켠 그래프로 renderSeconds 초를 렌더한 시간 [ms] (실시간 배수 = 초 × 1000 / ms) */
  readonly renderSeconds: number
  readonly renderMs: number
  /** IR 메모리 [MB] (Float32, 경로 넷 + 계기 필터) */
  readonly irMegabytes: number
  /** 방 계산 단계 시간 [ms] */
  readonly roomMs: Readonly<Record<string, number>> | null
}

export async function runListenSelfTest(fs = 48000, room = false, renderSeconds = 10): Promise<SelfTestResult> {
  const apartment = ROOM_PRESETS.find((p) => p.id === 'apartment')
  const scene = room && apartment ? applyRoomPreset(TWO_WAY_SEALED, apartment) : TWO_WAY_SEALED
  const r = computeIr({ kind: 'ir', id: 1, scene, space: room ? 'room' : 'freeSpaceDiffraction', fs })
  if (!r.ok) throw new Error(r.problems.join('; '))
  const set = r.set
  const flat = flatPath(set)
  const dry = set.dry?.ir ?? set.ir
  const x = pinkNoise(fs, fs, 3)
  const rmsDb = {} as Record<PathId, number>
  let frames: MeterFrame[] = []
  const build = (ctx: BaseAudioContext) => {
    const g = new ListenGraph(ctx, meterWorkletUrl)
    g.output.connect(ctx.destination)
    g.setIr('current', set.ir.map((v) => v * DIGITAL_SCALE))
    g.setIr('snapshot', set.ir.map((v) => v * DIGITAL_SCALE))
    g.setIr('flat', flat.ir.map((v) => v * DIGITAL_SCALE))
    g.setIr('dry', dry.map((v) => v * DIGITAL_SCALE))
    return g
  }
  const source = (ctx: BaseAudioContext, g: ListenGraph, len: number) => {
    const buf = ctx.createBuffer(2, len, fs)
    for (let i = 0; i < len; i += x.length) {
      const part = x.subarray(0, Math.min(x.length, len - i)) as Float32Array<ArrayBuffer>
      buf.copyToChannel(part, 0, i)
      buf.copyToChannel(part, 1, i)
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(g.input)
    src.start()
  }
  // 실내 IR 은 1 s 남짓 → 2 s 렌더해 뒤 1 s 로 RMS (정상 상태)
  const len = 2 * fs
  for (const path of PATHS) {
    const ctx = new OfflineAudioContext(2, len, fs)
    const g = build(ctx)
    g.select(path, { current: 1, snapshot: 1, flat: 1, dry: 1 }, 0.001)
    const got: MeterFrame[] = []
    if (path === 'current') {
      g.setMeterListener((m) => got.push(m))
      await g.setMeters({ peaks: set.meters.map((m) => m.ir), amps: set.amps })
      g.setVoltageScale(voltageScale(pinkNoisePsd(fs), set.power, 85))
    }
    source(ctx, g, len)
    const out = await ctx.startRendering()
    // 워크릿 메시지는 렌더 뒤에 도착할 수 있다
    await new Promise((res) => setTimeout(res, 200))
    if (path === 'current') frames = got
    const y = out.getChannelData(0)
    let ms = 0
    for (let i = fs; i < y.length; i++) ms += y[i] * y[i]
    rmsDb[path] = 10 * Math.log10(ms / (y.length - fs))
  }
  // CPU: 경로 넷을 모두 돌리는 그래프 (실제 창과 같음) + 계기
  const big = renderSeconds * fs
  const ctx = new OfflineAudioContext(2, big, fs)
  const g = build(ctx)
  g.select('current', { current: 1, snapshot: 1, flat: 1, dry: 1 }, 0.001)
  await g.setMeters({ peaks: set.meters.map((m) => m.ir), amps: set.amps })
  source(ctx, g, big)
  const t0 = performance.now()
  await ctx.startRendering()
  const renderMs = performance.now() - t0

  const gains = pathGains(pinkNoisePsd(fs), fs, { current: set.power, snapshot: set.power, flat: flat.power, dry: set.dry?.power ?? null }, true)
  const matchDb = Object.fromEntries(PATHS.map((p) => [p, 20 * Math.log10(gains[p])])) as Record<PathId, number>
  const wi = set.meters.findIndex((m) => m.id === 'woofer')
  let woofer = 0
  let amp = 0
  for (const f of frames) {
    woofer = Math.max(woofer, f.peaks[1 + wi])
    amp = Math.max(amp, f.voltagePeak[0])
  }
  let floats = 2 * set.ir.length + flat.ir.length + dry.length
  for (const m of set.meters) floats += m.ir.length
  for (const a of set.amps) floats += a.voltageIr.length + a.currentIr.length
  return {
    fs,
    space: set.space,
    n: set.n,
    irLength: set.ir.length,
    irMs: set.ms,
    rmsDb,
    matchDb,
    meterFrames: frames.length,
    wooferMm: woofer * 1000,
    ampPeakV: amp,
    renderSeconds,
    renderMs,
    irMegabytes: (floats * 4) / 1e6,
    roomMs: set.room ? { ...set.room.ms } : null,
  }
}
