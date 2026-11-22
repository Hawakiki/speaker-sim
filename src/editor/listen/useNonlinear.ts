/**
 * 비선형 듣기 계산 훅: 지금 설계 IR 묶음 (IrSet) 하나마다 한 번 (같은 fs·앞 지연 → 선형 경로와 시간 정렬).
 *   IrSet → 장면: 그 IR 이 처음 보일 때의 장면을 기억한다 (useMotionFilters 와 같은 방식).
 *   켬일 때만 계산. 계산 중에 새 IrSet 이 오면 하나만 대기열에. 결과는 IrSet 별로 담아 둔다 (WeakMap).
 *   작업 스레드가 안 되면 메인 스레드.
 */
import { useEffect, useRef, useState } from 'react'
import type { SpeakerScene } from '../../scene/types'
import type { SpaceMode } from '../response/compute'
import type { IrSet } from './compute'
import { computeNonlinear, type NonlinearProgress, type NonlinearReply, type NonlinearRequest, type NonlinearSet } from './nlCompute'

const makeWorker = () => new Worker(new URL('./nonlinear.worker.ts', import.meta.url), { type: 'module' })

const scenes = new WeakMap<IrSet, SpeakerScene>()
const results = new WeakMap<IrSet, NonlinearSet>()

export interface NonlinearState {
  /** 지금 IrSet 의 결과 (계산 중이면 null) */
  readonly set: NonlinearSet | null
  /** 마지막으로 끝난 결과 (설계를 고치는 동안 옛 엔진을 계속 들려줄 때) */
  readonly last: NonlinearSet | null
  readonly busy: boolean
  readonly error: string | null
  readonly progress: number | null
  readonly worker: boolean
}

export function useNonlinear(scene: SpeakerScene, space: SpaceMode, current: IrSet | null, enabled: boolean): NonlinearState {
  const [done, setDone] = useState<{ cur: IrSet; error: string | null } | null>(null)
  const [last, setLast] = useState<NonlinearSet | null>(null)
  const [progress, setProgress] = useState<{ cur: IrSet; fraction: number } | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const [worker, setWorker] = useState(false)
  const inflight = useRef<{ req: NonlinearRequest; cur: IrSet } | null>(null)
  const pending = useRef<{ req: NonlinearRequest; cur: IrSet } | null>(null)
  const nextId = useRef(0)
  const sendRef = useRef<(x: { req: NonlinearRequest; cur: IrSet }) => void>(() => {})

  useEffect(() => {
    if (current && !scenes.has(current)) scenes.set(current, scene)
  }, [current, scene])

  useEffect(() => {
    const finish = (r: NonlinearReply | NonlinearProgress) => {
      const fl = inflight.current
      if (!fl || fl.req.id !== r.id) return
      if (r.kind === 'nlProgress') {
        setProgress({ cur: fl.cur, fraction: r.fraction })
        return
      }
      inflight.current = null
      if (r.ok) {
        results.set(fl.cur, r.set)
        setLast(r.set)
      }
      setDone({ cur: fl.cur, error: r.ok ? null : r.error })
      setProgress(null)
      const p = pending.current
      pending.current = null
      if (p) send(p)
    }
    const send = (x: { req: NonlinearRequest; cur: IrSet }) => {
      inflight.current = x
      const w = workerRef.current
      if (w) w.postMessage(x.req)
      else window.setTimeout(() => finish(computeNonlinear(x.req)), 0)
    }
    sendRef.current = send
    try {
      const w = makeWorker()
      w.onmessage = (e: MessageEvent<NonlinearReply | NonlinearProgress>) => finish(e.data)
      w.onerror = () => {
        w.terminate()
        workerRef.current = null
        setWorker(false)
        const fl = inflight.current
        if (fl) send(fl)
      }
      workerRef.current = w
      setWorker(true)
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
    if (!enabled || !current || results.has(current)) return
    const sc = scenes.get(current) ?? scene
    const req: NonlinearRequest = {
      kind: 'nonlinear',
      id: ++nextId.current,
      scene: sc,
      space,
      fs: current.fs,
      preDelay: current.preDelay,
      n: current.n,
    }
    const x = { req, cur: current }
    if (inflight.current) pending.current = x
    else sendRef.current(x)
    // scene 은 장면을 찾는 데만 (바뀌어도 같은 IrSet 을 다시 계산하지 않음 — 새 IrSet 이 곧 옴)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, current, space])

  const set = current ? (results.get(current) ?? null) : null
  const error = done && done.cur === current ? done.error : null
  const busy = enabled && current !== null && set === null && error === null
  return { set, last: set ?? last, busy, error, progress: busy && progress?.cur === current ? progress.fraction : null, worker }
}
