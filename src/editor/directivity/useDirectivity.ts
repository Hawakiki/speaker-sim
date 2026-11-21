/**
 * 지향성 계산 훅 (창이 열려 있을 때만 이 훅이 산다 → 닫으면 워커도 끝남).
 * 장면이 바뀌면 DIRECTIVITY_DELAY_MS 기다렸다가 (끌기 중 연속 변경은 하나로) 최신 장면만 계산한다.
 * 계산 중에 또 바뀌면 하나만 대기열에 둔다 (useSceneResponse 와 같은 방식).
 */
import { useEffect, useRef, useState } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { computeDirectivity, type DirectivityReply, type DirectivityRequest } from './compute'

export type OkDirectivity = Extract<DirectivityReply, { ok: true }>

/** 장면 변경 뒤 계산 시작까지 기다리는 시간 [ms] */
export const DIRECTIVITY_DELAY_MS = 400

export interface DirectivityState {
  /** 마지막 유효 결과 */
  readonly last: OkDirectivity | null
  /** 가장 최근 장면의 문제 (없으면 null) */
  readonly problems: readonly string[] | null
  /** 계산 중이거나 지연 대기 중 (보이는 결과는 낡음) */
  readonly busy: boolean
  readonly worker: boolean
}

export function useDirectivity(scene: SpeakerScene): DirectivityState {
  // answered = 마지막 답이 계산한 장면 → 지금 장면과 다르면 busy (렌더 중에 유도)
  const [state, setState] = useState<Omit<DirectivityState, 'busy'> & { answered: SpeakerScene | null }>({
    last: null,
    problems: null,
    answered: null,
    worker: false,
  })
  const workerRef = useRef<Worker | null>(null)
  const inflight = useRef<DirectivityRequest | null>(null)
  const pending = useRef<DirectivityRequest | null>(null)
  const nextId = useRef(0)
  const sendRef = useRef<(req: DirectivityRequest) => void>(() => {})

  useEffect(() => {
    const onReply = (r: DirectivityReply) => {
      const fl = inflight.current
      if (fl?.id !== r.id) return
      inflight.current = null
      const p = pending.current
      pending.current = null
      const worker = workerRef.current !== null
      const answered = fl.scene
      setState((s) => (r.ok ? { last: r, problems: null, answered, worker } : { ...s, problems: r.problems, answered, worker }))
      if (p) send(p)
    }
    const send = (req: DirectivityRequest) => {
      inflight.current = req
      const w = workerRef.current
      if (w) w.postMessage(req)
      else window.setTimeout(() => onReply(computeDirectivity(req)), 0)
    }
    sendRef.current = send
    try {
      const w = new Worker(new URL('./directivity.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<DirectivityReply>) => onReply(e.data)
      w.onerror = () => {
        // 워커를 못 쓰면 메인 스레드로 (진행 중이던 요청 다시)
        w.terminate()
        workerRef.current = null
        const fl = inflight.current
        if (fl) send(fl)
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
    const delay = nextId.current === 0 ? 0 : DIRECTIVITY_DELAY_MS
    const t = window.setTimeout(() => {
      const req: DirectivityRequest = { id: ++nextId.current, scene }
      if (inflight.current) pending.current = req
      else sendRef.current(req)
    }, delay)
    return () => window.clearTimeout(t)
  }, [scene])

  return { last: state.last, problems: state.problems, worker: state.worker, busy: state.answered !== scene }
}
