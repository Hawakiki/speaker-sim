/**
 * 왼쪽 라이브러리: 항목을 3D 화면으로 끌어 놓거나, "선택한 면에 추가" 버튼으로 놓는다 (끌기 대안, 2.5.7).
 */
import { useMemo, useState } from 'react'
import type { DesignPresetId } from '../../design'
import { userUnitModel, type UserUnit } from '../design/userUnits'
import { diaphragmLabel } from '../diaphragm'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { DRAG_MIME, LIBRARY, type LibraryItem } from '../library'

/** 끌어 놓기 값: 내 유닛은 `user:<id>` */
export const USER_UNIT_DRAG_PREFIX = 'user:'

export interface LibraryPanelProps {
  /** 지금 추가될 자리 설명 (예: "본체 · 앞면 (+z)") */
  readonly targetText: string
  readonly onAdd: (item: LibraryItem) => void
  readonly userUnits: readonly UserUnit[]
  readonly onNewDesign: (preset: DesignPresetId, opener: HTMLElement) => void
  readonly onOpenUnit: (unit: UserUnit, opener: HTMLElement) => void
  readonly onAddUnit: (unit: UserUnit) => void
  /** 실패하면 Error (이름이 비었을 때 등) */
  readonly onRenameUnit: (id: string, name: string) => void
  readonly onDeleteUnit: (id: string) => void
}

const NEW_DESIGNS: readonly { readonly id: DesignPresetId; readonly label: string }[] = [
  { id: 'woofer', label: '우퍼' },
  { id: 'midrange', label: '미드레인지' },
  { id: 'tweeter', label: '트위터' },
]

