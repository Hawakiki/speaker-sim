/**
 * 3D 편집 화면 (R3F).
 *   - 끌기 중에는 이 컴포넌트 안의 draft 장면만 바뀐다 (편집기 전체·히스토리는 그대로) → 놓을 때 onCommit 1건
 *   - 상자 이동/회전은 drei TransformControls 가 그룹을 직접 움직이고 놓을 때 읽어 온다 (끌기 중 React 갱신 없음)
 *   - 라이브러리 끌어 놓기: DOM drop 좌표 → 카메라 광선 → pick.ts
 */
import { Bounds, Grid, Html, OrbitControls, TransformControls, useBounds } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useLatest } from '../useLatest'
import { Box3, Raycaster, Vector2, Vector3, type Group } from 'three'
import { chamberVolume, faceFrame, footprint, footprintHalfSpan, localToWorld, mountFrame, mountPose } from '../../scene/geometry'
import type { Connector, FaceId, SpeakerScene, Vec3 } from '../../scene/types'
import { FACE_LABEL, FINE_SNAP, SNAP, type Selection } from '../model'
import { moveConnector, moveEnclosure, remountConnector, resizeFace, setEnclosureYaw, snap } from '../ops'
import { closestOnAxis, pickEnclosure, pickFloor, pickScene, type PickHit } from '../pick'
import { useEditorColors, type EditorColors } from './colors'
import { SECTION_HIDDEN } from './local'
import { EnclosureView, type MeshHandlers } from './meshes'
import { RoomView } from './RoomView'
import { GrilleView } from './GrilleView'
import { EditorHelpTip } from '../help/EditorHelpTip'

export interface EditorViewportProps {
  readonly scene: SpeakerScene
  readonly selection: Selection
  readonly section: boolean
  readonly mode: 'translate' | 'rotate'
  /** 바뀔 때마다 선택 대상에 카메라 맞춤 */
  readonly fitToken: number
  /** 바뀔 때마다 장면 전체에 카메라 맞춤 */
  readonly fitAllToken: number
  readonly onSelect: (sel: Selection) => void
  readonly onCommit: (next: SpeakerScene, label: string) => void
  readonly onDropItem: (itemId: string, hit: PickHit | null, floor: Vec3 | null) => void
  /** 끌어 놓기 dataTransfer 형식 */
  readonly dragMime: string
  /** 끌기 중 장면 (놓으면 null) — 응답 패널이 끌기 중에도 다시 계산하게 */
  readonly onDraft?: (draft: SpeakerScene | null) => void
  /** 카메라 프리셋: token 이 바뀔 때마다 그 방향으로 */
  readonly cameraView?: { readonly name: CameraViewName; readonly token: number }
  /** 장면에 방이 있으면 그리기 (기본 true) */
  readonly showRoom?: boolean
}

/** room = 방 전체 (방이 없으면 장면 전체) */
export type CameraViewName = 'front' | 'below' | 'iso' | 'room'

interface ViewportApi {
  ray(clientX: number, clientY: number): { origin: Vec3; dir: Vec3 } | null
}

const mmText = (m: number) => `${Math.round(m * 1000)} mm`
const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z]

