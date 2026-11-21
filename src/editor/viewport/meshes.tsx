/**
 * 3D 메시: 상자(벽 패널 6장 + 칸막이), 드라이버, 포트, PR, 면 크기 손잡이.
 * 모두 상자 그룹(위치·yaw) 안의 로컬 좌표 → 상자를 끌면 부품이 함께 움직인다.
 * 부품 로컬 축: +z = A면 법선, x = u, y = v, 원점 = A면 쪽 장착 표면.
 */
import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { memo, useMemo, useState, type ReactNode } from 'react'
import { DoubleSide, Matrix4, Quaternion, Vector3, type Group } from 'three'
import { faceFrame } from '../../scene/geometry'
import { hfWayId } from '../../scene/physics'
import type { Connector, DriverModel, Enclosure, FaceId, Vec3 } from '../../scene/types'
import { FACES } from '../model'
import type { EditorColors } from './colors'
import { localEnclosure, localMountFrame, SECTION_HIDDEN } from './local'
import { MotionDiaphragm, PortSlug } from './MotionParts'

export interface MeshHandlers {
  /** 상자 판 클릭 → 상자 + 면 선택 */
  readonly onPanelClick: (e: ThreeEvent<MouseEvent>, enclosureId: string, face: FaceId) => void
  readonly onDividerClick: (e: ThreeEvent<MouseEvent>, enclosureId: string, dividerId: string) => void
  /** 부품 누름 → 선택 + 끌기 시작 */
  readonly onConnectorDown: (e: ThreeEvent<PointerEvent>, id: string) => void
  /** 면 크기 손잡이 누름 → 크기 끌기 시작 */
  readonly onHandleDown: (e: ThreeEvent<PointerEvent>, enclosureId: string, face: FaceId) => void
  /** 그릴 (프레임·막) 클릭 → 그릴 선택 (GrilleView) */
  readonly onGrilleClick: (e: ThreeEvent<MouseEvent>, id: string) => void
}

const noRaycast = () => null

/** 부품 로컬 자세: A면 장착 표면 위 점 + 회전 */
function connectorPose(e: Enclosure, c: Connector): { position: Vec3; quaternion: Quaternion } {
  const f = localMountFrame(e, c.mount)
  const m = c.mount
  const lift = m.kind === 'divider' ? (e.dividers.find((d) => d.id === m.dividerId)?.thickness ?? 0) / 2 : 0
  const [pu, pv] = m.uv
  const position: Vec3 = [0, 1, 2].map((i) => f.center[i] + f.u[i] * pu + f.v[i] * pv + f.normal[i] * lift) as unknown as Vec3
  const basis = new Matrix4().makeBasis(new Vector3(...f.u), new Vector3(...f.v), new Vector3(...f.normal))
  return { position, quaternion: new Quaternion().setFromRotationMatrix(basis) }
}

// ---------------------------------------------------------------------------
// 상자
// ---------------------------------------------------------------------------

interface PanelSpec {
  readonly face: FaceId
  readonly size: Vec3
  readonly position: Vec3
}

function panels(e: Enclosure): PanelSpec[] {
  const [W, H, D] = e.size
  const t = e.wall
  return [
    { face: '+z', size: [W, H, t], position: [0, 0, D / 2 - t / 2] },
    { face: '-z', size: [W, H, t], position: [0, 0, -D / 2 + t / 2] },
    { face: '+x', size: [t, H, D - 2 * t], position: [W / 2 - t / 2, 0, 0] },
    { face: '-x', size: [t, H, D - 2 * t], position: [-W / 2 + t / 2, 0, 0] },
    { face: '+y', size: [W - 2 * t, t, D - 2 * t], position: [0, H / 2 - t / 2, 0] },
    { face: '-y', size: [W - 2 * t, t, D - 2 * t], position: [0, -H / 2 + t / 2, 0] },
  ]
}

