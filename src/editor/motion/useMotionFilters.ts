/**
 * 움직임 필터 계산 훅: 듣기 IR 묶음 (IrSet) 하나마다 한 번 (같은 fs·N·앞 지연으로 소리와 시간 정렬).
 *   IrSet → 장면: 지금 설계 IR 이 처음 보일 때의 장면을 기억한다 (스냅샷은 그때의 IrSet 그대로라 같은 장면을 찾음).
 *     IR 계산 중에 장면이 또 바뀌었으면 잠깐 새 장면으로 계산될 수 있다 (다음 IR 이 오면 바로 맞춰짐).
 *   결과는 IrSet 별로 담아 두어 경로를 바꿔도 다시 계산하지 않는다 (WeakMap — IrSet 이 버려지면 같이). 작업 스레드가 안 되면 메인 스레드.
 */
import { useEffect, useRef, useState } from 'react'
import type { SpeakerScene } from '../../scene/types'
import type { IrSet } from '../listen/compute'
import { computeMotion, type MotionReply, type MotionRequest } from './compute'

export type MotionResult = Extract<MotionReply, { ok: true }>

const makeWorker = () => new Worker(new URL('./motion.worker.ts', import.meta.url), { type: 'module' })

/** IrSet → 그 장면 · 계산 결과 (모듈 범위: 렌더 중에 읽어도 되는 순수 캐시) */
const scenes = new WeakMap<IrSet, SpeakerScene>()
const results = new WeakMap<IrSet, MotionResult>()

export interface MotionFiltersState {
  readonly result: MotionResult | null
  readonly busy: boolean
  readonly error: string | null
}

/**
 * @param current 지금 설계 IR (장면 기억용) — scene 은 이것과 같이 바뀐다
 * @param want 필요한 IR 묶음 (선택한 경로, null = 없음)
 */
export function useMotionFilters(scene: SpeakerScene, current: IrSet | null, want: IrSet | null, enabled: boolean): MotionFiltersState {
  const [done, setDone] = useState<{ set: IrSet; error: string | null } | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const nextId = useRef(0)

  useEffect(() => {
    if (current && !scenes.has(current)) scenes.set(current, scene)
  }, [current, scene])

  useEffect(
    () => () => {
      workerRef.current?.terminate()
      workerRef.current = null
    },
    [],
  )

  useEffect(() => {
    if (!enabled || !want || results.has(want)) return
    // 지금 설계면 이 렌더의 장면 (위 효과보다 먼저 돌 수 있음)
    const sc = scenes.get(want) ?? (want === current ? scene : undefined)
    if (!sc) return
    const req: MotionRequest = { id: ++nextId.current, scene: sc, fs: want.fs, n: want.n, preDelay: want.preDelay }
    const finish = (r: MotionReply) => {
      if (r.id !== nextId.current) return
      if (r.ok) results.set(want, r)
      setDone({ set: want, error: r.ok ? null : r.error })
    }
    let w = workerRef.current
    if (!w) {
      try {
        w = makeWorker()
        workerRef.current = w
      } catch {
        w = null
      }
    }
    if (w) {
      w.onmessage = (e: MessageEvent<MotionReply>) => finish(e.data)
      w.onerror = () => {
        w?.terminate()
        workerRef.current = null
        finish(computeMotion(req))
      }
      w.postMessage(req)
    } else window.setTimeout(() => finish(computeMotion(req)), 0)
    // scene·current 는 장면을 찾는 데만 씀 (바뀌어도 같은 want 를 다시 계산하지 않음)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, want])

  const result = want ? (results.get(want) ?? null) : null
  const error = done && done.set === want ? done.error : null
  return { result, busy: enabled && want !== null && result === null && error === null, error }
}
