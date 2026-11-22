/**
 * 리뷰 (출시 결과): 헤드라인·한 줄 요약·별점·한 줄 평, 글, 측정 하이라이트, 점수 5개, 장점/단점, 이런 분께/피하세요,
 * 들통난 거짓, 주장별 판정, 내 스펙표 대 측정, 원가와 가격 대비.
 * 계산은 하지 않는다 — ProductRelease.report 를 보여 주기만 (숫자는 src/game 이 정함). 예전 기록에는 새 항목
 * (요약·하이라이트·장단점…) 이 없을 수 있어 있는 것만 보여 준다.
 */
import type { ReactNode } from 'react'
import { SPEC_GRADE, type ClaimVerdictKind, type MeasuredSheet, type ProductRelease, type PublishedGraphs, type SpecClaim, type SpecClaimKind } from '../../game'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { releaseDate, UNITS_LABEL } from './companyOps'
import { ScoreBar, Stars } from './gameFields'
import { adText, CLAIM_KIND_LABEL, claimHead, claimText, claimValueText, formatWon, hzText } from './sheetOps'

const VERDICT_BADGE: Readonly<Record<ClaimVerdictKind, { readonly mark: string; readonly text: string }>> = {
  true: { mark: '✓', text: '참' },
  misleading: { mark: '△', text: '오해' },
  false: { mark: '✗', text: '거짓' },
  unverifiable: { mark: '?', text: '못 잼' },
}

const GRAPH_LABEL: Readonly<Record<keyof PublishedGraphs, string>> = {
  response: '주파수 응답',
  impedance: '임피던스',
  distortion: '왜곡',
  directivity: '지향성',
}

function Section(p: { readonly title: string; readonly help: EditorHelpKey; readonly children: ReactNode }) {
  return (
    <EditorHelpTip topic={p.help}>
      {(h) => (
        <section className="gm-section">
          <h4 className="gm-section-title">
            {p.title}
            {h.button}
          </h4>
          {h.panel}
          {p.children}
        </section>
      )}
    </EditorHelpTip>
  )
}

const n1 = (x: number) => String(Number(x.toFixed(1)))