export function EditorViewport(p: EditorViewportProps) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const colors = useEditorColors(root)
  // 그릴 보기 (보기 설정 — 꺼도 계산에는 그대로)
  const [showGrilles, setShowGrilles] = useState(true)
  const apiRef = useRef<ViewportApi | null>(null)
  const downPos = useRef<[number, number] | null>(null)
  const latest = useLatest(p)
  const onApi = useCallback((api: ViewportApi) => {
    apiRef.current = api
  }, [])

  const onPointerMissed = useCallback((ev: MouseEvent) => {
    const d = downPos.current
    // 카메라를 돌린 뒤의 클릭은 선택 해제로 보지 않음
    if (d && Math.hypot(ev.clientX - d[0], ev.clientY - d[1]) > 4) return
    latest.current.onSelect(null)
  }, [latest])

  return (
    <div
      ref={setRoot}
      className="ed-viewport"
      onPointerDownCapture={(e) => {
        downPos.current = [e.clientX, e.clientY]
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(p.dragMime)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(p.dragMime)
        if (!id) return
        e.preventDefault()
        const r = apiRef.current?.ray(e.clientX, e.clientY)
        const s = latest.current
        const hit = r ? pickScene(s.scene, r.origin, r.dir, s.section ? SECTION_HIDDEN : []) : null
        const floor = r ? pickFloor(r.origin, r.dir) : null
        s.onDropItem(id, hit, floor)
      }}
    >
      <Canvas
        aria-label="3D 편집 화면. 같은 작업을 왼쪽 객체 목록과 오른쪽 인스펙터로도 할 수 있습니다."
        role="img"
        camera={{ position: [0.9, 0.7, 1.2], fov: 40, near: 0.01, far: 50 }}
        dpr={[1, 2]}
        onPointerMissed={onPointerMissed}
      >
        <ambientLight intensity={0.55} />
        <directionalLight position={[2, 3, 2]} intensity={1.2} />
        <directionalLight position={[-2, 1.5, -1]} intensity={0.35} />
        <SceneRoot
          scene={p.scene}
          selection={p.selection}
          section={p.section}
          mode={p.mode}
          fitToken={p.fitToken}
          fitAllToken={p.fitAllToken}
          colors={colors}
          onApi={onApi}
          latest={latest}
          showGrilles={showGrilles}
        />
        <ListenerMarker position={p.scene.listening.position} colors={colors} />
        {p.scene.room && (p.showRoom ?? true) && <RoomView room={p.scene.room} colors={colors} />}
        <CameraPreset scene={p.scene} view={p.cameraView} />
        <FloorGrid colors={colors} />
        <OrbitControls makeDefault />
      </Canvas>
      {(p.scene.grilles?.length ?? 0) > 0 && (
        <EditorHelpTip topic="grilleShow">
          {(h) => (
            <div className="ed-viewport-toggle">
              <label>
                <input type="checkbox" checked={showGrilles} onChange={(e) => setShowGrilles(e.target.checked)} /> 그릴 보기
              </label>
              {h.button}
              {h.panel}
            </div>
          )}
        </EditorHelpTip>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 캔버스 안
// ---------------------------------------------------------------------------

type Session =
  | {
      readonly kind: 'connector'
      readonly id: string
      readonly start: SpeakerScene
      readonly x: number
      readonly y: number
      moved: boolean
    }
  | {
      readonly kind: 'resize'
      readonly enclosureId: string
      readonly face: FaceId
      readonly start: SpeakerScene
      readonly axisPoint: Vec3
      readonly axisDir: Vec3
      readonly s0: number
      readonly size0: number
    }

interface SceneRootProps {
  readonly scene: SpeakerScene
  readonly selection: Selection
  readonly section: boolean
  readonly mode: 'translate' | 'rotate'
  readonly fitToken: number
  readonly fitAllToken: number
  readonly colors: EditorColors
  readonly onApi: (api: ViewportApi) => void
  readonly latest: RefObject<EditorViewportProps>
  readonly showGrilles: boolean
}

const SceneRoot = memo(function SceneRoot(p: SceneRootProps) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const controls = useThree((s) => s.controls) as { enabled: boolean } | null
  const [draft, setDraftState] = useState<SpeakerScene | null>(null)
  const draftRef = useRef<SpeakerScene | null>(null)
  const setDraft = (d: SpeakerScene | null) => {
    draftRef.current = d
    setDraftState(d)
    p.latest.current?.onDraft?.(d)
  }
  const [label, setLabel] = useState<{ pos: Vec3; text: string } | null>(null)
  const [tcObj, setTcObj] = useState<Group | null>(null)
  const [fine, setFine] = useState(false)
  const session = useRef<Session | null>(null)
  const controlsRef = useLatest(controls)
  const props = useLatest(p)

  const shown = draft ?? p.scene

  // Shift = 미세 격자
  useEffect(() => {
    const on = (e: KeyboardEvent) => setFine(e.shiftKey)
    window.addEventListener('keydown', on)
    window.addEventListener('keyup', on)
    return () => {
      window.removeEventListener('keydown', on)
      window.removeEventListener('keyup', on)
    }
  }, [])

  const rayFrom = useCallback(
    (x: number, y: number) => {
      const rect = gl.domElement.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      const ndc = new Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1)
      const rc = new Raycaster()
      rc.setFromCamera(ndc, camera)
      return { origin: v3(rc.ray.origin), dir: v3(rc.ray.direction) }
    },
    [camera, gl],
  )

  const { onApi } = p
  useEffect(() => {
    onApi({ ray: rayFrom })
  }, [onApi, rayFrom])

  // ---- 끌기 세션 (window 포인터 이벤트, 함수는 ref 로 최신값 유지) ----
  const onMove = (ev: PointerEvent) => {
    const s = session.current
    if (!s) return
    const r = rayFrom(ev.clientX, ev.clientY)
    if (!r) return
    const step = ev.shiftKey ? FINE_SNAP : SNAP
    try {
      if (s.kind === 'resize') {
        const t = closestOnAxis(s.axisPoint, s.axisDir, r.origin, r.dir)
        if (t === null) return
        const d = resizeFace(s.start, s.enclosureId, s.face, snap(s.size0 + (t - s.s0), step))
        setDraft(d)
        const e = d.enclosures.find((x) => x.id === s.enclosureId)
        if (!e) return
        const axis = ({ x: 0, y: 1, z: 2 } as const)[s.face[1] as 'x' | 'y' | 'z']
        const vols = d.chambers
          .filter((c) => c.enclosureId === e.id)
          .map((c) => {
            try {
              return `${c.id} ${(chamberVolume(d, c.id) * 1000).toFixed(2)} L`
            } catch {
              return `${c.id} ?`
            }
          })
        const f = faceFrame(e, s.face)
        const name = ['폭', '높이', '깊이'][axis]
        setLabel({
          pos: [0, 1, 2].map((i) => f.center[i] + f.normal[i] * 0.09) as unknown as Vec3,
          text: `${name} ${mmText(e.size[axis])} · ${vols.join(' · ')}`,
        })
        return
      }
      // 부품
      if (!s.moved) {
        if (Math.hypot(ev.clientX - s.x, ev.clientY - s.y) < 4) return
        s.moved = true
      }
      const d0 = draftRef.current ?? s.start
      const c = d0.connectors.find((x) => x.id === s.id)
      if (!c) return
      const f = mountFrame(d0, c)
      const den = f.normal[0] * r.dir[0] + f.normal[1] * r.dir[1] + f.normal[2] * r.dir[2]
      let next = d0
      let onPlane: readonly [number, number] | null = null
      if (Math.abs(den) > 1e-6) {
        const t =
          (f.normal[0] * (f.center[0] - r.origin[0]) +
            f.normal[1] * (f.center[1] - r.origin[1]) +
            f.normal[2] * (f.center[2] - r.origin[2])) /
          den
        if (t > 0) {
          const q: Vec3 = [r.origin[0] + r.dir[0] * t, r.origin[1] + r.dir[1] * t, r.origin[2] + r.dir[2] * t]
          const rel: Vec3 = [q[0] - f.center[0], q[1] - f.center[1], q[2] - f.center[2]]
          onPlane = [
            rel[0] * f.u[0] + rel[1] * f.u[1] + rel[2] * f.u[2],
            rel[0] * f.v[0] + rel[1] * f.v[1] + rel[2] * f.v[2],
          ]
        }
      }
      const outside =
        !onPlane || Math.abs(onPlane[0]) > f.halfExtents[0] + 0.01 || Math.abs(onPlane[1]) > f.halfExtents[1] + 0.01
      let switched: PickHit | null = null
      if (outside) {
        // 면 가장자리를 넘음 → 같은 상자의 다른 면/칸막이가 광선에 맞으면 옮겨 붙임
        const e = d0.enclosures.find((x) => x.id === c.mount.enclosureId)
        const hidden = props.current.section ? SECTION_HIDDEN : []
        const exclude = c.mount.kind === 'face' ? c.mount.face : undefined
        switched = e ? pickEnclosure(e, r.origin, r.dir, hidden, exclude) : null
        if (switched) next = remountConnector(d0, c.id, switched.target, switched.uv, step)
      }
      if (!switched && onPlane) next = moveConnector(d0, c.id, onPlane, step)
      if (next !== d0) setDraft(next)
      const nc = next.connectors.find((x) => x.id === s.id)
      if (nc) setLabel({ pos: labelPos(next, nc), text: connectorLabel(nc) })
    } catch {
      // 잘못된 중간 상태 (예: 최소 치수) 는 무시하고 마지막 draft 유지
    }
  }

  const finish = (commit: boolean) => {
    const s = session.current
    session.current = null
    if (controlsRef.current) controlsRef.current.enabled = true
    document.body.style.cursor = ''
    const d = draftRef.current
    setDraft(null)
    setLabel(null)
    if (!commit || !s || !d || d === s.start) return
    const what = s.kind === 'resize' ? '상자 크기를 바꿨습니다' : '부품을 옮겼습니다'
    props.current.latest.current?.onCommit(d, what)
  }

  const moveRef = useLatest(onMove)
  const finishRef = useLatest(finish)
  const cleanup = useRef<(() => void) | null>(null)

  const begin = useCallback((s: Session) => {
    cleanup.current?.()
    session.current = s
    if (controlsRef.current) controlsRef.current.enabled = false
    const move = (ev: PointerEvent) => moveRef.current(ev)
    const end = (commit: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      cleanup.current = null
      finishRef.current(commit)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    cleanup.current = cancel
  }, [controlsRef, moveRef, finishRef])

  // 언마운트 때 끌기 정리
  useEffect(() => () => cleanup.current?.(), [])

  const handlers = useMemo<MeshHandlers>(
    () => ({
      onPanelClick(e, enclosureId, face) {
        e.stopPropagation()
        if (e.delta > 4) return
        props.current.latest.current?.onSelect({ kind: 'enclosure', id: enclosureId, face })
      },
      onDividerClick(e, enclosureId, dividerId) {
        e.stopPropagation()
        if (e.delta > 4) return
        props.current.latest.current?.onSelect({ kind: 'divider', enclosureId, id: dividerId })
      },
      onConnectorDown(e: ThreeEvent<PointerEvent>, id) {
        if (e.button !== 0) return
        e.stopPropagation()
        props.current.latest.current?.onSelect({ kind: 'connector', id })
        begin({ kind: 'connector', id, start: props.current.scene, x: e.clientX, y: e.clientY, moved: false })
      },
      onGrilleClick(e, id) {
        e.stopPropagation()
        if (e.delta > 4) return
        props.current.latest.current?.onSelect({ kind: 'grille', id })
      },
      onHandleDown(e, enclosureId, face) {
        if (e.button !== 0) return
        e.stopPropagation()
        const scene = props.current.scene
        const en = scene.enclosures.find((x) => x.id === enclosureId)
        if (!en) return
        const f = faceFrame(en, face)
        const o = v3(e.ray.origin)
        const d = v3(e.ray.direction)
        const s0 = closestOnAxis(f.center, f.normal, o, d)
        if (s0 === null) return
        const axis = ({ x: 0, y: 1, z: 2 } as const)[face[1] as 'x' | 'y' | 'z']
        document.body.style.cursor = 'grabbing'
        begin({ kind: 'resize', enclosureId, face, start: scene, axisPoint: f.center, axisDir: f.normal, s0, size0: en.size[axis] })
      },
    }),
    [begin, props],
  )

  // ---- 상자 이동/회전 손잡이 ----
  const sel = p.selection
  const selEnclosureId = sel?.kind === 'enclosure' ? sel.id : null
  const commitTransform = useCallback(() => {
    const id = selEnclosureId
    const o = tcObj
    if (!id || !o) return
    const scene = props.current.scene
    const yaw = (2 * Math.atan2(o.quaternion.y, o.quaternion.w) * 180) / Math.PI
    try {
      let next = moveEnclosure(scene, id, [o.position.x, o.position.y, o.position.z], 1e-6)
      next = setEnclosureYaw(next, id, Number(yaw.toFixed(6)))
      props.current.latest.current?.onDraft?.(null)
      if (next !== scene) props.current.latest.current?.onCommit(next, p.mode === 'rotate' ? '상자를 돌렸습니다' : '상자를 옮겼습니다')
    } catch {
      props.current.latest.current?.onDraft?.(null)
      // 되돌림: 장면 값으로 그룹 위치 복원
      const e = scene.enclosures.find((x) => x.id === id)
      if (e) {
        o.position.set(...(e.position as [number, number, number]))
        o.rotation.set(0, (e.yawDeg * Math.PI) / 180, 0)
      }
    }
  }, [selEnclosureId, tcObj, p.mode, props])

  /** 상자 손잡이 끌기 중: 그룹 변환 → 장면 draft (응답 패널 전용, 3D 는 손잡이가 직접 움직임) */
  const draftTransform = useCallback(() => {
    const id = selEnclosureId
    const o = tcObj
    if (!id || !o) return
    const scene = props.current.scene
    const yaw = (2 * Math.atan2(o.quaternion.y, o.quaternion.w) * 180) / Math.PI
    try {
      const next = setEnclosureYaw(moveEnclosure(scene, id, [o.position.x, o.position.y, o.position.z], 1e-6), id, Number(yaw.toFixed(6)))
      props.current.latest.current?.onDraft?.(next === scene ? null : next)
    } catch {
      // 중간 상태 무시
    }
  }, [selEnclosureId, tcObj, props])

  const byEnclosure = useMemo(() => {
    const m = new Map<string, Connector[]>()
    for (const c of shown.connectors) {
      const arr = m.get(c.mount.enclosureId) ?? []
      arr.push(c)
      m.set(c.mount.enclosureId, arr)
    }
    return m
  }, [shown.connectors])

  const selConnector = sel?.kind === 'connector' ? shown.connectors.find((c) => c.id === sel.id) : undefined

  return (
    <>
      <Bounds fit clip observe margin={1.4} maxDuration={0.5}>
        <FitController scene={p.scene} selection={p.selection} fitToken={p.fitToken} fitAllToken={p.fitAllToken} />
        {shown.enclosures.map((e) => {
          const selected = selEnclosureId === e.id
          return (
            <EnclosureView
              key={e.id}
              enclosure={e}
              connectors={byEnclosure.get(e.id) ?? EMPTY}
              models={shown.driverModels}
              colors={p.colors}
              section={p.section}
              selected={selected}
              selectedFace={selected && sel?.kind === 'enclosure' ? sel.face : undefined}
              selectedDividerId={sel?.kind === 'divider' && sel.enclosureId === e.id ? sel.id : undefined}
              selectedConnectorId={selConnector?.mount.enclosureId === e.id ? selConnector.id : undefined}
              showHandles={selected && p.mode === 'translate'}
              handlers={handlers}
              onGroup={selected ? setTcObj : undefined}
            />
          )
        })}
        {p.showGrilles &&
          (shown.grilles ?? []).map((g) => {
            const e = shown.enclosures.find((x) => x.id === g.enclosureId)
            if (!e) return null
            return (
              <GrilleView
                key={g.id}
                enclosure={e}
                grille={g}
                colors={p.colors}
                selected={sel?.kind === 'grille' && sel.id === g.id}
                ghost={p.section && SECTION_HIDDEN.includes(g.face)}
                onSelect={handlers.onGrilleClick}
              />
            )
          })}
      </Bounds>
      {selEnclosureId && tcObj && !draft && (
        <TransformControls
          object={tcObj}
          mode={p.mode}
          showX={p.mode === 'translate'}
          showZ={p.mode === 'translate'}
          translationSnap={fine ? FINE_SNAP : SNAP}
          rotationSnap={((fine ? 1 : 15) * Math.PI) / 180}
          size={0.7}
          onMouseUp={commitTransform}
          onObjectChange={draftTransform}
        />
      )}
      {label && (
        <Html position={label.pos as [number, number, number]} center pointerEvents="none" zIndexRange={[20, 0]}>
          <div className="ed-3d-label" aria-hidden="true">
            {label.text}
          </div>
        </Html>
      )}
    </>
  )
})

const EMPTY: readonly Connector[] = []

function connectorLabel(c: Connector): string {
  const where = c.mount.kind === 'face' ? FACE_LABEL[c.mount.face] : '칸막이'
  return `${c.name} · ${where} · u ${mmText(c.mount.uv[0])}, v ${mmText(c.mount.uv[1])}`
}

function labelPos(scene: SpeakerScene, c: Connector): Vec3 {
  const pose = mountPose(scene, c)
  let r = 0.05
  try {
    // 라벨은 v (위) 방향으로 차지 영역 바로 위 — 사각 포트는 높이/2
    r = footprintHalfSpan(footprint(scene, c))[1]
  } catch {
    // 모델 없음
  }
  return [0, 1, 2].map((i) => pose.position[i] + pose.normal[i] * 0.03 + pose.v[i] * (r + 0.03)) as unknown as Vec3
}

/** 선택 대상의 월드 AABB */
function selectionBox(scene: SpeakerScene, sel: Selection): Box3 | null {
  if (!sel) return null
  const encBox = (id: string) => {
    const e = scene.enclosures.find((x) => x.id === id)
    if (!e) return null
    const b = new Box3()
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const w = localToWorld(e, [(sx * e.size[0]) / 2, (sy * e.size[1]) / 2, (sz * e.size[2]) / 2])
      b.expandByPoint(new Vector3(...w))
    }
    return b
  }
  if (sel.kind === 'enclosure') return encBox(sel.id)
  if (sel.kind === 'divider') return encBox(sel.enclosureId)
  if (sel.kind === 'chamber') {
    const ch = scene.chambers.find((c) => c.id === sel.id)
    return ch ? encBox(ch.enclosureId) : null
  }
  if (sel.kind === 'grille') {
    const g = scene.grilles?.find((x) => x.id === sel.id)
    return g ? encBox(g.enclosureId) : null
  }
  const c = scene.connectors.find((x) => x.id === sel.id)
  if (!c) return null
  const pose = mountPose(scene, c)
  let span: readonly [number, number] = [0.05, 0.05]
  try {
    span = footprintHalfSpan(footprint(scene, c))
  } catch {
    // 모델 없음
  }
  const center = new Vector3(...pose.position)
  const r = Math.max(span[0], span[1])
  return new Box3().setFromCenterAndSize(center, new Vector3(r * 3, r * 3, r * 3))
}

function FitController(p: { scene: SpeakerScene; selection: Selection; fitToken: number; fitAllToken: number }) {
  const api = useBounds()
  const latest = useLatest(p)
  useEffect(() => {
    if (p.fitToken === 0) return
    const b = selectionBox(latest.current.scene, latest.current.selection)
    if (b) api.refresh(b).clip().fit()
  }, [p.fitToken, api, latest])
  useEffect(() => {
    if (p.fitAllToken === 0) return
    api.refresh().clip().fit()
  }, [p.fitAllToken, api])
  return null
}

// ---------------------------------------------------------------------------
// 청취 위치 표시 · 카메라 프리셋 · 바닥 밑 격자 숨김
// ---------------------------------------------------------------------------

/** 청취 위치: 작은 공 + 바닥까지 세로선 (선택·끌기 없음, 숫자 편집은 청취 패널) */
function ListenerMarker(p: { position: Vec3; colors: EditorColors }) {
  const [x, y, z] = p.position
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, y, 0]} raycast={() => null}>
        <sphereGeometry args={[0.018, 20, 12]} />
        <meshBasicMaterial color={p.colors.listener} />
      </mesh>
      {Math.abs(y) > 0.02 && (
        <mesh position={[0, y / 2, 0]} raycast={() => null}>
          <cylinderGeometry args={[0.0025, 0.0025, Math.abs(y), 8]} />
          <meshBasicMaterial color={p.colors.listener} transparent opacity={0.6} />
        </mesh>
      )}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]} raycast={() => null}>
        <ringGeometry args={[0.025, 0.032, 32]} />
        <meshBasicMaterial color={p.colors.listener} />
      </mesh>
    </group>
  )
}

