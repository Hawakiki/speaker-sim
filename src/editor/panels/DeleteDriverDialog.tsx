/**
 * 드라이버 삭제 확인창: 그 드라이버만 쓰던 크로스오버 소자 (·액티브 채널) 를 같이 지울지 묻는다.
 * 네이티브 <dialog> showModal → 포커스 가두기·Esc 닫기·배경 비활성은 브라우저가 맡는다. 기본 선택 = 같이 지우기.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { CrossoverPart } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { DeleteCleanup, DeletePlan } from '../orphanXover'
import { partValueText } from './ladder'

const KIND_NAME: Readonly<Record<CrossoverPart['kind'], string>> = { R: '저항', L: '코일', C: '커패시터' }

export interface DeleteDriverDialogProps {
  readonly plan: DeletePlan
  readonly onConfirm: (cleanup: DeleteCleanup) => void
  readonly onCancel: () => void
}

export function DeleteDriverDialog(p: DeleteDriverDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const opener = useRef<Element | null>(null)
  const id = useId()
  const [withParts, setWithParts] = useState(true)
  const [withChannels, setWithChannels] = useState(true)
  const { plan } = p

  useEffect(() => {
    const d = ref.current
    opener.current = document.activeElement
    if (d && !d.open) d.showModal()
    // 기본 동작 (같이 지우기) 에 포커스 — showModal 은 첫 포커스 대상 (설명 버튼) 으로 감
    d?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus()
    return () => {
      if (d?.open) d.close()
    }
  }, [])

  const cancel = () => {
    p.onCancel()
    if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus()
  }
  const confirm = () =>
    p.onConfirm({
      partIds: withParts ? plan.parts.map((x) => x.id) : [],
      channelIds: withChannels ? plan.channels.map((x) => x.id) : [],
    })

  return (
    <dialog
      ref={ref}
      className="ed-dialog"
      aria-labelledby={`${id}t`}
      aria-describedby={`${id}d`}
      onCancel={(e) => {
        // Esc: 브라우저가 닫기 전에 상태로 처리
        e.preventDefault()
        cancel()
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          confirm()
        }}
      >
        <h2 id={`${id}t`}>{plan.name} 삭제</h2>
        <EditorHelpTip topic="deleteCleanup">
          {(h) => (
            <>
              <p id={`${id}d`}>
                이 드라이버만 쓰던 크로스오버 부품이 있습니다. 남겨 두면 드라이버 없는 가지가 앰프에 부하로 남습니다. {h.button}
              </p>
              {h.panel}
            </>
          )}
        </EditorHelpTip>
        {plan.parts.length > 0 && (
          <fieldset>
            <legend>
              <label>
                <input type="checkbox" checked={withParts} onChange={(e) => setWithParts(e.target.checked)} /> 크로스오버 소자{' '}
                {plan.parts.length}개도 같이 지우기
              </label>
            </legend>
            <ul aria-label="같이 지울 소자">
              {plan.parts.map((x) => (
                <li key={x.id}>
                  <strong>{x.id}</strong> {KIND_NAME[x.kind]} {partValueText(x)} <span className="ed-muted">({x.a} → {x.b})</span>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {plan.channels.length > 0 && (
          <fieldset>
            <legend>
              <label>
                <input type="checkbox" checked={withChannels} onChange={(e) => setWithChannels(e.target.checked)} /> 이 드라이버만 쓰던
                앰프 채널 {plan.channels.length}개도 지우기
              </label>
            </legend>
            <ul aria-label="같이 지울 채널">
              {plan.channels.map((c) => (
                <li key={c.id}>
                  <strong>{c.name}</strong> <span className="ed-muted">(노드 {c.node})</span>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <div className="ed-actions">
          <button type="submit" className="ed-danger">
            지우기
          </button>
          <button type="button" onClick={cancel}>
            취소
          </button>
        </div>
      </form>
    </dialog>
  )
}
