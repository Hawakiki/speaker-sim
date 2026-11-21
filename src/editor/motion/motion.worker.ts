/// 움직임 필터 계산 Web Worker: 요청 하나 → 답 하나 (최신 요청만 보내기는 useMotionFilters 가 한다)
import { computeMotion, type MotionReply, type MotionRequest } from './compute'

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<MotionRequest>) => void) | null
  postMessage(message: MotionReply, transfer: Transferable[]): void
}

ctx.onmessage = (e) => {
  const reply = computeMotion(e.data)
  ctx.postMessage(reply, reply.ok ? reply.irs.map((a) => a.buffer as ArrayBuffer) : [])
}
