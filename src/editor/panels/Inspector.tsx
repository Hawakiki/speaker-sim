/**
 * 오른쪽 인스펙터: 선택 대상의 모든 속성을 숫자로 편집 (끌기의 대안, WCAG 2.5.7).
 */
import { useMemo, type ReactNode } from 'react'
import { DRIVER_LIBRARY } from '../../scene/examples'
import { innerSize } from '../../scene/geometry'
import type { Chamber, Connector, DriverConnector, Enclosure, FaceId, SpeakerScene } from '../../scene/types'
import type { FillMaterial } from '../../sim/boxFill'
import { FACE_LABEL, FACES, type MountTarget, type Selection } from '../model'
import {
  deleteConnector,
  deleteDivider,
  deleteEnclosure,
  duplicateConnector,
  duplicateEnclosure,
  flipConnector,
  moveConnector,
  moveEnclosure,
  remountConnector,
  renameScene,
  resizeEnclosure,
  setEnclosureYaw,
  targetOf,
  uniqueId,
  updateChamber,
  updateConnector,
  updateDivider,
  updateEnclosure,
  WALL_RANGE,
} from '../ops'
import {
  chooseMaterial,
  diaphragmEdited,
  diaphragmInfo,
  isUltrasonic,
  MATERIAL_IDS,
  resetDiaphragm,
  setDiaphragm,
  THICKNESS_RANGE,
  wayOf,
  type DiaphragmWay,
} from '../diaphragm'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { GrilleInspector } from '../grille/GrilleInspector'
import { DriverHornSection, HornPassageFields } from '../horn/HornFields'
import { addGrille } from '../grille/ops'
import { connectorRealism } from '../realism'
import { DIAPHRAGM_MATERIALS } from '../../sim/materials'
import type { DiaphragmMaterialId } from '../../scene/types'
import { CheckField, FieldGroup, NumberField, ReadoutField, SelectField, TextField } from './fields'
import { RealismSection } from './realismView'
import { sideText, volumeText } from './text'
import { CM2, DEG, formatNumber, GRAM, KG_M3, LITER, MICRON, MM, MM_PER_N, NONE, PERCENT } from './units'

