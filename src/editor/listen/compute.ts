/**
 * 듣기 계산 (Web Worker 와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 *   ir:  장면 → 청취 위치 IR + 계기 필터 (src/audio/sceneImpulse). 방 모드는 M6b 전까지 자유 공간 + 회절.
 *   psd: 음원 대표 구간 → Welch 파워 스펙트럼 (음량 맞춤·가상 청취 음량용)
 * 결과 배열은 Float32 로 줄여 넘긴다 (AudioBuffer 가 Float32, 계기 필터도 24 bit 넘는 정밀도는 필요 없음).
 */
import { powerOnGrid, welchPsd } from '../../audio/loudness'
import { sceneImpulse, type ListenSpace, type MeterFilter } from '../../audio/sceneImpulse'
import type { SpeakerScene } from '../../scene/types'
import { sceneProblems } from '../problems'
import { effectiveSpace, type SpaceMode } from '../response/compute'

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
  /** 청취 위치 음압 IR [Pa/V] */
  readonly ir: Float32Array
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
  /** 실제로 들은 공간 */
  readonly space: ListenSpace
  /** 방 모드였는데 무향으로 바꿔 들었는지 */
  readonly roomFallback: boolean
  /** 장면 이름 (스냅샷 표시) */
  readonly sceneName: string
  readonly voltage: number
}

export type IrReply =
  | { readonly kind: 'ir'; readonly id: number; readonly ok: true; readonly set: IrSet }
  | { readonly kind: 'ir'; readonly id: number; readonly ok: false; readonly problems: readonly string[] }

export interface PsdReply {
  readonly kind: 'psd'
  readonly id: number
  readonly psd: Float64Array
}

export type ListenReply = IrReply | PsdReply

/** 응답 공간 모드 → 듣기 공간 (방은 다음 단계 M6b 까지 자유 공간 + 회절) */
export function listenSpace(scene: SpeakerScene, space: SpaceMode): { space: ListenSpace; roomFallback: boolean } {
  const s = effectiveSpace(scene, space)
  if (s === 'halfSpace') return { space: 'halfSpace', roomFallback: false }
  return { space: 'freeSpaceDiffraction', roomFallback: s === 'room' }
}

export function computeIr(req: IrRequest): IrReply {
  const problems = sceneProblems(req.scene, { room: false })
  if (problems.length > 0) return { kind: 'ir', id: req.id, ok: false, problems }
  const t0 = performance.now()
  try {
    const { space, roomFallback } = listenSpace(req.scene, req.space)
    const r = sceneImpulse(req.scene, { fs: req.fs, space })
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
      meters: r.meters.map((m) => ({ id: m.id, label: m.label, kind: m.kind, limit: m.limit, ir: Float32Array.from(m.ir) })),
      amps: r.amps.map((a) => ({
        id: a.id,
        label: a.label,
        voltageIr: Float32Array.from(a.voltageIr),
        currentIr: Float32Array.from(a.currentIr),
      })),
      ms: performance.now() - t0,
      space,
      roomFallback,
      sceneName: req.scene.name,
      voltage: req.scene.drive.voltage,
    }
    return { kind: 'ir', id: req.id, ok: true, set }
  } catch (e) {
    return { kind: 'ir', id: req.id, ok: false, problems: [e instanceof Error ? e.message : String(e)] }
  }
}

export function computePsd(req: PsdRequest): PsdReply {
  return { kind: 'psd', id: req.id, psd: welchPsd(req.channels) }
}

export function computeListen(req: ListenRequest): ListenReply {
  return req.kind === 'ir' ? computeIr(req) : computePsd(req)
}

/** postMessage 로 복사 없이 넘길 버퍼 */
export function listenTransfer(r: ListenReply): ArrayBuffer[] {
  if (r.kind === 'psd') return [r.psd.buffer as ArrayBuffer]
  if (!r.ok) return []
  const s = r.set
  const arrays: (Float32Array | Float64Array)[] = [s.ir, s.power]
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
