/**
 * 청취·공간 / 앰프·케이블 패널. 편집은 모두 ops.ts 순수 연산 → apply (히스토리 1건).
 * 공간 모드는 장면 데이터가 아니라 계산 옵션이라 편집기 상태 (Editor 가 localStorage 에 기억).
 */
import type { SpeakerScene, Vec3 } from '../../scene/types'
import type { CableSpec, ConductorMaterialId, PurityGrade, Stranding } from '../../sim/cable'
import { fromPolar, toPolar } from '../listening'
import { listWays } from '../dspOps'
import { alignListener, autoReference, type ListenTarget } from '../listenOps'
import { LISTENER_LIMIT, setListening, updateDrive, VOLTAGE_RANGE } from '../ops'
import { effectiveSpace, SPACE_LABEL, type SpaceMode } from '../response/compute'
import { DEFAULT_CABLE } from '../model'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { CheckField, FieldGroup, NumberField, SelectField } from './fields'
import { DEG, METER, MM, MM2, NONE, VOLT, WATT } from './units'

/** 앰프 와트 환산 기준 부하 [Ω] (감도 관례: 2.83 V = 8 Ω 에 1 W) */
const NOMINAL_LOAD = 8

type Apply = (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void

export function ListeningPanel(p: {
  scene: SpeakerScene
  apply: Apply
  space: SpaceMode
  onSpace: (s: SpaceMode) => void
  /** 맞춤 기준 (자동 = 트위터) */
  target: ListenTarget
  onTarget: (t: ListenTarget) => void
  /** 따라가기: 기준을 옮기면 청취점도 */
  follow: boolean
  onFollow: (v: boolean) => void
}) {
  const pos = p.scene.listening.position
  const polar = toPolar(pos)
  const setPos = (q: Vec3, label: string) => p.apply((s) => setListening(s, q, 1e-4), label)
  const lim = LISTENER_LIMIT
  return (
    <>
      <h3>청취 위치</h3>
      <ListenAlign {...p} />
      <FieldGroup legend="거리 · 각도 · 높이" help="listenPosition">
        <NumberField
          label="수평 거리"
          value={polar.distance}
          unit={METER}
          min={0}
          max={lim}
          step={0.1}
          digits={3}
          onCommit={(v) => setPos(fromPolar({ ...polar, distance: v }), `청취 거리 ${v.toFixed(2)} m`)}
        />
        <NumberField
          label="좌우 각도"
          value={polar.angleDeg}
          unit={DEG}
          min={-180}
          max={180}
          step={5}
          digits={1}
          onCommit={(v) => setPos(fromPolar({ ...polar, angleDeg: v }), `청취 각도 ${v.toFixed(0)}°`)}
        />
        <NumberField
          label="높이"
          value={polar.height}
          unit={METER}
          min={-lim}
          max={lim}
          step={0.05}
          digits={3}
          onCommit={(v) => setPos([pos[0], v, pos[2]], `청취 높이 ${v.toFixed(2)} m`)}
        />
      </FieldGroup>
      <FieldGroup legend="좌표" help="listenXyz">
        {(['x', 'y', 'z'] as const).map((axis, i) => (
          <NumberField
            key={axis}
            label={axis}
            value={pos[i]}
            unit={MM}
            min={-lim * 1000}
            max={lim * 1000}
            step={10}
            digits={1}
            onCommit={(v) => {
              const q = [...pos] as [number, number, number]
              q[i] = v
              setPos(q, '청취 위치를 옮겼습니다')
            }}
          />
        ))}
      </FieldGroup>
      <SelectField<SpaceMode>
        label="공간"
        help="spaceMode"
        value={effectiveSpace(p.scene, p.space)}
        options={(p.scene.room ? (['halfSpace', 'freeSpaceDiffraction', 'room'] as const) : (['halfSpace', 'freeSpaceDiffraction'] as const)).map(
          (v) => ({ value: v, label: SPACE_LABEL[v] }),
        )}
        onChange={p.onSpace}
      />
      {!p.scene.room && <p className="ed-hint">"방" 은 방 탭에서 방을 넣으면 고를 수 있습니다.</p>}
    </>
  )
}

const MATERIALS: readonly { value: ConductorMaterialId; label: string }[] = [
  { value: 'copper', label: '구리' },
  { value: 'ofc', label: '무산소동 (OFC)' },
  { value: 'silver', label: '은' },
  { value: 'gold', label: '금' },
  { value: 'aluminum', label: '알루미늄' },
]

type PurityChoice = 'standard' | PurityGrade
const PURITIES: readonly { value: PurityChoice; label: string }[] = [
  { value: 'standard', label: '표준' },
  { value: '4N', label: '4N (99.99 %)' },
  { value: '5N', label: '5N (99.999 %)' },
  { value: '6N', label: '6N (99.9999 %)' },
  { value: '7N', label: '7N (99.99999 %)' },
]

const STRANDINGS: readonly { value: Stranding['kind']; label: string }[] = [
  { value: 'solid', label: '단선' },
  { value: 'stranded', label: '연선' },
  { value: 'litz', label: '리츠선' },
]

export function DrivePanel(p: { scene: SpeakerScene; apply: Apply }) {
  const d = p.scene.drive
  const c = d.cable
  const ap = p.apply
  const setCable = (patch: Partial<CableSpec>) => {
    if (!c) return
    ap((s) => updateDrive(s, { cable: { ...c, ...patch } }), '케이블을 바꿨습니다')
  }
  return (
    <>
      <h3>앰프</h3>
      <NumberField
        label="출력 전압 (RMS)"
        help="driveVoltage"
        value={d.voltage}
        unit={VOLT}
        min={VOLTAGE_RANGE[0]}
        max={VOLTAGE_RANGE[1]}
        step={0.5}
        digits={3}
        onCommit={(v) => ap((s) => updateDrive(s, { voltage: v }), `앰프 전압 ${v} V`)}
      />
      <NumberField
        label="앰프 출력 (8 Ω 기준)"
        help="drivePower"
        value={(d.voltage * d.voltage) / NOMINAL_LOAD}
        unit={WATT}
        min={(VOLTAGE_RANGE[0] * VOLTAGE_RANGE[0]) / NOMINAL_LOAD}
        max={(VOLTAGE_RANGE[1] * VOLTAGE_RANGE[1]) / NOMINAL_LOAD}
        step={1}
        digits={3}
        onCommit={(w) => {
          // P = V²/R → V = √(P·R). 입력칸 범위가 VOLTAGE_RANGE 의 제곱이라 반올림 오차만 막는다
          const v = Math.min(VOLTAGE_RANGE[1], Math.max(VOLTAGE_RANGE[0], Math.sqrt(w * NOMINAL_LOAD)))
          ap((s) => updateDrive(s, { voltage: v }), `앰프 출력 ${w} W (8 Ω) = ${v.toPrecision(3)} V`)
        }}
      />
      <NumberField
        label="댐핑 팩터"
        help="driveDf"
        value={d.amplifier.dampingFactor}
        unit={NONE}
        min={0.1}
        max={1e7}
        step={10}
        digits={1}
        onCommit={(v) => ap((s) => updateDrive(s, { dampingFactor: v }), `댐핑 팩터 ${v}`)}
      />
      <h3>케이블</h3>
      <CheckField
        label="케이블 계산 (끄면 이상적 연결)"
        help="driveCable"
        checked={c !== null}
        onChange={(on) =>
          ap((s) => updateDrive(s, { cable: on ? DEFAULT_CABLE : null }), on ? '케이블을 계산합니다' : '케이블 없이 바로 연결합니다')
        }
      />
      {c && (
        <>
          <SelectField
            label="재질"
            help="cableMaterial"
            value={c.material}
            options={MATERIALS}
            onChange={(material) => setCable({ material })}
          />
          <SelectField<PurityChoice>
            label="순도"
            help="cablePurity"
            value={c.purity ?? 'standard'}
            options={PURITIES}
            onChange={(v) => setCable({ purity: v === 'standard' ? undefined : v })}
          />
          <CheckField label="동결 처리" help="cableCryo" checked={c.cryoTreated ?? false} onChange={(v) => setCable({ cryoTreated: v })} />
          <NumberField
            label="단면적 (한쪽 선)"
            help="cableArea"
            value={c.area}
            unit={MM2}
            min={0.01}
            max={100}
            step={0.25}
            digits={3}
            onCommit={(v) => setCable({ area: v })}
          />
          <NumberField
            label="길이 (한쪽)"
            help="cableLength"
            value={c.length}
            unit={METER}
            min={0.01}
            max={1000}
            step={1}
            digits={2}
            onCommit={(v) => setCable({ length: v })}
          />
          <SelectField
            label="구조"
            help="cableStranding"
            value={c.stranding.kind}
            options={STRANDINGS}
            onChange={(kind) =>
              setCable({
                stranding: kind === 'solid' ? { kind } : { kind, strands: c.stranding.kind === 'solid' ? 50 : c.stranding.strands },
              })
            }
          />
          {c.stranding.kind !== 'solid' && (
            <NumberField
              label="가닥 수"
              help="cableStrands"
              value={c.stranding.strands}
              unit={NONE}
              min={1}
              max={10000}
              step={10}
              digits={0}
              onCommit={(v) => {
                const st = c.stranding
                if (st.kind !== 'solid') setCable({ stranding: { kind: st.kind, strands: Math.round(v) } })
              }}
            />
          )}
          <NumberField
            label="선간 거리"
            help="cableSpacing"
            value={c.spacing}
            unit={MM}
            min={0.1}
            max={1000}
            step={0.5}
            digits={2}
            onCommit={(v) => setCable({ spacing: v })}
          />
        </>
      )}
    </>
  )
}

const targetValue = (t: ListenTarget) => (t.kind === 'auto' ? 'auto' : t.kind === 'array' ? 'array' : `way:${t.way.connectorId}:${t.way.way}`)

/** 청취 높이 자동 맞춤: 기준 고르기 · 트위터에 맞춤 · 배열 중심에 맞춤 · 따라가기 */
function ListenAlign(p: {
  scene: SpeakerScene
  apply: Apply
  target: ListenTarget
  onTarget: (t: ListenTarget) => void
  follow: boolean
  onFollow: (v: boolean) => void
}) {
  const ways = listWays(p.scene)
  const auto = autoReference(p.scene)
  // 고른 웨이가 사라지면 자동으로
  const target = p.target.kind === 'way' && !ways.some((w) => p.target.kind === 'way' && w.connectorId === p.target.way.connectorId && w.way === p.target.way.way) ? { kind: 'auto' as const } : p.target
  const ref: ListenTarget = target.kind === 'array' ? { kind: 'auto' } : target
  const run = (t: ListenTarget, label: string) => {
    try {
      p.apply((s) => alignListener(s, t), label)
    } catch {
      // 상태 줄이 이유를 알림
    }
  }
  return (
    <>
      <SelectField
        label="기준 드라이버"
        help="listenAlignRef"
        value={targetValue(target)}
        options={[
          { value: 'auto', label: `자동${auto ? ` (${auto.label})` : ''}` },
          ...ways.map((w) => ({ value: `way:${w.connectorId}:${w.way}`, label: w.label })),
          { value: 'array', label: '배열 중심 (모든 방사체)' },
        ]}
        onChange={(v) => {
          if (v === 'auto') p.onTarget({ kind: 'auto' })
          else if (v === 'array') p.onTarget({ kind: 'array' })
          else {
            const [, connectorId, way] = v.split(':')
            p.onTarget({ kind: 'way', way: { connectorId, way: way === 'hf' ? 'hf' : 'lf' } })
          }
        }}
      />
      <div className="ed-actions">
        <EditorHelpTip topic="listenAlignTweeter">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={() => run(ref, '청취점을 기준 드라이버 축에 맞췄습니다')}>
                {target.kind === 'way' ? '기준 드라이버에 맞춤' : '트위터에 맞춤'}
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="listenAlignArray">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={() => run({ kind: 'array' }, '청취점을 배열 중심 축에 맞췄습니다')}>
                배열 중심에 맞춤
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
      </div>
      <CheckField label="따라가기 (기준을 옮기면 청취점도)" help="listenFollow" checked={p.follow} onChange={p.onFollow} />
    </>
  )
}