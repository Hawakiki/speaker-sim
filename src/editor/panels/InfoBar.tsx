/**
 * 아래 정보줄: 챔버별 순부피 + 참조/형상 문제 목록 (누르면 해당 객체 선택).
 */
import { useMemo } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { Selection } from '../model'
import { issueTarget } from '../pick'
import { sceneProblems } from '../problems'
import { volumeText } from './text'

export interface InfoBarProps {
  readonly scene: SpeakerScene
  readonly onSelect: (sel: Selection) => void
}

export function InfoBar(p: InfoBarProps) {
  const problems = useMemo(() => sceneProblems(p.scene), [p.scene])
  return (
    <section className="ed-panel ed-info" aria-labelledby="ed-info-title">
      <h2 id="ed-info-title" className="ed-visually-hidden">
        정보
      </h2>
      <div className="ed-volumes">
        <EditorHelpTip topic="chamberVolume">
          {(h) => (
            <>
              <h3>
                챔버 순부피 {h.button}
              </h3>
              {h.panel}
            </>
          )}
        </EditorHelpTip>
        <ul>
          {p.scene.chambers.map((c) => (
            <li key={c.id}>
              <button type="button" className="ed-chip" onClick={() => p.onSelect({ kind: 'chamber', id: c.id })}>
                {c.id} <strong>{volumeText(p.scene, c.id)}</strong>
              </button>
            </li>
          ))}
          {p.scene.chambers.length === 0 && <li className="ed-muted">챔버 없음</li>}
        </ul>
      </div>
      <div className="ed-problems">
        <EditorHelpTip topic="issues">
          {(h) => (
            <>
              <h3>
                문제 <span className={problems.length ? 'ed-badge ed-badge-bad' : 'ed-badge'}>{problems.length}</span> {h.button}
              </h3>
              {h.panel}
            </>
          )}
        </EditorHelpTip>
        {problems.length === 0 ? (
          <p className="ed-ok">문제 없음</p>
        ) : (
          <ul>
            {problems.map((m, i) => {
              const t = issueTarget(p.scene, m)
              return (
                <li key={`${i}:${m}`}>
                  {t ? (
                    <button type="button" className="ed-issue" onClick={() => p.onSelect(t)}>
                      {m}
                    </button>
                  ) : (
                    <span className="ed-issue">{m}</span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
