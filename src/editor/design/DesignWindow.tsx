/**
 * 유닛 설계 창: 왼쪽 부품 입력 · 가운데 실척 단면도 (+ 움직여 보기) · 오른쪽 결과 (T/S·질량·그래프·현실성).
 * 계산은 src/design designDriver (D1), 장면 반영은 부르는 쪽 (Editor) 이 히스토리 1건으로.
 * 답을 대신 찾아 주는 맞춤 기능은 넣지 않는다 — 값·경향·현실성만 보여 준다.
 */
import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import { useLatest } from '../useLatest'
import { DESIGN_PRESETS, DESIGN_RANGES, designDriver, type DesignedDriver, type DesignField, type DesignIssue, type DesignPresetId } from '../../design'
import { evaluateRealismWithDiaphragm } from '../../realism/evaluate'
import type { DriverDesign, DriverModel, SpeakerScene } from '../../scene/types'
import { DIAPHRAGM_MATERIALS } from '../../sim/materials'
import { niceAxisMax } from '../../ui/format'
import { SEVERITY_LABEL, SEVERITY_STATUS } from '../../ui/realism'
import { StatusIcon } from '../../ui/RealismBadge'
import { MATERIAL_IDS } from '../diaphragm'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { CheckField, NumberField, SelectField, TextField } from '../panels/fields'
import { RealismSection } from '../panels/realismView'
import { domeBasisDiameter, formatNumber, GRAM, inchText, LITER, MICRON, MM, nominalInches, NONE, type Unit } from '../panels/units'
import { driverRealismInput } from '../realism'
import { EditorChart } from '../response/EditorChart'
import { CrossSection } from './CrossSection'
import { modelUsers } from './designOps'
import { blocking, deltaOf, designResponse, fmtValue, hangText, issuesByField, MASS_PARTS, nonlinearSamples, TS_ROWS } from './designView'
import { NonlinearChart } from './NonlinearChart'
import {
  FORMER_LABEL,
  MAGNET_LABEL,
  optionsOf,
  ROLE_LABEL,
  SHAPE_LABEL,
  SURROUND_LABEL,
  SURROUND_PROFILE_LABEL,
  WIRE_LABEL,
} from './options'
import { motionState, sectionLayout } from './sectionLayout'
import './design.css'

const N_PER_MM: Unit = { label: 'N/mm', factor: 1e-3 }
const CM3: Unit = { label: 'cm³', factor: 1e6 }

/** 칸 이름 (문제 목록에서 어느 칸인지) */
const FIELD_LABEL: Readonly<Record<DesignField, string>> = {
  'diaphragm.effectiveDiameter': '진동 지름',
  'diaphragm.thickness': '진동판 두께',
  'suspension.surroundWidth': '서라운드 폭',
  'suspension.surroundThickness': '서라운드 두께',
  'suspension.stiffness': '서스펜션 강성',
  'suspension.travel': '서스펜션 행정',
  'coil.diameter': '코일 지름',
  'coil.windingHeight': '감은 높이',
  'coil.layers': '층 수',
  'coil.wireDiameter': '선 지름',
  'motor.magnetMass': '자석 질량',
  'motor.gapHeight': '틈 높이',
  rearChamber: '뒤 공간 부피',
}

/** 입력 범위 → 화면 단위 min/max */
const rng = (f: DesignField, u: Unit) => ({ min: Number((DESIGN_RANGES[f][0] * u.factor).toPrecision(6)), max: Number((DESIGN_RANGES[f][1] * u.factor).toPrecision(6)) })

export interface DesignWindowInit {
  readonly design: DriverDesign
  readonly name: string
  readonly modelId: string
}

export interface DesignWindowProps {
  readonly init: DesignWindowInit
  readonly scene: SpeakerScene
  /** 지금 추가될 자리 설명 */
  readonly targetText: string
  /** 장면에 추가 → 실제로 쓴 모델 id. 실패하면 Error */
  readonly onAdd: (model: DriverModel) => string
  readonly onReplace: (model: DriverModel) => void
  readonly onSave: (unit: { readonly id: string; readonly name: string; readonly design: DriverDesign }) => void
}

type Msg = { readonly text: string; readonly error: boolean } | null

function IssueNote({ list }: { list: readonly DesignIssue[] | undefined }) {
  if (!list?.length) return null
  return (
    <>
      {list.map((i, k) => (
        <span key={k} className={`ds-issue rl-border-${SEVERITY_STATUS[i.severity]}`}>
          <StatusIcon status={SEVERITY_STATUS[i.severity]} />
          <span>
            <strong>{SEVERITY_LABEL[i.severity]}:</strong> {i.text}
          </span>
        </span>
      ))}
    </>
  )
}

