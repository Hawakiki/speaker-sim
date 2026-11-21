/**
 * 장면 → 청취 위치 임펄스 응답 + 계기 필터 (듣기 M6a, 무향).
 *   주 응답: 선형 격자 f_k = k·fs/N 에서 solveScene + sceneField(청취 위치) 의 복소 합 음압을 그대로 쓴다 (보간 없음).
 *     공통 지연 d_ref/c (가장 가까운 방사체) 는 sceneField 가 뺀다. 방사체끼리의 상대 지연·위상 (크로스오버 시간 응답,
 *     회절음 지연) 은 남는다. 값은 앰프 1 V 당 음압 [Pa/V] (scene.drive.voltage 로 나눔).
 *   직류 (k = 0): 원거리 음압 p = jωρ·ΣU 이고 진동판·포트 체적속도 U 는 직류에서 유한 (스프링이 있는 계는 0) 이라
 *     p(0) = 0 이 정확하다. 0 < f 인 낮은 칸 (fs/N ≈ 0.4–12 Hz) 은 회로를 그대로 푼다 — 밀폐형 p ∝ ω², 포트형 ∝ ω⁴ 로
 *     저절로 0 으로 수렴한다 (테스트가 확인). 따로 하이패스를 덧대지 않는다.
 *   계기 필터 (1 V 당): 드라이버 편심 [m], 포트 공기 속도 [m/s], PR 편심 [m] — 같은 풀이의 크기 배열
 *     (excursionPeak, velocityPeak = 사인 진폭 기준) ÷ (√2·Vg) 에 최소 위상을 붙인다 (minphase.ts).
 *     근거: 전압 → 진동판 변위는 사다리형 수동 회로 (크로스오버 사다리 + 자이레이터 + 질량·스프링·저항) 의 전달 함수라
 *     영점이 s = 0, ∞ 에만 있다 (다리형 경로 없음) → 최소 위상. 전파 지연도 없다.
 *     예외: 한 챔버를 나눠 쓰는 여러 드라이버·아이소배릭은 결합 경로가 생겨 비최소 위상 영점이 생길 수 있다 →
 *     크기는 정확하고 순간 파형의 피크 모양만 조금 다르다 (계기 근사).
 *   앰프: 패시브면 전압 = 입력 그대로, 전류 = 전압 × 1/Z_in (복소, 같은 격자). 액티브면 채널마다
 *     출력 전압 전달 T = V_out/Vg 와 전류 T/Z_ch. 소스 임피던스 강하는 무시 (Z_in 은 소스 뒤 노드 기준).
 */
import { solveScene, sceneField, hfWayId, type FieldOptions, type SceneSolution } from '../scene/physics'
import type { SpeakerScene, Vec3 } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { PORT_NOISE_VELOCITY } from '../ui/design'
import { autoImpulse, spectrumToIr, trimImpulse, type ComplexSpectrum } from './impulse'
import { irfft } from './fft'
import { minimumPhase } from './minphase'

/** 듣기 공간 (방 모드는 M6b 전까지 자유 공간 + 회절) */
export type ListenSpace = 'halfSpace' | 'freeSpaceDiffraction'

export interface SceneImpulseOptions {
  readonly fs: number
  readonly space: ListenSpace
  /** 청취 위치 (기본 scene.listening.position) */
  readonly listener?: Vec3
  readonly minN?: number
  readonly maxN?: number
  readonly preDelay?: number
}

/** 계기 하나: 입력 1 V 당 물리량 IR */
export interface MeterFilter {
  /** 웨이·연결체 id */
  readonly id: string
  readonly label: string
  readonly kind: 'driver' | 'port' | 'pr'
  /** 한계: 편심이면 Xmax [m], 포트면 바람 소리 기준 속도 [m/s] */
  readonly limit: number
  /** 최소 위상 IR (단위/V) */
  readonly ir: Float64Array
}

/** 앰프 채널 하나: 입력 1 V 당 출력 전압 [V/V] 과 전류 [A/V] IR (같은 앞 지연) */
export interface AmpFilter {
  readonly id: string
  readonly label: string
  readonly voltageIr: Float64Array
  readonly currentIr: Float64Array
}

export interface SceneImpulse {
  readonly fs: number
  readonly n: number
  /** 청취 위치 음압 IR [Pa/V], 앞 지연 preDelay 샘플 포함 */
  readonly ir: Float64Array
  readonly preDelay: number
  /** 원형 겹침 지표 [dB] */
  readonly tailDb: number
  readonly converged: boolean
  /** 300 Hz–3 kHz 평균 음압 [Pa/V RMS] (에너지 평균) — 평탄 기준 레벨 */
  readonly passbandPa: number
  /** 위상 기준 거리 d_ref [m] (빼 낸 공통 지연 = d_ref/c) */
  readonly referenceDistance: number
  readonly meters: readonly MeterFilter[]
  readonly amps: readonly AmpFilter[]
}

