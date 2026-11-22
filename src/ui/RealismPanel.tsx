import { useId } from 'react'
import { fmt } from '../realism/evaluate'
import type { Finding, RealismReport } from '../realism/types'
import type { DesignParams } from './design'
import { HelpTip, HelpTipGroup } from './help/HelpTip'
import { HELP_TEXT } from './help/helpText'
import { focusRealismField, GRADE_STATUS, RULE_HELP, SEVERITY_LABEL, SEVERITY_STATUS, targetTopic } from './realism'
import { StatusIcon } from './RealismBadge'

interface Props {
  report: RealismReport
  params: DesignParams
}

/** 흔한 범위 문자열 (한쪽이 0 이나 ∞ 면 부등호) */
function rangeText(r: readonly [number, number], unit: string): string {
  const u = unit ? ` ${unit}` : ''
  if (!Number.isFinite(r[1])) return `${fmt(r[0])}${u} 이상`
  if (r[0] <= 0) return `${fmt(r[1])}${u} 이하`
  return `${fmt(r[0])}~${fmt(r[1])}${u}`
}

/** 현실성 점수 영역: 점수·등급 + 발견 목록 + 규칙 설명 */
export function RealismPanel({ report, params }: Props) {
  const headingId = useId()
  const status = GRADE_STATUS[report.grade]
  const counted = report.findings.filter((f) => f.severity !== 'info').length

  return (
    <section className="realism" aria-labelledby={headingId}>
      <h2 id={headingId}>현실성</h2>
      <div className={`rl-summary rl-border-${status}`}>
        <StatusIcon status={status} large />
        <HelpTipGroup topics={['realismScore', 'realismGrade']}>
          {([score, grade]) => (
            <>
              <div className="rl-summary-text" aria-live="polite">
                <span className="rl-line">
                  <span>{HELP_TEXT.realismScore.term}</span>
                  {score.button}
                  <strong className="rl-score">{report.score}</strong>
                  <span className="rl-max">/ 100</span>
                </span>
                <span className="rl-line">
                  <span>{HELP_TEXT.realismGrade.term}</span>
                  {grade.button}
                  <strong className="rl-grade">{report.grade}</strong>
                </span>
              </div>
              <div className="rl-summary-help">
                {score.panel}
                {grade.panel}
              </div>
            </>
          )}
        </HelpTipGroup>
      </div>
      <p className="rl-note">
        {counted === 0 ? '감점 항목이 없습니다.' : `감점 항목 ${counted}개.`} 현실성은 소리의 좋고 나쁨과 다릅니다.
      </p>

      {report.findings.length > 0 && (
        <ul className="rl-list">
          {report.findings.map((f) => (
            <FindingItem key={f.id} finding={f} params={params} />
          ))}
        </ul>
      )}

      <details className="rl-rules">
        <summary>규칙 종류 설명</summary>
        <HelpTipGroup
          topics={[
            'realismDriverMass',
            'realismDriverFs',
            'realismDriverQms',
            'realismDriverQes',
            'realismDriverEfficiency',
            'realismXmax',
            'realismDriverCoil',
            'realismFrameFit',
            'realismSag',
            'realismExcursion',
            'realismPrCms',
            'realismPrQms',
            'realismPrMass',
            'realismPrVolume',
            'realismPrDisplacement',
            'realismPortFit',
            'realismPortPipe',
            'realismPortVelocity',
            'realismFillDensity',
            'realismCableSize',
            'realismCableExotic',
            'realismAmpDamping',
          ]}
        >
          {(parts) => (
            <ul className="rl-rule-list">
              {Object.values(RULE_HELP).map((key, i) => (
                <li key={key}>
                  <span className="rl-line">
                    <span>{HELP_TEXT[key].term}</span>
                    {parts[i].button}
                  </span>
                  {parts[i].panel}
                </li>
              ))}
            </ul>
          )}
        </HelpTipGroup>
      </details>
    </section>
  )
}

function FindingItem({ finding: f, params }: { finding: Finding; params: DesignParams }) {
  const topic = targetTopic(f.target, params)
  const help = RULE_HELP[f.rule]
  const status = SEVERITY_STATUS[f.severity]
  return (
    <li className={`rl-item rl-border-${status}`}>
      <HelpTip topic={help}>
        {({ button, panel }) => (
          <>
            <p className="rl-line rl-item-head">
              <StatusIcon status={status} />
              <span className="rl-sev">{SEVERITY_LABEL[f.severity]}</span>
              <span className="rl-rule">{HELP_TEXT[help].term}</span>
              {button}
            </p>
            <p>{f.message}</p>
            <p className="rl-range">
              값 {fmt(f.value)}
              {f.unit ? ` ${f.unit}` : ''}
              {f.typicalRange && <> · 흔한 범위 {rangeText(f.typicalRange, f.unit)}</>}
            </p>
            <p className="rl-detail">{f.detail}</p>
            {topic && (
              <button type="button" className="small-button" onClick={() => focusRealismField(topic)}>
                {HELP_TEXT[topic].term} 입력칸으로 이동
              </button>
            )}
            {panel}
          </>
        )}
      </HelpTip>
    </li>
  )
}
