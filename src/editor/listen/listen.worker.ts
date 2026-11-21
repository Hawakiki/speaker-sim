/// 듣기 계산 Web Worker: 요청 하나 → (진행률 몇 번) → 답 하나 (최신 요청만 보내기는 useListenIr 가 한다)
import { computeListen, listenTransfer, type ListenReply, type ListenRequest } from './compute'

// tsconfig lib 은 DOM 이라 워커 전역 타입이 없음 → 쓰는 부분만 좁혀 선언
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ListenRequest>) => void) | null
  postMessage(message: ListenReply, transfer: Transferable[]): void
}

ctx.onmessage = (e) => {
  const reply = computeListen(e.data, (p) => ctx.postMessage(p, []))
  ctx.postMessage(reply, listenTransfer(reply))
}