const fieldOptions = (space: ListenSpace): FieldOptions =>
  space === 'halfSpace' ? { space: 'halfSpace' } : { space: 'freeSpace', diffraction: true }

/** 평탄 기준 레벨 대역 [Hz] */
export const PASSBAND: readonly [number, number] = [300, 3000]

/** 웨이 id → (이름, Xmax) */
function driverInfo(scene: SpeakerScene): Map<string, { label: string; xmax: number }> {
  const out = new Map<string, { label: string; xmax: number }>()
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const m = scene.driverModels.find((x) => x.id === c.modelId)
    if (!m) continue
    out.set(c.id, { label: m.coaxial ? `${c.name} LF` : c.name, xmax: m.ts.Xmax })
    if (m.coaxial) out.set(hfWayId(c.id), { label: `${c.name} HF`, xmax: m.coaxial.ts.Xmax })
  }
  return out
}

/** 장면 → IR + 계기 필터 */
export function sceneImpulse(scene: SpeakerScene, options: SceneImpulseOptions): SceneImpulse {
  const { fs } = options
  const air = STANDARD_AIR
  const point = options.listener ?? scene.listening.position
  const fopts = fieldOptions(options.space)
  const vg = scene.drive.voltage
  const info = driverInfo(scene)
  const channelIds = (scene.network.channels ?? []).map((c) => c.id)
  const channelNames = new Map((scene.network.channels ?? []).map((c) => [c.id, c.name] as const))

  // 부가 스펙트럼 순서 (첫 평가에서 고정): 드라이버·포트·PR 크기, 앰프 (전압, 전류)
  let layout: { drivers: string[]; ports: string[]; prs: string[] } | null = null
  let refDist = 0

  const evaluate = (freqs: Float64Array): ComplexSpectrum[] => {
    const nf = freqs.length
    // f = 0 칸은 회로를 풀지 않는다 (ω = 0 나눗셈) — 아래에서 0 차 극한으로 채움
    const dc = freqs[0] === 0
    const fz = dc ? freqs.subarray(1) : freqs
    const sol: SceneSolution = solveScene(scene, fz, air)
    const field = sceneField(sol, point, fopts)
    if (!layout) {
      layout = { drivers: Object.keys(sol.drivers), ports: Object.keys(sol.ports), prs: Object.keys(sol.prs) }
      refDist = field.referenceDistance
    }
    const off = dc ? 1 : 0
    const put = (src: ArrayLike<number>, scale: number, dcValue: number | null) => {
      const re = new Float64Array(nf)
      for (let i = 0; i < src.length; i++) re[i + off] = src[i] * scale
      if (dc) re[0] = dcValue ?? re[1]
      return { re, im: new Float64Array(nf) }
    }
    const main = { re: new Float64Array(nf), im: new Float64Array(nf) }
    for (let i = 0; i < fz.length; i++) {
      main.re[i + off] = field.re[i] / vg
      main.im[i + off] = field.im[i] / vg
    }
    const out: ComplexSpectrum[] = [main]
    const amp = 1 / (Math.SQRT2 * vg)
    // 편심: 직류에서 정적 변위 (첫 칸 값으로 유지), 포트 속도: 직류에서 0 (속도 = 변위의 미분)
    for (const id of layout.drivers) out.push(put(sol.drivers[id].excursionPeak, amp, null))
    for (const id of layout.ports) out.push(put(sol.ports[id].velocityPeak, amp, 0))
    for (const id of layout.prs) out.push(put(sol.prs[id].excursionPeak, amp, null))
    // 앰프: (전압 전달, 전류 전달) 복소
    const ampPairs =
      channelIds.length > 0
        ? channelIds.map((id) => {
            const ch = sol.channels[id]
            return { mag: ch.outputVoltage, ph: ch.outputPhase, zm: ch.impedanceMag, zp: ch.impedancePhase }
          })
        : [{ mag: null, ph: null, zm: sol.impedanceMag, zp: sol.impedancePhase }]
    for (const a of ampPairs) {
      const v = { re: new Float64Array(nf), im: new Float64Array(nf) }
      const c = { re: new Float64Array(nf), im: new Float64Array(nf) }
      for (let i = 0; i < fz.length; i++) {
        const vm = a.mag ? a.mag[i] / vg : 1
        const vp = a.ph ? a.ph[i] : 0
        const vr = vm * Math.cos(vp)
        const vi = vm * Math.sin(vp)
        // I = V / Z
        const ym = 1 / a.zm[i]
        const yr = ym * Math.cos(-a.zp[i])
        const yi = ym * Math.sin(-a.zp[i])
        v.re[i + off] = vr
        v.im[i + off] = vi
        c.re[i + off] = vr * yr - vi * yi
        c.im[i + off] = vr * yi + vi * yr
      }
      if (dc) {
        // 직류: 첫 칸의 실수부 (전달 함수는 실수 신호라 직류 값이 실수)
        v.re[0] = v.re[1]
        c.re[0] = c.re[1]
      }
      out.push(v, c)
    }
    return out
  }

  const res = autoImpulse(evaluate, { fs, minN: options.minN, maxN: options.maxN, preDelay: options.preDelay })
  const { n, spectra, preDelay } = res
  const lay = layout as unknown as { drivers: string[]; ports: string[]; prs: string[] }

  // 평탄 기준 레벨: 300 Hz–3 kHz 에너지 평균
  let ps = 0
  let pc = 0
  for (let k = 1; k <= n / 2; k++) {
    const f = (k * fs) / n
    if (f < PASSBAND[0] || f > PASSBAND[1]) continue
    ps += spectra[0].re[k] ** 2 + spectra[0].im[k] ** 2
    pc++
  }
  const passbandPa = pc > 0 ? Math.sqrt(ps / pc) : 0

  const minPhaseIr = (s: ComplexSpectrum): Float64Array => {
    const mp = minimumPhase(s.re, n)
    return trimImpulse(irfft(mp.re, mp.im, n), 64)
  }
  const meters: MeterFilter[] = []
  let j = 1
  for (const id of lay.drivers) {
    const d = info.get(id)
    meters.push({ id, label: d?.label ?? id, kind: 'driver', limit: d?.xmax ?? 0, ir: minPhaseIr(spectra[j++]) })
  }
  for (const id of lay.ports) {
    const c = scene.connectors.find((x) => x.id === id)
    meters.push({ id, label: c?.name ?? id, kind: 'port', limit: PORT_NOISE_VELOCITY, ir: minPhaseIr(spectra[j++]) })
  }
  for (const id of lay.prs) {
    const c = scene.connectors.find((x) => x.id === id)
    meters.push({ id, label: c?.name ?? id, kind: 'pr', limit: c?.kind === 'pr' ? c.Xmax : 0, ir: minPhaseIr(spectra[j++]) })
  }
  const amps: AmpFilter[] = []
  const ampIds = channelIds.length > 0 ? channelIds : ['amp']
  for (const id of ampIds) {
    const v = spectra[j++]
    const c = spectra[j++]
    amps.push({
      id,
      label: channelIds.length > 0 ? `채널 ${channelNames.get(id) ?? id}` : '앰프',
      voltageIr: trimImpulse(spectrumToIr(v, n, fs, preDelay), preDelay + 64),
      currentIr: trimImpulse(spectrumToIr(c, n, fs, preDelay), preDelay + 64),
    })
  }

  return {
    fs,
    n,
    ir: res.ir,
    preDelay,
    tailDb: res.tailDb,
    converged: res.converged,
    passbandPa,
    referenceDistance: refDist,
    meters,
    amps,
  }
}

