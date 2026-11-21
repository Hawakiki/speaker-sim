/// 지향성 계산 Web Worker: 요청 하나 → 답 하나 (지연·최신 요청만 보내기·coarse → fine 단계는 useDirectivity 가 한다)
import { createDirectivityComputer, directivityTransfer, type DirectivityReply, type DirectivityRequest } from './compute'

const computeDirectivity = createDirectivityComputer()

// tsconfig lib 은 DOM 이라 워커 전역 타입이 없음 → 쓰는 부분만 좁혀 선언
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<DirectivityRequest>) => void) | null
  postMessage(message: DirectivityReply, transfer: Transferable[]): void
}

ctx.onmessage = (e) => {
  const reply = computeDirectivity(e.data)
  ctx.postMessage(reply, directivityTransfer(reply))
}
