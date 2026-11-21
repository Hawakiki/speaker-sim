import { useId, useState } from 'react'
import { portLengthForTarget, type BoxType, type DesignParams, type FillChoice, type PrFields } from './design'
import { NumberField, SelectField } from './fields'
import { HelpTip, HelpTipGroup } from './help/HelpTip'
import { HELP_TEXT } from './help/helpText'
import { PR_PRESETS } from './presets'

interface Props {
  params: DesignParams
  onChange: (patch: Partial<DesignParams>) => void
}

const BOX_TYPES: readonly (readonly [BoxType, string])[] = [
  ['sealed', '밀폐형'],
  ['vented', '벤트형'],
  ['pr', '패시브 라디에이터'],
  ['ib', '무한 배플'],
]

const FILLS: readonly (readonly [FillChoice, string])[] = [
  ['none', '없음'],
  ['polyester', '폴리에스터'],
  ['wool', '울'],
  ['fiberglass', '유리섬유'],
]

const PR_KEYS = ['prSdCm2', 'prMmdG', 'prCmsMmPerN', 'prQms', 'prAddedMassG', 'prXmaxMm'] as const satisfies readonly (keyof PrFields)[]

export function EnclosureSection({ params, onChange }: Props) {
  const set = <K extends keyof DesignParams>(key: K) => (v: DesignParams[K]) => onChange({ [key]: v })
  const box = params.box

  return (
    <section>
      <h2>인클로저</h2>
      <div className="segmented" role="radiogroup" aria-label="인클로저 형식">
        {BOX_TYPES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={box === value}
            className={box === value ? 'on' : ''}
            onClick={() => set('box')(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <HelpTipGroup topics={['sealed', 'vented', 'pr', 'ib']}>
        {(parts) => (
          <>
            <p className="help-row">
              <span>형식 설명</span>
              {parts.map((t, i) => (
                <span key={BOX_TYPES[i][0]}>
                  {HELP_TEXT[BOX_TYPES[i][0]].term} {t.button}
                </span>
              ))}
            </p>
            {parts.map((t, i) => (
              <div key={BOX_TYPES[i][0]}>{t.panel}</div>
            ))}
          </>
        )}
      </HelpTipGroup>

      {box !== 'ib' && <NumberField topic="Vb" unit="L" value={params.VbL} onChange={set('VbL')} />}

      {box === 'vented' && (
        <>
          <h3>포트</h3>
          <SelectField
            topic="portShape"
            value={params.portShape}
            options={[
              ['round', '원형'],
              ['rect', '사각'],
            ]}
            onChange={set('portShape')}
          />
          {params.portShape === 'round' ? (
            <NumberField topic="portDiameter" unit="mm" value={params.portDiameterMm} onChange={set('portDiameterMm')} />
          ) : (
            <>
              <NumberField topic="portWidth" unit="mm" value={params.portWidthMm} onChange={set('portWidthMm')} />
              <NumberField topic="portHeight" unit="mm" value={params.portHeightMm} onChange={set('portHeightMm')} />
            </>
          )}
          <NumberField topic="portCount" unit="개" value={params.portCount} onChange={set('portCount')} integer />
          <NumberField
            topic="portLength"
            unit="cm"
            value={params.portLengthCm}
            onChange={set('portLengthCm')}
            allowZero
          />
          <SelectField
            topic="portInnerEnd"
            value={params.portInnerEnd}
            options={[
              ['free', '박스 안으로 튀어나옴'],
              ['flanged', '벽에 붙은 구멍'],
            ]}
            onChange={set('portInnerEnd')}
          />
          <TargetFb params={params} onLength={set('portLengthCm')} />
          <NumberField topic="QL" unit="" value={params.QL} onChange={set('QL')} />
        </>
      )}

      {box === 'pr' && (
        <>
          <h3>패시브 라디에이터</h3>
          <PrPreset params={params} onChange={onChange} />
          <NumberField topic="prSd" unit="cm²" value={params.prSdCm2} onChange={set('prSdCm2')} />
          <NumberField topic="prMmd" unit="g" value={params.prMmdG} onChange={set('prMmdG')} />
          <NumberField topic="prCms" unit="mm/N" value={params.prCmsMmPerN} onChange={set('prCmsMmPerN')} />
          <NumberField topic="prQms" unit="" value={params.prQms} onChange={set('prQms')} />
          <NumberField
            topic="prAddedMass"
            unit="g"
            value={params.prAddedMassG}
            onChange={set('prAddedMassG')}
            allowZero
          />
          <NumberField topic="prCount" unit="개" value={params.prCount} onChange={set('prCount')} integer />
          <NumberField topic="prXmax" unit="mm" value={params.prXmaxMm} onChange={set('prXmaxMm')} />
          <NumberField topic="QL" unit="" value={params.QL} onChange={set('QL')} />
        </>
      )}

      {box !== 'ib' && (
        <>
          <h3>흡음재</h3>
          <SelectField topic="fillMaterial" value={params.fill} options={FILLS} onChange={set('fill')} />
          {params.fill !== 'none' && (
            <>
              <NumberField topic="fillDensity" unit="kg/m³" value={params.fillDensity} onChange={set('fillDensity')} />
              <NumberField
                topic="fillFraction"
                unit="%"
                value={params.fillPercent}
                onChange={set('fillPercent')}
                allowZero
                max={100}
              />
            </>
          )}
        </>
      )}
    </section>
  )
}

function PrPreset({ params, onChange }: Props) {
  const id = useId()
  const index = PR_PRESETS.findIndex((p) => PR_KEYS.every((k) => p[k] === params[k]))
  return (
    <HelpTip topic="prPreset">
      {({ button, panel }) => (
        <div className="field field-wide">
          <span className="field-label">
            <label htmlFor={id}>{HELP_TEXT.prPreset.term}</label>
            {button}
          </span>
          <select
            id={id}
            value={index}
            onChange={(e) => {
              const p = PR_PRESETS[Number(e.target.value)]
              if (!p) return
              const { name: _name, ...fields } = p
              onChange(fields)
            }}
          >
            {index < 0 && <option value={-1}>직접 입력</option>}
            {PR_PRESETS.map((p, i) => (
              <option key={p.name} value={i}>
                {p.name}
              </option>
            ))}
          </select>
          {panel}
        </div>
      )}
    </HelpTip>
  )
}

/** 목표 fb → 포트 길이 채우기 */
function TargetFb({ params, onLength }: { params: DesignParams; onLength: (cm: number) => void }) {
  const id = useId()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const apply = () => {
    const fb = Number(text)
    if (text.trim() === '' || !(Number.isFinite(fb) && fb > 0)) {
      setError('목표 fb 는 0 보다 큰 숫자여야 합니다.')
      return
    }
    try {
      const cm = portLengthForTarget(params, fb)
      if (cm < 0) {
        setError(`필요한 길이가 ${cm.toFixed(1)} cm 로 음수입니다. fb 를 낮추거나 포트를 굵게 합니다.`)
        return
      }
      setError(null)
      onLength(Number(cm.toFixed(2)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <HelpTip topic="targetFb">
      {({ button, panel }) => (
        <div className="field target-fb">
          <span className="field-label">
            <label htmlFor={id}>{HELP_TEXT.targetFb.term}</label>
            {button}
          </span>
          <input
            id={id}
            inputMode="decimal"
            value={text}
            placeholder="Hz"
            aria-invalid={error !== null}
            aria-describedby={error ? `${id}err` : undefined}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') apply()
            }}
          />
          <button type="button" className="small-button" onClick={apply}>
            길이 계산
          </button>
          {error && (
            <p id={`${id}err`} className="field-error" role="alert">
              {error}
            </p>
          )}
          {panel}
        </div>
      )}
    </HelpTip>
  )
}
