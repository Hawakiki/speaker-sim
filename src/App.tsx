import { Canvas } from '@react-three/fiber'
import { Grid, OrbitControls } from '@react-three/drei'

// M0 자리표시: 인클로저 박스 하나 (단위 m)
export default function App() {
  return (
    <Canvas camera={{ position: [0.6, 0.5, 0.9], fov: 45 }}>
      <color attach="background" args={['#1e1f22']} />
      <ambientLight intensity={0.4} />
      <directionalLight position={[2, 3, 2]} intensity={1.2} />
      <mesh position={[0, 0.175, 0]}>
        <boxGeometry args={[0.22, 0.35, 0.28]} />
        <meshStandardMaterial color="#8a6a4a" />
      </mesh>
      <Grid args={[2, 2]} cellSize={0.05} sectionSize={0.25} infiniteGrid fadeDistance={4} />
      <OrbitControls makeDefault target={[0, 0.175, 0]} />
    </Canvas>
  )
}
