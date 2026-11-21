/**
 * 그릴 인스펙터: 모양·위치·재질·프레임·떼기. 숫자 칸은 SI 를 mm·% 로 보여 준다 (끌기 대안, WCAG 2.5.7).
 * 정면 손실 읽기값은 정보만 (자동으로 고르지 않음).
 */
import { useId, useMemo, useState } from 'react'
import { STANDARD_AIR } from '../../sim/air'
import { GRILLE_MATERIALS, insertionLossDb, resolveGrilleMaterial, usesOpenings } from '../../scene/grille'
import type { Grille, GrilleMaterialId, SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { FACE_LABEL, type Selection } from '../model'
import { CheckField, FieldGroup, NumberField, ReadoutField, SelectField, TextField } from '../panels/fields'
import { RealismSection } from '../panels/realismView'
import { formatNumber, MM, PERCENT } from '../panels/units'
import { grilleWarnings } from '../problems'
import {
  applyShapePreset,
  deleteGrille,
  EDGE_RADIUS_MAX,
  formatPointsMm,
  FRAME_WIDTH_RANGE,
  HOLE_RANGE,
  MATERIAL_ORDER,
  moveGrille,
  OPEN_AREA_RANGE,
  parsePointsMm,
  setGrilleAttached,
  setGrilleMaterial,
  SHAPE_PRESET_LABEL,
  STANDOFF_RANGE,
  THICKNESS_RANGE,
  updateGrille,
  updateGrilleMaterial,
  type ShapePreset,
} from './ops'
import { grilleRealism } from './realism'

export interface GrilleInspectorProps {
  readonly scene: SpeakerScene
  readonly grille: Grille
  readonly apply: (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void
  readonly onSelect: (sel: Selection) => void
}

type ShapeChoice = ShapePreset | 'polygon'

/** 정면 손실을 보여 줄 주파수 [Hz] */
const LOSS_FREQS = [1000, 5000, 10000] as const

function act(f: () => void) {
  try {
    f()
  } catch {
    // apply 가 상태 줄에 이유를 보여 줌
  }
}

export function GrilleInspector(p: GrilleInspectorProps) {
  const g = p.grille
  const id = g.id
  const ap = p.apply
  const s = g.shape
  const choice: ShapeChoice = s.kind === 'rect' ? 'roundRect' : s.kind === 'ellipse' ? 'ellipse' : 'polygon'
  const layer = useMemo(() => resolveGrilleMaterial(g.material), [g.material])
  const losses = useMemo(
    () => LOSS_FREQS.map((f) => insertionLossDb(layer, f, g.standoff, STANDARD_AIR)),
    [layer, g.standoff],
  )
  const warnings = useMemo(() => grilleWarnings(p.scene).filter((w) => w.grilleId === id), [p.scene, id])
  const realism = useMemo(() => grilleRealism(p.scene, g), [p.scene, g])
  const mat = g.material.material
  const info = GRILLE_MATERIALS[mat]

  return (
    <>
      <EditorHelpTip topic="grille">
        {(h) => (
          <>
            <h3>
              그릴: {g.name} {h.button}
            </h3>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      <p className="ed-muted">
        {p.scene.enclosures.find((e) => e.id === g.enclosureId)?.name ?? g.enclosureId} · {FACE_LABEL[g.face]}
      </p>
      <CheckField
        label="그릴 달기 (풀면 떼고 듣기)"
        help="grilleAttached"
        checked={g.attached}
        onChange={(v) => ap((sc) => setGrilleAttached(sc, id, v), v ? '그릴을 달았습니다' : '그릴을 뗐습니다 — 응답이 그릴 없는 상태로 바뀝니다')}
      />
      <TextField label="이름" help="grilleName" value={g.name} onCommit={(v) => ap((sc) => updateGrille(sc, id, { name: v }), '그릴 이름을 바꿨습니다')} />

      <SelectField<ShapeChoice>
        label="모양"
        help="grilleShape"
        value={choice}
        options={[
          ...(Object.keys(SHAPE_PRESET_LABEL) as ShapePreset[]).map((k) => ({ value: k, label: SHAPE_PRESET_LABEL[k] })),
          { value: 'polygon', label: '다각형 (점 직접)' },
        ]}
        onChange={(v) => {
          if (v === 'polygon') return
          ap((sc) => applyShapePreset(sc, id, v), `모양을 ${SHAPE_PRESET_LABEL[v]}(으)로 바꿨습니다`)
        }}
      />
      {s.kind === 'rect' && (
        <FieldGroup legend="크기" help="grilleSize">
          <NumberField label="가로 (u)" value={s.width} unit={MM} min={10} max={3000} step={5} digits={1} onCommit={(v) => ap((sc) => updateGrille(sc, id, { shape: { ...s, width: v, cornerRadius: Math.min(s.cornerRadius, v / 2) } }), '그릴 가로를 바꿨습니다')} />
          <NumberField label="세로 (v)" value={s.height} unit={MM} min={10} max={3000} step={5} digits={1} onCommit={(v) => ap((sc) => updateGrille(sc, id, { shape: { ...s, height: v, cornerRadius: Math.min(s.cornerRadius, v / 2) } }), '그릴 세로를 바꿨습니다')} />
          <NumberField label="모서리 반지름" value={s.cornerRadius} unit={MM} min={0} max={1500} step={1} digits={1} onCommit={(v) => ap((sc) => updateGrille(sc, id, { shape: { ...s, cornerRadius: v } }), '모서리 반지름을 바꿨습니다')} />
        </FieldGroup>
      )}
      {s.kind === 'ellipse' && (
        <FieldGroup legend="크기" help="grilleSize">
          <NumberField label="가로 (u)" value={s.width} unit={MM} min={10} max={3000} step={5} digits={1} onCommit={(v) => ap((sc) => updateGrille(sc, id, { shape: { ...s, width: v } }), '그릴 가로를 바꿨습니다')} />
          <NumberField label="세로 (v)" value={s.height} unit={MM} min={10} max={3000} step={5} digits={1} onCommit={(v) => ap((sc) => updateGrille(sc, id, { shape: { ...s, height: v } }), '그릴 세로를 바꿨습니다')} />
        </FieldGroup>
      )}
      {s.kind === 'polygon' && <PointsEditor grille={g} apply={ap} />}

      <FieldGroup legend="위치 (면 위)" help="grilleCenter">
        <NumberField label="u (오른쪽)" value={g.center[0]} unit={MM} step={5} digits={1} onCommit={(v) => ap((sc) => moveGrille(sc, id, [v, g.center[1]]), '그릴을 옮겼습니다')} />
        <NumberField label="v (위)" value={g.center[1]} unit={MM} step={5} digits={1} onCommit={(v) => ap((sc) => moveGrille(sc, id, [g.center[0], v]), '그릴을 옮겼습니다')} />
      </FieldGroup>

      <SelectField<GrilleMaterialId>
        label="재질"
        help="grilleMaterial"
        value={mat}
        options={MATERIAL_ORDER.map((m) => ({ value: m, label: GRILLE_MATERIALS[m].name }))}
        onChange={(v) => ap((sc) => setGrilleMaterial(sc, id, v), `재질을 ${GRILLE_MATERIALS[v].name}(으)로 바꿨습니다`)}
      />
      <NumberField
        label={g.material.thickness === undefined ? '두께 (기본값)' : '두께'}
        help="grilleThickness"
        value={layer.thickness}
        unit={MM}
        min={THICKNESS_RANGE[0] * 1000}
        max={THICKNESS_RANGE[1] * 1000}
        step={0.1}
        digits={2}
        onCommit={(v) => ap((sc) => updateGrilleMaterial(sc, id, { thickness: v }), '막 두께를 바꿨습니다')}
      />
      {usesOpenings(mat) && (
        <>
          <NumberField
            label={g.material.openArea === undefined ? '열린 비율 (기본값)' : '열린 비율'}
            help="grilleOpenArea"
            value={layer.openArea}
            unit={PERCENT}
            min={OPEN_AREA_RANGE[0] * 100}
            max={OPEN_AREA_RANGE[1] * 100}
            step={1}
            digits={1}
            onCommit={(v) => ap((sc) => updateGrilleMaterial(sc, id, { openArea: v }), '열린 비율을 바꿨습니다')}
          />
          <NumberField
            label={g.material.holeSize === undefined ? (info.model === 'slits' ? '살 틈 (기본값)' : '구멍 지름 (기본값)') : info.model === 'slits' ? '살 틈' : '구멍 지름'}
            help="grilleHoleSize"
            value={layer.holeSize}
            unit={MM}
            min={HOLE_RANGE[0] * 1000}
            max={HOLE_RANGE[1] * 1000}
            step={0.1}
            digits={2}
            onCommit={(v) => ap((sc) => updateGrilleMaterial(sc, id, { holeSize: v }), '구멍 크기를 바꿨습니다')}
          />
        </>
      )}
      {(g.material.thickness !== undefined || g.material.openArea !== undefined || g.material.holeSize !== undefined) && (
        <div className="ed-actions">
          <button
            type="button"
            onClick={() => act(() => ap((sc) => updateGrilleMaterial(sc, id, { thickness: null, openArea: null, holeSize: null }), '재질 치수를 기본값으로 돌렸습니다'))}
          >
            재질 기본 치수로
          </button>
        </div>
      )}

      <NumberField
        label="프레임 깊이"
        help="grilleStandoff"
        value={g.standoff}
        unit={MM}
        min={STANDOFF_RANGE[0] * 1000}
        max={STANDOFF_RANGE[1] * 1000}
        step={1}
        digits={1}
        onCommit={(v) => ap((sc) => updateGrille(sc, id, { standoff: v, frameEdgeRadius: Math.min(g.frameEdgeRadius, v) }), '프레임 깊이를 바꿨습니다')}
      />
      <NumberField
        label="프레임 폭"
        help="grilleFrameWidth"
        value={g.frameWidth}
        unit={MM}
        min={FRAME_WIDTH_RANGE[0] * 1000}
        max={FRAME_WIDTH_RANGE[1] * 1000}
        step={1}
        digits={1}
        onCommit={(v) => ap((sc) => updateGrille(sc, id, { frameWidth: v, frameEdgeRadius: Math.min(g.frameEdgeRadius, v) }), '프레임 폭을 바꿨습니다')}
      />
      <NumberField
        label="모서리 둥글기"
        help="grilleEdgeRadius"
        value={g.frameEdgeRadius}
        unit={MM}
        min={0}
        max={EDGE_RADIUS_MAX * 1000}
        step={1}
        digits={1}
        onCommit={(v) => ap((sc) => updateGrille(sc, id, { frameEdgeRadius: v }), '모서리 둥글기를 바꿨습니다')}
      />

      <ReadoutField label="정면 손실 (막 + 틈)" help="grilleLoss">
        {LOSS_FREQS.map((f, i) => (
          <span key={f} className="ed-grille-loss">
            {f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`} {formatNumber(losses[i], 1)} dB
          </span>
        ))}
      </ReadoutField>
      {!g.attached && <p className="ed-hint">떼어 둔 그릴은 계산에 들어가지 않습니다.</p>}
      {warnings.length > 0 && (
        <ul className="ed-grille-warnings" aria-label="그릴 경고">
          {warnings.map((w) => (
            <li key={`${w.connectorId}:${w.kind}`} className="ed-warning">
              <button type="button" className="ed-issue" onClick={() => p.onSelect({ kind: 'connector', id: w.connectorId })}>
                {w.message.replace(`${id}: `, '')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <RealismSection items={realism} />
      <div className="ed-actions">
        <button
          type="button"
          className="ed-danger"
          onClick={() =>
            act(() => {
              ap((sc) => deleteGrille(sc, id), '그릴을 지웠습니다')
              p.onSelect({ kind: 'enclosure', id: g.enclosureId, face: g.face })
            })
          }
        >
          삭제 <kbd>Delete</kbd>
        </button>
      </div>
    </>
  )
}

/** 다각형 점 직접 고치기 (고급): "u, v" mm 한 줄에 하나 */
function PointsEditor(p: { grille: Grille; apply: GrilleInspectorProps['apply'] }) {
  const g = p.grille
  const tid = useId()
  const shown = g.shape.kind === 'polygon' ? formatPointsMm(g.shape.points) : ''
  const [text, setText] = useState(shown)
  const [prev, setPrev] = useState(shown)
  const [error, setError] = useState<string | null>(null)
  if (prev !== shown) {
    setPrev(shown)
    setText(shown)
    setError(null)
  }
  const commit = () => {
    if (text === shown) return
    try {
      const points = parsePointsMm(text)
      p.apply((sc) => updateGrille(sc, g.id, { shape: { kind: 'polygon', points } }), '다각형 점을 바꿨습니다')
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <details className="ed-advanced">
      <summary>고급: 점 좌표 직접 고치기</summary>
      <EditorHelpTip topic="grillePoints">
        {(h) => (
          <div className="ed-field ed-field-wide">
            <span className="ed-field-label">
              <label htmlFor={tid}>점 (u, v mm · 그릴 중심 기준)</label>
              {h.button}
            </span>
            <textarea
              id={tid}
              className="ed-points"
              rows={8}
              value={text}
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${tid}err` : undefined}
              onChange={(e) => setText(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit()
                else if (e.key === 'Escape') {
                  setText(shown)
                  setError(null)
                }
              }}
            />
            <span className="ed-hint">Ctrl+Enter 또는 칸을 벗어나면 반영합니다.</span>
            {error && (
              <span id={`${tid}err`} className="ed-field-error" role="alert">
                {error}
              </span>
            )}
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
    </details>
  )
}