/** 장면 상자들과 청취 위치의 중심·크기 (카메라 프리셋용) */
function sceneBounds(scene: SpeakerScene): { center: Vector3; radius: number } {
  const b = new Box3()
  for (const e of scene.enclosures)
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1])
          b.expandByPoint(new Vector3(...localToWorld(e, [(sx * e.size[0]) / 2, (sy * e.size[1]) / 2, (sz * e.size[2]) / 2])))
  // 청취 위치도 화면에 들어오게
  b.expandByPoint(new Vector3(...scene.listening.position))
  if (b.isEmpty()) return { center: new Vector3(0, 0.2, 0), radius: 0.4 }
  const center = b.getCenter(new Vector3())
  return { center, radius: Math.max(0.15, b.getSize(new Vector3()).length() / 2) }
}

const VIEW_DIR: Readonly<Record<CameraViewName, readonly [number, number, number]>> = {
  front: [0, 0.15, 1],
  // 바닥 밑에서 비스듬히 올려다봄 → 아랫면(다운파이어링) 이 보임
  below: [0.45, -0.75, 0.85],
  iso: [0.6, 0.45, 0.8],
  // 방 전체: 청취자 뒤 위쪽 모서리에서 스피커 쪽을 내려다봄
  room: [0.55, 0.7, 1],
}

