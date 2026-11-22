import { useLayoutEffect, useRef } from 'react'

/** 이벤트 처리기에서 읽을 최신 값 (렌더 뒤에 갱신 — 렌더 중 ref 쓰기 금지 규칙 준수) */
export function useLatest<T>(value: T) {
  const r = useRef(value)
  useLayoutEffect(() => {
    r.current = value
  })
  return r
}
