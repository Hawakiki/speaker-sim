/**
 * 탄 유닛 (코일 사망) 표시 상태 — 듣기 창이 쓰고 3D 뷰가 읽는다 (motion/store 와 같은 외부 저장소 방식).
 *   값 = 죽은 웨이 id 묶음 (연결체 id, 동축 HF 는 hfWayId). 바뀔 때만 알린다.
 *   prefers-reduced-motion 이면 연기는 움직이지 않는다 (WCAG 2.3.3 — 탄 색은 그대로).
 */
type Listener = () => void

const listeners = new Set<Listener>()
let burnt: ReadonlySet<string> = new Set()

export function subscribeBurnt(l: Listener): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const getBurntUnits = (): ReadonlySet<string> => burnt

/** 죽은 웨이 id 들 (같은 묶음이면 알리지 않음) */
export function setBurntUnits(ids: Iterable<string>): void {
  const next = new Set(ids)
  if (next.size === burnt.size && [...next].every((id) => burnt.has(id))) return
  burnt = next
  for (const l of listeners) l()
}

/** 움직임 줄이기를 고른 사용자 (연기 멈춤) */
export function reducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  } catch {
    return false
  }
}
