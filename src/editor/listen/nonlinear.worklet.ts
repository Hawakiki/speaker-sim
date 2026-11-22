/// 비선형 듣기 AudioWorklet 'listen-nonlinear': 음원 (스테레오/모노) → 앰프 전압 (× k_v) → 엔진 (채널마다) → 방사체 묶음 신호.
///   출력 g (2 채널 = 왼쪽·오른쪽 스피커) = Σ_{j∈g} u_j / k_v [m³/s per FS] → 뒤의 컨볼버 (K_g × 디지털 배율) 가 소리로.
///   계산은 nlRenderer.ts (순수, 시험됨). 여기는 워크릿 껍데기: 매개변수 kv (k-rate), 메시지, 계기·움직임 묶음 보내기.
///   메인 → 여기: { chuff: boolean } · { motion: boolean }
///   여기 → 메인: { kind: 'meter', frame, loadMs, audioMs } (METER_SECONDS 마다) · { kind: 'motion', ...MotionBatch }
///   움직임 묶음 frame = 그 블록을 처리한 currentFrame + preDelay (엔진 입력 → 들리는 소리의 지연 = FIR 앞 지연) →
///   선형 움직임 필터 (같은 앞 지연) 와 같은 시각 규약이라 움직임 저장소가 그대로 화면 프레임에 맞춘다.
import { NonlinearRenderer, type RendererConfig } from './nlRenderer'

declare const sampleRate: number
declare const currentFrame: number
declare function registerProcessor(name: string, ctor: unknown): void
declare const AudioWorkletProcessor: { prototype: { readonly port: MessagePort }; new (): { readonly port: MessagePort } }

/** 계기 보내는 간격 [s] */
const METER_SECONDS = 0.05
/** 움직임 묶음 블록 수 (meter.worklet 의 listen-motion 과 같음) */
const MOTION_BLOCKS = 4

interface Options {
  readonly processorOptions: { readonly config: RendererConfig; readonly preDelay: number; readonly chuff: boolean }
}

const clock: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now()

class ListenNonlinearProcessor extends AudioWorkletProcessor {
  ren: NonlinearRenderer
  groups: number
  preDelay: number
  count = 0
  interval: number
  busyMs = 0
  motionOn = false
  motionCount: number
  motionData: Float32Array
  motionBlocks = 0
  motionFrame = 0
  motionBlock = 128
  zeroL = new Float32Array(128)

  static get parameterDescriptors() {
    return [{ name: 'kv', defaultValue: 0, minValue: 0, automationRate: 'k-rate' }]
  }

  constructor(options: Options) {
    super()
    const o = options.processorOptions
    this.ren = new NonlinearRenderer(o.config, 128)
    this.ren.chuff = o.chuff
    this.groups = o.config.groups.length
    this.preDelay = o.preDelay
    this.interval = Math.round(sampleRate * METER_SECONDS)
    this.motionCount = o.config.motion.sources.length
    this.motionData = new Float32Array(MOTION_BLOCKS * this.motionCount * 3)
    this.port.onmessage = (e: MessageEvent<{ chuff?: boolean; motion?: boolean }>) => {
      if (e.data.chuff !== undefined) this.ren.chuff = e.data.chuff
      if (e.data.motion !== undefined) {
        this.motionOn = e.data.motion
        this.motionBlocks = 0
      }
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean {
    const t0 = clock()
    const chs = inputs[0] ?? []
    const n = outputs[0]?.[0]?.length ?? 128
    if (this.zeroL.length !== n) this.zeroL = new Float32Array(n)
    const inL = chs[0] ?? this.zeroL
    const inR = chs.length >= 2 ? chs[1] : null
    const outL: Float32Array[] = []
    const outR: Float32Array[] = []
    for (let g = 0; g < this.groups; g++) {
      const o = outputs[g]
      outL.push(o[0])
      outR.push(o[1] ?? o[0])
    }
    this.ren.setKv(params.kv?.[0] ?? 0)
    this.ren.process(inL, inR, outL, outR, n)
    if (this.motionOn && this.motionCount > 0) {
      if (this.motionBlocks === 0) this.motionFrame = currentFrame + this.preDelay
      this.motionBlock = n
      this.motionData.set(this.ren.motion, this.motionBlocks * this.motionCount * 3)
      if (++this.motionBlocks >= MOTION_BLOCKS) {
        const data = this.motionData
        this.port.postMessage(
          { kind: 'motion', frame: this.motionFrame, block: this.motionBlock, count: this.motionCount, data },
          [data.buffer],
        )
        this.motionData = new Float32Array(MOTION_BLOCKS * this.motionCount * 3)
        this.motionBlocks = 0
      }
    }
    this.busyMs += clock() - t0
    this.count += n
    if (this.count >= this.interval) {
      // 부하 = 처리 시간 / 그 구간 오디오 길이 (실시간 대비)
      this.port.postMessage({ kind: 'meter', frame: this.ren.takeMeters(), loadMs: this.busyMs, audioMs: (1000 * this.count) / sampleRate })
      this.busyMs = 0
      this.count = 0
    }
    return true
  }
}

registerProcessor('listen-nonlinear', ListenNonlinearProcessor)
