import { useMemo, useState, type ReactNode } from 'react'
import type { Evaluation } from './design'
import { FrequencyChart } from './FrequencyChart'
import { formatHz, interpLog, niceAxisMax, THIRD_OCTAVE } from './format'
import { HelpTipGroup } from './help/HelpTip'

interface Props {
  evaluation: Evaluation | null
  error: string | null
  Vg: number
  XmaxMm: number
}

export function ResponsePanel({ evaluation, error, Vg, XmaxMm }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)

  const view = useMemo(() => {
    if (!evaluation) return null
    const r = evaluation.response
    const excMm = r.excursionPeak.map((v) => v * 1000)
    const zDeg = r.impedancePhase.map((v) => (v * 180) / Math.PI)
    const splMax = Math.max(...r.splDb)
    const splTop = Math.ceil((splMax + 2) / 5) * 5
    return {
      r,
      excMm,
      zDeg,
      splDomain: [splTop - 50, splTop] as const,
      zDomain: [0, niceAxisMax(Math.max(...r.impedanceMag) * 1.05)] as const,
      excDomain: [0, niceAxisMax(Math.max(Math.max(...excMm), XmaxMm) * 1.15)] as const,
    }
  }, [evaluation, XmaxMm])

  if (!view) {
    return (
      <section className="charts">
        <ErrorBanner message={error ?? '알 수 없는 오류'} />
      </section>
    )
  }

  const { r, excMm, zDeg } = view
  const h = hover !== null && hover < r.freqs.length ? hover : null

  return (
    <section className="charts">
      {error && <ErrorBanner message={`${error} — 마지막 유효 결과 표시 중`} />}

      {/* 설명 버튼은 읽기값 칸 안, 카드는 라이브 영역 밖(줄 아래)에 둔다 */}
      <HelpTipGroup topics={['readoutFreq', 'readoutSpl', 'readoutImpedance', 'readoutExcursion']}>
        {([freq, spl, imp, exc]) => (
          <>
            <div className={`readout${error ? ' stale' : ''}`} aria-live="polite">
              <Readout value={h !== null ? `${formatHz(r.freqs[h])} Hz` : '—'} label="주파수" help={freq.button} />
              <Readout value={h !== null ? `${r.splDb[h].toFixed(1)} dB` : '—'} label="SPL" help={spl.button} />
              <Readout
                value={h !== null ? `${r.impedanceMag[h].toFixed(2)} Ω ∠${zDeg[h].toFixed(0)}°` : '—'}
                label="임피던스"
                help={imp.button}
              />
              <Readout value={h !== null ? `${excMm[h].toFixed(2)} mm` : '—'} label="편심 (peak)" help={exc.button} />
            </div>
            {freq.panel}
            {spl.panel}
            {imp.panel}
            {exc.panel}
          </>
        )}
      </HelpTipGroup>

      <div className={error ? 'stale' : ''}>
        <FrequencyChart
          title={`SPL · ${Vg} V / 1 m, 반공간`}
          helpTopic="spl"
          unit="dB"
          freqs={r.freqs}
          values={r.splDb}
          domain={view.splDomain}
          hoverIndex={h}
          onHover={setHover}
        />
        <FrequencyChart
          title="임피던스 크기"
          helpTopic="impedance"
          unit="Ω"
          freqs={r.freqs}
          values={r.impedanceMag}
          domain={view.zDomain}
          hoverIndex={h}
          onHover={setHover}
        />
        <FrequencyChart
          title={`진동판 편심 (peak) · ${Vg} V`}
          helpTopic="excursion"
          unit="mm"
          freqs={r.freqs}
          values={excMm}
          domain={view.excDomain}
          hoverIndex={h}
          onHover={setHover}
          reference={{ value: XmaxMm, label: `Xmax ${XmaxMm} mm` }}
        />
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
