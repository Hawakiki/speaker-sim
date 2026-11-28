/**
 * 출시 계산 요청·답 (작업 스레드와 메인 스레드 대체 실행이 같이 씀).
 * measureProduct·judgeRelease 는 스피노라마·클리펠 측정을 돌려 수 초 걸린다.
 */
import { autoSheet, judgeRelease, measureProduct, type MeasuredSheet, type PastRelease, type ProductDraft, type ReleaseReport, type SpecSheet } from '../../game'
import type { SpeakerScene } from '../../scene/types'

export type ReleaseRequest =
  | { readonly id: number; readonly kind: 'measure'; readonly scene: SpeakerScene }
  | {
      readonly id: number
      readonly kind: 'judge'
      readonly scene: SpeakerScene
      readonly draft: ProductDraft
      /** 회사의 지난 출시 요약 (리뷰가 비교 — pastReleases) */
      readonly history?: readonly PastRelease[]
    }

/** 출시 판정 진행률 (judgeRelease 의 onProgress — 단계마다 한 번, 마지막 답보다 먼저 온다) */
export interface ReleaseProgress {
  readonly id: number
  readonly kind: 'progress'
  readonly done: number
  readonly total: number
  readonly stage: string
}

export type ReleaseReply =
  | { readonly id: number; readonly kind: 'measure'; readonly measured: MeasuredSheet; readonly sheet: SpecSheet; readonly ms: number }
  | { readonly id: number; readonly kind: 'judge'; readonly report: ReleaseReport; readonly ms: number }
  | { readonly id: number; readonly kind: 'error'; readonly message: string }

export function runReleaseJob(req: ReleaseRequest, onProgress?: (p: ReleaseProgress) => void): ReleaseReply {
  const t0 = performance.now()
  try {
    if (req.kind === 'measure') {
      const measured = measureProduct(req.scene)
      return { id: req.id, kind: 'measure', measured, sheet: autoSheet(req.scene, measured), ms: performance.now() - t0 }
    }
    const report = judgeRelease(req.scene, req.draft, {
      history: req.history,
      onProgress: (done, total, stage) => onProgress?.({ id: req.id, kind: 'progress', done, total, stage }),
    })
    return { id: req.id, kind: 'judge', report, ms: performance.now() - t0 }
  } catch (e) {
    return { id: req.id, kind: 'error', message: e instanceof Error ? e.message : String(e) }
  }
}
