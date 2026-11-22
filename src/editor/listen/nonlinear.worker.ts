/// 비선형 듣기 계산 Web Worker: 요청 하나 → (진행률 몇 번) → 답 하나 (최신 요청만 보내기는 useNonlinear 가 한다)
import { computeNonlinear, nonlinearTransfer, type NonlinearProgress, type NonlinearReply, type NonlinearRequest } from './nlCompute'

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<NonlinearRequest>) => void) | null
  postMessage(message: NonlinearReply | NonlinearProgress, transfer: Transferable[]): void
}

ctx.onmessage = (e) => {
  const id = e.data.id
  const reply = computeNonlinear(e.data, (fraction) => ctx.postMessage({ kind: 'nlProgress', id, fraction }, []))
  ctx.postMessage(reply, nonlinearTransfer(reply))
}
