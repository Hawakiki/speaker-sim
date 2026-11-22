/**
 * 브라우저 확인용 (vitest 는 Web Audio 가 없음): OfflineAudioContext 에 실제 듣기 그래프 + 비선형 워크릿 + 리미터를 만들어
 *   1) 비선형 끔 = 예전 그래프와 비트 단위 같음, 2) 작은 신호 비선형 = 선형 (리미터 지연·이득 보정 포함),
 *   3) 사인 1 W·100 W 고조파, 4) 실시간 비용 (2웨이·동축·방), 5) 설계 (16) 600 W, 6) 벤트 서브 100 W 바람 소리 를 돌려준다.
 * 앱은 이 모듈을 import 하지 않는다 — 개발 서버에서 `await import('/src/editor/listen/nlSelfTest.ts')` 로 불러
 * runNonlinearSelfTest() 를 부른다 (헤드리스 Edge).
 */
import { pinkNoise } from '../../audio/signals'
import { HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../../scene/examples'
import { measureTone } from '../../scene/klippel'
import type { SpeakerScene } from '../../scene/types'
import { ROOM_PRESETS } from '../room/presets'
import { applyRoomPreset } from '../room/roomOps'
import { computeIr, type IrSet } from './compute'
import { ListenGraph, measureLimiter, type NonlinearMessage } from './graph'
import { DIGITAL_SCALE } from './levels'
import { computeNonlinear, type NonlinearSet } from './nlCompute'
import { nonlinearPathData, reduceFrames } from './nlMeters'
import type { NlMeterFrame } from './nlRenderer'
import { DOME_600W_VOLTS, DOME_NO_XOVER, VENTED_SUB_2PORT, wattsVolts } from './nlScenes'
import meterWorkletUrl from './meter.worklet.ts?worker&url'
import nonlinearWorkletUrl from './nonlinear.worklet.ts?worker&url'

const FS = 48000
const ALL1 = { current: 1, snapshot: 1, flat: 1, dry: 1 }

function prepare(scene: SpeakerScene, space: 'freeSpaceDiffraction' | 'room' = 'freeSpaceDiffraction') {
  const r = computeIr({ kind: 'ir', id: 1, scene, space, fs: FS })
  if (!r.ok) throw new Error(r.problems.join('; '))
  const t0 = performance.now()
  const nl = computeNonlinear({ kind: 'nonlinear', id: 1, scene, space, fs: FS, preDelay: r.set.preDelay, n: r.set.n })
  if (!nl.ok) throw new Error(nl.error)
  return { ir: r.set, nl: nl.set, nlMs: performance.now() - t0 }
}

const scaledIr = (s: IrSet) => (s.irRight ? ([s.ir.map((v) => v * DIGITAL_SCALE), s.irRight.map((v) => v * DIGITAL_SCALE)] as const) : s.ir.map((v) => v * DIGITAL_SCALE))

interface RenderOut {
  readonly y: Float32Array
  readonly yR: Float32Array
  readonly ms: number
  readonly frames: NlMeterFrame[]
  readonly load: { busy: number; audio: number }
  readonly limiterDb: number
}

/**
 * 오프라인 렌더: 음원 (L·R) → 그래프 → 출력. nl 이 있으면 비선형 경로 (k_v), 없으면 선형 '지금 설계'.
 * withNlUrl: 비선형 워크릿 주소를 주되 켜지 않음 (끔 = 예전과 같은지 확인용)
 */
async function render(
  ir: IrSet,
  nl: NonlinearSet | null,
  xL: Float32Array,
  xR: Float32Array | null,
  kv: number,
  opts: { withNlUrl?: boolean; chuff?: boolean } = {},
): Promise<RenderOut> {
  const len = xL.length
  const ctx = new OfflineAudioContext(2, len, FS)
  const g = new ListenGraph(ctx, meterWorkletUrl, nl || opts.withNlUrl ? nonlinearWorkletUrl : null)
  g.output.connect(ctx.destination)
  const frames: NlMeterFrame[] = []
  const load = { busy: 0, audio: 0 }
  g.setNonlinearListener((m: NonlinearMessage) => {
    if (m.kind !== 'meter') return
    frames.push(m.frame)
    load.busy += m.loadMs
    load.audio += m.audioMs
  })
  g.setVoltageScale(kv)
  g.setNonlinearKv(kv)
  g.setNonlinearChuff(opts.chuff ?? true)
  if (nl) {
    const ok = await g.setNonlinear(nonlinearPathData(nl))
    if (!ok) throw new Error('비선형 워크릿을 켤 수 없음')
  } else g.setIr('current', scaledIr(ir))
  g.select('current', ALL1, 0.001)
  // 모노 (톤): xR 이 null 이면 1 채널 버퍼 (워크릿은 엔진 하나)
  const buf = ctx.createBuffer(xR ? 2 : 1, len, FS)
  buf.copyToChannel(xL as Float32Array<ArrayBuffer>, 0)
  if (xR) buf.copyToChannel(xR as Float32Array<ArrayBuffer>, 1)
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.connect(g.input)
  src.start()
  const t0 = performance.now()
  const out = await ctx.startRendering()
  const ms = performance.now() - t0
  await new Promise((res) => setTimeout(res, 300))
  const limiterDb = g.limiterReduction()
  return { y: out.getChannelData(0), yR: out.getChannelData(1), ms, frames, load, limiterDb }
}

/**
 * 선형 '지금 설계' 경로만 렌더 (그래프 클래스를 바꿔 끼워 — 이 변경 전 graph.ts 와 비트 단위 비교용).
 * Graph: ListenGraph 와 같은 생성자·setIr·select 를 가진 클래스
 */
export async function renderLinearWith(
  Graph: new (ctx: BaseAudioContext, url: string | null) => Pick<ListenGraph, 'output' | 'input' | 'setIr' | 'select'>,
): Promise<Float32Array[]> {
  const two = computeIr({ kind: 'ir', id: 1, scene: TWO_WAY_SEALED, space: 'freeSpaceDiffraction', fs: FS })
  if (!two.ok) throw new Error('IR')
  const x = pinkNoise(FS, FS, 3)
  const xr = pinkNoise(FS, FS, 4)
  const ctx = new OfflineAudioContext(2, FS, FS)
  const g = new Graph(ctx, meterWorkletUrl)
  g.output.connect(ctx.destination)
  g.setIr('current', scaledIr(two.set))
  g.select('current', ALL1, 0.001)
  const buf = ctx.createBuffer(2, FS, FS)
  buf.copyToChannel(x as Float32Array<ArrayBuffer>, 0)
  buf.copyToChannel(xr as Float32Array<ArrayBuffer>, 1)
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.connect(g.input)
  src.start()
  const o = await ctx.startRendering()
  return [o.getChannelData(0), o.getChannelData(1)]
}

const dbOf = (e: number, s: number) => 10 * Math.log10(e / s)

function errDb(a: Float32Array, b: Float32Array, from: number): number {
  let e = 0
  let s = 0
  for (let i = from; i < a.length; i++) {
    e += (a[i] - b[i]) ** 2
    s += b[i] ** 2
  }
  return dbOf(e, s)
}

/** 끝 구간 정수 주기 DFT → 고조파 진폭 (기본파 비) 과 THD */
function harmonics(y: Float32Array, f: number, nh = 5) {
  const per = FS / f
  const cycles = Math.floor((0.25 * FS) / per)
  const L = Math.round(cycles * per)
  const start = y.length - L
  const amp = (bin: number) => {
    let re = 0
    let im = 0
    for (let n = 0; n < L; n++) {
      const ph = (2 * Math.PI * bin * n) / L
      re += y[start + n] * Math.cos(ph)
      im -= y[start + n] * Math.sin(ph)
    }
    return (2 * Math.hypot(re, im)) / L
  }
  const h = Array.from({ length: nh }, (_, k) => amp((k + 1) * cycles))
  return { hd: h.slice(1).map((v) => v / h[0]), thd: Math.sqrt(h.slice(1).reduce((s, v) => s + v * v, 0)) / h[0] }
}

const sine = (f: number, n: number) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / FS))
const peakDb = (y: Float32Array) => 20 * Math.log10(y.reduce((m, v) => Math.max(m, Math.abs(v)), 0))

