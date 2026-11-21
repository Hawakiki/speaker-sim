import { Bounds, Grid, OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import type { DesignParams } from './design'

/** 벽 두께 [m] (MDF 18 mm) */
const WALL = 0.018
/** 앞면 부품 사이 여백 [m] */
const GAP = 0.02

type Props = Pick<
  DesignParams,
  | 'box'
  | 'VbL'
  | 'SdCm2'
  | 'portShape'
  | 'portDiameterMm'
  | 'portWidthMm'
  | 'portHeightMm'
  | 'portCount'
  | 'prSdCm2'
  | 'prCount'
>

/** 앞면 아래 줄에 놓을 것 (포트 구멍 또는 PR 원판) */
type Row =
  | { readonly kind: 'round-port'; readonly r: number; readonly n: number }
  | { readonly kind: 'pr'; readonly r: number; readonly n: number }
  | { readonly kind: 'rect-port'; readonly w: number; readonly h: number; readonly n: number }

/** 미리보기: 입력 용적/진동판·포트·PR 크기를 반영한 박스. 편집 기능은 이후 에디터가 대체. */
export function Viewport(p: Props) {
  const a = Math.sqrt((p.SdCm2 * 1e-4) / Math.PI)
  const row = frontRow(p)
  return (
    <div className="viewport">
      <Canvas camera={{ position: [0.7, 0.55, 1.0], fov: 40 }}>
        <ambientLight intensity={0.5} />
        <directionalLight position={[2, 3, 2]} intensity={1.3} />
        <directionalLight position={[-2, 1, -1]} intensity={0.3} />
        <Bounds key={p.box} fit clip observe margin={1.6}>
          {p.box === 'ib' ? <Baffle a={a} /> : <Box VbL={p.VbL} a={a} row={row} />}
        </Bounds>
        <Grid
          args={[2, 2]}
          cellSize={0.05}
          sectionSize={0.25}
          cellColor="#2c2c2a"
          sectionColor="#45443f"
          infiniteGrid
          fadeDistance={5}
        />
        <OrbitControls makeDefault />
      </Canvas>
    </div>
  )
}

function frontRow(p: Props): Row | null {
  const count = (n: number) => Math.max(1, Math.min(8, Math.round(n) || 1))
  if (p.box === 'vented') {
    return p.portShape === 'round'
      ? { kind: 'round-port', r: (p.portDiameterMm * 1e-3) / 2, n: count(p.portCount) }
      : { kind: 'rect-port', w: p.portWidthMm * 1e-3, h: p.portHeightMm * 1e-3, n: count(p.portCount) }
  }
  if (p.box === 'pr') return { kind: 'pr', r: Math.sqrt((p.prSdCm2 * 1e-4) / Math.PI), n: count(p.prCount) }
  return null
}

/** 한 칸의 바깥 폭·높이 [m] (PR 은 테두리 포함) */
function cellSize(row: Row): [number, number] {
  if (row.kind === 'rect-port') return [row.w, row.h]
  const R = row.kind === 'pr' ? row.r * 1.25 : row.r
  return [2 * R, 2 * R]
}

/** 내부 치수 비 W:H:D ≈ 1 : 1.6 : 1.25. 앞면에 드라이버와 아래 줄이 들어가도록 폭·높이를 키운다 (그만큼 깊이를 줄임) */
function boxDims(Vb: number, a: number, row: Row | null): [number, number, number] {
  const [cw, ch] = row ? cellSize(row) : [0, 0]
  const n = row?.n ?? 0
  const minW = Math.max(2 * a * 1.25, n * cw + (n - 1) * GAP) + 2 * GAP
  const minH = 2 * a * 1.25 + (row ? ch + GAP : 0) + 2 * GAP
  let w = Math.cbrt(Vb / 2)
  let h = 1.6 * w
  w = Math.max(w, minW)
  h = Math.max(h, minH)
  const d = Math.max(Vb / (w * h), 0.06)
  return [w, h, d]
}

function Box({ VbL, a, row }: { VbL: number; a: number; row: Row | null }) {
  const [w, h, d] = boxDims(VbL * 1e-3, a, row)
  const W = w + 2 * WALL
  const H = h + 2 * WALL
  const D = d + 2 * WALL
  const front = D / 2
  // 아래 줄이 있으면 드라이버는 위쪽, 줄은 아래쪽
  const yDriver = row ? H - WALL - GAP - a * 1.25 : Math.min(H * 0.6, H - a * 1.25 - 0.01)
  return (
    <group>
      <mesh position={[0, H / 2, 0]}>
        <boxGeometry args={[W, H, D]} />
        <meshStandardMaterial color="#8a6a4a" roughness={0.8} />
      </mesh>
      <DriverMesh a={a} position={[0, yDriver, front]} />
      {row && <FrontRow row={row} y={WALL + GAP + cellSize(row)[1] / 2} z={front} />}
    </group>
  )
}

function FrontRow({ row, y, z }: { row: Row; y: number; z: number }) {
  const [cw] = cellSize(row)
  const span = row.n * cw + (row.n - 1) * GAP
  const xs = Array.from({ length: row.n }, (_, i) => -span / 2 + cw / 2 + i * (cw + GAP))
  let item
  if (row.kind === 'pr') item = <PrMesh r={row.r} />
  else
    item = (
      <mesh position={[0, 0, 0.001]}>
        {row.kind === 'round-port' ? <circleGeometry args={[row.r, 48]} /> : <planeGeometry args={[row.w, row.h]} />}
        <meshStandardMaterial color="#050505" roughness={1} />
      </mesh>
    )
  return (
    <group>
      {xs.map((x) => (
        <group key={x} position={[x, y, z]}>
          {item}
        </group>
      ))}
    </group>
  )
}

function Baffle({ a }: { a: number }) {
  const S = Math.max(1, a * 6)
  return (
    <group>
      <mesh position={[0, S / 2, 0]}>
        <boxGeometry args={[S, S, WALL]} />
        <meshStandardMaterial color="#8a6a4a" roughness={0.8} />
      </mesh>
      <DriverMesh a={a} position={[0, S / 2, WALL / 2]} />
    </group>
  )
}

/** 패시브 라디에이터: 자석·더스트캡 없는 평평한 진동판 */
function PrMesh({ r }: { r: number }) {
  return (
    <group>
      <mesh position={[0, 0, 0.0005]}>
        <ringGeometry args={[r * 1.08, r * 1.25, 64]} />
        <meshStandardMaterial color="#3a3a3a" metalness={0.4} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0, 0.001]}>
        <ringGeometry args={[r * 0.92, r * 1.08, 64]} />
        <meshStandardMaterial color="#151515" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0, 0.001]}>
        <circleGeometry args={[r * 0.92, 64]} />
        <meshStandardMaterial color="#4a4a48" roughness={0.6} />
      </mesh>
    </group>
  )
}

function DriverMesh({ a, position }: { a: number; position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh position={[0, 0, 0.0005]}>
        <ringGeometry args={[a * 1.08, a * 1.25, 64]} />
        <meshStandardMaterial color="#3a3a3a" metalness={0.4} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0, 0.001]}>
        <ringGeometry args={[a * 0.92, a * 1.08, 64]} />
        <meshStandardMaterial color="#151515" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0, 0.001]}>
        <circleGeometry args={[a * 0.92, 64]} />
        <meshStandardMaterial color="#2a2a2a" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0, 0.002]}>
        <circleGeometry args={[a * 0.3, 32]} />
        <meshStandardMaterial color="#1a1a1a" roughness={0.6} />
      </mesh>
    </group>
  )
}
