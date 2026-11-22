/**
 * 듣기 계산 (Web Worker 와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 *   ir:  장면 → 청취 위치 IR + 계기 필터 (src/audio/sceneImpulse).
 *        방 모드 (장면에 방이 있을 때): 주 IR = 실내 IR (src/audio/roomImpulse — 저역 모드 + 초기 반사 + 잔향 꼬리),
 *        같이 "같은 설계, 방 없이" (자유 공간 + 회절, 같은 앞 지연) IR 을 만든다. 계기 필터는 방과 무관 (전기·기계량) 이라 무향 계산의 것.
 *        진행률을 onProgress 로 알린다 (작업 스레드가 progress 메시지로 보냄).
 *   psd: 음원 대표 구간 → Welch 파워 스펙트럼 (음량 맞춤·가상 청취 음량용)
 * 모든 경로는 같은 앞 지연 (LISTEN_PRE_DELAY, 방이면 그 이상 — roomPreDelay) 이라 A/B 시간 정렬이 맞는다.
 * 결과 배열은 Float32 로 줄여 넘긴다 (AudioBuffer 가 Float32, 계기 필터도 24 bit 넘는 정밀도는 필요 없음).
 */
import { powerOnGrid, welchPsd } from '../../audio/loudness'
import { ROOM_PRE_DELAY, sceneRoomImpulse, type RoomStage } from '../../audio/roomImpulse'
import { sceneImpulse, type ListenSpace, type MeterFilter, type SceneImpulse } from '../../audio/sceneImpulse'
import type { SpeakerScene } from '../../scene/types'
import { motionFilters } from '../motion/filters'
import { sceneProblems } from '../problems'
import { effectiveSpace, type SpaceMode } from '../response/compute'

/** 듣기 경로 앞 지연 [샘플] (방 IR 의 최소 앞 지연과 같게 → 방·무향·스냅샷이 같은 시간 정렬) */
export const LISTEN_PRE_DELAY = ROOM_PRE_DELAY

/** 실제로 들은 공간 */
export type ListenMode = ListenSpace | 'room'

/** 계산 단계 (진행률 표시) */
export type ListenStage = RoomStage | 'anechoic'

export interface IrRequest {
  readonly kind: 'ir'
  readonly id: number
  readonly scene: SpeakerScene
  readonly space: SpaceMode
  readonly fs: number
}

export interface PsdRequest {
  readonly kind: 'psd'
  readonly id: number
  readonly channels: readonly Float32Array[]
}

export type ListenRequest = IrRequest | PsdRequest

/** 계기 필터 (Float32) */
export interface MeterSet {
  readonly id: string
  readonly label: string
  readonly kind: MeterFilter['kind']
  readonly limit: number
  readonly ir: Float32Array
}

export interface AmpSet {
  readonly id: string
  readonly label: string
  readonly voltageIr: Float32Array
  readonly currentIr: Float32Array
}

/** 설계 하나의 듣기 데이터 (스냅샷이 그대로 들고 있음) */
export interface IrSet {
  readonly fs: number
  readonly n: number
  /** 청취 위치 음압 IR [Pa/V] (방 모드면 왼쪽 귀) */
  readonly ir: Float32Array
  /** 방 모드 오른쪽 귀 IR (잔향 꼬리만 다름, 두 귀 확산음장 상관). 없으면 두 채널 모두 ir */
  readonly irRight?: Float32Array
  readonly preDelay: number
  readonly tailDb: number
  readonly converged: boolean
  /** 300 Hz–3 kHz 평균 음압 [Pa/V] */
  readonly passbandPa: number
  /** Welch 격자 |H|² (음량 맞춤) */
  readonly power: Float64Array
  readonly meters: readonly MeterSet[]
  readonly amps: readonly AmpSet[]
  /** 계산 시간 [ms] (작업 스레드 안) */
  readonly ms: number
  /** 실제로 들은 공간 (방 모드인데 장면에 방이 없으면 자유 공간 + 회절) */
  readonly space: ListenMode
  /** 방 모드: 같은 설계를 방 없이 (무향) — 같은 앞 지연. 방이 아니면 null */
  readonly dry: DrySet | null
  /** 방 모드 계산 정보 (보고·상태 줄) */
  readonly room: RoomIrInfo | null
  /** 장면 이름 (스냅샷 표시) */
  readonly sceneName: string
  readonly voltage: number
}

/** "방 없이" 경로 */
export interface DrySet {
  readonly ir: Float32Array
  readonly power: Float64Array
  readonly passbandPa: number
  readonly n: number
}

