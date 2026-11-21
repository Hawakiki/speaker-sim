/**
 * 인스펙터 현실성 표시 (폼 화면 RealismPanel 과 같은 표기: 아이콘 + 글자 라벨, 색만으로 구분하지 않음).
 * 부품 하나 (동축은 LF·HF 각각) 의 점수·등급·발견 목록.
 */
import { fmt } from '../../realism/evaluate'
import type { AnyFinding } from '../../realism/types'
import { GRADE_STATUS, SEVERITY_LABEL, SEVERITY_STATUS } from '../../ui/realism'
import { StatusIcon } from '../../ui/RealismBadge'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { EDITOR_HELP } from '../help/editorHelpText'
import type { RealismItem } from '../realism'
import { EDITOR_RULE_HELP } from '../realismHelp'

function rangeText(r: readonly [number, number], unit: string): string {
  const u = unit ? ` ${unit}` : ''
  if (!Number.isFinite(r[1])) return `${fmt(r[0])}${u} 이상`
  if (r[0] <= 0) return `${fmt(r[1])}${u} 이하`
  return `${fmt(r[0])}~${fmt(r[1])}${u}`
}

/** 인스펙터 현실성 영역: 항목 (LF·HF 등) 마다 점수·등급 + 발견 */
export function RealismSection({ items }: { items: readonly RealismItem[] }) {
  if (items.length === 0) return null
  return (
    <section className="ed-realism" aria-labelledby="ed-realism-title">
      <EditorHelpTip topic="realismEditor">
        {(h) => (
          <>
            <h3 id="ed-realism-title">
              현실성 {h.button}
            </h3>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      <p className="ed-hint">현실성은 소리의 좋고 나쁨과 다릅니다.</p>
      {items.map((it) => {
        const status = GRADE_STATUS[it.report.grade]
        const counted = it.report.findings.filter((f) => f.severity !== 'info').length
        return (
          <div key={it.key} className={`ed-realism-item rl-border-${status}`}>
            <p className="rl-line ed-realism-head">
              <StatusIcon status={status} />
              {items.length > 1 && <strong>{it.label}</strong>}
              <EditorHelpTip topic="realismScore">
                {(h) => (
                  <span className="rl-line">
                    <span>{EDITOR_HELP.realismScore.term}</span>
                    {h.button}
                    <strong>{it.report.score}</strong>
                    <span className="rl-max">/ 100</span>
                    {h.panel}
                  </span>
                )}
              </EditorHelpTip>
              <EditorHelpTip topic="realismGrade">
                {(h) => (
                  <span className="rl-line">
                    <span>{EDITOR_HELP.realismGrade.term}</span>
                    {h.button}
                    <strong>{it.report.grade}</strong>
                    {h.panel}
                  </span>
                )}
              </EditorHelpTip>
            </p>
            <p className="ed-muted">{counted === 0 ? '감점 항목이 없습니다.' : `감점 항목 ${counted}개.`}</p>
            {it.report.findings.length > 0 && (
              <ul className="rl-list">
                {it.report.findings.map((f) => (
                  <FindingRow key={f.id} f={f} />
                ))}
              </ul>
            )}
          </div>
        )
      })}
    </section>
  )
}

function FindingRow({ f }: { f: AnyFinding }) {
  const status = SEVERITY_STATUS[f.severity]
  const help = EDITOR_RULE_HELP[f.rule]
  return (
    <li className={`rl-item rl-border-${status}`}>
      <EditorHelpTip topic={help}>
        {(h) => (
          <>
            <p className="rl-line rl-item-head">
              <StatusIcon status={status} />
              <span className="rl-sev">{SEVERITY_LABEL[f.severity]}</span>
              <span className="rl-rule">{EDITOR_HELP[help].term}</span>
              {h.button}
            </p>
            <p>{f.message}</p>
            <p className="rl-range">
              값 {fmt(f.value)}
              {f.unit ? ` ${f.unit}` : ''}
              {f.typicalRange && <> · 흔한 범위 {rangeText(f.typicalRange, f.unit)}</>}
            </p>
            <p className="rl-detail">{f.detail}</p>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
    </li>
  )
}
