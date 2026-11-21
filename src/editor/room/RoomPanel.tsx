/**
 * 방 패널: 방 넣기·지우기·프리셋, 치수, 면 재질, 가구·사람 개수, 스피커 배치 (방을 옮김), 3D 보기, 요약 (RT60·슈뢰더·첫 축 모드).
 * 정보만 보여 준다 — 자동 배치·자동 룸 EQ 같은 "답 찾아 주기" 는 넣지 않는다.
 */
import { useId, useMemo } from 'react'
import type { FaceId, RoomSurfaceMaterialId, SpeakerScene, Vec3 } from '../../scene/types'
import { FURNITURE_IDS, FURNITURE_MAX_COUNT, furnitureArea } from '../../room/furniture'
import { roomAbsorption, roomExtraAbsorption } from '../../room/geometry'
import { ROOM_MATERIAL_IDS } from '../../room/materials'
import { modeFrequency } from '../../room/modes'
import { roomRt60, roomSchroeder } from '../../room/response'
import { STANDARD_AIR } from '../../sim/air'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { placeRoom, resizeRoom, ROOM_SIZE_RANGE, roomPlacement, setRoom, setRoomSurface, speakerBounds } from '../ops'
import type { SpaceMode } from '../response/compute'
import { CheckField, FieldGroup, NumberField, ReadoutField } from '../panels/fields'
import { METER, type Unit } from '../panels/units'
import { FURNITURE_LABEL, MATERIAL_LABEL, ROOM_FACE_LABEL, ROOM_FACE_ORDER, ROOM_PRESETS } from './presets'
import { applyRoomPreset, clearRoomFurniture, furnitureCount, setRoomFurniture } from './roomOps'

/** 개수 단위 (가구) */
const PIECES: Unit = { label: '개', factor: 1 }

