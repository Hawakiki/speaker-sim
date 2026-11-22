/**
 * 스펙표 한 줄 편집: 숫자 칸 + 조건 고르기 (조건마다 "생략"). 정직값과 다른 칸은 아래에 작게 알린다 (정보 — 판정은 출시 뒤).
 */
import type { SpecClaim } from '../../game'
import type { DiaphragmMaterialId, SpeakerScene } from '../../scene/types'
import { MATERIAL_IDS, MATERIAL_SHORT } from '../diaphragm'
import { CheckField, NumberField, SelectField } from '../panels/fields'
import { DB, HZ, OHM, WATT, type Unit } from '../panels/units'
import { HelpButton } from './gameFields'
import {
  BASIS_LABEL,
  CLAIM_FIELD_LABEL,
  claimDiffs,
  claimHead,
  hzText,
  numberChoices,
  parseChoice,
  RATING_LABEL,
  SPACE_LABEL,
} from './sheetOps'

const PCT: Unit = { label: '%', factor: 1 }
const INCHES: Unit = { label: '″', factor: 1 }
const KG: Unit = { label: 'kg', factor: 1 }

const TOLERANCES = [1.5, 2, 3, 6, 10]
const DISTANCES = [0.5, 1, 2]
const THD_WATTS = [1, 10, 50, 100]
const THD_FREQS = [100, 1000, 3000, 10000]

const db = (v: number) => `±${v} dB`
const meters = (v: number) => `${v} m`
const watts = (v: number) => `${v} W`

interface Props {
  readonly claim: SpecClaim
  readonly honest: SpecClaim | undefined
  readonly scene: SpeakerScene
  readonly onChange: (c: SpecClaim) => void
  readonly onRemove: () => void
  readonly onReset: () => void
}

export function ClaimEditor(p: Props) {
  const c = p.claim
  const diffs = claimDiffs(c, p.honest)
  const head = claimHead(c, p.scene)
  return (
    <li className={diffs.length ? 'gm-claim gm-claim-changed' : 'gm-claim'}>
      <div className="gm-claim-head">
        <h4>{head}</h4>
        {diffs.length > 0 && <span className="gm-tag">◆ 고침</span>}
        <span className="gm-claim-buttons">
          {diffs.length > 0 && (
            <HelpButton help="claimResetOne" onClick={p.onReset} label={`${head} 정직값으로`}>
              정직값으로
            </HelpButton>
          )}
          <HelpButton help="claimRemove" onClick={p.onRemove} label={`${head} 빼기`}>
            빼기
          </HelpButton>
        </span>
      </div>
      <div className="gm-claim-fields">
        <ClaimFields claim={c} onChange={p.onChange} />
      </div>
      {diffs.length > 0 && (
        <p className="gm-honest">
          <span aria-hidden="true">◆ </span>정직값: {diffs.map((d) => `${CLAIM_FIELD_LABEL[d.field] ?? d.field} ${d.honest}`).join(' · ')}
        </p>
      )}
      {!p.honest && <p className="gm-honest">리뷰어 정직값이 없는 줄입니다</p>}
    </li>
  )
}

