import { useState } from 'react'
import type { BoxType, DesignParams, Evaluation } from './design'
import { CUSTOM_DRIVER, DRIVER_PRESETS } from './presets'

interface Props {
  params: DesignParams
  onChange: (p: DesignParams) => void
  evaluation: Evaluation | null
}

export function ParamPanel({ params, onChange, evaluation }: Props) {
  const set = <K extends keyof DesignParams>(key: K) => (v: DesignParams[K]) => onChange({ ...params, [key]: v })
  // 드라이버 값을 직접 고치면 프리셋 이름을 떼어 '직접 입력' 으로
  const setDriver = <K extends keyof DesignParams>(key: K) => (v: DesignParams[K]) =>
    onChange({ ...params, [key]: v, driverName: CUSTOM_DRIVER })
  const presetIndex = DRIVER_PRESETS.findIndex((d) => d.driverName === params.driverName)

  return (
    <aside className="panel">
      <section>
        <h2>드라이버</h2>
        <label className="field field-wide">
          <span>프리셋</span>
          <select
            value={presetIndex}
            onChange={(e) => {
              const d = DRIVER_PRESETS[Number(e.target.value)]
              if (d) onChange({ ...params, ...d })
            }}
          >
            {presetIndex < 0 && <option value={-1}>직접 입력</option>}
            {DRIVER_PRESETS.map((d, i) => (
              <option key={d.driverName} value={i}>
                {d.driverName}
              </option>
            ))}
          </select>
        </label>
        <NumberField label="Fs" unit="Hz" value={params.Fs} onChange={setDriver('Fs')} />
        <NumberField label="Qms" unit="" value={params.Qms} onChange={setDriver('Qms')} />
        <NumberField label="Qes" unit="" value={params.Qes} onChange={setDriver('Qes')} />
        <NumberField label="Vas" unit="L" value={params.VasL} onChange={setDriver('VasL')} />
        <NumberField label="Re" unit="Ω" value={params.Re} onChange={setDriver('Re')} />
        <NumberField label="Le" unit="mH" value={params.LeMH} onChange={setDriver('LeMH')} allowZero />
        <NumberField label="Sd" unit="cm²" value={params.SdCm2} onChange={setDriver('SdCm2')} />
        <NumberField label="Xmax" unit="mm" value={params.XmaxMm} onChange={setDriver('XmaxMm')} />
      </section>

      <section>
        <h2>인클로저</h2>
        <div className="segmented" role="radiogroup" aria-label="인클로저 형식">
          {(
            [
              ['sealed', '밀폐형'],
              ['ib', '무한 배플'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={params.box === value}
              className={params.box === value ? 'on' : ''}
              onClick={() => set('box')(value as BoxType)}
            >
              {label}
            </button>
          ))}
        </div>
        {params.box === 'sealed' && (
          <NumberField label="Vb" unit="L" value={params.VbL} onChange={set('VbL')} />
        )}
      </section>

      <section>
        <h2>앰프 · 케이블</h2>
        <NumberField label="입력" unit="V" value={params.Vg} onChange={set('Vg')} />
        <NumberField label="Rg" unit="Ω" value={params.Rg} onChange={set('Rg')} allowZero />
      </section>

      {evaluation && (
        <section>
          <h2>계산값</h2>
          <dl className="derived">
            <dt>Qts</dt>
            <dd>{evaluation.ts.Qts.toFixed(3)}</dd>
            <dt>η₀</dt>
            <dd>{(evaluation.ts.eta0 * 100).toFixed(2)} %</dd>
            <dt>감도</dt>
            <dd>{evaluation.ts.sensitivity2V83.toFixed(1)} dB (2.83 V/1 m)</dd>
            <dt>Bl</dt>
            <dd>{evaluation.driver.Bl.toFixed(2)} T·m</dd>
            <dt>Mms</dt>
            <dd>{(evaluation.driver.Mms * 1000).toFixed(1)} g</dd>
            {evaluation.closed && (
              <>
                <dt>α</dt>
                <dd>{evaluation.closed.alpha.toFixed(2)}</dd>
                <dt>fc</dt>
                <dd>{evaluation.closed.fc.toFixed(1)} Hz</dd>
                <dt>Qtc</dt>
                <dd>{evaluation.closed.Qtc.toFixed(3)}</dd>
              </>
            )}
          </dl>
        </section>
      )}
    </aside>
  )

}

interface FieldProps {
  label: string
  unit: string
  value: number
  onChange: (v: number) => void
  allowZero?: boolean
}

function NumberField({ label, unit, value, onChange, allowZero = false }: FieldProps) {
  const [text, setText] = useState(String(value))
  const [shown, setShown] = useState(value)
  // 바깥에서 값이 바뀌면 (프리셋 선택 등) 입력칸도 갱신
  if (value !== shown) {
    setShown(value)
    setText(String(value))
  }
  const isValid = (v: number) => Number.isFinite(v) && (allowZero ? v >= 0 : v > 0)
  const invalid = text.trim() === '' || !isValid(Number(text))

  return (
    <label className="field">
      <span>{label}</span>
      <input
        inputMode="decimal"
        value={text}
        aria-invalid={invalid}
        onChange={(e) => {
          setText(e.target.value)
          const v = Number(e.target.value)
          if (e.target.value.trim() !== '' && isValid(v)) {
            setShown(v)
            onChange(v)
          }
        }}
      />
      <span className="unit">{unit}</span>
    </label>
  )
}
