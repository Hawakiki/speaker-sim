/**
 * 출시 계산 훅: 한 번에 하나, 작업 스레드에서 (안 되면 메인 스레드). 취소 = 워커를 끝내고 답을 버림.
 * 진행률을 주는 함수가 아니라서 지난 시간만 센다.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLatest } from '../useLatest'
import { runReleaseJob, type ReleaseReply, type ReleaseRequest } from './releaseJob'

type Job = ReleaseRequest extends infer R ? (R extends ReleaseRequest ? Omit<R, 'id'> : never) : never

export interface ReleaseJobState {
  /** 계산 중인 일 (null = 쉬는 중) */
  readonly running: Job['kind'] | null
  /** 지난 시간 [s] */
  readonly elapsed: number
  /** 작업 스레드로 도는가 */
  readonly worker: boolean
}

export function useReleaseJob(onReply: (r: ReleaseReply) => void) {
  const [state, setState] = useState<ReleaseJobState>({ running: null, elapsed: 0, worker: true })
  const workerRef = useRef<Worker | null>(null)
  const current = useRef<number | null>(null)
  const nextId = useRef(0)
  const started = useRef(0)
  const replyRef = useLatest(onReply)

  const finish = useCallback(
    (r: ReleaseReply) => {
      if (current.current !== r.id) return
      current.current = null
      setState((s) => ({ ...s, running: null }))
      replyRef.current(r)
    },
    [replyRef],
  )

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
          w.onmessage = (e: MessageEvent<ReleaseReply>) => finish(e.data)
          w.onerror = () => {
            // 워커가 죽으면 메인 스레드로 다시
            kill()
            const id = current.current
            if (id === req.id) window.setTimeout(() => finish(runReleaseJob(req)), 0)
          }
          workerRef.current = w
        } catch {
          w = null
        }
      }
      setState({ running: job.kind, elapsed: 0, worker: w !== null })
      if (w) w.postMessage(req)
      else window.setTimeout(() => finish(runReleaseJob(req)), 0)
    },
    [finish],
  )

  const cancel = useCallback(() => {
    if (current.current === null) return
    current.current = null
    kill()
    setState((s) => ({ ...s, running: null }))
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
