/**
 * 듣기 창의 오디오 문맥 보관소 (useSyncExternalStore 용).
 * 첫 구독 때 AudioContext + 그래프 + 재생기를 만들고, 마지막 구독이 끝나면 (StrictMode 재구독을 넘기려고 한 틱 뒤) 닫는다.
 * 사용자 동작 전에 만들면 문맥은 멈춘 상태 → 재생 때 resume.
 */
import { ListenGraph } from './graph'
import { ListenPlayer } from './player'

export interface ListenAudio {
  readonly ctx: AudioContext
  readonly graph: ListenGraph
  readonly player: ListenPlayer
}

export interface AudioState {
  readonly audio: ListenAudio | null
  readonly error: string | null
}

export interface AudioHolder {
  readonly get: () => AudioState
  readonly subscribe: (l: () => void) => () => void
}

/** workletUrl: 계기·움직임 워크릿, nonlinearUrl: 비선형 엔진 워크릿 */
export function createAudioHolder(workletUrl: string | null, nonlinearUrl: string | null = null): AudioHolder {
  let state: AudioState = { audio: null, error: null }
  const listeners = new Set<() => void>()
  let closeTimer = 0
  const open = () => {
    if (state.audio || state.error) return
    try {
      const ctx = new AudioContext({ latencyHint: 'playback' })
      const graph = new ListenGraph(ctx, workletUrl, nonlinearUrl)
      graph.output.connect(ctx.destination)
      const player = new ListenPlayer(ctx, graph.input)
      state = { audio: { ctx, graph, player }, error: null }
    } catch (e) {
      state = { audio: null, error: e instanceof Error ? e.message : String(e) }
    }
  }
  const close = () => {
    const a = state.audio
    if (!a) return
    a.player.dispose()
    a.graph.dispose()
    void a.ctx.close()
    state = { audio: null, error: null }
  }
  return {
    get: () => state,
    subscribe: (l) => {
      window.clearTimeout(closeTimer)
      listeners.add(l)
      open()
      return () => {
        listeners.delete(l)
        if (listeners.size === 0) closeTimer = window.setTimeout(close, 0)
      }
    },
  }
}