/** 방 전체 (없으면 장면) 의 중심·크기 */
function roomBounds(scene: SpeakerScene): { center: Vector3; radius: number } {
  const r = scene.room
  if (!r) return sceneBounds(scene)
  const center = new Vector3(r.origin[0] + r.size[0] / 2, r.origin[1] + r.size[1] / 2, r.origin[2] + r.size[2] / 2)
  return { center, radius: Math.hypot(r.size[0], r.size[1], r.size[2]) / 2 }
}

function CameraPreset(p: { scene: SpeakerScene; view?: { name: CameraViewName; token: number } }) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as { target: Vector3; update: () => void } | null
  const latest = useLatest(p.scene)
  const token = p.view?.token ?? 0
  const name = p.view?.name ?? 'iso'
  useEffect(() => {
    if (token === 0) return
    const { center, radius } = name === 'room' ? roomBounds(latest.current) : sceneBounds(latest.current)
    const d = new Vector3(...VIEW_DIR[name]).normalize()
    camera.position.copy(center).addScaledVector(d, radius * (name === 'room' ? 3.2 : 2.6))
    camera.lookAt(center)
    if (controls) {
      controls.target.copy(center)
      controls.update()
    }
  }, [token, name, camera, controls, latest])
  return null
}

/** 바닥 격자. 카메라가 바닥(y = 0) 밑이면 숨김 (격자가 아랫면 부품을 가리지 않게) */
function FloorGrid(p: { colors: EditorColors }) {
  const [below, setBelow] = useState(false)
  const belowRef = useRef(false)
  useFrame(({ camera }) => {
    const b = camera.position.y < 0
    if (b !== belowRef.current) {
      belowRef.current = b
      setBelow(b)
    }
  })
  if (below) return null
  return (
    <Grid
      position={[0, -0.0005, 0]}
      args={[4, 4]}
      cellSize={0.05}
      sectionSize={0.25}
      cellColor={p.colors.gridCell}
      sectionColor={p.colors.gridSection}
      infiniteGrid
      fadeDistance={6}
    />
  )
}
