import { lazy, Suspense } from 'react'

// 에디터는 따로 불러와 기존 화면 번들을 키우지 않음
const Editor = lazy(() => import('./Editor.tsx'))

/** ?editor 주소에서 쓰는 진입점 */
export function EditorEntry() {
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>에디터를 불러오는 중…</p>}>
      <Editor />
    </Suspense>
  )
}
