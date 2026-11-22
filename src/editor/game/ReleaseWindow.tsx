/**
 * 출시 창: 제품 정보 (이름·가격·판매 단위) + 스펙표 편집 (시작은 autoSheet = 정직) + 그래프 공개 + 광고 문구 → "출시하기".
 * 측정·판정은 useReleaseJob (작업 스레드, 수 초, 취소 가능). 끝나면 리뷰를 이 창에서 보여 주고 회사 기록에 남긴다.
 * 판정 숫자는 만들지 않는다 (src/game judgeRelease). 정직값과 다른 칸은 정보로만 알린다.
 */
import { useEffect, useMemo, useState } from 'react'
import { AD_CATALOG, pastReleases, type CompanyState, type MeasuredSheet, type ProductDraft, type ProductRelease, type ReleaseReport, type SpecSheet } from '../../game'
import type { SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { CheckField, FieldGroup, NumberField, SelectField, TextField } from '../panels/fields'
import type { Unit } from '../panels/units'
import { ClaimEditor } from './ClaimEditor'
import { UNITS_LABEL } from './companyOps'
import { FoundCompanyForm } from './CompanyWindow'
import { HelpButton, PriceField } from './gameFields'
import type { ReleaseReply } from './releaseJob'
import { ReviewView } from './ReviewView'
import {
  addableClaims,
  addClaim,
  draftProblems,
  formatWon,
  honestFor,
  removeClaim,
  resetClaim,
  resetHonest,
  setAd,
  setAdValue,
  setClaim,
  setGraph,
  claimDiffs,
} from './sheetOps'
import { useReleaseJob } from './useReleaseJob'

interface Props {
  readonly scene: SpeakerScene
  readonly company: CompanyState | null
  readonly onFound: (name: string) => void
  /** 판정 결과를 회사 기록에 (실패하면 Error) */
  readonly onReleased: (x: { draft: ProductDraft; scene: SpeakerScene; report: ReleaseReport }) => ProductRelease
}

interface Honest {
  readonly scene: SpeakerScene
  readonly sheet: SpecSheet
  readonly measured: MeasuredSheet
}

const AD_IDS = () => Object.keys(AD_CATALOG)

export function ReleaseWindow(p: Props) {
  const [honest, setHonest] = useState<Honest | null>(null)
  const [sheet, setSheet] = useState<SpecSheet | null>(null)
  const [name, setName] = useState(() => p.scene.name || '이름 없는 스피커')
  const [price, setPrice] = useState(300_000)
  const [units, setUnits] = useState<1 | 2>(2)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<ProductRelease | null>(null)
  const [judging, setJudging] = useState<{ scene: SpeakerScene; draft: ProductDraft } | null>(null)
  // 창을 열 때의 설계부터 잰다 (아래 effect)
  const [firstScene] = useState(p.scene)
  const [measuring, setMeasuring] = useState<SpeakerScene | null>(firstScene)
  const [addKey, setAddKey] = useState('')

  const job = useReleaseJob((r: ReleaseReply) => {
    if (r.kind === 'error') {
      setError(`계산하지 못했습니다: ${r.message}`)
      setJudging(null)
      setMeasuring(null)
      return
    }
    if (r.kind === 'measure') {
      const scene = measuring ?? p.scene
      setHonest({ scene, sheet: r.sheet, measured: r.measured })
      setSheet((s) => s ?? resetHonest(r.sheet))
      setMeasuring(null)
      return
    }
    const j = judging
    setJudging(null)
    if (!j) return
    try {
      setDone(p.onReleased({ draft: j.draft, scene: j.scene, report: r.report }))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  })

  const measure = (scene: SpeakerScene) => {
    setError(null)
    setMeasuring(scene)
    job.run({ kind: 'measure', scene })
  }

  // 창을 열면 정직한 스펙표부터 잰다
  const { run } = job
  useEffect(() => {
    run({ kind: 'measure', scene: firstScene })
  }, [run, firstScene])

  const addable = useMemo(
    () => (sheet && honest ? addableClaims(sheet, honest.sheet, honest.measured, p.scene) : []),
    [sheet, honest, p.scene],
  )

  const apply = (f: (s: SpecSheet) => SpecSheet) => {
    if (!sheet) return
    try {
      setSheet(f(sheet))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const problems = draftProblems({ name, price })
  const busy = job.state.running !== null
  const release = () => {
    if (!sheet || problems.length > 0 || !p.company) return
    const draft: ProductDraft = { name: name.trim(), price, units, sheet }
    setError(null)
    setJudging({ scene: p.scene, draft })
    job.run({ kind: 'judge', scene: p.scene, draft, history: pastReleases(p.company) })
  }

  if (done)
    return (
      <div className="gm-release">
        <ReviewView release={done} companyName={p.company?.name} />
        <div className="ed-actions gm-sticky-actions">
          <HelpButton help="releaseBackToEdit" onClick={() => setDone(null)}>
            스펙표 고치기
          </HelpButton>
        </div>
      </div>
    )

  const changed = sheet && honest ? sheet.claims.filter((c) => claimDiffs(c, honestFor(c, honest.sheet)).length > 0).length : 0
  const stale = honest !== null && honest.scene !== p.scene

  return (
    <div className="gm-release">
      {busy && (
        <EditorHelpTip topic="releaseProgress">
          {(h) => (
            <div className="gm-progress" role="status">
              <p>
                {job.state.running === 'judge' ? '리뷰어가 제품을 사서 재는 중…' : '정직한 스펙표를 재는 중…'} {job.state.elapsed.toFixed(1)} 초
                {job.state.worker ? '' : ' (메인 스레드)'}
                {job.state.progress && ` · ${job.state.progress.stage} (${Math.min(job.state.progress.done + 1, job.state.progress.total)}/${job.state.progress.total})`}
                {h.button}
              </p>
              {job.state.progress ? (
                <progress aria-label="측정 진행" max={job.state.progress.total} value={job.state.progress.done} />
              ) : (
                <progress aria-label="측정 진행" />
              )}
              {h.panel}
              <HelpButton
                help="releaseCancel"
                onClick={() => {
                  job.cancel()
                  setJudging(null)
                  setMeasuring(null)
                }}
              >
                취소
              </HelpButton>
            </div>
          )}
        </EditorHelpTip>
      )}
      {error && (
        <p className="ed-field-error gm-error" role="alert">
          {error}
        </p>
      )}

      <div className="gm-release-grid">
        <div className="gm-col">
          <section className="gm-section">
            <h4 className="gm-section-title">제품</h4>
            <TextField label="제품 이름" help="productName" value={name} onCommit={setName} />
            <PriceField value={price} onCommit={setPrice} />
            <SelectField
              label="판매 단위"
              help="productUnits"
              value={String(units) as '1' | '2'}
              options={[
                { value: '1', label: UNITS_LABEL[1] },
                { value: '2', label: UNITS_LABEL[2] },
              ]}
              onChange={(v) => setUnits(v === '1' ? 1 : 2)}
            />
            <p className="ed-hint">
              {formatWon(price)} · {UNITS_LABEL[units]}
              {units === 2 ? ` (한 짝 ${formatWon(price / 2)})` : ''}
            </p>
          </section>

          {sheet && (
            <>
              <FieldGroup legend="그래프 공개" help="publishGraphs">
                <CheckField label="주파수 응답" help="graphResponse" checked={sheet.graphs.response} onChange={(v) => apply((s) => setGraph(s, 'response', v))} />
                <CheckField label="임피던스" help="graphImpedance" checked={sheet.graphs.impedance} onChange={(v) => apply((s) => setGraph(s, 'impedance', v))} />
                <CheckField label="왜곡" help="graphDistortion" checked={sheet.graphs.distortion} onChange={(v) => apply((s) => setGraph(s, 'distortion', v))} />
                <CheckField label="지향성" help="graphDirectivity" checked={sheet.graphs.directivity} onChange={(v) => apply((s) => setGraph(s, 'directivity', v))} />
              </FieldGroup>

              <FieldGroup legend="광고 문구" help="adCopy">
                <ul className="gm-ads">
                  {AD_IDS().map((id) => {
                    const def = AD_CATALOG[id]
                    const ad = sheet.ads.find((a) => a.id === id)
                    const inputId = `gm-ad-${id}`
                    return (
                      <li key={id} className={ad ? 'gm-ad gm-ad-on' : 'gm-ad'}>
                        <span className="gm-ad-check">
                          <input id={inputId} type="checkbox" checked={!!ad} onChange={(e) => apply((s) => setAd(s, id, e.target.checked))} />
                          <label htmlFor={inputId}>“{def.text.replace('{v}', def.valueLabel ? '○' : '')}”</label>
                        </span>
                        <span className="gm-ad-meaning">{def.meaning}</span>
                        {ad && def.valueLabel && (
                          <NumberField
                            label="문구 숫자"
                            help="adValue"
                            value={ad.value ?? 0}
                            unit={{ label: def.valueLabel, factor: 1 } satisfies Unit}
                            min={0}
                            max={1e9}
                            digits={1}
                            onCommit={(v) => apply((s) => setAdValue(s, id, v))}
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              </FieldGroup>
            </>
          )}
        </div>

        <div className="gm-col gm-col-sheet">
          <EditorHelpTip topic="specSheet">
            {(h) => (
              <section className="gm-section">
                <h4 className="gm-section-title">
                  스펙표
                  {h.button}
                  <span className="gm-sheet-state">{sheet ? (changed ? `◆ 정직값과 다른 줄 ${changed}개` : '정직한 스펙표') : ''}</span>
                </h4>
                {h.panel}
                {stale && (
                  <div className="gm-note">
                    <p>창을 연 뒤 설계가 바뀌었습니다. 아래 정직값은 바뀌기 전 설계입니다.</p>
                    <HelpButton help="sheetRemeasure" disabled={busy} onClick={() => measure(p.scene)}>
                      다시 재기
                    </HelpButton>
                  </div>
                )}
                {!sheet ? (
                  busy ? (
                    <p className="ed-hint">리뷰어 기준으로 정직한 스펙표를 재고 있습니다…</p>
                  ) : (
                    <div className="gm-note">
                      <p>정직한 스펙표를 아직 재지 않았습니다.</p>
                      <HelpButton help="sheetRemeasure" onClick={() => measure(p.scene)}>
                        다시 재기
                      </HelpButton>
                    </div>
                  )
                ) : (
                  <>
                    <EditorHelpTip topic="honestMark">
                      {(hm) => (
                        <p className="ed-hint gm-legend">
                          ◆ 표시 줄 아래 작은 글씨 = 정직하게 적었을 때의 값 (판정은 출시 뒤)
                          {hm.button}
                          {hm.panel}
                        </p>
                      )}
                    </EditorHelpTip>
                    <ul className="gm-claims">
                      {sheet.claims.map((c, i) => (
                        <ClaimEditor
                          key={`${c.kind}:${'connectorId' in c ? c.connectorId : ''}`}
                          claim={c}
                          honest={honest ? honestFor(c, honest.sheet) : undefined}
                          scene={p.scene}
                          onChange={(n) => apply((s) => setClaim(s, i, n))}
                          onRemove={() => apply((s) => removeClaim(s, i))}
                          onReset={() => honest && apply((s) => resetClaim(s, i, honest.sheet))}
                        />
                      ))}
                    </ul>
                    {addable.length > 0 && (
                      <EditorHelpTip topic="claimAdd">
                        {(ha) => (
                          <div className="gm-add">
                            <label htmlFor="gm-add-claim">주장 추가</label>
                            {ha.button}
                            <select id="gm-add-claim" value={addKey} onChange={(e) => setAddKey(e.target.value)}>
                              <option value="">고르기…</option>
                              {addable.map((a) => (
                                <option key={a.key} value={a.key}>
                                  {a.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!addable.some((a) => a.key === addKey)}
                              onClick={() => {
                                const a = addable.find((x) => x.key === addKey)
                                if (a) apply((s) => addClaim(s, a.claim))
                                setAddKey('')
                              }}
                            >
                              더하기
                            </button>
                            {ha.panel}
                          </div>
                        )}
                      </EditorHelpTip>
                    )}
                    <div className="ed-actions">
                      <HelpButton help="sheetResetHonest" disabled={!honest} onClick={() => honest && apply(() => resetHonest(honest.sheet))}>
                        정직하게 되돌리기
                      </HelpButton>
                    </div>
                  </>
                )}
              </section>
            )}
          </EditorHelpTip>
        </div>
      </div>

      <div className="gm-submit">
        {!p.company ? (
          <FoundCompanyForm intro="출시하려면 회사가 있어야 합니다. 먼저 회사 이름을 정하세요." onFound={p.onFound} />
        ) : (
          <>
            {problems.length > 0 && (
              <ul className="gm-problems" aria-label="출시 전에 고칠 것">
                {problems.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            )}
            <p className="ed-hint">
              {p.company.name} 이름으로 냅니다. 측정은 지금 설계 ({p.scene.name}) 로 합니다.
            </p>
            <HelpButton help="releaseSubmit" primary disabled={!sheet || busy || problems.length > 0} onClick={release}>
              출시하기
            </HelpButton>
          </>
        )}
      </div>
    </div>
  )
}
