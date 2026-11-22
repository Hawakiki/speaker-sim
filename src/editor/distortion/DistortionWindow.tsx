/**
 * 왜곡 창 (클리펠식 큰 신호 측정): THD·HD2·HD3 (레벨별), 출력 눌림, 최대 음압 한계, 혼변조 스펙트럼, 코일 온도 표.
 * 정보만 보여 준다 (자동 리미터·자동 EQ 없음, 무엇을 고치라는 답도 없음).
 * 계산은 useDistortion (작업 스레드, 장면 변경 뒤 지연), 계산 중에는 이전 결과를 흐리게.
 */
import { memo, useMemo, useState, type ReactNode } from 'react'
import type { DistortionResult, ImdResult } from '../../scene/klippel'
import type { SpeakerScene } from '../../scene/types'
import { formatHz } from '../../ui/format'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import type { SpaceMode } from '../response/compute'
import { EditorChart, type EdSeries } from '../response/EditorChart'
import { colorIds, OTHER_COLOR, slotColor, TOTAL_COLOR, wayName } from '../response/series'
import { IMD_F1_CHOICES, IMD_F2_CHOICES } from './compute'
import { useDistortion } from './useDistortion'

interface Props {
  readonly scene: SpeakerScene
  readonly space: SpaceMode
}

/** 레벨 색: 순차 램프 (큰 레벨 = 더 눈에 띄는 쪽) */
const LEVEL_COLORS = ['var(--ed-seq-7)', 'var(--ed-seq-4)', 'var(--ed-seq-1)']
const levelColor = (i: number) => LEVEL_COLORS[Math.min(i, LEVEL_COLORS.length - 1)]

const SPACE_TEXT = { halfSpace: '반공간 (무한 배플)', freeSpaceDiffraction: '자유 공간 + 배플 회절' } as const

