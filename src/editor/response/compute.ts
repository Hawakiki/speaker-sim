/**
 * 에디터 응답 계산 (Web Worker 와 메인 스레드 대체 경로가 같이 쓰는 순수 함수).
 * 장면에 참조·형상 문제가 있으면 계산하지 않고 문제 목록을 돌려준다 (마지막 유효 결과는 UI 가 흐리게 보여 줌).
 * 방 모드: 회로를 한 번 풀고 (solveScene) 실내 응답 (src/room) 을 SceneResponse 모양으로 넣는다.
 *   SPL = 실내 (확산음 포함), 방사체별 기여 = 간섭 성분 (모드 + 직접음 + 거울상) → 크로스오버 그래프가 그대로 동작.
 *   무향 (자유 공간 + 회절) 곡선·모드·RT60·첫 반사는 reply.room 에.
 */
import { simulateScene, solveScene, type SceneResponse } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { roomResponse, type RoomResponse } from '../../room/response'
import { STANDARD_AIR } from '../../sim/air'
import { logFrequencies } from '../../sim/sweep'
import { sceneProblems } from '../problems'

/** 공간 모드: 반공간(무한 배플) / 자유 공간 + 장착면 배플 회절 / 방 (실내 응답, 장면에 방이 있을 때만) */
export type SpaceMode = 'halfSpace' | 'freeSpaceDiffraction' | 'room'

export const SPACE_LABEL: Readonly<Record<SpaceMode, string>> = {
  halfSpace: '반공간 (무한 배플)',
  freeSpaceDiffraction: '자유 공간 + 배플 회절',
  room: '방 (실내 응답)',
}

/** 장면에서 실제로 쓸 공간 모드: 방이 없는데 '방' 이면 자유 공간 + 회절 (방 모드의 무향 비교와 같은 가정) */
export function effectiveSpace(scene: SpeakerScene, space: SpaceMode): SpaceMode {
  return space === 'room' && !scene.room ? 'freeSpaceDiffraction' : space
}

/** 응답 주파수 격자: 10 Hz–20 kHz (가청대역) 또는 –48 kHz (초음파까지), 1/24 옥타브 (265점 / 295점) */
export const RESPONSE_F_MIN = 10
export const RESPONSE_F_MAX = 20000
/** 초음파 범위 끝 [Hz] (다이아몬드 돔 브레이크업 ≈ 65 kHz 는 밖이지만 봉우리 앞 오르막이 보임, 96 kHz 녹음 나이퀴스트 48 kHz) */
export const RESPONSE_F_MAX_ULTRA = 48000
export const RESPONSE_PPO = 24

/** 그래프 주파수 범위 */
export type FreqBand = 'audible' | 'ultrasonic'

export const BAND_LABEL: Readonly<Record<FreqBand, string>> = {
  audible: '가청대역 (20 kHz)',
  ultrasonic: '초음파까지 (48 kHz)',
}

export function responseFreqs(band: FreqBand = 'audible'): Float64Array {
  return logFrequencies(RESPONSE_F_MIN, band === 'ultrasonic' ? RESPONSE_F_MAX_ULTRA : RESPONSE_F_MAX, RESPONSE_PPO)
}

export interface ResponseRequest {
  readonly id: number
  readonly scene: SpeakerScene
  readonly space: SpaceMode
  /** 없으면 가청대역 */
  readonly band?: FreqBand
}

export type ResponseReply =
  | {
      readonly id: number
      readonly ok: true
      readonly response: SceneResponse
      readonly ms: number
      /** 실제로 계산한 공간 (방이 없으면 '방' 대신 자유 공간 + 회절) */
      readonly space: SpaceMode
      readonly band: FreqBand
      /** 방 모드일 때만: 무향 비교·모드·RT60·첫 반사 */
      readonly room?: RoomResponse
    }
  | { readonly id: number; readonly ok: false; readonly problems: readonly string[] }

/** 문제 검사 → simulateScene (방 모드면 solveScene + roomResponse). 계산 시간 ms 포함 */
export function computeResponse(req: ResponseRequest): ResponseReply {
  const space = effectiveSpace(req.scene, req.space)
  // 방 배치 문제 (상자·청취점이 방 밖) 는 방 모드에서만 계산을 막는다
  const problems = sceneProblems(req.scene, { room: space === 'room' })
  if (problems.length > 0) return { id: req.id, ok: false, problems }
  const t0 = performance.now()
  const band = req.band ?? 'audible'
  try {
    const freqs = responseFreqs(req.band)
    if (space === 'room' && req.scene.room) {
      const sol = solveScene(req.scene, freqs, STANDARD_AIR)
      const room = roomResponse(sol, req.scene.room, req.scene.listening.position)
      const response: SceneResponse = {
        freqs,
        splDb: room.splDb,
        splPhase: room.splPhase,
        referenceDistance: room.referenceDistance,
        radiators: room.radiators,
        impedanceMag: sol.impedanceMag,
        impedancePhase: sol.impedancePhase,
        drivers: sol.drivers,
        channels: sol.channels,
        ports: sol.ports,
        prs: sol.prs,
      }
      return { id: req.id, ok: true, response, ms: performance.now() - t0, space, band, room }
    }
    const opts = space === 'halfSpace' ? { space: 'halfSpace' as const } : { space: 'freeSpace' as const, diffraction: true }
    const response = simulateScene(req.scene, freqs, STANDARD_AIR, opts)
    return { id: req.id, ok: true, response, ms: performance.now() - t0, space, band }
  } catch (e) {
    return { id: req.id, ok: false, problems: [e instanceof Error ? e.message : String(e)] }
  }
}

/** postMessage 로 복사 없이 넘길 버퍼 (결과 배열은 매번 새로 만들므로 넘겨도 안전) */
export function replyTransfer(r: ResponseReply): ArrayBuffer[] {
  if (!r.ok) return []
  const s = r.response
  const arrays: Float64Array[] = [s.freqs, s.splDb, s.splPhase, s.impedanceMag, s.impedancePhase]
  for (const x of s.radiators) arrays.push(x.re, x.im, x.splDb)
  for (const d of Object.values(s.drivers)) arrays.push(d.terminalVoltage, d.terminalPhase, d.excursionPeak)
  for (const p of Object.values(s.ports)) arrays.push(p.velocityPeak)
  for (const p of Object.values(s.prs)) arrays.push(p.excursionPeak)
  for (const c of Object.values(s.channels)) arrays.push(c.impedanceMag, c.impedancePhase, c.outputVoltage, c.outputPhase)
  if (r.room) arrays.push(r.room.anechoicSplDb, r.room.diffuseSplDb, r.room.powerW)
  return [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))]
}