export function DesignWindow(p: DesignWindowProps) {
  const [st, setSt] = useState<{ design: DriverDesign; prev: DriverDesign | null }>({ design: p.init.design, prev: null })
  const design = st.design
  const [name, setName] = useState(p.init.name)
  const [modelId, setModelId] = useState(p.init.modelId)
  const [msg, setMsg] = useState<Msg>(null)
  const upd = (f: (d: DriverDesign) => DriverDesign) => setSt((s) => ({ design: f(s.design), prev: s.design }))

  const result = useMemo((): DesignedDriver | Error => {
    try {
      return designDriver(design, { id: modelId, name })
    } catch (e) {
      return e as Error
    }
  }, [design, modelId, name])
  const prevDerived = useMemo(() => {
    if (!st.prev) return null
    try {
      return designDriver(st.prev, { id: modelId, name }).derived
    } catch {
      return null
    }
  }, [st.prev, modelId, name])

  if (result instanceof Error)
    return (
      <p className="ed-field-error" role="alert">
        설계를 계산하지 못했습니다: {result.message}
      </p>
    )
  return (
    <DesignBody
      {...p}
      design={design}
      result={result}
      prev={prevDerived}
      name={name}
      onName={setName}
      modelId={modelId}
      onModelId={setModelId}
      upd={upd}
      msg={msg}
      onMsg={setMsg}
    />
  )
}

interface BodyProps extends DesignWindowProps {
  readonly design: DriverDesign
  readonly result: DesignedDriver
  readonly prev: DesignedDriver['derived'] | null
  readonly name: string
  readonly onName: (n: string) => void
  readonly modelId: string
  readonly onModelId: (id: string) => void
  readonly upd: (f: (d: DriverDesign) => DriverDesign) => void
  readonly msg: Msg
  readonly onMsg: (m: Msg) => void
}