export function DistortionWindow(p: Props) {
  const [imd, setImd] = useState<{ f1: number; f2: number } | null>(null)
  const st = useDistortion({ scene: p.scene, space: p.space, imd: imd ?? undefined })
  const last = st.last
  const stale = st.busy || st.problems !== null

  return (
    <div className="ed-dir ed-dist">
      <EditorHelpTip topic="distStatus">
        {(h) => (
          <>
            <p className="ed-hint ed-resp-status" role="status">
              {last
                ? `청취 위치 · ${SPACE_TEXT[last.space]} · 1 W = 2.83 V · 계산 ${(last.result.ms / 1000).toFixed(1)} 초 (${st.worker ? '작업 스레드' : '메인 스레드'})`
                : st.problems
                  ? '계산할 수 없습니다'
                  : `계산 중… ${Math.round(st.progress * 100)} %`}
              {last && st.busy ? ` · 다시 계산 중… ${Math.round(st.progress * 100)} %` : ''}
              {h.button}
            </p>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {st.problems && (
        <div className="ed-resp-problem" role="alert">
          <strong>계산하지 않음</strong> — 장면에 문제가 있습니다{last ? '. 마지막 결과를 흐리게 보여 줍니다' : ''}.
          <ul>
            {st.problems.slice(0, 3).map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      {last && <DistortionCharts result={last.result} scene={p.scene} stale={stale} imd={imd} onImd={setImd} />}
    </div>
  )
}

const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(x < 0.01 ? 2 : 1)} %` : '—')
const dbOf = (x: number) => (x > 0 ? 20 * Math.log10(x) : NaN)
const db1 = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} dB` : '—')

const LIMIT_TEXT = { excursion: '편심', thermal: '코일 열', coilDeath: '코일 사망', port: '포트 바람' } as const

/** 코일 사망 칸은 THD 대신 빈칸 (그래프 끊김) */
const aliveDb = (L: DistortionResult['levels'][number], values: Float64Array) => Float64Array.from(values, (v, k) => (L.coilDeath[k] >= 0 ? NaN : dbOf(v)))

/** 레벨별 코일 사망 칸 요약: "100 W: 2–5 kHz (트위터)" */
function deathSummary(r: DistortionResult, scene: SpeakerScene): string[] {
  return r.levels.flatMap((L) => {
    const ks = Array.from(L.coilDeath.keys()).filter((k) => L.coilDeath[k] >= 0)
    if (ks.length === 0) return []
    const who = [...new Set(ks.map((k) => wayName(scene, r.drivers[L.coilDeath[k]].id)))].join(', ')
    const lo = formatHz(r.tones[ks[0]])
    const hi = formatHz(r.tones[ks[ks.length - 1]])
    return [`${L.watts} W: ${lo === hi ? lo : `${lo}–${hi}`} Hz 중 ${ks.length}칸 (${who})`]
  })
}

const DistortionCharts = memo(function DistortionCharts(p: {
  result: DistortionResult
  scene: SpeakerScene
  stale: boolean
  imd: { f1: number; f2: number } | null
  onImd: (v: { f1: number; f2: number } | null) => void
}) {
  const r = p.result
  const [hover, setHover] = useState<number | null>(null)
  const [imdHover, setImdHover] = useState<number | null>(null)
  const [level, setLevel] = useState(Math.min(1, r.levels.length - 1))
  const [table, setTable] = useState(false)
  const h = hover !== null && hover < r.tones.length ? hover : null
  const li = Math.min(level, r.levels.length - 1)

  const thdSeries: EdSeries[] = useMemo(
    () =>
      r.levels.map((L, i) => ({
        key: `thd${i}`,
        label: `THD ${L.watts} W`,
        color: levelColor(i),
        values: aliveDb(L, L.thd),
        tone: i === li ? 'strong' : 'normal',
      })),
    [r, li],
  )
  const hdSeries: EdSeries[] = useMemo(() => {
    const L = r.levels[li]
    return [
      { key: 'hd2', label: `2차 (${L.watts} W)`, color: slotColor(0), values: aliveDb(L, L.hd2), endLabel: true },
      { key: 'hd3', label: `3차 (${L.watts} W)`, color: slotColor(1), values: aliveDb(L, L.hd3), endLabel: true },
      { key: 'thd', label: `THD (${L.watts} W)`, color: TOTAL_COLOR, values: aliveDb(L, L.thd), tone: 'strong', endLabel: true },
    ]
  }, [r, li])
  const deaths = useMemo(() => deathSummary(r, p.scene), [r, p.scene])
  const compSeries: EdSeries[] = useMemo(
    () =>
      r.levels.map((L, i) => ({
        key: `c${i}`,
        label: `${L.watts} W`,
        color: levelColor(i),
        values: L.compressionNl.map((v, k) => v + L.compressionThermal[k]),
        tone: i === li ? 'strong' : 'normal',
        endLabel: true,
      })),
    [r, li],
  )
  const maxSeries: EdSeries[] = useMemo(() => {
    const m = r.maxSpl
    // 색 = 연결체·웨이 엔티티 색 (응답 패널과 같은 기본 순서)
    const ids = colorIds(p.scene)
    const color = (id: string) => {
      const k = ids.indexOf(id)
      return k >= 0 && k < 8 ? slotColor(k) : OTHER_COLOR
    }
    const out: EdSeries[] = m.limits.map((l, i) => ({
      key: `l${i}`,
      label: `${wayName(p.scene, l.id)} ${LIMIT_TEXT[l.kind]}`,
      color: color(l.id),
      values: l.spl,
      tone: 'muted',
      dashed: l.kind !== 'excursion',
    }))
    out.push({ key: 'env', label: '최대 음압 (선형 한계)', color: TOTAL_COLOR, values: m.envelope, tone: 'strong', endLabel: true })
    out.push({ key: 'eng', label: '그 입력의 실제 음압', color: TOTAL_COLOR, values: m.engine, dashed: true, endLabel: true })
    return out
  }, [r, p.scene])
  const imdRes: ImdResult | undefined = r.imd[Math.min(li, r.imd.length - 1)]
  const imdSeries: EdSeries[] = useMemo(
    () =>
      imdRes
        ? [
            { key: 'off', label: '도플러 뺌', color: slotColor(2), values: imdRes.spectrumNoDoppler, dashed: true },
            { key: 'on', label: '전체', color: TOTAL_COLOR, values: imdRes.spectrum, tone: 'strong' },
          ]
        : [],
    [imdRes],
  )

  const dom = useMemo(() => {
    let thdMax = -40
    for (const L of r.levels) for (const v of L.thd) if (v > 0) thdMax = Math.max(thdMax, 20 * Math.log10(v))
    let cMin = -1
    for (const L of r.levels) L.compressionNl.forEach((v, k) => (cMin = Math.min(cMin, v + L.compressionThermal[k])))
    const env = r.maxSpl.envelope.filter(Number.isFinite)
    const top = Math.ceil((Math.max(...env, ...r.maxSpl.engine.filter(Number.isFinite)) + 5) / 10) * 10
    const im = imdRes ? Math.max(...imdRes.spectrum) : 100
    return {
      thd: [-100, Math.max(0, Math.ceil(thdMax / 10) * 10)] as const,
      comp: [Math.floor(cMin - 0.5), 1] as const,
      max: [top - 60, top] as const,
      imd: [Math.ceil(im / 10) * 10 - 90, Math.ceil(im / 10) * 10 + 5] as const,
    }
  }, [r, imdRes])

  const auto = p.imd === null
  const f1 = imdRes?.f1 ?? 100
  const f2 = p.imd?.f2 ?? (imdRes ? Math.round(imdRes.f2 - imdRes.f1 / 2) : 1000)

  return (
    <div className={p.stale ? 'ed-resp-body stale' : 'ed-resp-body'}>
      <EditorHelpTip topic="distLevel">
        {(hp) => (
          <fieldset className="ed-tool ed-dist-levels">
            <legend>강조할 레벨</legend>
            {r.levels.map((L, i) => (
              <label key={L.watts}>
                <input type="radio" name="dist-level" checked={i === li} onChange={() => setLevel(i)} />
                {L.watts} W ({L.volts.toFixed(1)} V)
              </label>
            ))}
            {hp.button}
            {hp.panel}
          </fieldset>
        )}
      </EditorHelpTip>

      <div className="ed-readouts" aria-live="polite">
        <div className="ed-read-group">
          <h3>주파수</h3>
          <ul>
            <li>
              <strong>{h !== null ? `${formatHz(r.tones[h])} Hz` : '—'}</strong>
            </li>
          </ul>
        </div>
        <div className="ed-read-group">
          <h3>THD</h3>
          <ul>
            {r.levels.map((L, i) => (
              <Read
                key={L.watts}
                color={levelColor(i)}
                label={`${L.watts} W`}
                value={h === null ? '—' : L.coilDeath[h] >= 0 ? `코일 사망 (${wayName(p.scene, r.drivers[L.coilDeath[h]].id)})` : pct(L.thd[h])}
              />
            ))}
          </ul>
        </div>
        <div className="ed-read-group">
          <h3>출력 눌림</h3>
          <ul>
            {r.levels.map((L, i) => (
              <Read key={L.watts} color={levelColor(i)} label={`${L.watts} W`} value={h !== null ? db1(L.compressionNl[h] + L.compressionThermal[h]) : '—'} />
            ))}
          </ul>
        </div>
        <div className="ed-read-group">
          <h3>최대 음압</h3>
          <ul>
            <Read
              color={TOTAL_COLOR}
              label={h !== null && r.maxSpl.limiting[h] >= 0 ? `${wayName(p.scene, r.maxSpl.limits[r.maxSpl.limiting[h]].id)} ${LIMIT_TEXT[r.maxSpl.limits[r.maxSpl.limiting[h]].kind]} 한계` : '한계'}
              value={h !== null ? db1(r.maxSpl.envelope[h]) : '—'}
            />
          </ul>
        </div>
      </div>

      <div className="ed-chart-grid">
        <div className="ed-chart-cell">
          <EditorHelpTip topic="distThd">
            {(help) => (
              <EditorChart
                title="THD (기본파 대비)"
                unit="dB"
                freqs={r.tones}
                series={thdSeries}
                domain={dom.thd}
                hoverIndex={h}
                onHover={setHover}
                height={240}
                help={help}
                legend="static"
                references={[
                  { value: -20, label: '10 %' },
                  { value: -40, label: '1 %' },
                  { value: -60, label: '0.1 %' },
                ]}
              />
            )}
          </EditorHelpTip>
          {deaths.length > 0 && (
            <EditorHelpTip topic="distCoilDeath">
              {(hp) => (
                <p className="ed-hint ed-tool ed-dist-hot">
                  코일 사망 (계속 틀면 탐 — THD 를 그리지 않음): {deaths.join(' · ')}
                  {hp.button}
                  {hp.panel}
                </p>
              )}
            </EditorHelpTip>
          )}
        </div>
        <div className="ed-chart-cell">
          <EditorHelpTip topic="distHarmonics">
            {(help) => (
              <EditorChart
                title={`고조파 (${r.levels[li].watts} W)`}
                unit="dB"
                freqs={r.tones}
                series={hdSeries}
                domain={dom.thd}
                hoverIndex={h}
                onHover={setHover}
                height={240}
                help={help}
                references={[{ value: -40, label: '1 %' }]}
              />
            )}
          </EditorHelpTip>
        </div>
        <div className="ed-chart-cell">
          <EditorHelpTip topic="distCompression">
            {(help) => (
              <EditorChart
                title="출력 눌림 (비선형 + 코일 열)"
                unit="dB"
                freqs={r.tones}
                series={compSeries}
                domain={dom.comp}
                hoverIndex={h}
                onHover={setHover}
                height={240}
                help={help}
                references={[{ value: 0, label: '0 dB = 눌림 없음' }]}
              />
            )}
          </EditorHelpTip>
        </div>
        <div className="ed-chart-cell">
          <EditorHelpTip topic="distMaxSpl">
            {(help) => (
              <EditorChart
                title="최대 음압 (청취 위치)"
                unit="dB SPL"
                freqs={r.tones}
                series={maxSeries}
                domain={dom.max}
                hoverIndex={h}
                onHover={setHover}
                height={240}
                help={help}
                legend="static"
              />
            )}
          </EditorHelpTip>
          <ul className="ed-spl-legend ed-dir-terms" aria-label="큰 신호 용어 (설명 버튼)">
            <Term topic="distXmax" label="Xmax (클리펠 정의)" />
            <Term topic="distCoilTemp" label="보이스 코일 온도" />
          </ul>
        </div>
        {imdRes && (
          <div className="ed-chart-cell ed-chart-cell-wide">
            <EditorHelpTip topic="distImd">
              {(help) => (
                <EditorChart
                  title={`혼변조 옆띠 f₂ ± k·f₁ — ${formatHz(imdRes.f1)} Hz + ${formatHz(imdRes.f2)} Hz (${imdRes.watts} W, 4 : 1)`}
                  unit="dB SPL"
                  freqs={imdRes.freqs}
                  series={imdSeries}
                  domain={dom.imd}
                  hoverIndex={imdHover}
                  onHover={setImdHover}
                  height={220}
                  help={help}
                  legend="static"
                  markers={[{ f: imdRes.f2, label: 'f₂', kind: 'design' }]}
                />
              )}
            </EditorHelpTip>
            <div className="ed-dist-imd-controls">
              <EditorHelpTip topic="distImdFreqs">
                {(hp) => (
                  <span className="ed-tool">
                    <label>
                      f₁{' '}
                      <select
                        value={auto ? 'auto' : String(f1)}
                        onChange={(e) => p.onImd(e.target.value === 'auto' ? null : { f1: Number(e.target.value), f2: p.imd?.f2 ?? f2 })}
                      >
                        <option value="auto">자동 ({formatHz(f1)} Hz)</option>
                        {IMD_F1_CHOICES.map((f) => (
                          <option key={f} value={f}>
                            {formatHz(f)} Hz
                          </option>
                        ))}
                      </select>
                    </label>{' '}
                    <label>
                      f₂{' '}
                      <select
                        value={auto ? 'auto' : String(f2)}
                        onChange={(e) => p.onImd(e.target.value === 'auto' ? null : { f1: p.imd?.f1 ?? f1, f2: Number(e.target.value) })}
                      >
                        <option value="auto">자동 ({formatHz(f2)} Hz)</option>
                        {IMD_F2_CHOICES.map((f) => (
                          <option key={f} value={f}>
                            {formatHz(f)} Hz
                          </option>
                        ))}
                      </select>
                    </label>
                    {hp.button}
                    {hp.panel}
                  </span>
                )}
              </EditorHelpTip>
              <EditorHelpTip topic="distDoppler">
                {(hp) => (
                  <p className="ed-hint ed-tool">
                    {imdRes.doppler
                      ? `도플러: ${wayName(p.scene, imdRes.doppler.wayId)} 위치가 ${formatHz(imdRes.f1)} Hz 로 흔들림 · β = ${imdRes.doppler.beta.toFixed(3)} → 옆띠 예측 ${imdRes.doppler.sidebandDb.toFixed(1)} dB`
                      : `도플러: ${formatHz(imdRes.f2)} Hz 를 내는 쪽이 움직이지 않습니다`}
                    {` · 2차 혼변조 ${pct(imdRes.d2)} (도플러 뺌 ${pct(imdRes.d2NoDoppler)}) · 3차 ${pct(imdRes.d3)}`}
                    {hp.button}
                    {hp.panel}
                  </p>
                )}
              </EditorHelpTip>
            </div>
          </div>
        )}
      </div>

      <div className="ed-tool">
        <button type="button" className="table-toggle" aria-expanded={table} onClick={() => setTable(!table)}>
          {table ? '코일 온도 표 닫기' : '코일 온도 표 보기'}
        </button>
      </div>
      {table && <CoilTable result={r} scene={p.scene} />}
    </div>
  )
})

/** 드라이버별 정격 입력·분홍 잡음 장시간 코일 온도 (레벨별) */
function CoilTable({ result, scene }: { result: DistortionResult; scene: SpeakerScene }) {
  return (
    <div className="ed-table-wrap" tabIndex={0} role="region" aria-label="코일 온도 표 (가로로 스크롤)">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">드라이버</th>
            <th scope="col">정격 입력</th>
            <th scope="col">Xmax</th>
            <th scope="col">정격 온도</th>
            <th scope="col">사망 온도</th>
            {result.levels.map((L) => (
              <th scope="col" key={L.watts}>
                코일 온도 {L.watts} W
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.drivers.map((d, k) => (
            <tr key={d.id}>
              <th scope="row">{wayName(scene, d.id)}</th>
              <td>
                {d.powerRating.toFixed(d.powerRating < 10 ? 1 : 0)} W{d.ratingDefault ? ' (크기로 어림)' : ''}
              </td>
              <td>{(d.xmax * 1000).toFixed(2)} mm</td>
              <td>{d.coilRatedC.toFixed(0)} °C</td>
              <td>
                {d.coilFailC.toFixed(0)} °C{d.failDefault ? ' (어림)' : ''}
              </td>
              {result.levels.map((L) => {
                const t = L.coilTempC[k]
                const dead = t >= d.coilFailC
                const hot = t > d.coilRatedC
                return (
                  <td key={L.watts} className={hot ? 'ed-dist-hot' : undefined}>
                    {dead ? `코일 사망 (${d.coilFailC.toFixed(0)} °C 에 닿음)` : `${t.toFixed(0)} °C${hot ? ' (정격 넘음)' : ''}`}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Term(p: { topic: EditorHelpKey; label: string }) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(h) => (
        <li className="ed-tool">
          <span>{p.label}</span>
          {h.button}
          {h.panel}
        </li>
      )}
    </EditorHelpTip>
  )
}

function Read(p: { color: string; label: string; value: ReactNode }) {
  return (
    <li>
      <strong className="ed-read-value">{p.value}</strong>
      <svg width="14" height="8" aria-hidden="true" className="ed-swatch">
        <line x1="1" x2="13" y1="4" y2="4" style={{ stroke: p.color }} strokeWidth={2} />
      </svg>
      <span>{p.label}</span>
    </li>
  )
}