type Apply = (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void

const safely = (f: () => void) => {
  try {
    f()
  } catch {
    // apply 가 상태 줄에 이유를 알림
  }
}

export function RoomPanel(p: {
  scene: SpeakerScene
  apply: Apply
  space: SpaceMode
  onSpace: (s: SpaceMode) => void
  showRoom: boolean
  onShowRoom: (v: boolean) => void
  onOpenDetail: (opener: HTMLElement) => void
  /** 카메라를 방 전체가 보이게 */
  onViewRoom: () => void
}) {
  const room = p.scene.room
  const presetId = useId()
  return (
    <>
      <EditorHelpTip topic="roomAdd">
        {(h) => (
          <div className="ed-actions">
            <span className="ed-tool">
              {room ? (
                <button type="button" onClick={() => safely(() => p.apply((s) => setRoom(s, null), '방을 지웠습니다'))}>
                  방 지우기
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => safely(() => p.apply((s) => applyRoomPreset(s, ROOM_PRESETS[0]), `${ROOM_PRESETS[0].label} 을(를) 넣었습니다`))}
                >
                  방 넣기 ({ROOM_PRESETS[0].label})
                </button>
              )}
              {h.button}
            </span>
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      <EditorHelpTip topic="roomPreset">
        {(h) => (
          <div className="ed-field">
            <span className="ed-field-label">
              <label htmlFor={presetId}>프리셋</label>
              {h.button}
            </span>
            <span className="ed-field-input">
              <select
                id={presetId}
                value=""
                onChange={(e) => {
                  const pr = ROOM_PRESETS.find((x) => x.id === e.target.value)
                  if (pr) safely(() => p.apply((s) => applyRoomPreset(s, pr), `방을 "${pr.label}" 로 바꿨습니다`))
                }}
              >
                <option value="">{room ? '바꾸기…' : '고르기…'}</option>
                {ROOM_PRESETS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label} ({x.size.map((v) => v.toFixed(1)).join(' × ')} m)
                  </option>
                ))}
              </select>
            </span>
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
      {!room ? (
        <p className="ed-hint">방이 없습니다. 방을 넣으면 공간에서 "방" 을 고를 수 있습니다.</p>
      ) : (
        <RoomEditor {...p} />
      )}
    </>
  )
}

function RoomEditor(p: {
  scene: SpeakerScene
  apply: Apply
  space: SpaceMode
  onSpace: (s: SpaceMode) => void
  showRoom: boolean
  onShowRoom: (v: boolean) => void
  onOpenDetail: (opener: HTMLElement) => void
  onViewRoom: () => void
}) {
  const room = p.scene.room!
  const place = roomPlacement(p.scene)!
  const b = speakerBounds(p.scene)
  const [lo, hi] = ROOM_SIZE_RANGE
  const setSize = (axis: 0 | 1 | 2, v: number) => {
    const s = [...room.size] as [number, number, number]
    s[axis] = v
    p.apply((sc) => resizeRoom(sc, s), `방 ${['폭', '높이', '깊이'][axis]} ${v.toFixed(2)} m`)
  }
  const summary = useMemo(() => {
    const alpha = roomAbsorption(room)
    const extra = roomExtraAbsorption(room)
    const rt = roomRt60(room.size, alpha, STANDARD_AIR.c, extra)
    const mid = (rt.eyring[3] + rt.eyring[4]) / 2
    // 가구를 뺀 같은 방 (공기 흡음은 그대로) — "가구가 얼마나 줄였나" 비교용
    const bare = roomRt60(room.size, alpha, STANDARD_AIR.c, roomExtraAbsorption({ size: room.size }))
    const bareMid = (bare.eyring[3] + bare.eyring[4]) / 2
    const axial = room.size.map((_, a) => modeFrequency(room.size, [a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0], STANDARD_AIR.c))
    const furn = (f: number) => furnitureArea(room.furniture, f)
    return { mid, bareMid, fS: roomSchroeder(room.size, alpha, STANDARD_AIR.c, extra), axial, furn63: furn(63), furn1k: furn(1000) }
  }, [room])
  const hasFurniture = (room.furniture ?? []).some((x) => x.count > 0)
  // 나머지 세 면까지 거리 (읽기만)
  const far: Vec3 = [
    room.origin[0] + room.size[0] - b.max[0],
    room.origin[1] + room.size[1] - b.max[1],
    room.origin[2] + room.size[2] - b.max[2],
  ]
  return (
    <>
      {p.space !== 'room' && (
        <div className="ed-room-note">
          <p className="ed-hint">지금 응답은 방 없이 계산합니다. 방 안 소리를 보려면 공간을 "방" 으로 고르세요.</p>
          <button type="button" onClick={() => p.onSpace('room')}>
            공간을 "방" 으로
          </button>
        </div>
      )}
      <CheckField label="3D 화면에 방 보이기" help="roomShow" checked={p.showRoom} onChange={p.onShowRoom} />
      <div className="ed-actions">
        <button type="button" onClick={p.onViewRoom} disabled={!p.showRoom}>
          방 전체 보기 (카메라)
        </button>
      </div>
      <FieldGroup legend="방 크기 (안쪽)" help="roomSize">
        {(['폭 (x)', '천장 높이 (y)', '깊이 (z)'] as const).map((label, a) => (
          <NumberField
            key={label}
            label={label}
            value={room.size[a]}
            unit={METER}
            min={lo}
            max={hi}
            step={0.1}
            digits={2}
            onCommit={(v) => setSize(a as 0 | 1 | 2, v)}
          />
        ))}
      </FieldGroup>
      <FieldGroup legend="면 재질" help="roomSurface">
        {ROOM_FACE_ORDER.map((f) => (
          <SurfaceSelect key={f} face={f} value={room.surfaces[f]} onChange={(m) => safely(() => p.apply((s) => setRoomSurface(s, f, m), `${ROOM_FACE_LABEL[f]}: ${MATERIAL_LABEL[m]}`))} />
        ))}
      </FieldGroup>
      <FieldGroup legend="가구·사람 (개수)" help="roomFurniture">
        {FURNITURE_IDS.map((item) => (
          <NumberField
            key={item}
            label={FURNITURE_LABEL[item]}
            value={furnitureCount(room, item)}
            unit={PIECES}
            min={0}
            max={FURNITURE_MAX_COUNT}
            step={1}
            digits={0}
            onCommit={(v) => p.apply((s) => setRoomFurniture(s, item, v), `${FURNITURE_LABEL[item]} ${v}개`)}
          />
        ))}
        <div className="ed-actions">
          <button
            type="button"
            disabled={!hasFurniture}
            onClick={() => safely(() => p.apply(clearRoomFurniture, '가구·사람을 모두 뺐습니다 (빈 방)'))}
          >
            빈 방으로 (모두 0)
          </button>
        </div>
        <p className="ed-hint">
          가구 흡음 {summary.furn1k.toFixed(1)} m² (1 kHz) · {summary.furn63.toFixed(2)} m² (63 Hz). 중고음 울림만 줄고 저음 봉우리·패임은 거의
          그대로입니다.
        </p>
      </FieldGroup>
      <FieldGroup legend="스피커 배치 (상자 기준)" help="roomPlacement">
        <NumberField
          label="뒷벽 (−z) 까지"
          value={place.back}
          unit={METER}
          min={0}
          max={hi}
          step={0.05}
          digits={3}
          onCommit={(v) => p.apply((s) => placeRoom(s, { back: v }, 0.001), `뒷벽까지 ${v.toFixed(2)} m`, 'roomBack')}
        />
        <NumberField
          label="옆벽 (−x) 까지"
          value={place.side}
          unit={METER}
          min={0}
          max={hi}
          step={0.05}
          digits={3}
          onCommit={(v) => p.apply((s) => placeRoom(s, { side: v }, 0.001), `옆벽까지 ${v.toFixed(2)} m`, 'roomSide')}
        />
        <NumberField
          label="스탠드 높이 (바닥 → 상자 밑면)"
          value={place.stand}
          unit={METER}
          min={0}
          max={hi}
          step={0.05}
          digits={3}
          onCommit={(v) => p.apply((s) => placeRoom(s, { stand: v }, 0.001), `스탠드 높이 ${v.toFixed(2)} m`, 'roomStand')}
        />
        <p className="ed-hint">
          반대쪽: 옆벽 (+x) {far[0].toFixed(2)} m · 천장 {far[1].toFixed(2)} m · 청취자 뒤 벽 (+z) 까지 상자에서 {far[2].toFixed(2)} m, 청취점에서{' '}
          {(room.origin[2] + room.size[2] - p.scene.listening.position[2]).toFixed(2)} m
        </p>
      </FieldGroup>
      <ReadoutField label="잔향 시간 (500 Hz·1 kHz, Eyring)" help="roomRt60">
        {summary.mid.toFixed(2)} s{hasFurniture ? ` (가구 없으면 ${summary.bareMid.toFixed(2)} s)` : ''}
      </ReadoutField>
      <ReadoutField label="슈뢰더 주파수" help="roomSchroeder">
        {summary.fS.toFixed(0)} Hz
      </ReadoutField>
      <ReadoutField label="첫 축 모드 (x · y · z)" help="roomModes">
        {summary.axial.map((f) => `${f.toFixed(0)} Hz`).join(' · ')}
      </ReadoutField>
      <EditorHelpTip topic="roomDetail">
        {(h) => (
          <div className="ed-actions">
            <span className="ed-tool">
              <button type="button" onClick={(e) => p.onOpenDetail(e.currentTarget)}>
                방 자세히 (큰 창)
              </button>
              {h.button}
            </span>
            {h.panel}
          </div>
        )}
      </EditorHelpTip>
    </>
  )
}

function SurfaceSelect(p: { face: FaceId; value: RoomSurfaceMaterialId; onChange: (m: RoomSurfaceMaterialId) => void }) {
  const id = useId()
  return (
    <div className="ed-field">
      <span className="ed-field-label">
        <label htmlFor={id}>{ROOM_FACE_LABEL[p.face]}</label>
      </span>
      <span className="ed-field-input">
        <select id={id} value={p.value} onChange={(e) => p.onChange(e.target.value as RoomSurfaceMaterialId)}>
          {ROOM_MATERIAL_IDS.map((m) => (
            <option key={m} value={m}>
              {MATERIAL_LABEL[m]}
            </option>
          ))}
        </select>
      </span>
    </div>
  )
}
