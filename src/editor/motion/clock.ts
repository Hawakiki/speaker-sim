/**
 * 지금 스피커에서 나와 들리는 소리의 문맥 시각 [s] (출력 지연 반영).
 *   getOutputTimestamp: 장치가 지금 내는 샘플의 문맥 시각 + 그것을 잰 performance 시각 → 지금까지 지난 시간을 더한다.
 *   없으면 currentTime − (outputLatency + baseLatency).
 */
export function heardTime(ctx: AudioContext): number {
  const ts = ctx.getOutputTimestamp?.()
  if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0)
    return ts.contextTime + (performance.now() - ts.performanceTime) / 1000
  return ctx.currentTime - (ctx.outputLatency || 0) - ctx.baseLatency
}