/** 청취 위치 복소 음압 [Pa/V] (주 응답만, f = 0 칸은 0) — sceneImpulse 의 주 스펙트럼과 같은 식 */
export function sceneSpectrum(scene: SpeakerScene, freqs: Float64Array, space: ListenSpace, listener?: Vec3): ComplexSpectrum {
  const re = new Float64Array(freqs.length)
  const im = new Float64Array(freqs.length)
  const idx: number[] = []
  freqs.forEach((f, i) => {
    if (f > 0) idx.push(i)
  })
  if (idx.length === 0) return { re, im }
  const sol = solveScene(scene, Float64Array.from(idx, (i) => freqs[i]), STANDARD_AIR)
  const field = sceneField(sol, listener ?? scene.listening.position, fieldOptions(space))
  const vg = scene.drive.voltage
  idx.forEach((i, j) => {
    re[i] = field.re[j] / vg
    im[i] = field.im[j] / vg
  })
  return { re, im }
}

/** 평탄 기준 IR: 앞 지연 자리의 단위 임펄스 × level, 같은 띠 제한 (다른 경로와 같은 시간 정렬·같은 대역) */
export function flatImpulse(level: number, fs: number, preDelay: number, n = 1024): Float64Array {
  const h = n / 2
  const re = new Float64Array(h + 1).fill(level)
  const s = { re, im: new Float64Array(h + 1) }
  return trimImpulse(spectrumToIr(s, n, fs, preDelay), preDelay + 64)
}

