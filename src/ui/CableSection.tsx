import type { ConductorMaterialId } from '../sim'
import type { DesignParams, PurityChoice, StrandingKind } from './design'
import { CheckField, NumberField, SelectField } from './fields'

interface Props {
  params: DesignParams
  onChange: (patch: Partial<DesignParams>) => void
}

const MATERIALS: readonly (readonly [ConductorMaterialId, string])[] = [
  ['copper', '구리'],
  ['ofc', '무산소동 (OFC)'],
  ['silver', '은'],
  ['gold', '금'],
  ['aluminum', '알루미늄'],
]

const PURITIES: readonly (readonly [PurityChoice, string])[] = [
  ['standard', '표준'],
  ['4N', '4N (99.99 %)'],
  ['5N', '5N (99.999 %)'],
  ['6N', '6N (99.9999 %)'],
  ['7N', '7N (99.99999 %)'],
]

const STRANDINGS: readonly (readonly [StrandingKind, string])[] = [
  ['solid', '단선'],
  ['stranded', '연선'],
  ['litz', '리츠선'],
]

/** 앰프 · 케이블 입력 */
export function CableSection({ params, onChange }: Props) {
  const set = <K extends keyof DesignParams>(key: K) => (v: DesignParams[K]) => onChange({ [key]: v })
  return (
    <section>
      <h2>앰프 · 케이블</h2>
      <NumberField topic="Vg" unit="V" value={params.Vg} onChange={set('Vg')} />
      <NumberField topic="dampingFactor" unit="" value={params.dampingFactor} onChange={set('dampingFactor')} />
      <h3>케이블</h3>
      <SelectField topic="cableMaterial" value={params.cableMaterial} options={MATERIALS} onChange={set('cableMaterial')} />
      <SelectField topic="cablePurity" value={params.cablePurity} options={PURITIES} onChange={set('cablePurity')} />
      <CheckField topic="cableCryo" checked={params.cableCryo} onChange={set('cableCryo')} text="적용" />
      <NumberField topic="cableArea" unit="mm²" value={params.cableAreaMm2} onChange={set('cableAreaMm2')} />
      <NumberField topic="cableLength" unit="m" value={params.cableLengthM} onChange={set('cableLengthM')} />
      <SelectField
        topic="cableStranding"
        value={params.cableStranding}
        options={STRANDINGS}
        onChange={set('cableStranding')}
      />
      {params.cableStranding !== 'solid' && (
        <NumberField topic="cableStrands" unit="가닥" value={params.cableStrands} onChange={set('cableStrands')} integer />
      )}
      <NumberField topic="cableSpacing" unit="mm" value={params.cableSpacingMm} onChange={set('cableSpacingMm')} />
    </section>
  )
}