export async function runNonlinearSelfTest(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  out.limiter = await measureLimiter(FS)
  const two = prepare(TWO_WAY_SEALED)
  out.nlComputeMs = { twoWay: two.nlMs }
  const x = pinkNoise(FS, FS, 3)
  const xr = pinkNoise(FS, FS, 4)

  // 1) 끔 = 예전과 비트 단위 같음: 비선형 주소를 준 그래프 (켜지 않음) vs 주지 않은 그래프.
  //    (이 변경 전 graph.ts 와의 비교는 renderLinearWith — 커밋 전 파일을 따로 불러 같은 렌더)
  const a = await render(two.ir, null, x, xr, 1)
  const b = await render(two.ir, null, x, xr, 1, { withNlUrl: true })
  let same = a.y.length === b.y.length
  for (let i = 0; same && i < a.y.length; i++) if (a.y[i] !== b.y[i] || a.yR[i] !== b.yR[i]) same = false
  out.offBitIdentical = same

  // 2) 작은 신호: 비선형 (k_v 0.01 V/FS) = 선형. 비선형이 켜지면 출력 전체가 리미터를 지나 앞보기 지연만큼 늦다 → 그만큼 밀어 비교
  const lim = await measureLimiter(FS)
  const c = await render(two.ir, two.nl, x, xr, 0.01)
  const shifted = (y: Float32Array) => {
    const s = new Float32Array(y.length)
    s.set(y.subarray(0, y.length - lim.delay), lim.delay)
    return s
  }
  out.smallSignalErrDb = { left: errDb(c.y, shifted(a.y), FS / 4), right: errDb(c.yR, shifted(a.yR), FS / 4) }

  // 3) 사인 50 Hz 1 W·100 W (모노 → 엔진 하나): 고조파 (출력 = 청취점 음압 ÷ k_v × 디지털 배율)
  const tones: Record<string, unknown> = {}
  // 열 끈 엔진 (클리펠 계단 사인과 같은 조건)
  const cold: NonlinearSet = {
    ...two.nl,
    blueprint: { ...two.nl.blueprint, options: { ...two.nl.blueprint.options, thermal: false } },
  }
  for (const w of [1, 100]) {
    const amp = Math.SQRT2 * wattsVolts(w)
    const r = await render(two.ir, cold, sine(50, FS), null, amp, { chuff: false })
    const hot = await render(two.ir, two.nl, sine(50, FS), null, amp, { chuff: false })
    const h = harmonics(r.y, 50)
    const ref = measureTone(TWO_WAY_SEALED, 50, [amp], { space: 'freeSpaceDiffraction' }).levels[0]
    const rh = ref.harmonics.map((q) => Math.hypot(q.re, q.im))
    const f = reduceFrames(r.frames)
    const fh = reduceFrames(hot.frames)
    tones[`${w}W`] = {
      thd: h.thd,
      hd: h.hd,
      thdKlippel: Math.sqrt(rh.slice(1, 5).reduce((s, v) => s + v * v, 0)) / rh[0],
      thdWithCoilHeating: harmonics(hot.y, 50).thd,
      coilKAfter1s: fh ? fh.coil[0] : null,
      wooferMm: f ? f.excursion[0] * 1000 : null,
      xmaxMm: two.nl.drivers[0].Xmax * 1000,
      outPeakDb: peakDb(r.y),
      limiterDb: r.limiterDb,
    }
  }
  out.tones50Hz = tones

  // 4) 비용: 스테레오 핑크 잡음 10 s, k_v 20 (≈ 85–90 dB) — 렌더 시간 / 오디오 시간, 워크릿 자체 부하
  const costs: Record<string, unknown> = {}
  const long = pinkNoise(10 * FS, FS, 5)
  const longR = pinkNoise(10 * FS, FS, 6)
  const living = applyRoomPreset(TWO_WAY_SEALED, ROOM_PRESETS.find((p) => p.id === 'apartment')!)
  const cases: [string, SpeakerScene, 'freeSpaceDiffraction' | 'room'][] = [
    ['2웨이', TWO_WAY_SEALED, 'freeSpaceDiffraction'],
    ['동축 (액티브 3채널)', HIDDEN_WOOFER_COAX, 'freeSpaceDiffraction'],
    ['방 (거실 2웨이)', living, 'room'],
  ]
  for (const [name, scene, space] of cases) {
    const p = name === '2웨이' ? two : prepare(scene, space)
    const lin = await render(p.ir, null, long, longR, 20)
    const nlr = await render(p.ir, p.nl, long, longR, 20)
    const f = reduceFrames(nlr.frames)
    costs[name] = {
      linearRenderPct: lin.ms / 100,
      nonlinearRenderPct: nlr.ms / 100,
      workletPct: nlr.load.audio > 0 ? (100 * nlr.load.busy) / nlr.load.audio : null,
      blockMs: nlr.load.audio > 0 ? (nlr.load.busy / nlr.load.audio) * (128 / 48) : null,
      iterations: f?.iterations ?? null,
      firs: p.nl.groups.length,
      firTaps: p.nl.groups.map((g) => (g.ir instanceof Float32Array ? g.ir.length : g.ir[0].length)),
      computeMs: p.nlMs,
    }
  }
  out.cost = costs

  // 5) 설계 (16): 크로스오버 없는 돔 + 600 W — 핑크 잡음 (음악 비슷) 3 s
  const dome = prepare(DOME_NO_XOVER)
  const dx = pinkNoise(3 * FS, FS, 9)
  const d = await render(dome.ir, dome.nl, dx, dx.slice(), DOME_600W_VOLTS / 0.1)
  const df = reduceFrames(d.frames)
  const dd = dome.nl.drivers[0]
  out.dome600W = {
    volts: DOME_600W_VOLTS,
    excursionMm: df ? df.excursion[0] * 1000 : null,
    xmaxMm: dd.Xmax * 1000,
    xmechMm: dd.xmech * 1000,
    coilK: df?.coil[0] ?? null,
    iterations: df?.iterations ?? null,
    degraded: df?.degraded ?? null,
    outPeakDb: peakDb(d.y),
    limiterDb: d.limiterDb,
  }

  // 6) 벤트 서브 2포트 100 W: 사인 30 Hz, 핑크 잡음
  const sub = prepare(VENTED_SUB_2PORT)
  const sres: Record<string, unknown> = {}
  for (const [name, sig, kv] of [
    ['sine30Hz', sine(30, 2 * FS), Math.SQRT2 * wattsVolts(100)],
    ['pink', pinkNoise(2 * FS, FS, 11), wattsVolts(100) / 0.1],
  ] as const) {
    const r = await render(sub.ir, sub.nl, sig, null, kv)
    const f = reduceFrames(r.frames)
    sres[name] = { portMs: f ? Array.from(f.portVelocity) : null, chuffFraction: f ? Array.from(f.chuff) : null, subMm: f ? f.excursion[0] * 1000 : null }
  }
  out.ventSub100W = sres
  return out
}
