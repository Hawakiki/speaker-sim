/**
 * 듣기 IR 계산 훅 (듣기 창이 열려 있을 때만 산다 → 닫으면 워커도 끝남).
 * 장면이 바뀌면 LISTEN_DELAY_MS 기다렸다가 최신 장면만 계산한다. 계산 중에 또 바뀌면 하나만 대기열에 (useDirectivity 와 같음).
 * psd(): 음원 대표 구간의 파워 스펙트럼 — 같은 워커 파일을 한 번 쓰고 끝내는 작업 스레드로.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SpeakerScene } from '../../scene/types'
import type { SpaceMode } from '../response/compute'
import {
  computeListen,
  type IrReply,
  type IrRequest,
  type IrSet,
  type ListenReply,
  type ListenStage,
  type PsdRequest,
} from './compute'

/** 장면 변경 뒤 계산 시작까지 [ms] */
export const LISTEN_DELAY_MS = 300

export interface ListenIrState {
  readonly last: IrSet | null
  readonly problems: readonly string[] | null
  /** 계산 중이거나 대기 중 */
  readonly busy: boolean
  readonly worker: boolean
  /** 지금 계산 중인 요청의 진행 (작업 스레드만 — 메인 스레드 대체 경로는 한 번에 끝나서 없음) */
  readonly progress: { readonly stage: ListenStage; readonly fraction: number } | null
}

const makeWorker = () => new Worker(new URL('./listen.worker.ts', import.meta.url), { type: 'module' })

/** fs 가 null 이면 (오디오 문맥 전) 계산하지 않는다 */
export function useListenIr(scene: SpeakerScene, space: SpaceMode, fs: number | null): ListenIrState {
  const [state, setState] = useState<{ last: IrSet | null; problems: readonly string[] | null; key: unknown; worker: boolean }>({
    last: null,
    problems: null,
    key: null,
    worker: false,
  })
  const workerRef = useRef<Worker | null>(null)
  const inflight = useRef<{ req: IrRequest; key: unknown } | null>(null)
  const pending = useRef<{ req: IrRequest; key: unknown } | null>(null)
  const nextId = useRef(0)
  const sendRef = useRef<(r: { req: IrRequest; key: unknown }) => void>(() => {})
  const [progress, setProgress] = useState<ListenIrState['progress']>(null)

  useEffect(() => {
    const onReply = (r: ListenReply) => {
      if (r.kind === 'progress') {
        if (inflight.current?.req.id === r.id) setProgress({ stage: r.stage, fraction: r.fraction })
        return
      }
      if (r.kind !== 'ir') return
      const fl = inflight.current
      if (fl?.req.id !== r.id) return
      inflight.current = null
      setProgress(null)
      const p = pending.current
      pending.current = null
      const worker = workerRef.current !== null
      const rr: IrReply = r
      setState((s) =>
        rr.ok ? { last: rr.set, problems: null, key: fl.key, worker } : { ...s, problems: rr.problems, key: fl.key, worker },
      )
      if (p) send(p)
    }
    const send = (x: { req: IrRequest; key: unknown }) => {
      inflight.current = x
      const w = workerRef.current
      if (w) w.postMessage(x.req)
      else window.setTimeout(() => onReply(computeListen(x.req)), 0)
    }
    sendRef.current = send
    try {
      const w = makeWorker()
      w.onmessage = (e: MessageEvent<ListenReply>) => onReply(e.data)
      w.onerror = () => {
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

  // 장면·공간·fs 가 바뀌면 다시 계산. busy = 마지막 답의 (장면, 공간, fs) 가 지금과 다름 (렌더 중에 유도)
  useEffect(() => {
    if (fs === null) return
    const delay = nextId.current === 0 ? 0 : LISTEN_DELAY_MS
    const t = window.setTimeout(() => {
      const x = { req: { kind: 'ir' as const, id: ++nextId.current, scene, space, fs }, key: [scene, space, fs] as const }
      if (inflight.current) pending.current = x
      else sendRef.current(x)
    }, delay)
    return () => window.clearTimeout(t)
  }, [scene, space, fs])

  const k = state.key as readonly [SpeakerScene, SpaceMode, number] | null
  const answered = k !== null && k[0] === scene && k[1] === space && k[2] === fs
  const busy = fs !== null && !answered
  return { last: state.last, problems: state.problems, worker: state.worker, busy, progress: busy ? progress : null }
}

/** 음원 대표 구간 → 파워 스펙트럼 (한 번 쓰는 작업 스레드, 안 되면 메인 스레드) */
export function usePsd(): (channels: Float32Array[]) => Promise<Float64Array> {
  return useCallback((channels: Float32Array[]) => {
    const req: PsdRequest = { kind: 'psd', id: 1, channels }
    return new Promise<Float64Array>((resolve) => {
      const fallback = () => {
        const r = computeListen(req)
        resolve(r.kind === 'psd' ? r.psd : new Float64Array(0))
      }
      let w: Worker
      try {
        w = makeWorker()
      } catch {
        fallback()
        return
      }
      w.onmessage = (e: MessageEvent<ListenReply>) => {
        w.terminate()
        const r = e.data
        resolve(r.kind === 'psd' ? r.psd : new Float64Array(0))
      }
      w.onerror = () => {
        w.terminate()
        fallback()
      }
      w.postMessage(req, channels.map((c) => c.buffer as ArrayBuffer))
    })
  }, [])
}