function ClaimFields({ claim: c, onChange }: { claim: SpecClaim; onChange: (c: SpecClaim) => void }) {
  switch (c.kind) {
    case 'frequencyRange':
      return (
        <>
          <NumberField label="아래 끝" help="claimFreqLow" value={c.low} unit={HZ} min={1} max={100000} digits={1} onCommit={(v) => onChange({ ...c, low: v })} />
          <NumberField label="위 끝" help="claimFreqHigh" value={c.high} unit={HZ} min={1} max={200000} digits={0} onCommit={(v) => onChange({ ...c, high: v })} />
          <SelectField
            label="허용 오차"
            help="claimTolerance"
            value={c.toleranceDb === null ? 'omit' : String(c.toleranceDb)}
            options={numberChoices(TOLERANCES, c.toleranceDb, db)}
            onChange={(v) => onChange({ ...c, toleranceDb: parseChoice(v) })}
          />
        </>
      )
    case 'sensitivity':
      return (
        <>
          <NumberField label="감도" help="claimSensitivity" value={c.db} unit={DB} min={40} max={140} digits={1} step={0.5} onCommit={(v) => onChange({ ...c, db: v })} />
          <SelectField
            label="구동 기준"
            help="claimDrive"
            value={c.drive ?? 'omit'}
            options={[
              { value: 'omit', label: '생략' },
              { value: '2.83V', label: '2.83 V' },
              { value: '1W', label: '1 W' },
            ]}
            onChange={(v) => onChange({ ...c, drive: v === 'omit' ? null : v })}
          />
          <SelectField
            label="거리"
            help="claimDistance"
            value={c.distance === null ? 'omit' : String(c.distance)}
            options={numberChoices(DISTANCES, c.distance, meters)}
            onChange={(v) => onChange({ ...c, distance: parseChoice(v) })}
          />
          <SelectField
            label="공간"
            help="claimSpace"
            value={c.space ?? 'omit'}
            options={[{ value: 'omit', label: '생략' }, ...(['free', 'half', 'room'] as const).map((s) => ({ value: s, label: SPACE_LABEL[s] }))]}
            onChange={(v) => onChange({ ...c, space: v === 'omit' ? null : v })}
          />
        </>
      )
    case 'impedance':
      return (
        <>
          <NumberField label="공칭" help="claimImpedance" value={c.nominal} unit={OHM} min={0.5} max={64} digits={1} onCommit={(v) => onChange({ ...c, nominal: v })} />
          <SelectField
            label="최저 적기"
            help="claimImpedanceMin"
            value={c.minimum === null ? 'omit' : 'show'}
            options={[
              { value: 'omit', label: '생략' },
              { value: 'show', label: '적음' },
            ]}
            onChange={(v) => onChange({ ...c, minimum: v === 'omit' ? null : Number((c.nominal * 0.8).toFixed(1)) })}
          />
          {c.minimum !== null && (
            <NumberField label="최저" help="claimImpedanceMin" value={c.minimum} unit={OHM} min={0.1} max={64} digits={1} onCommit={(v) => onChange({ ...c, minimum: v })} />
          )}
        </>
      )
    case 'power':
      return (
        <>
          <NumberField label="출력" help="claimPower" value={c.watts} unit={WATT} min={0.1} max={1e7} digits={0} step={5} onCommit={(v) => onChange({ ...c, watts: v })} />
          <SelectField
            label="정격 기준"
            help="claimPowerRating"
            value={c.rating ?? 'omit'}
            options={[{ value: 'omit', label: '생략' }, ...(['rms', 'peak', 'max', 'pmpo'] as const).map((r) => ({ value: r, label: RATING_LABEL[r] }))]}
            onChange={(v) => onChange({ ...c, rating: v === 'omit' ? null : v })}
          />
        </>
      )
    case 'maxSpl':
      return (
        <>
          <NumberField label="최대 음압" help="claimMaxSpl" value={c.db} unit={DB} min={40} max={200} digits={1} onCommit={(v) => onChange({ ...c, db: v })} />
          <SelectField
            label="거리"
            help="claimDistance"
            value={c.distance === null ? 'omit' : String(c.distance)}
            options={numberChoices(DISTANCES, c.distance, meters)}
            onChange={(v) => onChange({ ...c, distance: parseChoice(v) })}
          />
          <SelectField
            label="기준"
            help="claimMaxSplPeak"
            value={c.peak === null ? 'omit' : c.peak ? 'peak' : 'cont'}
            options={[
              { value: 'omit', label: '생략' },
              { value: 'cont', label: '연속' },
              { value: 'peak', label: '순간 봉우리' },
            ]}
            onChange={(v) => onChange({ ...c, peak: v === 'omit' ? null : v === 'peak' })}
          />
        </>
      )
    case 'thd':
      return (
        <>
          <NumberField label="왜곡" help="claimThd" value={c.percent} unit={PCT} min={0} max={100} digits={2} step={0.1} onCommit={(v) => onChange({ ...c, percent: v })} />
          <SelectField
            label="측정 출력"
            help="claimThdWatts"
            value={c.watts === null ? 'omit' : String(c.watts)}
            options={numberChoices(THD_WATTS, c.watts, watts)}
            onChange={(v) => onChange({ ...c, watts: parseChoice(v) })}
          />
          <SelectField
            label="측정 주파수"
            help="claimThdFreq"
            value={c.freq === null ? 'omit' : String(c.freq)}
            options={numberChoices(THD_FREQS, c.freq, hzText)}
            onChange={(v) => onChange({ ...c, freq: parseChoice(v) })}
          />
        </>
      )
    case 'driverSize':
      return (
        <>
          <NumberField label="크기" help="claimDriverSize" value={c.inches} unit={INCHES} min={0.25} max={30} digits={2} step={0.5} onCommit={(v) => onChange({ ...c, inches: v })} />
          <SelectField
            label="무엇의 지름"
            help="claimSizeBasis"
            value={c.basis ?? 'omit'}
            options={[{ value: 'omit', label: '생략' }, ...(['effective', 'frame'] as const).map((b) => ({ value: b, label: BASIS_LABEL[b] }))]}
            onChange={(v) => onChange({ ...c, basis: v === 'omit' ? null : v })}
          />
        </>
      )
    case 'material':
      return (
        <>
          <SelectField<DiaphragmMaterialId>
            label="재질"
            help="claimMaterial"
            value={c.material}
            options={MATERIAL_IDS.map((m) => ({ value: m, label: MATERIAL_SHORT[m] }))}
            onChange={(v) => onChange({ ...c, material: v })}
          />
          <CheckField label="코팅이라고 적기" help="claimCoatingOnly" checked={c.coatingOnly} onChange={(v) => onChange({ ...c, coatingOnly: v })} />
        </>
      )
    case 'weight':
      return <NumberField label="무게" help="claimWeight" value={c.kg} unit={KG} min={0.05} max={500} digits={1} step={0.5} onCommit={(v) => onChange({ ...c, kg: v })} />
    case 'crossover':
      return c.hz.length === 0 ? (
        <p className="ed-hint">크로스오버가 없는 설계입니다 (한 유닛).</p>
      ) : (
        <>
          {c.hz.map((f, i) => (
            <NumberField
              key={i}
              label={c.hz.length > 1 ? `나눔 ${i + 1}` : '나눔'}
              help="claimCrossover"
              value={f}
              unit={HZ}
              min={10}
              max={40000}
              digits={0}
              step={100}
              onCommit={(v) => onChange({ ...c, hz: c.hz.map((x, j) => (j === i ? v : x)) })}
            />
          ))}
        </>
      )
  }
}
