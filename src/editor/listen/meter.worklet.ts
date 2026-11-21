/// 듣기 계기 AudioWorklet: 계기 필터를 거친 신호 (편심 m, 포트 속도 m/s, 앰프 전압 V·전류 A) 의 피크·전력을 모아
/// POST_SECONDS 마다 메인 스레드로 보낸다. 다른 모듈을 import 하지 않는다 (워크릿 범위에서 단독 실행).
/// 같은 파일의 'listen-motion' 프로세서 (아래) 는 진동판·포트 순간 변위를 블록마다 묶어 보낸다 (3D 움직임 표시).
///   입력 배치 (processorOptions): [피크 입력 × peaks] 다음 [앰프 전압, 앰프 전류] × amps. 각 입력은 스테레오 (L/R 각각 스피커 한 짝).
///   피크 = 두 채널 중 큰 |x|. 앰프 전력 = 채널별 평균 v·i 중 큰 값 (W), 순간 최대 v·i, 전압 피크.

// 워크릿 전역 (DOM lib 에 없음) — 쓰는 부분만 선언
declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare const AudioWorkletProcessor: { prototype: { readonly port: MessagePort }; new (): { readonly port: MessagePort } }

/** 보내는 간격 [s] */
const POST_SECONDS = 0.05

interface Options {
  readonly processorOptions: { readonly peaks: number; readonly amps: number }
}

class ListenMeterProcessor extends AudioWorkletProcessor {
  peaks: number
  amps: number
  peak: Float32Array
  sum: Float64Array
  inst: Float32Array
  vpk: Float32Array
  count = 0
  interval: number

  constructor(options: Options) {
    super()
    this.peaks = options.processorOptions.peaks
    this.amps = options.processorOptions.amps
    this.peak = new Float32Array(this.peaks)
    // 앰프마다 [L 합, R 합]
    this.sum = new Float64Array(this.amps * 2)
    this.inst = new Float32Array(this.amps)
    this.vpk = new Float32Array(this.amps)
    this.interval = Math.round(sampleRate * POST_SECONDS)
  }

  process(inputs: Float32Array[][]): boolean {
    let frames = 0
    for (let p = 0; p < this.peaks; p++) {
      const chs = inputs[p] ?? []
      let m = this.peak[p]
      for (const x of chs) {
        frames = x.length
        for (let i = 0; i < x.length; i++) {
          const a = x[i] < 0 ? -x[i] : x[i]
          if (a > m) m = a
        }
      }
      this.peak[p] = m
    }
    for (let a = 0; a < this.amps; a++) {
      const v = inputs[this.peaks + 2 * a] ?? []
      const c = inputs[this.peaks + 2 * a + 1] ?? []
      const n = Math.min(v.length, c.length)
      for (let ch = 0; ch < n; ch++) {
        const vx = v[ch]
        const cx = c[ch]
        frames = vx.length
        let s = 0
        let inst = this.inst[a]
        let vp = this.vpk[a]
        for (let i = 0; i < vx.length; i++) {
          const pw = vx[i] * cx[i]
          s += pw
          if (pw > inst) inst = pw
          const av = vx[i] < 0 ? -vx[i] : vx[i]
          if (av > vp) vp = av
        }
        this.sum[2 * a + (ch & 1)] += s
        this.inst[a] = inst
        this.vpk[a] = vp
      }
    }
    this.count += frames || 128
    if (this.count >= this.interval) {
      const power = new Float32Array(this.amps)
      for (let a = 0; a < this.amps; a++) power[a] = Math.max(this.sum[2 * a], this.sum[2 * a + 1]) / this.count
      this.port.postMessage({ peaks: this.peak.slice(), power, instPower: this.inst.slice(), voltagePeak: this.vpk.slice() })
      this.peak.fill(0)
      this.sum.fill(0)
      this.inst.fill(0)
      this.vpk.fill(0)
      this.count = 0
    }
    return true
  }
}

registerProcessor('listen-meter', ListenMeterProcessor)

// ---------------------------------------------------------------------------
// 움직임 (순간 변위): 입력마다 모노 변위 신호 [m] → 렌더 블록 (128 샘플) 마다 (최소, 최대, 마지막 값)
//   MOTION_BLOCKS 블록씩 묶어 보낸다: { frame: 첫 블록 시작 샘플 (currentFrame), block, count, data }.
//   data[(b·count + e)·3 + 0..2] = 블록 b, 요소 e 의 최소·최대·마지막. 메인 스레드가 출력 지연에 맞춰 화면 프레임과 맞춘다.
// ---------------------------------------------------------------------------

declare const currentFrame: number

/** 한 번에 보내는 블록 수 (128 × 4 = 512 샘플 ≈ 10.7 ms @ 48 kHz — 출력 지연보다 짧게) */
const MOTION_BLOCKS = 4

interface MotionOptions {
  readonly processorOptions: { readonly count: number }
}

class ListenMotionProcessor extends AudioWorkletProcessor {
  count: number
  data: Float32Array
  blocks = 0
  frame = 0
  block = 128

  constructor(options: MotionOptions) {
    super()
    this.count = options.processorOptions.count
    this.data = new Float32Array(MOTION_BLOCKS * this.count * 3)
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.blocks === 0) this.frame = currentFrame
    const base = this.blocks * this.count * 3
    for (let e = 0; e < this.count; e++) {
      const x = inputs[e]?.[0]
      let lo = 0
      let hi = 0
      let last = 0
      if (x && x.length > 0) {
        this.block = x.length
        lo = x[0]
        hi = x[0]
        for (let i = 1; i < x.length; i++) {
          const v = x[i]
          if (v < lo) lo = v
          else if (v > hi) hi = v
        }
        last = x[x.length - 1]
      }
      const o = base + e * 3
      this.data[o] = lo
      this.data[o + 1] = hi
      this.data[o + 2] = last
    }
    if (++this.blocks >= MOTION_BLOCKS) {
      const data = this.data
      this.port.postMessage({ frame: this.frame, block: this.block, count: this.count, data }, [data.buffer])
      this.data = new Float32Array(MOTION_BLOCKS * this.count * 3)
      this.blocks = 0
    }
    return true
  }
}

registerProcessor('listen-motion', ListenMotionProcessor)
