/**
 * 왼쪽 라이브러리: 항목을 3D 화면으로 끌어 놓거나, "선택한 면에 추가" 버튼으로 놓는다 (끌기 대안, 2.5.7).
 */
import { EditorHelpTip } from '../help/EditorHelpTip'
import { DRAG_MIME, LIBRARY, type LibraryItem } from '../library'

export interface LibraryPanelProps {
  /** 지금 추가될 자리 설명 (예: "본체 · 앞면 (+z)") */
  readonly targetText: string
  readonly onAdd: (item: LibraryItem) => void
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
