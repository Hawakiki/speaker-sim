import type { Finding } from '../realism/types'
import { SEVERITY_LABEL, SEVERITY_STATUS, type Status } from './realism'

/** 상태 아이콘 모양 (색 없이도 구분되게 글리프가 다름) */
const GLYPH: Readonly<Record<Status, string>> = {
  neutral: 'i',
  good: '✓',
  warning: '!',
  serious: '▲',
  critical: '✕',
}

/** 상태 아이콘 (장식: 옆에 항상 글자 라벨이 있음) */
export function StatusIcon({ status, large = false }: { status: Status; large?: boolean }) {
  return (
    <span className={`rl-icon rl-${status}${large ? ' rl-icon-large' : ''}`} aria-hidden="true">
      {GLYPH[status]}
    </span>
  )
}

/** 입력칸 아래 작은 현실성 표시. 입력의 aria-describedby 가 id 를 가리킨다 */
export function FieldRealismNote({ id, findings }: { id: string; findings: readonly Finding[] }) {
  return (
    <div id={id} className="rl-field-note">
      {findings.map((f) => (
        <p key={f.id}>
          <StatusIcon status={SEVERITY_STATUS[f.severity]} />
          <span>
            <strong>현실성 {SEVERITY_LABEL[f.severity]}:</strong> {f.message}
          </span>
        </p>
      ))}
    </div>
  )
}
