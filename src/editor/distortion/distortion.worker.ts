/// 왜곡 측정 Web Worker: 요청 하나 → 진행률 여러 번 + 답 하나 (최신 요청만 보내기·지연은 useDistortion 이 한다)
import { computeDistortion, type DistortionMessage, type DistortionRequest } from './compute'

// tsconfig lib 은 DOM 이라 워커 전역 타입이 없음 → 쓰는 부분만 좁혀 선언
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<DistortionRequest>) => void) | null
  postMessage(message: DistortionMessage): void
}

ctx.onmessage = (e) => {
  const id = e.data.id
  let last = 0
  const reply = computeDistortion(e.data, (fraction) => {
    // 진행률은 5 % 마다만 (메시지 폭주 방지)
    if (fraction - last >= 0.05 || fraction >= 1) {
      last = fraction
      ctx.postMessage({ id, kind: 'progress', fraction })
    }
  })
  ctx.postMessage(reply)
}