/** 실내 IR 계산 요약 */
export interface RoomIrInfo {
  readonly loN: number
  readonly earlyN: number
  readonly tailN: number
  readonly modeCount: number
  readonly maxModeT60: number
  readonly fromHz: number
  readonly toHz: number
  readonly schroederHz: number
  readonly maxOrder: number
  readonly tailStartMs: number
  readonly tailFullMs: number
  /** 옥타브 RT60 (Eyring, 꼬리에 쓴 값) [s] */
  readonly bands: readonly number[]
  readonly t60: readonly number[]
  readonly ms: { readonly lo: number; readonly early: number; readonly tail: number; readonly room: number; readonly anechoic: number }
}

export type IrReply =
  | { readonly kind: 'ir'; readonly id: number; readonly ok: true; readonly set: IrSet }
  | { readonly kind: 'ir'; readonly id: number; readonly ok: false; readonly problems: readonly string[] }

export interface PsdReply {
  readonly kind: 'psd'
  readonly id: number
  readonly psd: Float64Array
}

/** 계산 진행 (IR 요청 하나에 여러 번, 마지막 답 전에) */
export interface ProgressReply {
  readonly kind: 'progress'
  readonly id: number
  readonly stage: ListenStage
  /** 0~1 */
  readonly fraction: number
}

export type ListenReply = IrReply | PsdReply | ProgressReply

/** 응답 공간 모드 → 듣기 공간 (방 모드인데 장면에 방이 없으면 자유 공간 + 회절, 응답 창과 같음) */
export function listenSpace(scene: SpeakerScene, space: SpaceMode): ListenMode {
  const s = effectiveSpace(scene, space)
  return s === 'room' ? 'room' : s
}

/** 방 계산이 전체에서 차지하는 진행률 몫 (나머지는 무향 경로·계기 필터 — 거실 2웨이 실측 ≈ 1.1 s : 0.2 s) */
const ROOM_SHARE = 0.85

/**
 * 편심 계기 (드라이버·PR) IR: 움직임 필터 (회로 프로브의 복소 변위, motion/filters) 를 그대로 쓴다 [m/V].
 *   근거: sceneImpulse 의 계기 필터는 듣기 IR 의 N (음압 수렴 기준) 위의 크기 배열 + 최소 위상이라, 벤트 fb 의 콘 변위 골처럼
 *   음압에 작게 보이는 긴 울림 (τ = QL/(π·fb)) 이 원형 겹침으로 골을 메운다 (33 Hz 벤트: 0.79 vs 정확 0.65 mm).
 *   움직임 필터는 변위 IR 꼬리가 다 담길 때까지 N 을 늘린다. 같은 앞 지연이라 계기가 소리·앰프 계기와 시간 정렬된다.
 *   위 대역은 MOTION_F_MAX (4 kHz) 위를 반 코사인으로 0 — 변위 ∝ 1/f² 이상이라 피크에 거의 안 들어감.
 *   포트 속도 계기는 sceneImpulse 것 그대로 (속도 봉우리는 fb 에 있어 겹침이 메울 골이 없음).
 */
function excursionMeterIrs(scene: SpeakerScene, r: SceneImpulse): Map<string, Float64Array> {
  const set = motionFilters(scene, { fs: r.fs, n: r.n, preDelay: r.preDelay })
  const out = new Map<string, Float64Array>()
  set.elements.forEach((e, i) => {
    if (e.kind !== 'port') out.set(e.id, set.irs[i])
  })
  return out
}

const meterSets = (scene: SpeakerScene, r: SceneImpulse): Pick<IrSet, 'meters' | 'amps'> => {
  const exact = r.meters.some((m) => m.kind !== 'port') ? excursionMeterIrs(scene, r) : new Map<string, Float64Array>()
  return {
    meters: r.meters.map((m) => ({
      id: m.id,
      label: m.label,
      kind: m.kind,
      limit: m.limit,
      ir: Float32Array.from((m.kind !== 'port' ? exact.get(m.id) : undefined) ?? m.ir),
    })),
    amps: r.amps.map((a) => ({
      id: a.id,
      label: a.label,
      voltageIr: Float32Array.from(a.voltageIr),
      currentIr: Float32Array.from(a.currentIr),
    })),
  }
}

