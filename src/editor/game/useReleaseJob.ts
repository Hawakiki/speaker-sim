/**
 * 출시 계산 훅: 한 번에 하나, 작업 스레드에서 (안 되면 메인 스레드). 취소 = 워커를 끝내고 답을 버림.
 * 지난 시간을 세고, 출시 판정 (judge) 은 단계 진행률도 받는다 (judgeRelease onProgress).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLatest } from '../useLatest'
import { runReleaseJob, type ReleaseProgress, type ReleaseReply, type ReleaseRequest } from './releaseJob'

type Job = ReleaseRequest extends infer R ? (R extends ReleaseRequest ? Omit<R, 'id'> : never) : never

export interface ReleaseJobState {
  /** 계산 중인 일 (null = 쉬는 중) */
  readonly running: Job['kind'] | null
  /** 지난 시간 [s] */
  readonly elapsed: number
  /** 작업 스레드로 도는가 */
  readonly worker: boolean
  /** 지금 단계 (출시 판정만, 없으면 null) */
  readonly progress: { readonly done: number; readonly total: number; readonly stage: string } | null
}

export function useReleaseJob(onReply: (r: ReleaseReply) => void) {
  const [state, setState] = useState<ReleaseJobState>({ running: null, elapsed: 0, worker: true, progress: null })
  const workerRef = useRef<Worker | null>(null)
  const current = useRef<number | null>(null)
  const nextId = useRef(0)
  const started = useRef(0)
  const replyRef = useLatest(onReply)

  const finish = useCallback(
    (r: ReleaseReply) => {
      if (current.current !== r.id) return
      current.current = null
      setState((s) => ({ ...s, running: null, progress: null }))
      replyRef.current(r)
    },
    [replyRef],
  )

  const onProgress = useCallback((p: ReleaseProgress) => {
    if (current.current !== p.id) return
    setState((s) => ({ ...s, progress: { done: p.done, total: p.total, stage: p.stage } }))
  }, [])

  const kill = () => {
    workerRef.current?.terminate()
    workerRef.current = null
  }

  const run = useCallback(
    (job: Job) => {
      const req = { ...job, id: ++nextId.current } as ReleaseRequest
      current.current = req.id
      started.current = performance.now()
      let w = workerRef.current
      if (!w) {
        try {
          w = new Worker(new URL('./release.worker.ts', import.meta.url), { type: 'module' })
          w.onmessage = (e: MessageEvent<ReleaseReply | ReleaseProgress>) => {
            const r = e.data
            if (r.kind === 'progress') onProgress(r)
            else finish(r)
          }
          w.onerror = () => {
            // 워커가 죽으면 메인 스레드로 다시
            kill()
            const id = current.current
            if (id === req.id) window.setTimeout(() => finish(runReleaseJob(req, onProgress)), 0)
          }
          workerRef.current = w
        } catch {
          w = null
        }
      }
      setState({ running: job.kind, elapsed: 0, worker: w !== null, progress: null })
      if (w) w.postMessage(req)
      else window.setTimeout(() => finish(runReleaseJob(req, onProgress)), 0)
    },
    [finish, onProgress],
  )

  const cancel = useCallback(() => {
    if (current.current === null) return
    current.current = null
    kill()
    setState((s) => ({ ...s, running: null, progress: null }))
  }, [])

  // 지난 시간 세기
  const running = state.running
  useEffect(() => {
    if (!running) return
    const t = window.setInterval(() => setState((s) => ({ ...s, elapsed: (performance.now() - started.current) / 1000 })), 250)
    return () => window.clearInterval(t)
  }, [running])

  // 창을 닫으면 워커도 끝
  useEffect(
    () => () => {
      current.current = null
      kill()
    },
    [],
  )

  return { state, run, cancel }
}