function DesignBody(p: BodyProps) {
  const { design: d, result, upd } = p
  const { derived, model, issues } = result
  const { byField, general } = issuesByField(issues)
  const stop = blocking(issues)
  const layout = useMemo(() => sectionLayout(d, derived), [d, derived])
  const reasonId = useId()

  // 움직임 (재생은 Motion 이 관리)
  const [x, setX] = useState(0)
  const span = Math.max(layout.xmech, layout.xmax) * 1.15
  const xs = Math.min(span, Math.max(-span, x))

  const inScene = p.scene.driverModels.some((m) => m.id === p.modelId)
  const users = inScene ? modelUsers(p.scene, p.modelId) : 0

  const run = (f: () => void, ok: string) => {
    try {
      f()
      p.onMsg({ text: ok, error: false })
    } catch (e) {
      p.onMsg({ text: (e as Error).message, error: true })
    }
  }

  return (
    <div className="ds-window">
      <div className="ds-head">
        <div className="ds-head-fields">
          <TextField label="이름" help="designName" value={p.name} onCommit={(v) => p.onName(v.trim().slice(0, 80) || p.name)} />
          <SelectField
            label="역할"
            help="designRole"
            value={d.role}
            options={optionsOf(ROLE_LABEL)}
            onChange={(role) => upd((x) => ({ ...x, role }))}
          />
          <EditorHelpTip topic="designPreset">
            {(h) => (
              <div className="ed-field">
                <span className="ed-field-label">
                  <label htmlFor={`${reasonId}preset`}>시작 설계</label>
                  {h.button}
                </span>
                <span className="ed-field-input">
                  <select
                    id={`${reasonId}preset`}
                    value=""
                    onChange={(e) => {
                      const id = e.target.value as DesignPresetId
                      if (DESIGN_PRESETS[id]) upd(() => DESIGN_PRESETS[id])
                    }}
                  >
                    <option value="">불러오기…</option>
                    <option value="woofer">우퍼</option>
                    <option value="midrange">미드레인지</option>
                    <option value="tweeter">트위터</option>
                  </select>
                </span>
                {h.panel}
              </div>
            )}
          </EditorHelpTip>
        </div>
        <div className="ds-actions">
          <EditorHelpTip topic="designAddToScene">
            {(h) => (
              <span className="ed-tool">
                <button
                  type="button"
                  className="ds-primary"
                  disabled={stop.length > 0}
                  aria-describedby={stop.length ? reasonId : `${reasonId}target`}
                  onClick={() =>
                    run(() => {
                      const id = p.onAdd(model)
                      if (id !== p.modelId) p.onModelId(id)
                    }, `${p.name} 을(를) 장면에 추가했습니다`)
                  }
                >
                  장면에 추가
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
          <EditorHelpTip topic="designReplaceModel">
            {(h) => (
              <span className="ed-tool">
                <button
                  type="button"
                  disabled={!inScene || stop.length > 0}
                  aria-describedby={stop.length ? reasonId : undefined}
                  onClick={() => run(() => p.onReplace(model), `장면의 ${users}개 드라이버를 이 설계로 바꿨습니다`)}
                >
                  이 모델 바꾸기{inScene ? ` (${users}개)` : ''}
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
          <EditorHelpTip topic="designSave">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={() => run(() => p.onSave({ id: p.modelId, name: p.name, design: d }), `"${p.name}" 을(를) 내 유닛에 저장했습니다`)}>
                  내 유닛에 저장
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
        </div>
        <p id={`${reasonId}target`} className="ed-hint ds-target">
          추가할 자리: <strong>{p.targetText}</strong>
        </p>
        {stop.length > 0 && (
          <p id={reasonId} className="ds-block" role="alert">
            <StatusIcon status="critical" /> 불가능 문제 {stop.length}개 때문에 장면에 넣을 수 없습니다: {stop.map((i) => i.text).join(' ')}
          </p>
        )}
        <p className={p.msg?.error ? 'ed-status ed-status-error' : 'ed-status'} role="status">
          {p.msg?.text ?? ''}
        </p>
      </div>

      <div className="ds-cols">
        <Inputs d={d} upd={upd} byField={byField} frameDiameter={model.geometry.frameDiameter} />

        <div className="ds-center">
          <EditorHelpTip topic="designSection">
            {(h) => (
              <h3 className="ds-h">
                실척 단면도 {h.button}
                {h.panel}
              </h3>
            )}
          </EditorHelpTip>
          <CrossSection design={d} derived={derived} layout={layout} x={xs} title={`${p.name} 단면도`} />
          <Motion x={xs} onX={setX} xmax={layout.xmax} xmech={layout.xmech} span={span} layout={layout} />
          <Charts d={d} result={result} x={xs} />
        </div>

        <Results d={d} result={result} prev={p.prev} general={general} issues={issues} name={p.name} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 왼쪽 입력
// ---------------------------------------------------------------------------

function Inputs({
  d,
  upd,
  byField,
  frameDiameter,
}: {
  d: DriverDesign
  upd: BodyProps['upd']
  byField: ReadonlyMap<DesignField, DesignIssue[]>
  frameDiameter: number
}) {
  const note = (f: DesignField) => (byField.get(f)?.length ? <IssueNote list={byField.get(f)} /> : undefined)
  // 시판 표기: 콘은 프레임 바깥 지름, 돔은 돔 몸통 지름 (트위터 돔은 ≈ 코일 지름) 으로 부른다
  const shape = d.diaphragm.shape
  const domeBasis = domeBasisDiameter(d.diaphragm.effectiveDiameter, d.suspension.surroundWidth, d.coil.diameter)
  const nominal = nominalInches(shape, shape === 'cone' ? frameDiameter : domeBasis)
  const dia = (patch: Partial<DriverDesign['diaphragm']>) => upd((x) => ({ ...x, diaphragm: { ...x.diaphragm, ...patch } }))
  const sus = (patch: Partial<DriverDesign['suspension']>) => upd((x) => ({ ...x, suspension: { ...x.suspension, ...patch } }))
  const coil = (patch: Partial<DriverDesign['coil']>) => upd((x) => ({ ...x, coil: { ...x.coil, ...patch } }))
  const mot = (patch: Partial<DriverDesign['motor']>) => upd((x) => ({ ...x, motor: { ...x.motor, ...patch } }))
  const sd = Math.PI * (d.diaphragm.effectiveDiameter / 2) ** 2
  return (
    <div className="ds-inputs">
      <fieldset className="ed-group ds-group ds-g-dia">
        <legend>진동판</legend>
        <SelectField label="모양" help="designShape" value={d.diaphragm.shape} options={optionsOf(SHAPE_LABEL)} onChange={(shape) => dia({ shape })} />
        <NumberField
          label="진동 지름"
          help="designDiameter"
          value={d.diaphragm.effectiveDiameter}
          unit={MM}
          {...rng('diaphragm.effectiveDiameter', MM)}
          step={1}
          digits={1}
          hint={`≈ ${inchText(d.diaphragm.effectiveDiameter)}`}
          note={
            <>
              시판 표기 <strong>{nominal}″급</strong> ({shape === 'cone' ? `프레임 ⌀${Math.round(frameDiameter * 1000)} mm = ${inchText(frameDiameter, 1)}` : `돔 ⌀${formatNumber(domeBasis * 1000, 1)} mm = ${inchText(domeBasis)}`} 기준)
              {note('diaphragm.effectiveDiameter')}
            </>
          }
          onCommit={(v) => dia({ effectiveDiameter: v })}
        />
        <SelectField
          label="재질"
          help="designMaterial"
          value={d.diaphragm.material}
          options={MATERIAL_IDS.map((id) => ({ value: id, label: DIAPHRAGM_MATERIALS[id].name }))}
          onChange={(material) => dia({ material })}
        />
        <NumberField
          label="두께"
          help="designThickness"
          value={d.diaphragm.thickness}
          unit={MICRON}
          {...rng('diaphragm.thickness', MICRON)}
          step={d.diaphragm.thickness < 1e-4 ? 1 : 10}
          digits={1}
          note={note('diaphragm.thickness')}
          onCommit={(v) => dia({ thickness: v })}
        />
      </fieldset>

      <fieldset className="ed-group ds-group ds-g-sus">
        <legend>서스펜션</legend>
        <SelectField label="서라운드 재질" help="designSurround" value={d.suspension.surround} options={optionsOf(SURROUND_LABEL)} onChange={(surround) => sus({ surround })} />
        <SelectField
          label="서라운드 모양"
          help="designSurroundProfile"
          value={d.suspension.surroundProfile}
          options={optionsOf(SURROUND_PROFILE_LABEL)}
          onChange={(surroundProfile) => sus({ surroundProfile })}
        />
        <NumberField
          label="서라운드 폭"
          help="designSurroundWidth"
          value={d.suspension.surroundWidth}
          unit={MM}
          {...rng('suspension.surroundWidth', MM)}
          step={0.5}
          digits={2}
          note={note('suspension.surroundWidth')}
          onCommit={(v) => sus({ surroundWidth: v })}
        />
        <NumberField
          label="서라운드 두께"
          help="designSurroundThickness"
          value={d.suspension.surroundThickness}
          unit={MM}
          {...rng('suspension.surroundThickness', MM)}
          step={0.05}
          digits={3}
          note={note('suspension.surroundThickness')}
          onCommit={(v) => sus({ surroundThickness: v })}
        />
        <NumberField
          label="강성"
          help="designStiffness"
          value={d.suspension.stiffness}
          unit={N_PER_MM}
          {...rng('suspension.stiffness', N_PER_MM)}
          step={0.1}
          digits={3}
          note={note('suspension.stiffness')}
          onCommit={(v) => sus({ stiffness: v })}
        />
        <NumberField
          label="행정 (Xmech)"
          help="designTravel"
          value={d.suspension.travel}
          unit={MM}
          {...rng('suspension.travel', MM)}
          step={0.1}
          digits={2}
          note={note('suspension.travel')}
          onCommit={(v) => sus({ travel: v })}
        />
      </fieldset>

      <fieldset className="ed-group ds-group ds-g-coil">
        <legend>보이스 코일</legend>
        <NumberField
          label="코일 지름"
          help="designCoilDiameter"
          value={d.coil.diameter}
          unit={MM}
          {...rng('coil.diameter', MM)}
          step={0.5}
          digits={1}
          hint={`≈ ${inchText(d.coil.diameter)}`}
          note={note('coil.diameter')}
          onCommit={(v) => coil({ diameter: v })}
        />
        <NumberField
          label="감은 높이"
          help="designWindingHeight"
          value={d.coil.windingHeight}
          unit={MM}
          {...rng('coil.windingHeight', MM)}
          step={0.5}
          digits={2}
          note={note('coil.windingHeight')}
          onCommit={(v) => coil({ windingHeight: v })}
        />
        <NumberField
          label="층 수"
          help="designLayers"
          value={d.coil.layers}
          unit={NONE}
          {...rng('coil.layers', NONE)}
          step={1}
          digits={0}
          note={note('coil.layers')}
          onCommit={(v) => {
            if (!Number.isInteger(v)) throw new Error('층 수는 정수로 적어 주세요')
            coil({ layers: v })
          }}
        />
        <SelectField label="선재" help="designWire" value={d.coil.wire} options={optionsOf(WIRE_LABEL)} onChange={(wire) => coil({ wire })} />
        <NumberField
          label="선 지름"
          help="designWireDiameter"
          value={d.coil.wireDiameter}
          unit={MM}
          {...rng('coil.wireDiameter', MM)}
          step={0.01}
          digits={3}
          note={note('coil.wireDiameter')}
          onCommit={(v) => coil({ wireDiameter: v })}
        />
        <SelectField label="보빈" help="designFormer" value={d.coil.former} options={optionsOf(FORMER_LABEL)} onChange={(former) => coil({ former })} />
      </fieldset>

      <fieldset className="ed-group ds-group ds-g-motor">
        <legend>자석 · 모터</legend>
        <SelectField label="자석" help="designMagnet" value={d.motor.magnet} options={optionsOf(MAGNET_LABEL)} onChange={(magnet) => mot({ magnet })} />
        <NumberField
          label="자석 질량"
          help="designMagnetMass"
          value={d.motor.magnetMass}
          unit={GRAM}
          {...rng('motor.magnetMass', GRAM)}
          step={10}
          digits={1}
          note={note('motor.magnetMass')}
          onCommit={(v) => mot({ magnetMass: v })}
        />
        <NumberField
          label="틈 높이"
          help="designGapHeight"
          value={d.motor.gapHeight}
          unit={MM}
          {...rng('motor.gapHeight', MM)}
          step={0.5}
          digits={2}
          note={note('motor.gapHeight')}
          onCommit={(v) => mot({ gapHeight: v })}
        />
        <CheckField label="쇼팅 링" help="designShortingRing" checked={d.motor.shortingRing} onChange={(shortingRing) => mot({ shortingRing })} />
        <CheckField label="자성유체" help="designFerrofluid" checked={d.motor.ferrofluid} onChange={(ferrofluid) => mot({ ferrofluid })} />
      </fieldset>

      <fieldset className="ed-group ds-group ds-g-rear">
        <legend>뒤 밀폐</legend>
        <CheckField
          label="뒤를 막음"
          help="designRearSealed"
          checked={d.rearChamber !== undefined}
          onChange={(on) =>
            upd((x) => {
              if (!on) {
                const rest: { -readonly [K in keyof DriverDesign]: DriverDesign[K] } = { ...x }
                delete rest.rearChamber
                return rest
              }
              const [lo, hi] = DESIGN_RANGES.rearChamber
              // 진동판 넓이 × 10 mm 깊이로 시작 (사용자가 바로 고침)
              return { ...x, rearChamber: Math.min(hi, Math.max(lo, sd * 0.01)) }
            })
          }
        />
        {d.rearChamber !== undefined && (
          <NumberField
            label="뒤 공간 부피"
            help="designRearVolume"
            value={d.rearChamber}
            unit={CM3}
            {...rng('rearChamber', CM3)}
            step={1}
            digits={2}
            note={note('rearChamber')}
            onCommit={(v) => upd((x) => ({ ...x, rearChamber: v }))}
          />
        )}
        {d.rearChamber === undefined && byField.get('rearChamber') && <IssueNote list={byField.get('rearChamber')} />}
      </fieldset>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 움직여 보기
// ---------------------------------------------------------------------------

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

function Motion(p: { x: number; onX: (x: number) => void; xmax: number; xmech: number; span: number; layout: ReturnType<typeof sectionLayout> }) {
  const id = useId()
  const [play, setPlay] = useState<'xmax' | 'xmech' | null>(null)
  const [reduced] = useState(reducedMotion)
  const onX = useLatest(p.onX)
  const amp = play === 'xmax' ? p.xmax : play === 'xmech' ? p.xmech : 0
  useEffect(() => {
    if (!play || reduced || !(amp > 0)) return
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      onX.current(amp * Math.sin(((t - t0) / 2600) * 2 * Math.PI))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [play, amp, reduced, onX])

  const mmv = (m: number) => Number((m * 1e3).toFixed(2))
  const linear = p.xmax > 0 ? Math.abs(p.x) / p.xmax : 0
  const stretch = p.xmech > 0 ? Math.abs(p.x) / p.xmech : 0
  const where = p.x === 0 ? '쉼 위치' : `${p.x > 0 ? '앞으로' : '뒤로'} ${Math.abs(mmv(p.x))} mm`
  const valueText = `${where}, Xmax 의 ${Math.round(linear * 100)} %, Xmech 의 ${Math.round(stretch * 100)} %`
  const state =
    stretch >= 1
      ? { cls: 'bad', text: '서스펜션이 끝까지 늘어났습니다. 여기서 더 가면 단단히 부딪힙니다.' }
      : linear > 1
        ? { cls: 'warn', text: '코일이 틈을 벗어나기 시작했습니다. 힘이 약해지고 소리가 일그러집니다.' }
        : { cls: 'ok', text: '선형 범위 안입니다. 코일이 틈 안에 머뭅니다.' }
  const jumps = [
    { label: '−Xmech', v: -p.xmech },
    { label: '−Xmax', v: -p.xmax },
    { label: '0', v: 0 },
    { label: '+Xmax', v: p.xmax },
    { label: '+Xmech', v: p.xmech },
  ]
  return (
    <EditorHelpTip topic="designMotion">
      {(h) => (
        <fieldset className="ed-group ds-motion">
          <legend>
            움직여 보기 {h.button}
          </legend>
          {h.panel}
          <div className="ds-motion-row">
            <label htmlFor={`${id}x`}>변위</label>
            <input
              id={`${id}x`}
              type="range"
              min={-p.span * 1e3}
              max={p.span * 1e3}
              step={Math.max(0.001, (p.span * 1e3) / 200)}
              value={p.x * 1e3}
              aria-valuetext={valueText}
              onChange={(e) => {
                setPlay(null)
                p.onX(Number(e.target.value) / 1e3)
              }}
            />
            <output htmlFor={`${id}x`} className="ds-motion-val">
              {p.x >= 0 ? '+' : '−'}
              {Math.abs(mmv(p.x)).toFixed(2)} mm
            </output>
          </div>
          <div className="ds-motion-row ds-jumps" role="group" aria-label="변위 바로 가기">
            {jumps.map((j) => (
              <button
                key={j.label}
                type="button"
                onClick={() => {
                  setPlay(null)
                  p.onX(j.v)
                }}
              >
                {j.label}
              </button>
            ))}
          </div>
          <EditorHelpTip topic="designMotionPlay">
            {(hp) => (
              <div className="ds-motion-row">
                <span role="group" aria-label="재생" className="ds-play">
                  <button type="button" disabled={reduced} aria-pressed={play === 'xmax'} onClick={() => setPlay(play === 'xmax' ? null : 'xmax')}>
                    ±Xmax 재생
                  </button>
                  <button type="button" disabled={reduced} aria-pressed={play === 'xmech'} onClick={() => setPlay(play === 'xmech' ? null : 'xmech')}>
                    ±Xmech 재생
                  </button>
                  <button
                    type="button"
                    disabled={!play}
                    onClick={() => {
                      setPlay(null)
                      p.onX(0)
                    }}
                  >
                    정지
                  </button>
                </span>
                {hp.button}
                {hp.panel}
              </div>
            )}
          </EditorHelpTip>
          {reduced && <p className="ed-hint">움직임 줄이기 설정이 켜져 있어 자동 재생을 껐습니다. 슬라이더로 옮겨 보세요.</p>}
          <p className={`ds-motion-state ds-state-${state.cls}`}>
            <StatusIcon status={state.cls === 'ok' ? 'good' : state.cls === 'warn' ? 'warning' : 'critical'} /> {state.text}
          </p>
          <dl className="ds-motion-meters">
            <div>
              <dt>틈 안 코일</dt>
              <dd>
                <Meter v={motionCoil(p.layout, p.x)} />
              </dd>
            </div>
            <div>
              <dt>서스펜션 늘어남</dt>
              <dd>
                <Meter v={Math.min(1.15, stretch)} invert />
              </dd>
            </div>
          </dl>
        </fieldset>
      )}
    </EditorHelpTip>
  )
}

const motionCoil = (l: ReturnType<typeof sectionLayout>, x: number) => motionState(l, x).coilInGap

/** 0~1 막대 + 글자 (invert = 클수록 나쁨) */
function Meter({ v, invert }: { v: number; invert?: boolean }) {
  const bad = invert ? v >= 1 : v < 0.82
  const warn = invert ? v >= 0.8 : v < 0.97
  return (
    <span className="ds-meter">
      <span className="ds-meter-track" aria-hidden="true">
        <span className={`ds-meter-fill ${bad ? 'ds-bad' : warn ? 'ds-warn' : 'ds-ok'}`} style={{ width: `${Math.min(100, v * 100)}%` }} />
      </span>
      <span className="ds-meter-text">{Math.round(v * 100)} %</span>
    </span>
  )
}

// ---------------------------------------------------------------------------
// 오른쪽 결과
// ---------------------------------------------------------------------------

function Results(p: {
  d: DriverDesign
  result: DesignedDriver
  prev: DesignedDriver['derived'] | null
  general: readonly DesignIssue[]
  issues: readonly DesignIssue[]
  name: string
}) {
  const { derived, model } = p.result
  const realism = useMemo(
    () => [{ key: 'design', connectorId: '', label: p.name, report: evaluateRealismWithDiaphragm(driverRealismInput(model, 'lf', 'horizontal')) }],
    [model, p.name],
  )
  const total = MASS_PARTS.reduce((a, m) => a + derived.masses[m.key], 0)
  const g = (kg: number) => `${Number((kg * 1e3).toPrecision(3))} g`

  return (
    <div className="ds-results">
      <EditorHelpTip topic="designTsTable">
        {(h) => (
          <section className="ds-card">
            <h3 className="ds-h">
              T/S · 계산값 {h.button}
            </h3>
            {h.panel}
            <table className="ds-ts">
              <thead>
                <tr>
                  <th scope="col">값</th>
                  <th scope="col">뜻</th>
                  <th scope="col" className="ds-num">
                    결과
                  </th>
                  <th scope="col">
                    <span className="ed-visually-hidden">이전 대비</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {TS_ROWS.map((r) => {
                  const v = r.value(derived)
                  const pv = p.prev ? r.value(p.prev) : undefined
                  const dl = deltaOf(pv, v)
                  return (
                    <tr key={r.key}>
                      <th scope="row">{r.label}</th>
                      <td className="ds-muted">{r.name}</td>
                      <td className="ds-num">
                        {fmtValue(v, r.digits)} {Number.isFinite(v) && <span className="ds-unit">{r.unit}</span>}
                      </td>
                      <td className={`ds-delta ds-delta-${dl ?? 'none'}`}>
                        {dl === 'up' || dl === 'down' ? (
                          <>
                            <span aria-hidden="true">{dl === 'up' ? '▲' : '▼'}</span>
                            <span className="ed-visually-hidden">
                              이전 {fmtValue(pv!, r.digits)} 보다 {dl === 'up' ? '커짐' : '작아짐'}
                            </span>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
                <tr>
                  <th scope="row">코일</th>
                  <td className="ds-muted">틈과 길이 비교</td>
                  <td className="ds-num">{hangText(derived.hang)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </section>
        )}
      </EditorHelpTip>

      <EditorHelpTip topic="designMassBar">
        {(h) => (
          <section className="ds-card">
            <h3 className="ds-h">
              질량 내역 <span className="ds-muted">합계 {g(total)} (공기 제외)</span> {h.button}
            </h3>
            {h.panel}
            <div className="ds-massbar" aria-hidden="true">
              {MASS_PARTS.map((m, i) => (
                <span key={m.key} className={`ds-mass-seg ds-mass-${i + 1}`} style={{ flexGrow: total > 0 ? Math.max(0, derived.masses[m.key]) / total : 0 }} />
              ))}
            </div>
            <ul className="ds-mass-legend">
              {MASS_PARTS.map((m, i) => (
                <li key={m.key}>
                  <span className={`ds-swatch ds-mass-${i + 1}`} aria-hidden="true" />
                  {m.name} {g(derived.masses[m.key])} ({total > 0 ? Math.round((derived.masses[m.key] / total) * 100) : 0} %)
                </li>
              ))}
            </ul>
          </section>
        )}
      </EditorHelpTip>

      <EditorHelpTip topic="designIssues">
        {(h) => (
          <section className="ds-card">
            <h3 className="ds-h">
              설계 문제 {h.button}
            </h3>
            {h.panel}
            {p.issues.length === 0 ? (
              <p className="ed-muted">부품끼리 맞지 않는 곳이 없습니다.</p>
            ) : (
              <ul className="rl-list">
                {[...p.issues]
                  .sort((a, b) => sevRank(a) - sevRank(b))
                  .map((i, k) => (
                    <li key={k} className={`rl-item rl-border-${SEVERITY_STATUS[i.severity]}`}>
                      <p className="rl-line rl-item-head">
                        <StatusIcon status={SEVERITY_STATUS[i.severity]} />
                        <span className="rl-sev">{SEVERITY_LABEL[i.severity]}</span>
                        <span className="rl-rule">{i.field ? FIELD_LABEL[i.field] : '전체'}</span>
                      </p>
                      <p>{i.text}</p>
                    </li>
                  ))}
              </ul>
            )}
            {p.general.length > 0 && <p className="ed-hint">칸이 정해지지 않은 문제 {p.general.length}개는 여기에만 보입니다.</p>}
          </section>
        )}
      </EditorHelpTip>

      <section className="ds-card">
        <RealismSection items={realism} />
      </section>
    </div>
  )
}

/** 가운데 아래 그래프: 축 위 SPL·임피던스 (무한 배플 또는 밀폐 상자), 큰 신호 곡선 */
function Charts(p: { d: DriverDesign; result: DesignedDriver; x: number }) {
  const { derived, model } = p.result
  const deferred = useDeferredValue(model)
  const [box, setBox] = useState<'ib' | 'closed'>(() => (p.d.rearChamber !== undefined || p.d.role === 'tweeter' ? 'ib' : 'closed'))
  const [vb, setVb] = useState(() => Math.min(0.2, Math.max(0.5e-3, Number((derived.Vas * 0.7).toPrecision(2)))))
  const resp = useMemo(() => designResponse(deferred, box === 'closed' ? vb : null), [deferred, box, vb])
  const nl = useMemo(() => nonlinearSamples(deferred), [deferred])
  const [hover, setHover] = useState<number | null>(null)
  // 임피던스 축: 높은 주파수 인덕턴스 오름이 공진 봉우리를 눌러 버리지 않게 5 kHz 아래 최대 기준 (위는 잘림)
  const zMax = useMemo(() => {
    if (!resp) return 1
    let m = derived.Re * 3
    resp.freqs.forEach((f, i) => {
      if (f <= 5000 && Number.isFinite(resp.impedance[i])) m = Math.max(m, resp.impedance[i])
    })
    return niceAxisMax(m * 1.2)
  }, [resp, derived.Re])
  const splMax = resp ? Math.ceil(Math.max(...resp.spl.filter(Number.isFinite)) / 5) * 5 + 5 : 100
  return (
    <div className="ds-charts">
      <section className="ds-card">
        <EditorHelpTip topic="designBoxMode">
          {(h) => (
            <div className="ds-boxmode">
              <span role="radiogroup" aria-label="그래프 장착" className="ds-seg">
                <button type="button" role="radio" aria-checked={box === 'ib'} onClick={() => setBox('ib')}>
                  무한 배플
                </button>
                <button type="button" role="radio" aria-checked={box === 'closed'} onClick={() => setBox('closed')}>
                  밀폐 상자
                </button>
              </span>
              {h.button}
              {h.panel}
            </div>
          )}
        </EditorHelpTip>
        {box === 'closed' && (
          <NumberField label="상자 부피" help="designBoxVolume" value={vb} unit={LITER} min={0.05} max={500} step={1} digits={2} onCommit={setVb} />
        )}
        {box === 'closed' && model.sealedRear && <p className="ed-hint">뒤가 막힌 유닛이라 상자 부피가 그래프에 영향을 주지 않습니다.</p>}
        {resp ? (
          <>
            <EditorHelpTip topic="designChartSpl">
              {(h) => (
                <EditorChart
                  title="축 위 음압 (2.83 V · 1 m)"
                  unit="dB"
                  freqs={resp.freqs}
                  series={[{ key: 'spl', label: 'SPL', color: 'var(--ed-cat-1)', values: resp.spl, tone: 'strong' }]}
                  domain={[splMax - 45, splMax]}
                  hoverIndex={hover}
                  onHover={setHover}
                  height={170}
                  references={[{ value: derived.sensitivity2V83, label: `감도 ${derived.sensitivity2V83.toFixed(1)} dB` }]}
                  help={h}
                />
              )}
            </EditorHelpTip>
            <EditorHelpTip topic="designChartImpedance">
              {(h) => (
                <EditorChart
                  title="임피던스"
                  unit="Ω"
                  freqs={resp.freqs}
                  series={[{ key: 'z', label: '|Z|', color: 'var(--ed-cat-2)', values: resp.impedance, tone: 'strong' }]}
                  domain={[0, zMax]}
                  hoverIndex={hover}
                  onHover={setHover}
                  height={150}
                  references={[{ value: derived.Re, label: `Re ${derived.Re.toFixed(1)} Ω` }]}
                  help={h}
                />
              )}
            </EditorHelpTip>
          </>
        ) : (
          <p className="ed-hint">그래프를 계산하지 못했습니다.</p>
        )}
      </section>
      {nl && (
        <section className="ds-card">
          <EditorHelpTip topic="designNonlinear">{(h) => <NonlinearChart samples={nl} x={p.x} help={h} />}</EditorHelpTip>
        </section>
      )}
    </div>
  )
}

const SEV = { impossible: 0, major: 1, minor: 2, info: 3 } as const
const sevRank = (i: DesignIssue) => SEV[i.severity]
