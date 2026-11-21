import { useMemo, useState, type ReactNode } from 'react'
import { PORT_NOISE_VELOCITY, type Evaluation } from './design'
import { FrequencyChart, type ChartSeries } from './FrequencyChart'
import { formatHz, interpLog, niceAxisMax, THIRD_OCTAVE } from './format'
import { HelpTipGroup } from './help/HelpTip'

interface Props {
  evaluation: Evaluation | null
  error: string | null
  Vg: number
  XmaxMm: number
  prXmaxMm: number
}

const max = (a: Float64Array) => a.reduce((m, v) => Math.max(m, v), -Infinity)

export function ResponsePanel({ evaluation, error, Vg, XmaxMm, prXmaxMm }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)

  const view = useMemo(() => {
    if (!evaluation) return null
    const r = evaluation.response
    const excMm = r.excursionPeak.map((v) => v * 1000)
    const prMm = evaluation.prExcursionPeak?.map((v) => v * 1000) ?? null
    const portV = evaluation.portVelocityPeak
    const zDeg = r.impedancePhase.map((v) => (v * 180) / Math.PI)
    const splTop = Math.ceil((max(r.splDb) + 2) / 5) * 5
    const excTop = Math.max(max(excMm), XmaxMm, prMm ? Math.max(max(prMm), prXmaxMm) : 0)
    const excSeries: ChartSeries[] = prMm
      ? [
          { label: '진동판', values: excMm },
          { label: 'PR', values: prMm },
        ]
      : [{ label: '진동판', values: excMm }]
    return {
      r,
      excMm,
      prMm,
      portV,
      zDeg,
      splSeries: [{ label: 'SPL', values: r.splDb }],
      zSeries: [{ label: '|Z|', values: r.impedanceMag }],
      excSeries,
      portSeries: portV ? [{ label: '포트', values: portV }] : null,
      splDomain: [splTop - 50, splTop] as const,
      zDomain: [0, niceAxisMax(max(r.impedanceMag) * 1.05)] as const,
      excDomain: [0, niceAxisMax(excTop * 1.15)] as const,
      portDomain: [0, niceAxisMax(Math.max(portV ? max(portV) : 0, PORT_NOISE_VELOCITY) * 1.15)] as const,
    }
  }, [evaluation, XmaxMm, prXmaxMm])

  if (!view) {
    return (
      <section className="charts">
        <ErrorBanner message={error ?? '알 수 없는 오류'} />
      </section>
    )
  }

  const { r, excMm, prMm, portV, zDeg } = view
  const h = hover !== null && hover < r.freqs.length ? hover : null
  const show = (fmt: (i: number) => string) => (h !== null ? fmt(h) : '—')

  return (
    <section className="charts">
      {error && <ErrorBanner message={`${error} — 마지막 유효 결과 표시 중`} />}

      {/* 설명 버튼은 읽기값 칸 안, 카드는 라이브 영역 밖(줄 아래)에 둔다. 형식에 없는 칸은 버튼·카드 모두 빼기 */}
      <HelpTipGroup
        topics={[
          'readoutFreq',
          'readoutSpl',
          'readoutImpedance',
          'readoutExcursion',
          'readoutPrExcursion',
          'readoutPortVelocity',
        ]}
      >
        {([freq, spl, imp, exc, prExc, portVel]) => (
          <>
            <div className={`readout${error ? ' stale' : ''}`} aria-live="polite">
              <Readout value={show((i) => `${formatHz(r.freqs[i])} Hz`)} label="주파수" help={freq.button} />
              <Readout value={show((i) => `${r.splDb[i].toFixed(1)} dB`)} label="SPL" help={spl.button} />
              <Readout
                value={show((i) => `${r.impedanceMag[i].toFixed(2)} Ω ∠${zDeg[i].toFixed(0)}°`)}
                label="임피던스"
                help={imp.button}
              />
              <Readout value={show((i) => `${excMm[i].toFixed(2)} mm`)} label="진동판 편심" help={exc.button} />
              {prMm && <Readout value={show((i) => `${prMm[i].toFixed(2)} mm`)} label="PR 편심" help={prExc.button} />}
              {portV && (
                <Readout value={show((i) => `${portV[i].toFixed(2)} m/s`)} label="포트 속도" help={portVel.button} />
              )}
            </div>
            {freq.panel}
            {spl.panel}
            {imp.panel}
            {exc.panel}
            {prMm && prExc.panel}
            {portV && portVel.panel}
          </>
        )}
      </HelpTipGroup>

      <div className={error ? 'stale' : ''}>
        <FrequencyChart
          title={`SPL · ${Vg} V / 1 m, 반공간`}
          helpTopic="spl"
          unit="dB"
          freqs={r.freqs}
          series={view.splSeries}
          domain={view.splDomain}
          hoverIndex={h}
          onHover={setHover}
        />
        <FrequencyChart
          title="임피던스 크기"
          helpTopic="impedance"
          unit="Ω"
          freqs={r.freqs}
          series={view.zSeries}
          domain={view.zDomain}
          hoverIndex={h}
          onHover={setHover}
        />
        {prMm ? (
          <FrequencyChart
            title={`진동판 · PR 편심 (peak) · ${Vg} V`}
            helpTopic="excursionPr"
            unit="mm"
            freqs={r.freqs}
            series={view.excSeries}
            domain={view.excDomain}
            hoverIndex={h}
            onHover={setHover}
            references={[
              { value: XmaxMm, label: `Xmax ${XmaxMm} mm` },
              { value: prXmaxMm, label: `PR Xmax ${prXmaxMm} mm` },
            ]}
          />
        ) : (
          <FrequencyChart
            title={`진동판 편심 (peak) · ${Vg} V`}
            helpTopic="excursion"
            unit="mm"
            freqs={r.freqs}
            series={view.excSeries}
            domain={view.excDomain}
            hoverIndex={h}
            onHover={setHover}
            references={[{ value: XmaxMm, label: `Xmax ${XmaxMm} mm` }]}
          />
        )}
        {view.portSeries && (
          <FrequencyChart
            title={`포트 공기 속도 (peak) · ${Vg} V`}
            helpTopic="portVelocity"
            unit="m/s"
            freqs={r.freqs}
            series={view.portSeries}
            domain={view.portDomain}
            hoverIndex={h}
            onHover={setHover}
            references={[{ value: PORT_NOISE_VELOCITY, label: '17 m/s 포트 바람 소리 주의 (대략 음속의 5 %)' }]}
          />
        )}
      </div>

      <button type="button" className="table-toggle" aria-expanded={showTable} onClick={() => setShowTable(!showTable)}>
        {showTable ? '표 닫기' : '표 보기 (1/3 옥타브)'}
      </button>
      {showTable && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">주파수 (Hz)</th>
              <th scope="col">SPL (dB)</th>
              <th scope="col">|Z| (Ω)</th>
              <th scope="col">위상 (°)</th>
              <th scope="col">편심 (mm)</th>
              {prMm && <th scope="col">PR 편심 (mm)</th>}
              {portV && <th scope="col">포트 속도 (m/s)</th>}
            </tr>
          </thead>
          <tbody>
            {THIRD_OCTAVE.map((f) => (
              <tr key={f}>
                <th scope="row">{formatHz(f)}</th>
                <td>{interpLog(r.freqs, r.splDb, f).toFixed(1)}</td>
                <td>{interpLog(r.freqs, r.impedanceMag, f).toFixed(2)}</td>
                <td>{interpLog(r.freqs, zDeg, f).toFixed(0)}</td>
                <td>{interpLog(r.freqs, excMm, f).toFixed(3)}</td>
                {prMm && <td>{interpLog(r.freqs, prMm, f).toFixed(3)}</td>}
                {portV && <td>{interpLog(r.freqs, portV, f).toFixed(2)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function Readout({ value, label, help }: { value: string; label: string; help: ReactNode }) {
  return (
    <div className="readout-item">
      <strong>{value}</strong>
      <span>{label}</span>
      {help}
    </div>
  )
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <p className="error-banner" role="alert">
      <span className="status-icon" aria-hidden="true">
        !
      </span>
      <span>
        <strong>계산 불가</strong> {message}
      </span>
    </p>
  )
}