export interface EnclosureViewProps {
  readonly enclosure: Enclosure
  readonly connectors: readonly Connector[]
  readonly models: readonly DriverModel[]
  readonly colors: EditorColors
  readonly section: boolean
  readonly selected: boolean
  readonly selectedFace?: FaceId
  readonly selectedDividerId?: string
  readonly selectedConnectorId?: string
  readonly showHandles: boolean
  readonly handlers: MeshHandlers
  /** 선택된 상자 그룹을 이동 손잡이에 넘기는 콜백 ref */
  readonly onGroup?: (g: Group | null) => void
}

export const EnclosureView = memo(function EnclosureView(p: EnclosureViewProps) {
  const { enclosure: e, colors: c, onGroup, handlers } = p
  const inner = [e.size[0] - 2 * e.wall, e.size[1] - 2 * e.wall, e.size[2] - 2 * e.wall] as const
  return (
    <group ref={onGroup} position={e.position as [number, number, number]} rotation={[0, (e.yawDeg * Math.PI) / 180, 0]}>
      {panels(e).map((s) => {
        const ghost = p.section && SECTION_HIDDEN.includes(s.face)
        const hot = p.selected && p.selectedFace === s.face
        return (
          <mesh
            key={s.face}
            position={s.position as [number, number, number]}
            raycast={ghost ? noRaycast : undefined}
            onClick={ghost ? undefined : (ev) => handlers.onPanelClick(ev, e.id, s.face)}
          >
            <boxGeometry args={s.size as [number, number, number]} />
            {/* transparent 는 재질을 다시 컴파일해야 바뀜 → key 로 새 재질 */}
            <meshStandardMaterial
              key={ghost ? 'ghost' : 'solid'}
              color={c.wood}
              roughness={0.85}
              transparent={ghost}
              opacity={ghost ? 0.12 : 1}
              depthWrite={!ghost}
              emissive={hot ? c.select : '#000000'}
              emissiveIntensity={hot ? 0.25 : 0}
            />
            {!ghost && <Edges color={p.selected ? c.select : c.woodEdge} />}
          </mesh>
        )
      })}

      {e.dividers.map((d) => {
        const a = d.axis === 'x' ? 0 : d.axis === 'y' ? 1 : 2
        const size: [number, number, number] = [inner[0], inner[1], inner[2]]
        size[a] = d.thickness
        const pos: [number, number, number] = [0, 0, 0]
        pos[a] = -inner[a] / 2 + d.at * inner[a]
        const hot = p.selectedDividerId === d.id
        return (
          <mesh key={d.id} position={pos} onClick={(ev) => handlers.onDividerClick(ev, e.id, d.id)}>
            <boxGeometry args={size} />
            <meshStandardMaterial
              color={c.divider}
              roughness={0.85}
              emissive={hot ? c.select : '#000000'}
              emissiveIntensity={hot ? 0.35 : 0}
            />
            <Edges color={hot ? c.select : c.woodEdge} />
          </mesh>
        )
      })}

      {p.connectors.map((k) => (
        <ConnectorMesh
          key={k.id}
          enclosure={e}
          connector={k}
          models={p.models}
          colors={c}
          selected={p.selectedConnectorId === k.id}
          onDown={handlers.onConnectorDown}
        />
      ))}

      {p.showHandles && FACES.map((f) => <FaceHandle key={f} enclosure={e} face={f} colors={c} onDown={handlers.onHandleDown} />)}
    </group>
  )
})

// ---------------------------------------------------------------------------
// 면 크기 손잡이
// ---------------------------------------------------------------------------

const UP = new Vector3(0, 1, 0)

