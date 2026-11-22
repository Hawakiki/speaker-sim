/// 비선형 듣기 미리 계산 Web Worker: 음원을 재생 위치부터 앞서 렌더 (nlAhead.AheadRenderer) → 덩어리를 워크릿 포트로 바로.
///   메인 → 여기: AheadCommand (init 에 워크릿과 이어진 MessagePort). 워크릿 → 여기 (포트): 재생한 위치 → 흐름 조절.
///   여기 → 메인: AheadStatus (앞선 양·계산 부하). 한 번에 ≈ 12 ms 만 계산하고 양보 (명령을 바로 받게).
import { AHEAD_CHANGE_MARGIN_S, AheadRenderer, type AheadCommand, type AheadPlayedMsg, type AheadStatus } from './nlAhead'

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<AheadCommand>) => void) | null
  postMessage(message: AheadStatus): void
}

const clock = () => performance.now()
const SLICE_MS = 12
const STATUS_MS = 100

let ar: AheadRenderer | null = null
let port: MessagePort | null = null
let timer = 0
let lastStatus = 0
/** 최근 계산 부하 (지수 평균) */
let load = 0

function status(force = false): void {
  if (!ar) return
  const now = clock()
  if (!force && now - lastStatus < STATUS_MS) return
  lastStatus = now
  ctx.postMessage({ kind: 'ahead', gen: ar.gen, lead: ar.lead, load })
}

function pump(): void {
  timer = 0
  if (!ar || !port) return
  const t0 = clock()
  while (ar.needed && clock() - t0 < SLICE_MS) {
    const c = ar.render()
    const r = c.ms / ((1000 * c.n) / ar.fs)
    load = load > 0 ? 0.9 * load + 0.1 * r : r
    port.postMessage(c, [c.data.buffer, c.motion.buffer])
  }
  status()
  if (ar.needed) schedule()
}

function schedule(): void {
  if (!timer) timer = setTimeout(pump, 0) as unknown as number
}

ctx.onmessage = (e) => {
  const m = e.data
  switch (m.kind) {
    case 'init':
      ar = new AheadRenderer(m.config)
      port = m.port
      port.onmessage = (ev: MessageEvent<AheadPlayedMsg>) => {
        if (!ar || ev.data.gen !== ar.gen) return
        ar.setPlayed(ev.data.played)
        schedule()
      }
      break
    case 'source':
      ar?.setSource({ L: m.L, R: m.R })
      break
    case 'start':
      ar?.start(m)
      status(true)
      schedule()
      break
    case 'stop':
      ar?.stop()
      break
    case 'kv':
    case 'chuff':
    case 'repair':
    case 'protection': {
      if (!ar) break
      const from = ar.played + Math.round(AHEAD_CHANGE_MARGIN_S * ar.fs)
      ar.change(from, (r) => {
        if (m.kind === 'kv') r.setKv(m.kv)
        else if (m.kind === 'chuff') r.chuff = m.on
        else if (m.kind === 'repair') r.repair()
        else r.setProtection(m.on)
      })
      schedule()
      break
    }
  }
}
