/** 설명 버튼 + 카드: 렌더 함수에 버튼을 넘기고 카드 (div) 는 뒤에 (p·span 안에 div 가 들어가지 않게) — ListenWindow 와 같은 꼴 */
import type { ReactNode } from 'react'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'

export function Help(p: { topic: EditorHelpKey; children: (button: ReactNode) => ReactNode }) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(h) => (
        <>
          {p.children(h.button)}
          {h.panel}
        </>
      )}
    </EditorHelpTip>
  )
}