function FaceHandle(p: {
  enclosure: Enclosure
  face: FaceId
  colors: EditorColors
  onDown: MeshHandlers['onHandleDown']
}) {
  const [hover, setHover] = useState(false)
  const f = faceFrame(localEnclosure(p.enclosure), p.face)
  const n = new Vector3(...f.normal)
  const q = new Quaternion().setFromUnitVectors(UP, n)
  const L = 0.035
  const pos = new Vector3(...f.center).addScaledVector(n, 0.012)
  const color = hover ? p.colors.handleHover : p.colors.handle
  return (
    <group
      position={pos}
      quaternion={q}
      onPointerDown={(e) => p.onDown(e, p.enclosure.id, p.face)}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHover(true)
        document.body.style.cursor = 'grab'
      }}
      onPointerOut={() => {
        setHover(false)
        document.body.style.cursor = ''
      }}
    >
      <mesh position={[0, L / 2, 0]}>
        <cylinderGeometry args={[0.004, 0.004, L, 12]} />
        <meshBasicMaterial color={color} depthTest={false} transparent />
      </mesh>
      <mesh position={[0, L + 0.008, 0]}>
        <coneGeometry args={[0.011, 0.022, 16]} />
        <meshBasicMaterial color={color} depthTest={false} transparent />
      </mesh>
      {/* 누르기 쉬운 투명 영역 */}
      <mesh position={[0, L / 2 + 0.006, 0]}>
        <cylinderGeometry args={[0.016, 0.016, L + 0.03, 8]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </group>
  )
}

// ---------------------------------------------------------------------------
// 부품
// ---------------------------------------------------------------------------

interface ConnectorMeshProps {
  readonly enclosure: Enclosure
  readonly connector: Connector
  readonly models: readonly DriverModel[]
  readonly colors: EditorColors
  readonly selected: boolean
  readonly onDown: MeshHandlers['onConnectorDown']
}

const ConnectorMesh = memo(function ConnectorMesh(p: ConnectorMeshProps) {
  const c = p.connector
  const pose = useMemo(() => connectorPose(p.enclosure, c), [p.enclosure, c])
  const sel = p.selected ? p.colors.select : null
  let body: ReactNode = null
  let outline = 0.05
  let rectOutline: readonly [number, number] | null = null
  if (c.kind === 'driver') {
    const m = p.models.find((x) => x.id === c.modelId)
    if (m) {
      body = <DriverBody id={c.id} model={m} reversed={c.reversed} colors={p.colors} glow={sel} />
      outline = m.geometry.frameDiameter / 2
    }
  } else if (c.kind === 'port') {
    body = <PortBody connector={c} colors={p.colors} glow={sel} />
    if (c.crossSection.shape === 'round') outline = c.crossSection.diameter / 2
    else rectOutline = [c.crossSection.width / 2 + 0.008, c.crossSection.height / 2 + 0.008]
  } else {
    body = <PrBody id={c.id} Sd={c.Sd} frameDiameter={c.frameDiameter} colors={p.colors} glow={sel} />
    outline = c.frameDiameter / 2
  }
  return (
    <group
      position={pose.position as [number, number, number]}
      quaternion={pose.quaternion}
      onPointerDown={(e) => p.onDown(e, c.id)}
      // 뒤의 상자 판이 click 을 받아 상자를 고르지 않게 (선택은 pointerdown 에서 이미 함)
      onClick={(e) => e.stopPropagation()}
      onPointerOver={(e) => {
        e.stopPropagation()
        document.body.style.cursor = 'move'
      }}
      onPointerOut={() => {
        document.body.style.cursor = ''
      }}
    >
      {body}
      {p.selected && rectOutline && <RectOutline hu={rectOutline[0]} hv={rectOutline[1]} color={p.colors.select} />}
      {p.selected && !rectOutline && (
        <mesh position={[0, 0, 0.004]} raycast={noRaycast}>
          <ringGeometry args={[outline * 1.04, outline * 1.04 + 0.004, 64]} />
          <meshBasicMaterial color={p.colors.select} side={DoubleSide} depthTest={false} transparent />
        </mesh>
      )}
    </group>
  )
})

