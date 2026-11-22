/// 출시 계산 Web Worker: 요청 하나 → 답 하나 (취소는 useReleaseJob 이 워커를 끝내서 한다)
import { runReleaseJob, type ReleaseReply, type ReleaseRequest } from './releaseJob'

// tsconfig lib 은 DOM 이라 워커 전역 타입이 없음 → 쓰는 부분만 좁혀 선언
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ReleaseRequest>) => void) | null
  postMessage(message: ReleaseReply): void
}

ctx.onmessage = (e) => ctx.postMessage(runReleaseJob(e.data))
