/**
 * 회사 창: 처음이면 회사 이름 정하기, 평판, 출시 기록 표 (줄마다 리뷰 다시 보기 · 그 설계 불러오기).
 */
import { useId, useState } from 'react'
import type { CompanyState, ProductRelease } from '../../game'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { COMPANY_NAME_MAX, releaseDate, UNITS_LABEL } from './companyOps'
import { HelpButton, ScoreBar, Stars } from './gameFields'
import { formatWon } from './sheetOps'

/** 회사 이름 정하기 (출시 창에서도 씀). onFound 가 Error 를 던지면 칸 아래에 보여 준다 */
export function FoundCompanyForm(p: { readonly onFound: (name: string) => void; readonly intro: string }) {
  const id = useId()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const found = () => {
    try {
      p.onFound(name)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="gm-found">
      <p>{p.intro}</p>
      <EditorHelpTip topic="companyName">
        {(h) => (
          <div className="ed-field">
            <span className="ed-field-label">
              <label htmlFor={id}>회사 이름</label>
              {h.button}
            </span>
            <span className="ed-field-input">
              <input
                id={id}
                type="text"
                value={name}
                maxLength={COMPANY_NAME_MAX}
                placeholder="예: 황금귀 음향"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}err` : undefined}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') found()
                }}
              />
            </span>
            {error && (
              <span id={`${id}err`} className="ed-field-error" role="alert">
                {error}
              </span>
            )}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      <div className="ed-actions">
        <HelpButton help="companyCreate" primary onClick={found}>
          회사 세우기
        </HelpButton>
      </div>
    </div>
  )
}

interface Props {
  readonly company: CompanyState | null
  readonly onFound: (name: string) => void
  readonly onOpenReview: (id: string, opener: HTMLElement) => void
  readonly onLoadScene: (r: ProductRelease) => void
}

export function CompanyWindow(p: Props) {
  const c = p.company
  if (!c)
    return (
      <div className="gm-company">
        <FoundCompanyForm intro="아직 회사가 없습니다. 이름을 정하면 스피커를 출시할 수 있습니다." onFound={p.onFound} />
      </div>
    )
  const rows = [...c.releases].reverse()
  return (
    <div className="gm-company">
      <header className="gm-company-head">
        <h3>{c.name}</h3>
        <p className="ed-hint">출시 {c.releases.length}개</p>
      </header>
      <ScoreBar label="평판" help="companyReputation" value={c.reputation} />
      <EditorHelpTip topic="releaseHistory">
        {(h) => (
          <section className="gm-section">
            <h4 className="gm-section-title">
              출시 기록
              {h.button}
            </h4>
            {h.panel}
            {rows.length === 0 ? (
              <p className="ed-hint">아직 낸 제품이 없습니다. 도구 막대의 "출시" 로 첫 제품을 내 보세요.</p>
            ) : (
              <div className="gm-table-wrap">
                <table className="gm-table gm-history">
                  <caption className="ed-visually-hidden">출시 기록 (새것부터)</caption>
                  <thead>
                    <tr>
                      <th scope="col">제품</th>
                      <th scope="col" className="gm-num">
                        가격
                      </th>
                      <th scope="col">별점</th>
                      <th scope="col">
                        <abbr title="성능 · 철의 법칙 · 현실성 · 정직도 · 가격 적당">점수</abbr>
                      </th>
                      <th scope="col">날짜</th>
                      <th scope="col">
                        <span className="ed-visually-hidden">동작</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const s = r.report.scores
                      return (
                        <tr key={r.id}>
                          <th scope="row">{r.draft.name}</th>
                          <td className="gm-num">
                            {formatWon(r.draft.price)}
                            <span className="gm-dim"> {UNITS_LABEL[r.draft.units]}</span>
                          </td>
                          <td>
                            <Stars stars={r.report.review.stars} />
                          </td>
                          <td className="gm-mini-scores">
                            <span title="성능">성 {Math.round(s.spec)}</span>
                            <span title="철의 법칙">법 {Math.round(s.ironLaw)}</span>
                            <span title="현실성">현 {Math.round(s.realism)}</span>
                            <span title="정직도">정 {Math.round(s.honesty)}</span>
                            <span title="가격 적당">가 {Math.round(s.price)}</span>
                          </td>
                          <td>{releaseDate(r.releasedAt)}</td>
                          <td className="gm-row-actions">
                            <HelpButton help="reviewReopen" onClick={(el) => p.onOpenReview(r.id, el)} label={`${r.draft.name} 리뷰 다시 보기`}>
                              리뷰 다시 보기
                            </HelpButton>
                            <HelpButton help="releaseLoadScene" onClick={() => p.onLoadScene(r)} label={`${r.draft.name} 설계 불러오기`}>
                              설계 불러오기
                            </HelpButton>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </EditorHelpTip>
    </div>
  )
}