/** 사각 포트 선택 윤곽 (u = 폭, v = 높이 — geometry.footprint 와 같은 축) */
function RectOutline(p: { hu: number; hv: number; color: string }) {
  const w = 0.004
  const bars: [number, number, number, number][] = [
    [0, p.hv + w / 2, 2 * p.hu + 2 * w, w],
    [0, -p.hv - w / 2, 2 * p.hu + 2 * w, w],
    [p.hu + w / 2, 0, w, 2 * p.hv],
    [-p.hu - w / 2, 0, w, 2 * p.hv],
  ]
  return (
    <group position={[0, 0, 0.004]}>
      {bars.map(([x, y, bw, bh], i) => (
        <mesh key={i} position={[x, y, 0]} raycast={noRaycast}>
          <planeGeometry args={[bw, bh]} />
          <meshBasicMaterial color={p.color} side={DoubleSide} depthTest={false} transparent />
        </mesh>
      ))}
    </group>
  )
}

const ROT_X_NEG = [-Math.PI / 2, 0, 0] as const
const ROT_X_POS = [Math.PI / 2, 0, 0] as const

function Mat(p: { color: string; glow: string | null; metal?: number; rough?: number; side?: boolean }) {
  return (
    <meshStandardMaterial
      color={p.color}
      metalness={p.metal ?? 0.1}
      roughness={p.rough ?? 0.6}
      side={p.side ? DoubleSide : undefined}
      emissive={p.glow ?? '#000000'}
      emissiveIntensity={p.glow ? 0.3 : 0}
    />
  )
}

