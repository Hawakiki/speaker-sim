import { useId, useState, type ReactNode } from 'react'
import type { BoxType, DesignParams, Evaluation } from './design'
import { HelpTip, HelpTipGroup } from './help/HelpTip'
import { HELP_TEXT, type HelpKey } from './help/helpText'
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
  const presetId = useId()

  return (
    <aside className="panel">
      <section>
        <h2>드라이버</h2>
        <HelpTip topic="preset">
          {({ button, panel }) => (
            <div className="field field-wide">
              <span className="field-label">
                <label htmlFor={presetId}>{HELP_TEXT.preset.term}</label>
                {button}
              </span>
              <select
                id={presetId}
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
              {panel}
            </div>
          )}
        </HelpTip>
        <NumberField topic="Fs" unit="Hz" value={params.Fs} onChange={setDriver('Fs')} />
        <NumberField topic="Qms" unit="" value={params.Qms} onChange={setDriver('Qms')} />
        <NumberField topic="Qes" unit="" value={params.Qes} onChange={setDriver('Qes')} />
        <NumberField topic="Vas" unit="L" value={params.VasL} onChange={setDriver('VasL')} />
        <NumberField topic="Re" unit="Ω" value={params.Re} onChange={setDriver('Re')} />
        <NumberField topic="Le" unit="mH" value={params.LeMH} onChange={setDriver('LeMH')} allowZero />
        <NumberField topic="Sd" unit="cm²" value={params.SdCm2} onChange={setDriver('SdCm2')} />
        <NumberField topic="Xmax" unit="mm" value={params.XmaxMm} onChange={setDriver('XmaxMm')} />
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
        <HelpTipGroup topics={['sealed', 'ib']}>
          {([sealed, ib]) => (
            <>
              <p className="help-row">
                <span>형식 설명</span>
                <span>
                  {HELP_TEXT.sealed.term} {sealed.button}
                </span>
                <span>
                  {HELP_TEXT.ib.term} {ib.button}
                </span>
              </p>
              {sealed.panel}
              {ib.panel}
            </>
          )}
        </HelpTipGroup>
        {params.box === 'sealed' && (
          <NumberField topic="Vb" unit="L" value={params.VbL} onChange={set('VbL')} />
        )}
      </section>

      <section>
        <h2>앰프 · 케이블</h2>
        <NumberField topic="Vg" unit="V" value={params.Vg} onChange={set('Vg')} />
        <NumberField topic="Rg" unit="Ω" value={params.Rg} onChange={set('Rg')} allowZero />
      </section>

      {evaluation && (
        <section>
          <h2>계산값</h2>
          <dl className="derived">
            <Derived topic="Qts">{evaluation.ts.Qts.toFixed(3)}</Derived>
            <Derived topic="eta0">{(evaluation.ts.eta0 * 100).toFixed(2)} %</Derived>
            <Derived topic="sensitivity">{evaluation.ts.sensitivity2V83.toFixed(1)} dB (2.83 V/1 m)</Derived>
            <Derived topic="Bl">{evaluation.driver.Bl.toFixed(2)} T·m</Derived>
            <Derived topic="Mms">{(evaluation.driver.Mms * 1000).toFixed(1)} g</Derived>
            {evaluation.closed && (
              <>
                <Derived topic="alpha">{evaluation.closed.alpha.toFixed(2)}</Derived>
                <Derived topic="fc">{evaluation.closed.fc.toFixed(1)} Hz</Derived>
                <Derived topic="Qtc">{evaluation.closed.Qtc.toFixed(3)}</Derived>
              </>
            )}
          </dl>
        </section>
      )}
    </aside>
  )
}

/** 계산값 한 줄: 용어 + 설명 버튼 / 값 / 설명 카드 (용어의 설명이므로 dd) */
function Derived({ topic, children }: { topic: HelpKey; children: ReactNode }) {
  return (
    <HelpTip topic={topic}>
      {({ button, panel }) => (
        <>
          <dt>
            <span>{HELP_TEXT[topic].term}</span>
            {button}
          </dt>
          <dd>{children}</dd>
          <dd className="help-dd">{panel}</dd>
        </>
      )}
    </HelpTip>
  )
}

interface FieldProps {
  /** 라벨과 설명은 HELP_TEXT[topic] 에서 */
  topic: HelpKey
  unit: string
  value: number
  onChange: (v: number) => void
  allowZero?: boolean
}

function NumberField({ topic, unit, value, onChange, allowZero = false }: FieldProps) {
  const inputId = useId()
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
    <HelpTip topic={topic}>
      {({ button, panel }) => (
        <div className="field">
          <span className="field-label">
            <label htmlFor={inputId}>{HELP_TEXT[topic].term}</label>
            {button}
          </span>
          <input
            id={inputId}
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
          {panel}
        </div>
      )}
    </HelpTip>
  )
}
