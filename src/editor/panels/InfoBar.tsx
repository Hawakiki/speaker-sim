/**
 * 아래 정보줄: 챔버별 순부피 + 참조/형상 문제 목록 (누르면 해당 객체 선택).
 */
import { useMemo } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { Selection } from '../model'
import { issueTarget } from '../pick'
import { networkWarnings, sceneNotes, sceneProblems } from '../problems'
import { deleteParts } from '../orphanXover'
import { volumeText } from './text'
import { GRADE_STATUS, SEVERITY_LABEL, SEVERITY_STATUS } from '../../ui/realism'
import { StatusIcon } from '../../ui/RealismBadge'
import { loadFindings, sceneRealism } from '../realism'
import { useSharedResponse, type ResponseStore } from '../response/responseStore'

export interface InfoBarProps {
  readonly scene: SpeakerScene
  readonly onSelect: (sel: Selection) => void
  /** 응답 결과 (앰프 부하 판정용) */
  readonly store: ResponseStore
  /** 경고의 "지우기" 버튼용 (없으면 버튼 없음) */
  readonly apply?: (fn: (s: SpeakerScene) => SpeakerScene, label: string) => void
}

export function InfoBar(p: InfoBarProps) {
  const problems = useMemo(() => sceneProblems(p.scene), [p.scene])
  const warnings = useMemo(() => networkWarnings(p.scene), [p.scene])
  const notes = useMemo(() => sceneNotes(p.scene), [p.scene])
  const apply = p.apply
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
      <RealismSummary scene={p.scene} onSelect={p.onSelect} store={p.store} />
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
        {warnings.length > 0 && (
          <EditorHelpTip topic="orphanParts">
            {(h) => (
              <div className="ed-warnings" role="group" aria-labelledby="ed-warn-title">
                <h3 id="ed-warn-title">
                  크로스오버 경고 <span className="ed-badge ed-badge-warn">{warnings.length}</span> {h.button}
                </h3>
                {h.panel}
                <ul>
                  {warnings.map((w) => (
                    <li key={w.id} className="ed-warning">
                      <span>{w.message}</span>
                      {apply && (
                        <button
                          type="button"
                          className="ed-danger"
                          aria-label={`${w.partIds.join(', ')} 지우기`}
                          onClick={() => {
                            try {
                              apply((s) => deleteParts(s, w.partIds), `드라이버 없는 소자 ${w.partIds.length}개를 지웠습니다`)
                            } catch {
                              // apply 가 상태 줄에 알림
                            }
                          }}
                        >
                          지우기
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                <EditorHelpTip topic="seriesResonance">
                  {(r) => (
                    <div className="ed-muted">
                      직렬 공진이 왜 위험한가요? {r.button}
                      {r.panel}
                    </div>
                  )}
                </EditorHelpTip>
              </div>
            )}
          </EditorHelpTip>
        )}
        {notes.length > 0 && (
          <EditorHelpTip topic="sceneNotes">
            {(h) => (
              <div className="ed-notes" role="group" aria-labelledby="ed-note-title">
                <h3 id="ed-note-title">
                  정보 <span className="ed-badge">{notes.length}</span> {h.button}
                </h3>
                {h.panel}
                <ul>
                  {notes.map((n) => (
                    <li key={n.id} className="ed-note">
                      <button type="button" className="ed-issue" onClick={() => p.onSelect({ kind: 'enclosure', id: n.enclosureId })}>
                        <span aria-hidden="true">ⓘ </span>
                        {n.message}
                      </button>
                      {n.topic === 'internalStandingWave' && (
                        <EditorHelpTip topic="internalStandingWave">
                          {(r) => (
                            <span className="ed-muted">
                              정재파란? {r.button}
                              {r.panel}
                            </span>
                          )}
                        </EditorHelpTip>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </EditorHelpTip>
        )}
      </div>
    </section>
  )
}

/** 현실성 요약: 가장 나쁜 등급과 그 수 (누르면 첫 부품 선택) + 앰프 부하 판정 (응답 결과) */
function RealismSummary(p: InfoBarProps) {
  const sum = useMemo(() => sceneRealism(p.scene), [p.scene])
  const shared = useSharedResponse(p.store)
  const loads = useMemo(() => {
    if (!shared?.reply || shared.scene !== p.scene) return []
    try {
      return loadFindings(p.scene, shared.reply.response)
    } catch {
      return []
    }
  }, [shared, p.scene])
  const worstItem = sum.worst ? sum.items.find((it) => it.report.grade === sum.worst) : undefined
  return (
    <div className="ed-realism-sum">
      <EditorHelpTip topic="realismSummary">
        {(h) => (
          <>
            <h3>
              현실성 {h.button}
            </h3>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {sum.worst && worstItem ? (
        <button type="button" className="ed-chip" onClick={() => p.onSelect(worstItem.grilleId ? { kind: 'grille', id: worstItem.grilleId } : { kind: 'connector', id: worstItem.connectorId })}>
          <StatusIcon status={GRADE_STATUS[sum.worst]} /> 가장 나쁜 등급 <strong>{sum.worst}</strong> · {sum.worstCount}개 (부품 {sum.items.length}개 중)
        </button>
      ) : (
        <p className="ed-muted">평가할 부품이 없습니다.</p>
      )}
      <EditorHelpTip topic="loadImpedance">
        {(h) => (
          <>
            <p className="ed-load-head">
              앰프 부하 {h.button} {loads.length === 0 && <span className="ed-muted">{shared?.reply ? '문제 없음 (2 Ω 이상)' : '응답 계산 뒤 판정'}</span>}
            </p>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {loads.length > 0 && (
        <ul className="ed-load-list">
          {loads.map((f) => (
            <li key={f.id} className={`rl-item rl-border-${SEVERITY_STATUS[f.severity]}`}>
              <p className="rl-line">
                <StatusIcon status={SEVERITY_STATUS[f.severity]} /> <strong>{SEVERITY_LABEL[f.severity]}</strong>
              </p>
              <p>{f.message}</p>
              <p className="rl-detail">{f.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}