function UserUnitsGroup(p: LibraryPanelProps) {
  const [renaming, setRenaming] = useState<{ id: string; text: string; error: string | null } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const details = useMemo(
    () =>
      new Map(
        p.userUnits.map((u) => {
          try {
            const m = userUnitModel(u)
            return [u.id, `${diaphragmLabel(m.geometry.diaphragm, m.material)} · 프레임 ${Math.round(m.geometry.frameDiameter * 1000)} mm · Fs ${Math.round(m.ts.Fs)} Hz`]
          } catch {
            return [u.id, '계산할 수 없는 설계']
          }
        }),
      ),
    [p.userUnits],
  )
  const commitRename = () => {
    if (!renaming) return
    try {
      p.onRenameUnit(renaming.id, renaming.text)
      setRenaming(null)
    } catch (e) {
      setRenaming({ ...renaming, error: (e as Error).message })
    }
  }
  return (
    <div className="ed-lib-group">
      <h3>내 유닛</h3>
      <EditorHelpTip topic="libNewDesign">
        {(h) => (
          <div className="ed-lib-new">
            <span className="ed-muted">새로 만들기:</span>
            {NEW_DESIGNS.map((n) => (
              <button key={n.id} type="button" aria-label={`${n.label} 새로 설계`} onClick={(e) => p.onNewDesign(n.id, e.currentTarget)}>
                {n.label}
              </button>
            ))}
            {h.button}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      {p.userUnits.length === 0 ? (
        <p className="ed-hint">설계 창에서 "내 유닛에 저장" 을 누르면 여기에 생깁니다.</p>
      ) : (
        <ul>
          {p.userUnits.map((u) => (
            <li key={u.id}>
              <EditorHelpTip topic="libUserUnit">
                {(h) => (
                  <div
                    className="ed-lib-item"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_MIME, `${USER_UNIT_DRAG_PREFIX}${u.id}`)
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                  >
                    <span className="ed-lib-text">
                      <span className="ed-lib-name">{u.name}</span>
                      <span className="ed-lib-detail">{details.get(u.id)}</span>
                    </span>
                    {h.button}
                    <button type="button" className="ed-add" aria-label={`${u.name} 을(를) 선택한 자리에 추가`} onClick={() => p.onAddUnit(u)}>
                      추가
                    </button>
                    {h.panel}
                    <span className="ed-lib-unit-actions">
                      <EditorHelpTip topic="designOpenFromModel">
                        {(ho) => (
                          <span className="ed-tool">
                            <button type="button" aria-label={`${u.name} 설계 열기`} onClick={(e) => p.onOpenUnit(u, e.currentTarget)}>
                              설계 열기
                            </button>
                            {ho.button}
                            {ho.panel}
                          </span>
                        )}
                      </EditorHelpTip>
                      <EditorHelpTip topic="userUnitRename">
                        {(hr) => (
                          <span className="ed-tool">
                            <button
                              type="button"
                              aria-label={`${u.name} 이름 바꾸기`}
                              aria-expanded={renaming?.id === u.id}
                              onClick={() => setRenaming(renaming?.id === u.id ? null : { id: u.id, text: u.name, error: null })}
                            >
                              이름 바꾸기
                            </button>
                            {hr.button}
                            {hr.panel}
                          </span>
                        )}
                      </EditorHelpTip>
                      <EditorHelpTip topic="userUnitDelete">
                        {(hd) => (
                          <span className="ed-tool">
                            <button
                              type="button"
                              aria-label={confirmDelete === u.id ? `${u.name} 정말 지우기` : `${u.name} 지우기`}
                              className={confirmDelete === u.id ? 'ed-danger' : undefined}
                              onClick={() => {
                                if (confirmDelete === u.id) {
                                  setConfirmDelete(null)
                                  p.onDeleteUnit(u.id)
                                } else setConfirmDelete(u.id)
                              }}
                              onBlur={() => setConfirmDelete((c) => (c === u.id ? null : c))}
                            >
                              {confirmDelete === u.id ? '정말 지우기' : '지우기'}
                            </button>
                            {hd.button}
                            {hd.panel}
                          </span>
                        )}
                      </EditorHelpTip>
                    </span>
                    {renaming?.id === u.id && (
                      <span className="ed-lib-rename">
                        <label htmlFor={`rename-${u.id}`} className="ed-visually-hidden">
                          새 이름
                        </label>
                        <input
                          id={`rename-${u.id}`}
                          type="text"
                          maxLength={80}
                          value={renaming.text}
                          aria-invalid={renaming.error ? true : undefined}
                          aria-describedby={renaming.error ? `rename-${u.id}-err` : undefined}
                          onChange={(e) => setRenaming({ ...renaming, text: e.target.value, error: null })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename()
                            else if (e.key === 'Escape') {
                              e.preventDefault()
                              setRenaming(null)
                            }
                          }}
                        />
                        <button type="button" onClick={commitRename}>
                          확인
                        </button>
                        {renaming.error && (
                          <span id={`rename-${u.id}-err`} className="ed-field-error" role="alert">
                            {renaming.error}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                )}
              </EditorHelpTip>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function LibraryPanel(p: LibraryPanelProps) {
  const groups: { title: string; items: LibraryItem[]; note?: string }[] = [
    { title: '드라이버', items: LIBRARY.filter((i) => i.template?.kind === 'driver') },
    { title: '포트 · PR', items: LIBRARY.filter((i) => i.template && i.template.kind !== 'driver' && i.template.kind !== 'horn') },
    {
      title: '혼 · 웨이브가이드',
      items: LIBRARY.filter((i) => i.kind === 'driverHorn' || i.template?.kind === 'horn'),
      note: '위 다섯은 드라이버에 다는 혼입니다. 드라이버를 고르고 "혼 달기" 를 누르거나 드라이버 위로 끌어 놓으세요. 혼 통로는 면에 끌어 놓습니다.',
    },
    { title: '상자', items: LIBRARY.filter((i) => i.kind === 'box' || i.kind === 'divider') },
    { title: '그릴', items: LIBRARY.filter((i) => i.kind === 'grille') },
  ]
  return (
    <section className="ed-panel ed-library" aria-labelledby="ed-library-title">
      <h2 id="ed-library-title">라이브러리</h2>
      <EditorHelpTip topic="addToFace">
        {(h) => (
          <div className="ed-target">
            <p>
              <span className="ed-muted">추가할 자리:</span> <strong>{p.targetText}</strong>
              {h.button}
            </p>
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      <UserUnitsGroup {...p} />
      {groups.map((g) => (
        <div key={g.title} className="ed-lib-group">
          <h3>{g.title}</h3>
          {g.note && <p className="ed-hint">{g.note}</p>}
          <ul>
            {g.items.map((item) => (
              <li key={item.id}>
                <EditorHelpTip topic={item.help}>
                  {(h) => (
                    <div
                      className="ed-lib-item"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_MIME, item.id)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                    >
                      <span className="ed-lib-text">
                        <span className="ed-lib-name">{item.label}</span>
                        <span className="ed-lib-detail">{item.detail}</span>
                      </span>
                      {h.button}
                      <button
                        type="button"
                        className="ed-add"
                        aria-label={
                          item.kind === 'driverHorn'
                            ? `${item.label} 을(를) 고른 드라이버에 달기`
                            : `${item.label} 을(를) ${item.kind === 'box' ? '바닥에' : item.kind === 'grille' ? '선택한 면에' : '선택한 자리에'} 추가`
                        }
                        onClick={() => p.onAdd(item)}
                      >
                        {item.kind === 'driverHorn' ? '혼 달기' : '추가'}
                      </button>
                      {h.panel}
                    </div>
                  )}
                </EditorHelpTip>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="ed-hint">항목을 3D 화면의 상자 면 위로 끌어 놓아도 됩니다. 상자는 바닥에 놓습니다.</p>
    </section>
  )
}
