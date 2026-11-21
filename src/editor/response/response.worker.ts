/// 응답 계산 Web Worker: 요청 하나 → 답 하나 (최신 요청만 보내는 일은 useSceneResponse 가 한다)
import { computeResponse, replyTransfer, type ResponseRequest, type ResponseReply } from './compute'

// tsconfig lib 은 DOM 이라 워커 전역 타입이 없음 → 쓰는 부분만 좁혀 선언
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ResponseRequest>) => void) | null
  postMessage(message: ResponseReply, transfer: Transferable[]): void
}

ctx.onmessage = (e) => {
  const reply = computeResponse(e.data)
  ctx.postMessage(reply, replyTransfer(reply))
}
