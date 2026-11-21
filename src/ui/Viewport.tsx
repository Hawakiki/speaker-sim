import { Bounds, Grid, OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import type { BoxType } from './design'

/** 벽 두께 [m] (MDF 18 mm) */
const WALL = 0.018

interface Props {
  box: BoxType
  VbL: number
  SdCm2: number
}

/** M1 미리보기: 입력 용적/진동판 크기를 반영한 박스. 편집 기능은 M3. */
export function Viewport({ box, VbL, SdCm2 }: Props) {
  const a = Math.sqrt((SdCm2 * 1e-4) / Math.PI)
  return (
    <div className="viewport">
      <Canvas camera={{ position: [0.7, 0.55, 1.0], fov: 40 }}>
        <ambientLight intensity={0.5} />
        <directionalLight position={[2, 3, 2]} intensity={1.3} />
        <directionalLight position={[-2, 1, -1]} intensity={0.3} />
        <Bounds key={box} fit clip observe margin={1.6}>
          {box === 'sealed' ? <SealedBox VbL={VbL} a={a} /> : <Baffle a={a} />}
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

/** 내부 치수 비 W:H:D = 1 : 1.6 : 1.25, 폭은 드라이버 프레임보다 넓게 */
function boxDims(Vb: number, a: number): [number, number, number] {
  const minW = 2 * a * 1.25 + 0.02
  let w = Math.cbrt(Vb / 2)
  let h = 1.6 * w
  let d = 1.25 * w
  if (w < minW) {
    w = minW
    d = Math.sqrt(Vb / (w * 1.28))
    h = 1.28 * d
  }
  return [w, h, d]
}

function SealedBox({ VbL, a }: { VbL: number; a: number }) {
  const [w, h, d] = boxDims(VbL * 1e-3, a)
  const W = w + 2 * WALL
  const H = h + 2 * WALL
  const D = d + 2 * WALL
  const yc = Math.min(H * 0.6, H - a * 1.25 - 0.01)
  return (
    <group>
      <mesh position={[0, H / 2, 0]}>
        <boxGeometry args={[W, H, D]} />
        <meshStandardMaterial color="#8a6a4a" roughness={0.8} />
      </mesh>
      <DriverMesh a={a} position={[0, yc, D / 2]} />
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
