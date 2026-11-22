/**
 * 장면이 바뀔 때마다 응답을 계산한다 (Web Worker, 없으면 메인 스레드 setTimeout).
 * 최신 요청만: 계산 중에 새 장면이 오면 하나만 대기열에 두고 (이전 대기 요청은 버림) 끝나면 바로 보낸다.
 * → 끌기 중에는 "계산 시간마다 한 번" 으로 저절로 스로틀되고, 메인 스레드는 그리기에만 쓴다.
 */
import { useEffect, useRef, useState } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { computeResponse, type ResponseReply, type FreqBand, type ResponseRequest, type SpaceMode } from './compute'

export type OkReply = Extract<ResponseReply, { ok: true }>

export interface ResponseState {
  /** 마지막 유효 결과 */
  readonly last: OkReply | null
  /** 가장 최근 장면의 문제 (없으면 null) */
  readonly problems: readonly string[] | null
  /** 요청 → 결과 도착까지 걸린 시간 [ms] (대기열 시간 포함) */
  readonly latencyMs: number | null
  /** Web Worker 를 쓰는지 */
  readonly worker: boolean
}

export function useSceneResponse(scene: SpeakerScene, space: SpaceMode, band: FreqBand = 'audible'): ResponseState {
  const [state, setState] = useState<ResponseState>({ last: null, problems: null, latencyMs: null, worker: false })
  const workerRef = useRef<Worker | null>(null)
  const inflight = useRef<{ req: ResponseRequest; t0: number } | null>(null)
  const pending = useRef<ResponseRequest | null>(null)
  const nextId = useRef(0)
  const sendRef = useRef<(req: ResponseRequest) => void>(() => {})

  useEffect(() => {
    const onReply = (r: ResponseReply) => {
      const fl = inflight.current
      if (!fl || fl.req.id !== r.id) return
      inflight.current = null
      const latencyMs = performance.now() - fl.t0
      setState((s) =>
        r.ok
          ? { last: r, problems: null, latencyMs, worker: workerRef.current !== null }
          : { ...s, problems: r.problems, latencyMs, worker: workerRef.current !== null },
      )
      const p = pending.current
      pending.current = null
      if (p) send(p)
    }
    const send = (req: ResponseRequest) => {
      inflight.current = { req, t0: performance.now() }
      const w = workerRef.current
      if (w) w.postMessage(req)
      else window.setTimeout(() => onReply(computeResponse(req)), 0)
    }
    sendRef.current = send
    try {
      const w = new Worker(new URL('./response.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<ResponseReply>) => onReply(e.data)
      w.onerror = () => {
        // 워커를 못 쓰면 메인 스레드로 (진행 중이던 요청 다시)
        w.terminate()
        workerRef.current = null
        const fl = inflight.current
        if (fl) send(fl.req)
      }
      workerRef.current = w
    } catch {
      workerRef.current = null
    }
    return () => {
      workerRef.current?.terminate()
      workerRef.current = null
      inflight.current = null
      pending.current = null
    }
  }, [])

  useEffect(() => {
    const req: ResponseRequest = { id: ++nextId.current, scene, space, band }
    if (inflight.current) pending.current = req
    else sendRef.current(req)
  }, [scene, space, band])

  return state
}