/** 글자 목록 (비었으면 안 그림) */
function Bullets(p: { readonly items: readonly string[] | undefined; readonly className?: string }) {
  if (!p.items?.length) return null
  return (
    <ul className={`gm-bullets${p.className ? ` ${p.className}` : ''}`}>
      {p.items.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ul>
  )
}

/** 제목 달린 짧은 목록 (장점/단점, 이런 분께/피하세요) */
function ListBlock(p: { readonly title: string; readonly mark: string; readonly tone: 'good' | 'bad'; readonly items: readonly string[] | undefined }) {
  if (!p.items?.length) return null
  return (
    <div className={`gm-listblock gm-listblock-${p.tone}`}>
      <h5 className="gm-listblock-title">
        <span aria-hidden="true">{p.mark}</span> {p.title}
      </h5>
      <Bullets items={p.items} />
    </div>
  )
}

/** 리뷰어가 잰 값 표 한 줄: 같은 종류의 내 주장과 나란히 */
function compareRows(m: MeasuredSheet): readonly { readonly kind: SpecClaimKind | null; readonly label: string; readonly measured: string }[] {
  return [
    { kind: 'frequencyRange', label: '주파수 응답 (±3 dB)', measured: `${hzText(m.range3dB[0])} – ${hzText(m.range3dB[1])} · −6 dB ${hzText(m.f6)}` },
    { kind: 'sensitivity', label: '감도 (2.83 V, 1 m, 반공간)', measured: `${n1(m.sensitivity2V83)} dB` },
    { kind: 'impedance', label: '임피던스 (공칭 · 최저)', measured: `${n1(m.impedanceNominal)} Ω · 최저 ${n1(m.impedanceMin)} Ω` },
    { kind: 'power', label: '연속 정격 출력', measured: `${Math.round(m.powerRms)} W` },
    { kind: 'maxSpl', label: '최대 음압 (1 m 연속)', measured: `${n1(m.maxSpl)} dB` },
    { kind: 'thd', label: '왜곡 (90 dB, 가장 나쁜 곳)', measured: `${Number(m.thdAt90.toFixed(2))} %` },
    { kind: 'weight', label: '무게 (한 짝)', measured: `${n1(m.weightKg)} kg` },
    { kind: 'crossover', label: '크로스오버', measured: m.crossoverHz.length ? m.crossoverHz.map(hzText).join(', ') : '없음' },
    ...(m.subwoofer ? subRows(m) : [{ kind: null, label: '청취창 고르기 (표준편차)', measured: `±${n1(m.listeningWindowSd)} dB` }]),
  ]
}

/** 서브우퍼: 청취창 대신 서브 기준 값 (src/game/measure.ts 머리 주석) */
function subRows(m: MeasuredSheet): { readonly kind: null; readonly label: string; readonly measured: string }[] {
  const out: { readonly kind: null; readonly label: string; readonly measured: string }[] = []
  if (m.passband && m.passbandSd !== undefined)
    out.push({ kind: null, label: `통과대역 고르기 (${hzText(m.passband[0])} – ${hzText(m.passband[1])})`, measured: `±${n1(m.passbandSd)} dB` })
  if (m.lfMaxSpl !== undefined) out.push({ kind: null, label: '저역 최대 음압 (20–63 Hz 평균)', measured: `${n1(m.lfMaxSpl)} dB` })
  if (m.lfThdAt90 !== undefined) out.push({ kind: null, label: '저역 왜곡 (90 dB)', measured: `${Number(m.lfThdAt90.toFixed(2))} %` })
  return out
}

const isSpec = (c: ProductRelease['report']['verdicts'][number]['claim']): c is SpecClaim => 'kind' in c

export function ReviewView({ release, companyName }: { readonly release: ProductRelease; readonly companyName?: string }) {
  const { draft, report, scene } = release
  const { review, scores, cost, measured, verdicts } = report
  const units = draft.units
  const unitCost = cost.total * units
  const ratio = unitCost > 0 ? draft.price / unitCost : null
  const hidden = (Object.keys(draft.sheet.graphs) as (keyof PublishedGraphs)[]).filter((k) => !draft.sheet.graphs[k])
  const lines = cost.lines.length
    ? cost.lines
    : [
        { label: '유닛', cost: cost.drivers },
        { label: '크로스오버', cost: cost.crossover },
        { label: '상자', cost: cost.cabinet },
        { label: '앰프·DSP', cost: cost.electronics },
        { label: '조립·검사', cost: cost.labor },
      ].filter((l) => l.cost > 0)
  const counts = verdicts.reduce<Record<ClaimVerdictKind, number>>((a, v) => ({ ...a, [v.verdict]: a[v.verdict] + 1 }), { true: 0, misleading: 0, false: 0, unverifiable: 0 })
  const missing = report.missingClaims ?? []
  const hasProsCons = !!(review.pros?.length || review.cons?.length)
  const hasAudience = !!(review.forWhom?.length || review.avoidIf?.length)

  return (
    <article className="gm-review">
      <EditorHelpTip topic="reviewHeadline">
        {(h) => (
          <header className="gm-review-head">
            <p className="gm-kicker">
              측정 리뷰 · {companyName ? `${companyName} ` : ''}
              <strong>{draft.name}</strong> · {formatWon(draft.price)} ({UNITS_LABEL[units]}) · {releaseDate(release.releasedAt)}
              {review.reviewer && (
                <>
                  {' '}
                  · 글 {review.reviewer.name} ({review.reviewer.title})
                </>
              )}
            </p>
            <h3 className="gm-headline">“{review.headline}”</h3>
            {review.summary && <p className="gm-review-summary">{review.summary}</p>}
            <div className="gm-review-stars">
              <Stars stars={review.stars} />
              {review.verdictLine && <span className="gm-verdict-line">{review.verdictLine}</span>}
              {h.button}
            </div>
            {h.panel}
          </header>
        )}
      </EditorHelpTip>

      <div className="gm-review-body">
        <div className="gm-review-text">
          {review.paragraphs.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
          {hidden.length > 0 && <p className="gm-aside">공개하지 않은 그래프: {hidden.map((k) => GRAPH_LABEL[k]).join(', ')}</p>}
          {missing.length > 0 && <p className="gm-aside">스펙표에 안 적은 기본 항목: {missing.map((k) => CLAIM_KIND_LABEL[k]).join(', ')}</p>}
        </div>

        <div className="gm-col">
          {review.highlights && review.highlights.length > 0 && (
            <Section title="측정 하이라이트" help="reviewHighlights">
              <Bullets items={review.highlights} className="gm-highlights" />
            </Section>
          )}
          <Section title="점수" help="reviewScores">
            <div className="gm-scores">
              <ScoreBar label="성능" help="scoreSpec" value={scores.spec} cut={SPEC_GRADE} />
              <ScoreBar label="철의 법칙" help="scoreIronLaw" value={scores.ironLaw} />
              <ScoreBar label="현실성" help="scoreRealism" value={scores.realism} />
              <ScoreBar label="정직도" help="scoreHonesty" value={scores.honesty} />
              <ScoreBar label="가격 적당" help="scorePrice" value={scores.price} />
            </div>
          </Section>
        </div>
      </div>

      {(hasProsCons || hasAudience) && (
        <div className="gm-review-lists">
          {hasProsCons && (
            <Section title="장점과 단점" help="reviewProsCons">
              <div className="gm-listpair">
                <ListBlock title="좋은 점" mark="+" tone="good" items={review.pros} />
                <ListBlock title="아쉬운 점" mark="−" tone="bad" items={review.cons} />
              </div>
            </Section>
          )}
          {hasAudience && (
            <Section title="누구에게 맞나" help="reviewAudience">
              <div className="gm-listpair">
                <ListBlock title="이런 분께" mark="✓" tone="good" items={review.forWhom} />
                <ListBlock title="이런 분은 피하세요" mark="✗" tone="bad" items={review.avoidIf} />
              </div>
            </Section>
          )}
        </div>
      )}

      {review.caughtLies && review.caughtLies.length > 0 && (
        <Section title="들통난 거짓" help="reviewLies">
          <Bullets items={review.caughtLies} className="gm-lies" />
        </Section>
      )}

      <Section title="주장별 판정" help="verdictTable">
        {verdicts.length === 0 ? (
          <p className="ed-hint">리뷰어가 따로 판정한 주장이 없습니다.</p>
        ) : (
          <>
            <p className="gm-verdict-sum">
              {(Object.keys(VERDICT_BADGE) as ClaimVerdictKind[]).map((k) => (
                <span key={k} className={`gm-badge gm-badge-${k}`}>
                  <span aria-hidden="true">{VERDICT_BADGE[k].mark}</span> {VERDICT_BADGE[k].text} {counts[k]}
                </span>
              ))}
            </p>
            <div className="gm-table-wrap">
              <table className="gm-table gm-verdicts">
                <caption className="ed-visually-hidden">주장별 판정</caption>
                <thead>
                  <tr>
                    <th scope="col">주장</th>
                    <th scope="col">판정</th>
                    <th scope="col">리뷰어 한 줄</th>
                    <th scope="col" className="gm-num">
                      벌점
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {verdicts.map((v, i) => (
                    <tr key={i}>
                      <th scope="row">{isSpec(v.claim) ? claimText(v.claim, scene) : `광고: ${adText(v.claim)}`}</th>
                      <td>
                        <span className={`gm-badge gm-badge-${v.verdict}`}>
                          <span aria-hidden="true">{VERDICT_BADGE[v.verdict].mark}</span> {VERDICT_BADGE[v.verdict].text}
                        </span>
                      </td>
                      <td>{v.note}</td>
                      <td className="gm-num">{v.penalty > 0 ? `−${n1(v.penalty)}` : '0'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>

      <Section title="내 스펙표 대 리뷰어가 잰 값" help="measuredCompare">
        <div className="gm-table-wrap">
          <table className="gm-table gm-compare">
            <caption className="ed-visually-hidden">내 스펙표와 리뷰어 측정값</caption>
            <thead>
              <tr>
                <th scope="col">항목</th>
                <th scope="col">내 스펙표</th>
                <th scope="col">리뷰어가 잰 값</th>
              </tr>
            </thead>
            <tbody>
              {compareRows(measured).map((r) => {
                const mine = r.kind ? draft.sheet.claims.find((c) => c.kind === r.kind) : undefined
                return (
                  <tr key={r.label}>
                    <th scope="row">{r.label}</th>
                    <td className={mine ? undefined : 'gm-dim'}>{r.kind === null ? '스펙표에 없는 항목' : mine ? claimValueText(mine) : '안 적음'}</td>
                    <td>{r.measured}</td>
                  </tr>
                )
              })}
              {draft.sheet.claims
                .filter((c) => c.kind === 'driverSize' || c.kind === 'material')
                .map((c, i) => (
                  <tr key={`u${i}`}>
                    <th scope="row">{claimHead(c, scene)}</th>
                    <td>{claimValueText(c)}</td>
                    <td className="gm-dim">판정 표를 보세요</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="gm-review-money">
        <Section title="원가 (한 짝)" help="costTable">
          <table className="gm-table gm-cost">
            <caption className="ed-visually-hidden">원가 내역</caption>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <th scope="row">{l.label}</th>
                  <td className="gm-num">{formatWon(l.cost)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">합계 (한 짝)</th>
                <td className="gm-num">{formatWon(cost.total)}</td>
              </tr>
            </tfoot>
          </table>
        </Section>
        <Section title="가격 대비" help="priceVsCost">
          <dl className="gm-dl">
            <dt>가격 ({UNITS_LABEL[units]})</dt>
            <dd>{formatWon(draft.price)}</dd>
            <dt>원가 ({UNITS_LABEL[units]})</dt>
            <dd>{formatWon(unitCost)}</dd>
            <dt>남는 돈</dt>
            <dd className={draft.price - unitCost < 0 ? 'gm-loss' : undefined}>
              {draft.price - unitCost < 0 ? '손해 ' : ''}
              {formatWon(draft.price - unitCost)}
            </dd>
            <dt>가격 ÷ 원가</dt>
            <dd className="gm-ratio">{ratio === null ? '원가 정보 없음' : `${ratio.toFixed(1)}배`}</dd>
          </dl>
        </Section>
      </div>
    </article>
  )
}