export interface InspectorProps {
  readonly scene: SpeakerScene
  readonly selection: Selection
  /** fn 을 적용해 히스토리에 기록. 실패하면 상태 줄에 알리고 Error 를 다시 던진다 (입력칸이 보여 줌) */
  readonly apply: (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void
  readonly onSelect: (sel: Selection) => void
  /** 연결체 삭제 요청 (드라이버면 전용 크로스오버 정리 확인창). 없으면 바로 지움 */
  readonly onDeleteConnector?: (id: string) => void
  /** 설계 창에서 만든 모델이면 그 설계 창 열기 */
  readonly onOpenDesign?: (modelId: string, opener: HTMLElement) => void
}

export function Inspector(p: InspectorProps) {
  const sel = p.selection
  let body
  if (!sel) body = <SceneInspector {...p} />
  else if (sel.kind === 'enclosure') {
    const e = p.scene.enclosures.find((x) => x.id === sel.id)
    body = e ? <EnclosureInspector {...p} enclosure={e} face={sel.face ?? '+z'} /> : null
  } else if (sel.kind === 'divider') {
    const e = p.scene.enclosures.find((x) => x.id === sel.enclosureId)
    body = e ? <DividerInspector {...p} enclosure={e} dividerId={sel.id} /> : null
  } else if (sel.kind === 'connector') {
    const c = p.scene.connectors.find((x) => x.id === sel.id)
    body = c ? <ConnectorInspector {...p} connector={c} /> : null
  } else if (sel.kind === 'grille') {
    const g = p.scene.grilles?.find((x) => x.id === sel.id)
    body = g ? <GrilleInspector scene={p.scene} grille={g} apply={p.apply} onSelect={p.onSelect} /> : null
  } else {
    const ch = p.scene.chambers.find((x) => x.id === sel.id)
    body = ch ? <ChamberInspector {...p} chamber={ch} /> : null
  }
  return (
    <section className="ed-panel ed-inspector" aria-labelledby="ed-inspector-title">
      <h2 id="ed-inspector-title">인스펙터</h2>
      {body}
    </section>
  )
}

function SceneInspector(p: InspectorProps) {
  return (
    <>
      <p className="ed-muted">아무것도 선택하지 않았습니다. 3D 화면이나 왼쪽 객체 목록에서 고르세요.</p>
      <TextField label="장면 이름" help="sceneName" value={p.scene.name} onCommit={(v) => p.apply((s) => renameScene(s, v), '장면 이름을 바꿨습니다')} />
    </>
  )
}

/** 버튼 동작: 실패는 상태 줄이 이미 알렸으므로 여기서 삼킴 */
function act(f: () => void) {
  try {
    f()
  } catch {
    // apply 가 상태 줄에 이유를 보여 줌
  }
}

function Actions(p: { onDuplicate?: () => void; onDelete: () => void; extra?: ReactNode }) {
  const { onDuplicate, onDelete } = p
  return (
    <div className="ed-actions">
      {p.extra}
      {onDuplicate && (
        <button type="button" onClick={() => act(onDuplicate)}>
          복제 <kbd>Ctrl+D</kbd>
        </button>
      )}
      <button type="button" className="ed-danger" onClick={() => act(onDelete)}>
        삭제 <kbd>Delete</kbd>
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 상자
// ---------------------------------------------------------------------------

function EnclosureInspector(p: InspectorProps & { enclosure: Enclosure; face: FaceId }) {
  const e = p.enclosure
  const id = e.id
  const ap = p.apply
  const dims = ['폭 (x)', '높이 (y)', '깊이 (z)'] as const
  return (
    <>
      <h3>상자: {e.name}</h3>
      <TextField label="이름" help="encName" value={e.name} onCommit={(v) => ap((s) => updateEnclosure(s, id, { name: v }), '상자 이름을 바꿨습니다')} />
      <FieldGroup legend="바깥 치수" help="encSize">
        {dims.map((label, axis) => (
          <NumberField
            key={label}
            label={label}
            value={e.size[axis]}
            unit={MM}
            min={20}
            max={3000}
            step={5}
            digits={1}
            onCommit={(v) =>
              ap((s) => resizeEnclosure(s, id, axis as 0 | 1 | 2, v, axis === 1 ? '-' : 'center'), '상자 크기를 바꿨습니다')
            }
          />
        ))}
      </FieldGroup>
      <FieldGroup legend="위치" help="encPosition">
        {(['x', 'y', 'z'] as const).map((axisName, axis) => (
          <NumberField
            key={axisName}
            label={axisName}
            value={e.position[axis]}
            unit={MM}
            step={5}
            digits={1}
            onCommit={(v) => {
              const pos = [...e.position] as [number, number, number]
              pos[axis] = v
              ap((s) => moveEnclosure(s, id, pos, 1e-6), '상자를 옮겼습니다')
            }}
          />
        ))}
      </FieldGroup>
      <NumberField
        label="회전"
        help="encYaw"
        value={e.yawDeg}
        unit={DEG}
        min={-360}
        max={360}
        step={15}
        digits={2}
        onCommit={(v) => ap((s) => setEnclosureYaw(s, id, v), '상자를 돌렸습니다')}
      />
      <NumberField
        label="벽 두께"
        help="encWall"
        value={e.wall}
        unit={MM}
        min={WALL_RANGE[0] * 1000}
        max={WALL_RANGE[1] * 1000}
        step={1}
        digits={1}
        onCommit={(v) => ap((s) => updateEnclosure(s, id, { wall: v }), '벽 두께를 바꿨습니다')}
      />
      <SelectField
        label="부품을 놓을 면"
        help="targetFace"
        value={p.face}
        options={FACES.map((f) => ({ value: f, label: FACE_LABEL[f] }))}
        onChange={(f) => p.onSelect({ kind: 'enclosure', id, face: f })}
      />
      <EditorHelpTip topic="libGrille">
        {(h) => (
          <div className="ed-actions">
            <button
              type="button"
              onClick={() =>
                act(() => {
                  let nid = ''
                  ap((s) => {
                    const r = addGrille(s, id, p.face)
                    nid = r.id
                    return r.scene
                  }, `${FACE_LABEL[p.face]}에 그릴을 달았습니다`)
                  if (nid) p.onSelect({ kind: 'grille', id: nid })
                })
              }
            >
              이 면에 그릴 달기
            </button>
            {h.button}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      <Actions
        onDuplicate={() => {
          const nid = uniqueId(p.scene, id)
          ap((s) => duplicateEnclosure(s, id, nid), '상자를 복제했습니다')
          p.onSelect({ kind: 'enclosure', id: nid })
        }}
        onDelete={() => {
          ap((s) => deleteEnclosure(s, id), '상자를 지웠습니다')
          p.onSelect(null)
        }}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// 칸막이
// ---------------------------------------------------------------------------

function DividerInspector(p: InspectorProps & { enclosure: Enclosure; dividerId: string }) {
  const e = p.enclosure
  const d = e.dividers.find((x) => x.id === p.dividerId)
  if (!d) return null
  const a = d.axis === 'x' ? 0 : d.axis === 'y' ? 1 : 2
  const L = innerSize(e)[a]
  const ap = p.apply
  const sorted = [...e.dividers].sort((x, y) => x.at - y.at)
  const k = sorted.findIndex((x) => x.id === d.id)
  const cellChamber = (cell: number) => p.scene.chambers.find((c) => c.enclosureId === e.id && c.cell === cell)
  const sideInfo = (cell: number) => {
    const ch = cellChamber(cell)
    return ch ? `${ch.id} (${volumeText(p.scene, ch.id)})` : '?'
  }
  return (
    <>
      <h3>칸막이: {d.id}</h3>
      <p className="ed-muted">{e.name} 안</p>
      <SelectField
        label="방향"
        help="divAxis"
        value={d.axis}
        options={[
          { value: 'z', label: 'z — 앞뒤로 나눔' },
          { value: 'y', label: 'y — 위아래로 나눔' },
          { value: 'x', label: 'x — 좌우로 나눔' },
        ]}
        onChange={(axis) => ap((s) => updateDivider(s, e.id, d.id, { axis }), '칸막이 방향을 바꿨습니다')}
      />
      <NumberField
        label="위치"
        help="divAt"
        value={d.at * L}
        unit={MM}
        min={0}
        max={L * 1000}
        step={5}
        digits={1}
        onCommit={(v) => ap((s) => updateDivider(s, e.id, d.id, { at: v / L }), '칸막이를 옮겼습니다')}
      />
      <NumberField
        label="두께"
        help="divThickness"
        value={d.thickness}
        unit={MM}
        min={WALL_RANGE[0] * 1000}
        max={WALL_RANGE[1] * 1000}
        step={1}
        digits={1}
        onCommit={(v) => ap((s) => updateDivider(s, e.id, d.id, { thickness: v }), '칸막이 두께를 바꿨습니다')}
      />
      <ReadoutField label="양쪽 공기 방" help="chamberVolume">
        + 쪽: {sideInfo(k + 1)}
        <br />− 쪽: {sideInfo(k)}
      </ReadoutField>
      <Actions onDelete={() => {
        ap((s) => deleteDivider(s, e.id, d.id), '칸막이를 지웠습니다. 두 공기 방이 합쳐졌습니다')
        p.onSelect({ kind: 'enclosure', id: e.id })
      }} />
    </>
  )
}

// ---------------------------------------------------------------------------
// 부품
// ---------------------------------------------------------------------------

const targetValue = (t: MountTarget) => (t.kind === 'face' ? `face:${t.enclosureId}:${t.face}` : `div:${t.enclosureId}:${t.dividerId}`)

function allTargets(scene: SpeakerScene): { value: string; label: string; target: MountTarget }[] {
  const out: { value: string; label: string; target: MountTarget }[] = []
  for (const e of scene.enclosures) {
    for (const f of FACES) {
      const t: MountTarget = { kind: 'face', enclosureId: e.id, face: f }
      out.push({ value: targetValue(t), label: `${e.name} · ${FACE_LABEL[f]}`, target: t })
    }
    for (const d of e.dividers) {
      const t: MountTarget = { kind: 'divider', enclosureId: e.id, dividerId: d.id }
      out.push({ value: targetValue(t), label: `${e.name} · 칸막이 ${d.id}`, target: t })
    }
  }
  return out
}

function ConnectorInspector(p: InspectorProps & { connector: Connector }) {
  const c = p.connector
  const id = c.id
  const ap = p.apply
  const targets = allTargets(p.scene)
  const kindName = c.kind === 'driver' ? '드라이버' : c.kind === 'port' ? '포트' : c.kind === 'horn' ? '혼 통로' : '패시브 라디에이터'
  return (
    <>
      <h3>
        {kindName}: {c.name}
      </h3>
      <TextField label="이름" help="conName" value={c.name} onCommit={(v) => ap((s) => updateConnector(s, id, { name: v }), '이름을 바꿨습니다')} />
      <SelectField
        label="붙인 자리"
        help="mountTarget"
        value={targetValue(targetOf(c.mount))}
        options={targets}
        onChange={(v) => {
          const t = targets.find((x) => x.value === v)?.target
          if (t) ap((s) => remountConnector(s, id, t), '부품을 다른 자리로 옮겼습니다')
        }}
      />
      <FieldGroup legend="면 위 위치" help="mountUv">
        {(['u (오른쪽)', 'v (위)'] as const).map((label, i) => (
          <NumberField
            key={label}
            label={label}
            value={c.mount.uv[i]}
            unit={MM}
            step={5}
            digits={1}
            onCommit={(v) => {
              const uv: [number, number] = [c.mount.uv[0], c.mount.uv[1]]
              uv[i] = v
              ap((s) => moveConnector(s, id, uv), '부품을 옮겼습니다')
            }}
          />
        ))}
      </FieldGroup>
      <ReadoutField label="닿는 공기" help="sides">
        A면: {sideText(p.scene, c.sideA)}
        <br />
        B면: {sideText(p.scene, c.sideB)}
      </ReadoutField>

      {c.kind === 'driver' && (
        <>
          <SelectField
            label="모델"
            help="driverModel"
            value={c.modelId}
            options={[
              ...DRIVER_LIBRARY.map((m) => ({ value: m.id, label: m.name })),
              ...p.scene.driverModels.filter((m) => !DRIVER_LIBRARY.some((x) => x.id === m.id)).map((m) => ({ value: m.id, label: m.name })),
            ]}
            onChange={(modelId) => ap((s) => updateConnector(s, id, { modelId }), '드라이버 모델을 바꿨습니다')}
          />
          <CheckField
            label="뒤집어 장착 (자석이 A면 쪽)"
            help="reversed"
            checked={c.reversed}
            onChange={() => ap((s) => flipConnector(s, id), c.reversed ? '바로 장착으로 돌렸습니다' : '뒤집어 장착했습니다')}
          />
          <DriverModelInfo scene={p.scene} connector={c} />
          {p.scene.driverModels.find((m) => m.id === c.modelId)?.design && (
            <EditorHelpTip topic="designOpenFromModel">
              {(h) => (
                <div className="ed-field">
                  <span className="ed-field-label">
                    <span>직접 설계한 유닛</span>
                    {h.button}
                  </span>
                  <span className="ed-field-input">
                    <button type="button" disabled={!p.onOpenDesign} onClick={(e) => p.onOpenDesign?.(c.modelId, e.currentTarget)}>
                      설계 열기
                    </button>
                  </span>
                  {h.panel}
                </div>
              )}
            </EditorHelpTip>
          )}
          <DriverHornSection scene={p.scene} connector={c} apply={ap} />
          {/* 설계 유닛의 진동판은 설계 창에서 (여기서 고치면 설계와 어긋남) */}
          {!p.scene.driverModels.find((m) => m.id === c.modelId)?.design && <DiaphragmFields scene={p.scene} apply={ap} modelId={c.modelId} way="lf" />}
          {p.scene.driverModels.find((m) => m.id === c.modelId)?.coaxial && (
            <DiaphragmFields scene={p.scene} apply={ap} modelId={c.modelId} way="hf" />
          )}
          <ReadoutField label={c.hfTerminals ? 'LF 배선' : '배선'} help="terminals">
            + → {c.terminals.plus}, − → {c.terminals.minus}
          </ReadoutField>
          {c.hfTerminals && (
            <ReadoutField label="HF 배선" help="hfTerminals">
              + → {c.hfTerminals.plus}, − → {c.hfTerminals.minus}
            </ReadoutField>
          )}
        </>
      )}

      {c.kind === 'port' && <PortFields {...p} connector={c} />}
      {c.kind === 'pr' && <PrFields {...p} connector={c} />}
      {c.kind === 'horn' && <HornPassageFields connector={c} apply={ap} />}

      <ConnectorRealism scene={p.scene} connector={c} />

      <Actions
        onDuplicate={() => {
          const nid = uniqueId(p.scene, id)
          ap((s) => duplicateConnector(s, id, nid), '부품을 복제했습니다')
          p.onSelect({ kind: 'connector', id: nid })
        }}
        onDelete={() => {
          if (p.onDeleteConnector) return p.onDeleteConnector(id)
          ap((s) => deleteConnector(s, id), '부품을 지웠습니다')
          p.onSelect({ kind: 'enclosure', id: c.mount.enclosureId })
        }}
      />
    </>
  )
}

/** 드라이버 모델 정보: 뒤 밀폐, 동축 LF/HF */
function DriverModelInfo(p: { scene: SpeakerScene; connector: DriverConnector }) {
  const m = p.scene.driverModels.find((x) => x.id === p.connector.modelId)
  if (!m) return null
  const hz = (f: number) => `${formatNumber(f, 0)} Hz`
  return (
    <>
      <ReadoutField label="뒤 밀폐" help="driverSealedRear">
        {m.sealedRear ? '예 — 뒤가 자체 캔으로 막혀 상자 공기와 분리' : '아니오 — 진동판 뒤가 상자 공기와 이어짐'}
      </ReadoutField>
      {m.coaxial && (
        <ReadoutField label="동축 LF / HF" help="coaxInfo">
          LF: {m.geometry.diaphragm === 'cone' ? '콘' : '돔'} · Fs {hz(m.ts.Fs)} · Sd {formatNumber(m.ts.Sd * 1e4, 1)} cm² · Xmax {formatNumber(m.ts.Xmax * 1e3, 1)} mm
          <br />
          HF: {m.coaxial.name} · Fs {hz(m.coaxial.ts.Fs)} · Sd {formatNumber(m.coaxial.ts.Sd * 1e4, 1)} cm² · 뒤 밀폐
        </ReadoutField>
      )}
    </>
  )
}

type MaterialChoice = 'none' | DiaphragmMaterialId

/** 진동판 재질·두께 편집 + 계산값 (장면 모델 사본을 고침 — T/S 는 그대로, 브레이크업만 바뀜) */
function DiaphragmFields(p: { scene: SpeakerScene; apply: InspectorProps['apply']; modelId: string; way: DiaphragmWay }) {
  const { scene, modelId, way } = p
  const m = scene.driverModels.find((x) => x.id === modelId)
  const w = m ? wayOf(m, way) : null
  const info = useMemo(() => {
    const x = m ? wayOf(m, way) : null
    return x?.spec ? diaphragmInfo(x.ts, x.shape, x.spec) : null
  }, [m, way])
  if (!m || !w) return null
  const ap = p.apply
  const coax = m.coaxial !== undefined
  const legend = `진동판${coax ? (way === 'lf' ? ' (LF)' : ' (HF)') : ''}`
  const shapeName = w.shape === 'cone' ? '콘' : w.shape === 'dome' ? '돔' : '리본'
  const users = scene.connectors.filter((c) => c.kind === 'driver' && c.modelId === modelId).length
  const edited = diaphragmEdited(scene, modelId, way)
  const khz = (f: number) => (f >= 1000 ? `${formatNumber(f / 1000, 1)} kHz` : `${formatNumber(f, 0)} Hz`)
  const g = (kg: number) => `${Number((kg * 1e3).toPrecision(3))} g`
  return (
    <fieldset className="ed-group">
      <legend>
        {legend} · {shapeName}
      </legend>
      <SelectField<MaterialChoice>
        label="재질"
        help="diaphragmMaterial"
        value={w.spec?.material ?? 'none'}
        options={[
          { value: 'none', label: '지정 안 함 (휘지 않는 판)' },
          ...MATERIAL_IDS.map((id) => ({ value: id, label: DIAPHRAGM_MATERIALS[id].name })),
        ]}
        onChange={(v) => ap((s) => chooseMaterial(s, modelId, way, v), '진동판 재질을 바꿨습니다')}
      />
      {w.spec && (
        <NumberField
          label="두께"
          help="diaphragmThickness"
          value={w.spec.thickness}
          unit={MICRON}
          min={THICKNESS_RANGE[0] * 1e6}
          max={THICKNESS_RANGE[1] * 1e6}
          step={w.spec.thickness < 1e-4 ? 1 : 10}
          digits={1}
          onCommit={(v) => {
            const spec = w.spec!
            ap((s) => setDiaphragm(s, modelId, way, { material: spec.material, thickness: v }), '진동판 두께를 바꿨습니다')
          }}
        />
      )}
      {w.spec && info && (
        <>
          <ReadoutField label="진동판 질량" help="diaphragmMass">
            {g(info.md)}
            {Number.isFinite(info.Mmd) && ` — 진동 질량 ${g(info.Mmd)} 의 ${formatNumber((info.md / info.Mmd) * 100, 0)} %`}
          </ReadoutField>
          {info.error ? (
            <p className="ed-field-error" role="alert">
              {info.error}
            </p>
          ) : (
            <>
              <ReadoutField label="브레이크업" help="breakupFreq">
                {info.fBu === null ? '없음 — 리본은 휘지 않는 판으로 계산' : `${khz(info.fBu)}${isUltrasonic(info.fBu) ? ' (가청대역 밖)' : ' (가청대역 안)'}`}
              </ReadoutField>
              {info.peakDb !== null && (
                <ReadoutField label="봉우리" help="breakupPeak">
                  +{formatNumber(info.peakDb, 1)} dB
                </ReadoutField>
              )}
            </>
          )}
        </>
      )}
      <p className="ed-muted ed-diaphragm-note">
        T/S 값은 그대로, 브레이크업만 바뀝니다.{users > 1 ? ` 같은 모델을 쓰는 드라이버 ${users}개에 함께 적용됩니다.` : ''}
      </p>
      {edited && (
        <EditorHelpTip topic="diaphragmReset">
          {(h) => (
            <div className="ed-actions">
              <button type="button" onClick={() => act(() => ap((s) => resetDiaphragm(s, modelId, way), '진동판을 라이브러리 원래 값으로 돌렸습니다'))}>
                원래 재질로
              </button>
              {h.button}
              {h.panel}
            </div>
          )}
        </EditorHelpTip>
      )}
    </fieldset>
  )
}

function ConnectorRealism(p: { scene: SpeakerScene; connector: Connector }) {
  const items = useMemo(() => connectorRealism(p.scene, p.connector), [p.scene, p.connector])
  return <RealismSection items={items} />
}

function PortFields(p: InspectorProps & { connector: Extract<Connector, { kind: 'port' }> }) {
  const c = p.connector
  const x = c.crossSection
  const ap = p.apply
  const set = (crossSection: typeof x) => ap((s) => updateConnector(s, c.id, { crossSection }), '포트 단면을 바꿨습니다')
  return (
    <>
      <SelectField
        label="단면 모양"
        help="portShape"
        value={x.shape}
        options={[
          { value: 'round', label: '원형' },
          { value: 'rect', label: '사각 (슬롯)' },
        ]}
        onChange={(shape) => {
          if (shape === x.shape) return
          // 같은 단면 넓이로 바꿈: 원 A = πd²/4 ↔ 사각 w·h (h = w/5)
          if (shape === 'rect') {
            const A = x.shape === 'round' ? (Math.PI * x.diameter ** 2) / 4 : 0
            const w = Math.sqrt(A * 5)
            set({ shape: 'rect', width: Number(w.toFixed(4)), height: Number((w / 5).toFixed(4)) })
          } else {
            const A = x.shape === 'rect' ? x.width * x.height : 0
            set({ shape: 'round', diameter: Number(Math.sqrt((4 * A) / Math.PI).toFixed(4)) })
          }
        }}
      />
      {x.shape === 'round' ? (
        <NumberField label="지름" help="portDiameter" value={x.diameter} unit={MM} min={5} max={500} step={1} digits={1} onCommit={(v) => set({ ...x, diameter: v })} />
      ) : (
        <FieldGroup legend="단면 크기" help="portRectSize">
          <NumberField label="폭 (u, 가로)" value={x.width} unit={MM} min={5} max={1000} step={5} digits={1} onCommit={(v) => set({ ...x, width: v })} />
          <NumberField label="높이 (v, 세로)" value={x.height} unit={MM} min={2} max={1000} step={1} digits={1} onCommit={(v) => set({ ...x, height: v })} />
        </FieldGroup>
      )}
      <NumberField
        label="관 길이"
        help="portLength"
        value={c.length}
        unit={MM}
        min={5}
        max={3000}
        step={5}
        digits={1}
        onCommit={(v) => ap((s) => updateConnector(s, c.id, { length: v }), '포트 길이를 바꿨습니다')}
      />
    </>
  )
}

function PrFields(p: InspectorProps & { connector: Extract<Connector, { kind: 'pr' }> }) {
  const c = p.connector
  const ap = p.apply
  const up = (patch: Parameters<typeof updateConnector>[2]) => ap((s) => updateConnector(s, c.id, patch), 'PR 값을 바꿨습니다')
  return (
    <>
      <NumberField label="Sd" help="prSd" value={c.Sd} unit={CM2} min={1} max={5000} step={10} digits={1} onCommit={(v) => up({ Sd: v })} />
      <NumberField label="Mmd" help="prMmd" value={c.Mmd} unit={GRAM} min={0.1} max={10000} step={5} digits={1} onCommit={(v) => up({ Mmd: v })} />
      <NumberField label="추가 질량" help="prAddedMass" value={c.addedMass} unit={GRAM} min={0} max={10000} step={5} digits={1} onCommit={(v) => up({ addedMass: v })} />
      <NumberField label="Cms" help="prCms" value={c.Cms} unit={MM_PER_N} min={0.001} max={100} step={0.05} digits={3} onCommit={(v) => up({ Cms: v })} />
      <NumberField label="Qms" help="prQms" value={c.Qms} unit={NONE} min={0.1} max={1000} step={0.5} digits={2} onCommit={(v) => up({ Qms: v })} />
      <NumberField label="Xmax" help="prXmax" value={c.Xmax} unit={MM} min={0.1} max={200} step={0.5} digits={1} onCommit={(v) => up({ Xmax: v })} />
      <NumberField label="프레임 지름" help="prFrame" value={c.frameDiameter} unit={MM} min={10} max={2000} step={5} digits={1} onCommit={(v) => up({ frameDiameter: v })} />
    </>
  )
}

// ---------------------------------------------------------------------------
// 챔버
// ---------------------------------------------------------------------------

type FillChoice = 'none' | FillMaterial

function ChamberInspector(p: InspectorProps & { chamber: Chamber }) {
  const ch = p.chamber
  const ap = p.apply
  const e = p.scene.enclosures.find((x) => x.id === ch.enclosureId)
  const fill = ch.fill
  const sealed = ch.QL === Infinity
  const users = p.scene.connectors.filter(
    (c) => (c.sideA.kind === 'chamber' && c.sideA.chamberId === ch.id) || (c.sideB.kind === 'chamber' && c.sideB.chamberId === ch.id),
  )
  return (
    <>
      <h3>공기 방(챔버): {ch.id}</h3>
      <p className="ed-muted">
        {e?.name ?? ch.enclosureId} · 칸 {ch.cell} · 닿은 부품 {users.length ? users.map((c) => c.name).join(', ') : '없음'}
      </p>
      <ReadoutField label="순부피" help="chamberVolume">
        {volumeText(p.scene, ch.id)}
      </ReadoutField>
      <SelectField<FillChoice>
        label="흡음재"
        help="fillMaterial"
        value={fill?.material ?? 'none'}
        options={[
          { value: 'none', label: '없음' },
          { value: 'polyester', label: '폴리에스터 솜' },
          { value: 'wool', label: '양모' },
          { value: 'fiberglass', label: '유리섬유' },
        ]}
        onChange={(m) =>
          ap(
            (s) =>
              updateChamber(s, ch.id, {
                fill: m === 'none' ? null : { material: m, packingDensity: fill?.packingDensity ?? 10, fraction: fill?.fraction ?? 0.5 },
              }),
            '흡음재를 바꿨습니다',
          )
        }
      />
      {fill && (
        <>
          <NumberField
            label="충전 밀도"
            help="fillDensity"
            value={fill.packingDensity}
            unit={KG_M3}
            min={1}
            max={100}
            step={1}
            digits={1}
            onCommit={(v) => ap((s) => updateChamber(s, ch.id, { fill: { ...fill, packingDensity: v } }), '충전 밀도를 바꿨습니다')}
          />
          <NumberField
            label="충전 비율"
            help="fillFraction"
            value={fill.fraction}
            unit={PERCENT}
            min={0}
            max={100}
            step={5}
            digits={0}
            onCommit={(v) => ap((s) => updateChamber(s, ch.id, { fill: { ...fill, fraction: v } }), '충전 비율을 바꿨습니다')}
          />
        </>
      )}
      <NumberField
        label="QL"
        help="QL"
        value={sealed ? 7 : (ch.QL ?? 7)}
        unit={NONE}
        min={0.5}
        max={1000}
        step={1}
        digits={1}
        disabled={sealed}
        onCommit={(v) => ap((s) => updateChamber(s, ch.id, { QL: v }), '누설 Q 를 바꿨습니다')}
      />
      <CheckField
        label="완전 밀폐 (QL = ∞)"
        help="QL"
        checked={sealed}
        onChange={(v) => ap((s) => updateChamber(s, ch.id, { QL: v ? Infinity : 7 }), v ? '완전 밀폐로 바꿨습니다' : '누설 Q 를 7 로 돌렸습니다')}
      />
      <NumberField
        label="부피 보정"
        help="extraVolume"
        value={ch.extraVolume ?? 0}
        unit={LITER}
        min={-100}
        max={100}
        step={0.1}
        digits={3}
        onCommit={(v) => ap((s) => updateChamber(s, ch.id, { extraVolume: v }), '부피 보정을 바꿨습니다')}
      />
    </>
  )
}