/** 드라이버: 프레임 링 + 서라운드 + 진동판(콘/돔) + 바스켓 + 자석. reversed 면 몸통이 +z(A면) 쪽 */
function DriverBody(p: { id: string; model: DriverModel; reversed: boolean; colors: EditorColors; glow: string | null }) {
  const g = p.model.geometry
  const rF = g.frameDiameter / 2
  const rC = Math.min(Math.sqrt(p.model.ts.Sd / Math.PI), rF * 0.92)
  const depth = g.depth
  const isDome = g.diaphragm !== 'cone'
  const rMag = rF * (isDome ? 0.42 : 0.33)
  const magLen = depth * (isDome ? 0.7 : 0.38)
  const basketLen = Math.max(0.002, depth - magLen)
  const coneDepth = isDome ? 0 : Math.min(depth * 0.45, rC * 0.55)
  // 동축 HF 돔 반경 (진동판 Sd 로), LF 콘 반경의 45 % 를 넘지 않게
  const hfR = p.model.coaxial ? Math.min(Math.sqrt(p.model.coaxial.ts.Sd / Math.PI), rC * 0.45) : 0
  const c = p.colors
  return (
    <group>
      {/* 프레임 (장착 표면 위) */}
      <mesh position={[0, 0, 0.0015]}>
        <ringGeometry args={[rC * 1.08, rF, 64]} />
        <Mat color={c.frame} glow={p.glow} metal={0.5} rough={0.45} side />
      </mesh>
      {/* 진동판 쪽: reversed 면 뒤집어서 진동판이 −z(B면) 를 본다 */}
      <group rotation={p.reversed ? [0, Math.PI, 0] : [0, 0, 0]}>
        <mesh position={[0, 0, 0.002]}>
          <torusGeometry args={[rC * 1.03, rC * 0.05 + 0.001, 8, 64]} />
          <Mat color={c.cone} glow={p.glow} rough={0.9} />
        </mesh>
        {isDome ? (
          <MotionDiaphragm id={p.id} radius={rC} z0={0.001} colors={c}>
            <mesh position={[0, 0, 0.001]} rotation={ROT_X_POS} scale={[1, 0.55, 1]}>
              <sphereGeometry args={[rC, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
              <Mat color={c.dome} glow={p.glow} metal={0.3} rough={0.35} />
            </mesh>
          </MotionDiaphragm>
        ) : (
          <>
            {/* 진동판 (움직임: 콘 전체가 축 방향으로) */}
            <MotionDiaphragm id={p.id} radius={rC} z0={0.0012} colors={c}>
              {/* 판에 구멍을 뚫지 않으므로 바깥에서 보이는 진동판 면 (음영용 링 2개) */}
              <mesh position={[0, 0, 0.0012]}>
                <circleGeometry args={[rC, 48]} />
                <Mat color={c.cone} glow={p.glow} rough={0.85} />
              </mesh>
              <mesh position={[0, 0, 0.0016]}>
                <ringGeometry args={[rC * 0.55, rC * 0.6, 48]} />
                <Mat color={c.frame} glow={p.glow} rough={0.7} />
              </mesh>
              {hfR > 0 ? (
                // 동축 HF 둘레 링 (웨이브가이드 목) — LF 콘과 같이 그린다
                <mesh position={[0, 0, 0.0018]}>
                  <ringGeometry args={[hfR, hfR * 1.35, 40]} />
                  <Mat color={c.frame} glow={p.glow} metal={0.5} rough={0.4} side />
                </mesh>
              ) : (
                <mesh position={[0, 0, 0.0018]} rotation={ROT_X_POS} scale={[1, 0.35, 1]}>
                  <sphereGeometry args={[rC * 0.28, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
                  <Mat color={c.cone} glow={p.glow} rough={0.5} />
                </mesh>
              )}
              <mesh position={[0, 0, -coneDepth / 2]} rotation={ROT_X_NEG}>
                <coneGeometry args={[rC, coneDepth, 48, 1, true]} />
                <Mat color={c.cone} glow={p.glow} rough={0.8} side />
              </mesh>
              <mesh position={[0, 0, -coneDepth * 0.55]} rotation={ROT_X_POS} scale={[1, 0.45, 1]}>
                <sphereGeometry args={[rC * 0.28, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
                <Mat color={c.cone} glow={p.glow} rough={0.5} />
              </mesh>
            </MotionDiaphragm>
            {hfR > 0 && (
              // 동축 HF 돔: 자석에 붙은 별도 진동판 → LF 콘과 따로 움직인다
              <MotionDiaphragm id={hfWayId(p.id)} radius={hfR} z0={0.002} colors={c}>
                <mesh position={[0, 0, 0.002]} rotation={ROT_X_POS} scale={[1, 0.6, 1]}>
                  <sphereGeometry args={[hfR, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
                  <Mat color={c.dome} glow={p.glow} metal={0.3} rough={0.35} />
                </mesh>
              </MotionDiaphragm>
            )}
          </>
        )}
        {/* 바스켓 (앞 rC → 뒤 rMag) 과 자석 */}
        <mesh position={[0, 0, -basketLen / 2]} rotation={ROT_X_NEG}>
          <cylinderGeometry args={[rMag * 1.05, rC * 1.02, basketLen, 24, 1, true]} />
          <meshStandardMaterial color={c.frame} metalness={0.5} roughness={0.5} side={DoubleSide} wireframe />
        </mesh>
        <mesh position={[0, 0, -(depth - magLen / 2)]} rotation={ROT_X_POS}>
          <cylinderGeometry args={[rMag, rMag, magLen, 32]} />
          <Mat color={c.magnet} glow={p.glow} metal={0.7} rough={0.35} />
        </mesh>
      </group>
    </group>
  )
}

/** 포트: 장착 표면에서 −z(B면 쪽) 으로 관 길이만큼 + 입구 플랜지 */
function PortBody(p: { connector: Extract<Connector, { kind: 'port' }>; colors: EditorColors; glow: string | null }) {
  const x = p.connector.crossSection
  const L = p.connector.length
  const c = p.colors
  if (x.shape === 'round') {
    const r = x.diameter / 2
    return (
      <group>
        <mesh position={[0, 0, -L / 2]} rotation={ROT_X_POS}>
          <cylinderGeometry args={[r, r, L, 40, 1, true]} />
          <Mat color={c.port} glow={p.glow} rough={0.7} side />
        </mesh>
        <mesh position={[0, 0, 0.0015]}>
          <ringGeometry args={[r, r * 1.3 + 0.004, 48]} />
          <Mat color={c.port} glow={p.glow} rough={0.6} side />
        </mesh>
        {/* 구멍 (판에 실제 구멍이 없어 어두운 원으로) */}
        <mesh position={[0, 0, 0.001]}>
          <circleGeometry args={[r, 40]} />
          <meshBasicMaterial color={c.hole} />
        </mesh>
        <PortSlug id={p.connector.id} length={L} shape={{ kind: 'round', r }} colors={c} />
      </group>
    )
  }
  const { width: w, height: h } = x
  const t = 0.003
  return (
    <group>
      {[
        { s: [w + 2 * t, t, L], q: [0, h / 2 + t / 2, -L / 2] },
        { s: [w + 2 * t, t, L], q: [0, -h / 2 - t / 2, -L / 2] },
        { s: [t, h, L], q: [w / 2 + t / 2, 0, -L / 2] },
        { s: [t, h, L], q: [-w / 2 - t / 2, 0, -L / 2] },
        // 입구 테두리
        { s: [w + 0.02, 0.01, 0.003], q: [0, h / 2 + 0.005, 0.0015] },
        { s: [w + 0.02, 0.01, 0.003], q: [0, -h / 2 - 0.005, 0.0015] },
        { s: [0.01, h, 0.003], q: [w / 2 + 0.005, 0, 0.0015] },
        { s: [0.01, h, 0.003], q: [-w / 2 - 0.005, 0, 0.0015] },
      ].map((b, i) => (
        <mesh key={i} position={b.q as [number, number, number]}>
          <boxGeometry args={b.s as [number, number, number]} />
          <Mat color={c.port} glow={p.glow} rough={0.7} />
        </mesh>
      ))}
      <mesh position={[0, 0, 0.001]}>
        {/* 구멍 (어두운 사각형) */}
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial color={c.hole} />
      </mesh>
      <PortSlug id={p.connector.id} length={L} shape={{ kind: 'rect', w, h }} colors={c} />
    </group>
  )
}

/** 패시브 라디에이터: 프레임 링 + 평평한 진동판 */
function PrBody(p: { id: string; Sd: number; frameDiameter: number; colors: EditorColors; glow: string | null }) {
  const rF = p.frameDiameter / 2
  const rC = Math.min(Math.sqrt(p.Sd / Math.PI), rF * 0.95)
  const c = p.colors
  return (
    <group>
      <mesh position={[0, 0, 0.0015]}>
        <ringGeometry args={[rC * 1.08, rF, 64]} />
        <Mat color={c.frame} glow={p.glow} metal={0.5} rough={0.45} side />
      </mesh>
      <mesh position={[0, 0, 0.002]}>
        <torusGeometry args={[rC * 1.03, rC * 0.05 + 0.001, 8, 64]} />
        <Mat color={c.cone} glow={p.glow} rough={0.9} />
      </mesh>
      {/* 진동판 + 뒤 질량 (움직임: 함께 축 방향으로) */}
      <MotionDiaphragm id={p.id} radius={rC} z0={0.003} colors={c}>
        <mesh position={[0, 0, 0.003]}>
          <circleGeometry args={[rC, 64]} />
          <Mat color={c.pr} glow={p.glow} rough={0.5} side />
        </mesh>
        <mesh position={[0, 0, -0.01]} rotation={ROT_X_POS}>
          <cylinderGeometry args={[rC * 0.3, rC * 0.3, 0.02, 24]} />
          <Mat color={c.frame} glow={p.glow} metal={0.5} />
        </mesh>
      </MotionDiaphragm>
    </group>
  )
}
