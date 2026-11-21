import { useId, useMemo } from 'react'
import { evaluateRealism } from '../realism/evaluate'
import type { Finding } from '../realism/types'
import { CableSection } from './CableSection'
import type { DesignParams, Evaluation } from './design'
import { EnclosureSection } from './EnclosureSection'
import { Derived, NumberField } from './fields'
import { formatDbDelta } from './format'
import { HelpTip } from './help/HelpTip'
import { HELP_TEXT, type HelpKey } from './help/helpText'
import { CUSTOM_DRIVER, DRIVER_PRESETS } from './presets'
import { RealismContext, realismInputFromDesign, targetTopic } from './realism'
import { RealismPanel } from './RealismPanel'

interface Props {
  params: DesignParams
  onChange: (p: DesignParams) => void
  evaluation: Evaluation | null
}

export function ParamPanel({ params, onChange, evaluation }: Props) {
  const patch = (p: Partial<DesignParams>) => onChange({ ...params, ...p })
  // 드라이버 값을 직접 고치면 프리셋 이름을 떼어 '직접 입력' 으로
  const setDriver = <K extends keyof DesignParams>(key: K) => (v: DesignParams[K]) =>
    onChange({ ...params, [key]: v, driverName: CUSTOM_DRIVER })
  const presetIndex = DRIVER_PRESETS.findIndex((d) => d.driverName === params.driverName)
  const presetId = useId()

  // 현실성: 입력이 바뀔 때마다 다시 계산 (규칙 표 훑기 + 응답 배열 한 번 → 가벼움)
  const realism = useMemo(() => evaluateRealism(realismInputFromDesign(params, evaluation)), [params, evaluation])
  const byTopic = useMemo(() => {
    const m = new Map<HelpKey, Finding[]>()
    for (const f of realism.findings) {
      const t = targetTopic(f.target, params)
      if (t) m.set(t, [...(m.get(t) ?? []), f])
    }
    return m
  }, [realism, params])

  return (
    <RealismContext value={byTopic}>
      <aside className="panel">
        <RealismPanel report={realism} params={params} />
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

        <EnclosureSection params={params} onChange={patch} />
        <CableSection params={params} onChange={patch} />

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
              {evaluation.vented && <Derived topic="fb">{evaluation.vented.fb.toFixed(1)} Hz</Derived>}
              {evaluation.pr && (
                <>
                  <Derived topic="fsPr">{evaluation.pr.fsPr.toFixed(1)} Hz</Derived>
                  <Derived topic="fp">{evaluation.pr.fp.toFixed(1)} Hz</Derived>
                </>
              )}
              <Derived topic="ampRout">{evaluation.cable.ampRout.toPrecision(3)} Ω</Derived>
              <Derived topic="cableRdc">{evaluation.cable.loopRdc.toPrecision(4)} Ω</Derived>
            </dl>

            <h3>케이블 효과 (SPL 차이)</h3>
            <dl className="derived">
              <Derived topic="cableVsIdeal">
                <DeltaPair d={evaluation.cable.vsIdeal} />
              </Derived>
              <Derived topic="cableVsCopper">
                <DeltaPair d={evaluation.cable.vsCopper} />
              </Derived>
            </dl>
          </section>
        )}
      </aside>
    </RealismContext>
  )
}

function DeltaPair({ d }: { d: Evaluation['cable']['vsIdeal'] }) {
  return (
    <span className="delta-pair">
      <span>1 kHz {formatDbDelta(d.f1k)}</span>
      <span>20 kHz {formatDbDelta(d.f20k)}</span>
    </span>
  )
}
