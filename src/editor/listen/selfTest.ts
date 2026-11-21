/**
 * 브라우저 확인용 (vitest 는 Web Audio 가 없음): OfflineAudioContext 에 실제 듣기 그래프 (컨볼버 세 경로 + 계기 워크릿) 를
 * 만들고 코드로 만든 핑크 잡음 1 s 를 렌더해 경로별 RMS 와 계기 값을 돌려준다. 앱은 이 모듈을 import 하지 않는다 —
 * 개발 서버에서 `await import('/src/editor/listen/selfTest.ts')` 로 불러 runListenSelfTest() 를 부른다 (헤드리스 Edge).
 */
import { pinkNoise } from '../../audio/signals'
import { TWO_WAY_SEALED } from '../../scene/examples'
import { computeIr } from './compute'
import { ListenGraph, type MeterFrame } from './graph'
import { DIGITAL_SCALE, flatPath, PATHS, voltageScale, type PathId } from './levels'
import { pinkNoisePsd } from '../../audio/loudness'
import meterWorkletUrl from './meter.worklet.ts?worker&url'

export interface SelfTestResult {
  readonly fs: number
  readonly n: number
  readonly irLength: number
  readonly irMs: number
  /** 경로별 출력 RMS [dBFS] */
  readonly rmsDb: Readonly<Record<PathId, number>>
  /** 계기 프레임 수, 우퍼 편심 최대 [mm], 앰프 전압 피크 [V] */
  readonly meterFrames: number
  readonly wooferMm: number
  readonly ampPeakV: number
}

export async function runListenSelfTest(fs = 48000): Promise<SelfTestResult> {
  const r = computeIr({ kind: 'ir', id: 1, scene: TWO_WAY_SEALED, space: 'freeSpaceDiffraction', fs })
  if (!r.ok) throw new Error(r.problems.join('; '))
  const set = r.set
  const flat = flatPath(set)
  const x = pinkNoise(fs, fs, 3)
  const rmsDb = {} as Record<PathId, number>
  let frames: MeterFrame[] = []
  for (const path of PATHS) {
    const ctx = new OfflineAudioContext(2, fs, fs)
    const g = new ListenGraph(ctx, meterWorkletUrl)
    g.output.connect(ctx.destination)
    g.setIr('current', set.ir.map((v) => v * DIGITAL_SCALE))
    g.setIr('snapshot', set.ir.map((v) => v * DIGITAL_SCALE))
    g.setIr('flat', flat.ir.map((v) => v * DIGITAL_SCALE))
    g.select(path, { current: 1, snapshot: 1, flat: 1 }, 0.001)
    const got: MeterFrame[] = []
    if (path === 'current') {
      g.setMeterListener((m) => got.push(m))
      await g.setMeters({ peaks: set.meters.map((m) => m.ir), amps: set.amps })
      g.setVoltageScale(voltageScale(pinkNoisePsd(fs), set.power, 85))
    }
    const buf = ctx.createBuffer(2, x.length, fs)
    buf.copyToChannel(x as Float32Array<ArrayBuffer>, 0)
    buf.copyToChannel(x as Float32Array<ArrayBuffer>, 1)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(g.input)
    src.start()
    const out = await ctx.startRendering()
    // 워크릿 메시지는 렌더 뒤에 도착할 수 있다
    await new Promise((res) => setTimeout(res, 200))
    if (path === 'current') frames = got
    const y = out.getChannelData(0)
    let ms = 0
    for (let i = fs / 10; i < y.length; i++) ms += y[i] * y[i]
    rmsDb[path] = 10 * Math.log10(ms / (y.length - fs / 10))
  }
  const wi = set.meters.findIndex((m) => m.id === 'woofer')
  let woofer = 0
  let amp = 0
  for (const f of frames) {
    woofer = Math.max(woofer, f.peaks[1 + wi])
    amp = Math.max(amp, f.voltagePeak[0])
  }
  return {
    fs,
    n: set.n,
    irLength: set.ir.length,
    irMs: set.ms,
    rmsDb,
    meterFrames: frames.length,
    wooferMm: woofer * 1000,
    ampPeakV: amp,
  }
}