export function computeIr(req: IrRequest, onProgress?: (stage: ListenStage, fraction: number) => void): IrReply {
  const space = listenSpace(req.scene, req.space)
  const problems = sceneProblems(req.scene, { room: space === 'room' })
  if (problems.length > 0) return { kind: 'ir', id: req.id, ok: false, problems }
  const t0 = performance.now()
  const base = { sceneName: req.scene.name, voltage: req.scene.drive.voltage }
  try {
    if (space === 'room') {
      const room = sceneRoomImpulse(req.scene, {
        fs: req.fs,
        preDelay: LISTEN_PRE_DELAY,
        // 두 귀 확산음장 상관을 갖는 꼬리 (같은 모노 꼬리를 두 귀에 넣으면 잔향이 머릿속에 고여 실제보다 울려 들림)
        earTails: true,
        onProgress: (p) => onProgress?.(p.stage, p.fraction * ROOM_SHARE),
      })
      onProgress?.('anechoic', ROOM_SHARE)
      const ta = performance.now()
      const an = sceneImpulse(req.scene, { fs: req.fs, space: 'freeSpaceDiffraction', preDelay: room.preDelay })
      const anMs = performance.now() - ta
      onProgress?.('anechoic', 1)
      const ir = Float32Array.from(room.ir)
      const dryIr = Float32Array.from(an.ir)
      const set: IrSet = {
        fs: room.fs,
        n: room.lo.n,
        ir,
        ...(room.irRight ? { irRight: Float32Array.from(room.irRight) } : {}),
        preDelay: room.preDelay,
        // 저역 부분의 원형 겹침 지표 (가장 긴 부분)
        tailDb: room.lo.tailDb,
        converged: room.lo.converged && room.early.converged && an.converged,
        passbandPa: room.passbandPa,
        power: powerOnGrid(ir),
        ...meterSets(req.scene, an),
        ms: performance.now() - t0,
        space,
        dry: { ir: dryIr, power: powerOnGrid(dryIr), passbandPa: an.passbandPa, n: an.n },
        room: {
          loN: room.lo.n,
          earlyN: room.early.n,
          tailN: room.tail.n,
          modeCount: room.lo.modeCount,
          maxModeT60: room.lo.maxModeT60,
          fromHz: room.transition.fromHz,
          toHz: room.transition.toHz,
          schroederHz: room.transition.schroederHz,
          maxOrder: room.maxOrder,
          tailStartMs: room.tail.startMs,
          tailFullMs: room.tail.fullMs,
          bands: room.rt60.bands,
          t60: room.tail.t60,
          ms: { lo: room.lo.ms, early: room.early.ms, tail: room.tail.ms, room: room.ms, anechoic: anMs },
        },
        ...base,
      }
      return { kind: 'ir', id: req.id, ok: true, set }
    }
    onProgress?.('anechoic', 0)
    const r = sceneImpulse(req.scene, { fs: req.fs, space, preDelay: LISTEN_PRE_DELAY })
    const ir = Float32Array.from(r.ir)
    const set: IrSet = {
      fs: r.fs,
      n: r.n,
      ir,
      preDelay: r.preDelay,
      tailDb: r.tailDb,
      converged: r.converged,
      passbandPa: r.passbandPa,
      power: powerOnGrid(ir),
      ...meterSets(req.scene, r),
      ms: performance.now() - t0,
      space,
      dry: null,
      room: null,
      ...base,
    }
    return { kind: 'ir', id: req.id, ok: true, set }
  } catch (e) {
    return { kind: 'ir', id: req.id, ok: false, problems: [e instanceof Error ? e.message : String(e)] }
  }
}

export function computePsd(req: PsdRequest): PsdReply {
  return { kind: 'psd', id: req.id, psd: welchPsd(req.channels) }
}

/** 요청 하나 → 답 하나 (IR 이면 그 전에 progress 여러 번) */
export function computeListen(req: ListenRequest, onProgress?: (p: ProgressReply) => void): IrReply | PsdReply {
  return req.kind === 'ir'
    ? computeIr(req, (stage, fraction) => onProgress?.({ kind: 'progress', id: req.id, stage, fraction }))
    : computePsd(req)
}

/** postMessage 로 복사 없이 넘길 버퍼 */
export function listenTransfer(r: ListenReply): ArrayBuffer[] {
  if (r.kind === 'psd') return [r.psd.buffer as ArrayBuffer]
  if (r.kind === 'progress' || !r.ok) return []
  const s = r.set
  const arrays: (Float32Array | Float64Array)[] = [s.ir, s.power]
  if (s.irRight) arrays.push(s.irRight)
  if (s.dry) arrays.push(s.dry.ir, s.dry.power)
  for (const m of s.meters) arrays.push(m.ir)
  for (const a of s.amps) arrays.push(a.voltageIr, a.currentIr)
  return [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))]
}

/** 대표 구간: 가운데 최대 30 s (음량 맞춤은 정상 신호 가정 — 곡 전체 평균 대신 가운데 부분) */
export const PSD_SEGMENT_S = 30

export function representativeSegment(channels: readonly Float32Array[], fs: number): Float32Array[] {
  const len = channels[0]?.length ?? 0
  const want = Math.min(len, Math.round(PSD_SEGMENT_S * fs))
  const start = Math.floor((len - want) / 2)
  return channels.map((c) => c.slice(start, start + want))
}
