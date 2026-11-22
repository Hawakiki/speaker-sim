/**
 * 왜곡 측정 훅 (창이 열려 있을 때만 이 훅이 산다 → 닫으면 워커도 끝남).
 * 장면·공간·IMD 주파수가 바뀌면 DISTORTION_DELAY_MS 기다렸다가 최신 것만 계산한다 (몇 초 걸리는 계산이라 끌기 중에는 안 함).
 * 계산 중에 또 바뀌면 하나만 대기열에 둔다 (useDirectivity 와 같은 방식).
 */
import { useEffect, useRef, useState } from 'react'
import type { SpeakerScene } from '../../scene/types'
import type { SpaceMode } from '../response/compute'
import { computeDistortion, type DistortionMessage, type DistortionRequest } from './compute'

export type OkDistortion = Extract<DistortionMessage, { kind: 'done'; ok: true }>

/** 변경 뒤 계산 시작까지 기다리는 시간 [ms] */
export const DISTORTION_DELAY_MS = 600

export interface DistortionState {
  readonly last: OkDistortion | null
  readonly problems: readonly string[] | null
  /** 계산 중이거나 지연 대기 중 (보이는 결과는 낡음) */
  readonly busy: boolean
  /** 진행률 0–1 (계산 중일 때) */
  readonly progress: number
  readonly worker: boolean
}

interface Input {
  readonly scene: SpeakerScene
  readonly space: SpaceMode
  readonly imd?: { readonly f1: number; readonly f2: number }
}

export function useDistortion(input: Input): DistortionState {
  const [state, setState] = useState<{
    last: OkDistortion | null
    problems: readonly string[] | null
    answered: Input | null
    worker: boolean
    progress: number
  }>({ last: null, problems: null, answered: null, worker: false, progress: 0 })
  const workerRef = useRef<Worker | null>(null)
  const inflight = useRef<{ req: DistortionRequest; input: Input } | null>(null)
  const pending = useRef<{ req: DistortionRequest; input: Input } | null>(null)
  const nextId = useRef(0)
  const sendRef = useRef<(x: { req: DistortionRequest; input: Input }) => void>(() => {})

  useEffect(() => {
    const onMessage = (m: DistortionMessage) => {
      const fl = inflight.current
      if (fl?.req.id !== m.id) return
      if (m.kind === 'progress') {
        setState((s) => ({ ...s, progress: m.fraction }))
        return
      }
      const worker = workerRef.current !== null
      const answered = fl.input
      setState((s) =>
        m.ok ? { last: m, problems: null, answered, worker, progress: 1 } : { ...s, problems: m.problems, answered, worker, progress: 1 },
      )
      inflight.current = null
      const p = pending.current
      pending.current = null
      if (p) send(p)
    }
    const send = (x: { req: DistortionRequest; input: Input }) => {
      inflight.current = x
      setState((s) => ({ ...s, progress: 0 }))
      const w = workerRef.current
      if (w) w.postMessage(x.req)
      else window.setTimeout(() => onMessage(computeDistortion(x.req)), 0)
    }
    sendRef.current = send
    try {
      const w = new Worker(new URL('./distortion.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<DistortionMessage>) => onMessage(e.data)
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

  const { scene, space, imd } = input
  const f1 = imd?.f1
  const f2 = imd?.f2
  useEffect(() => {
    const delay = nextId.current === 0 ? 0 : DISTORTION_DELAY_MS
    const t = window.setTimeout(() => {
      const inp: Input = { scene, space, ...(f1 !== undefined && f2 !== undefined ? { imd: { f1, f2 } } : {}) }
      const x = { req: { id: ++nextId.current, ...inp }, input: inp }
      if (inflight.current) pending.current = x
      else sendRef.current(x)
    }, delay)
    return () => window.clearTimeout(t)
  }, [scene, space, f1, f2])

  const a = state.answered
  const busy = !a || a.scene !== scene || a.space !== space || a.imd?.f1 !== f1 || a.imd?.f2 !== f2
  return { last: state.last, problems: state.problems, worker: state.worker, busy, progress: state.progress }
}
