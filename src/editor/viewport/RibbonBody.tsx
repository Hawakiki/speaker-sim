/**
 * 리본·AMT 유닛 (DriverModel.geometry.ribbon): 사각 앞판 + 개구 창 안의 진동판 + 뒤 사각 몸통.
 *   리본 (개구 폭 < 15 mm): 세로 슬롯 안 가로 주름진 은색 박, 슬롯 양옆 자석 막대.
 *   AMT: 넓은 창 안 세로 주름 막 (지그재그), 막 뒤 몸통.
 * 치수는 ribbonShape (앞판은 프레임 원에 내접, 구멍 = 몸통 — plates.ts). 로컬 x = u, y = v, +z = 진동판 앞.
 * 움직임: 진동판만 축 방향으로 (MotionDiaphragm). 띠는 원통이라 x·y 를 개구 반폭에 맞춰 늘린 타원 (사각 외접).
 */
import { useEffect, useMemo } from 'react'
import { BufferAttribute, DoubleSide, PlaneGeometry } from 'three'
import type { DriverModel } from '../../scene/types'
import type { EditorColors } from './colors'
import { MotionDiaphragm } from './MotionParts'
import { ribbonShape } from './ribbonShape'

/** 이 폭보다 좁은 개구는 리본 (박), 넓으면 AMT (주름 막) 로 그린다 [m] */
const RIBBON_MAX_WIDTH = 0.015
/** 앞판 두께 [m] */
const PLATE_T = 0.003
/** 리본 박 주름 간격·진폭 [m] (그림용) */
const FOIL_PITCH = 0.0025
const FOIL_AMP = 0.0003
/** AMT 주름 수·깊이 [m] (그림용 — AMT-25 는 20 장이지만 화면에서 뭉개지지 않게 12 장, 깊이는 같은 5 mm) */
const PLEATS = 12
const PLEAT_DEPTH = 0.005
/** 사각 외접 타원 = 반폭 × √2 */
const SQRT2 = Math.SQRT2

function Mat(p: {
  color: string
  glow: string | null
  metal?: number
  rough?: number
  side?: boolean
  flat?: boolean
  vertexColors?: boolean
}) {
  return (
    <meshStandardMaterial
      color={p.color}
      metalness={p.metal ?? 0.1}
      roughness={p.rough ?? 0.6}
      side={p.side ? DoubleSide : undefined}
      flatShading={p.flat}
      vertexColors={p.vertexColors}
      emissive={p.glow ?? '#000000'}
      emissiveIntensity={p.glow ? 0.3 : 0}
    />
  )
}

/** 리본 박: 가로 주름 (y 방향 사인 물결) */
function foilGeometry(w: number, h: number): PlaneGeometry {
  const n = Math.max(8, Math.round(h / (FOIL_PITCH / 4)))
  const g = new PlaneGeometry(w, h, 1, n)
  const pos = g.attributes.position
  for (let i = 0; i < pos.count; i++) pos.setZ(i, FOIL_AMP * Math.sin((2 * Math.PI * pos.getY(i)) / FOIL_PITCH))
  g.computeVertexNormals()
  return g
}

/**
 * AMT 막: 세로 주름 (x 방향 지그재그, 산 = 0, 골 = −깊이). 정면에서 벽이 거의 옆을 봐서 빛만으로는 주름이 안 보이므로
 * 꼭짓점 색으로 산은 밝은 호박색 (폴리이미드 막), 골은 어둡게 — 재질 색에 곱해진다.
 */
function pleatGeometry(w: number, h: number): PlaneGeometry {
  const g = new PlaneGeometry(w, h, 2 * PLEATS, 1)
  const pos = g.attributes.position
  const cols = 2 * PLEATS + 1
  const col = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const crest = (i % cols) % 2 === 0
    pos.setZ(i, crest ? 0 : -PLEAT_DEPTH)
    col.set(crest ? [1, 0.78, 0.42] : [0.1, 0.07, 0.04], i * 3)
  }
  g.setAttribute('color', new BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

/** 사각 창이 뚫린 앞판 (창 둘레 막대 4개) */
function FramePlate(p: { plate: readonly [number, number]; hole: readonly [number, number]; color: string; glow: string | null }) {
  const [pu, pv] = p.plate
  const [hu, hv] = p.hole
  const bars: [number, number, number, number][] = [
    [0, (pv + hv) / 2, 2 * pu, pv - hv],
    [0, -(pv + hv) / 2, 2 * pu, pv - hv],
    [(pu + hu) / 2, 0, pu - hu, 2 * hv],
    [-(pu + hu) / 2, 0, pu - hu, 2 * hv],
  ]
  return (
    <>
      {bars.map(([x, y, bw, bh], i) => (
        <mesh key={i} position={[x, y, PLATE_T / 2]}>
          <boxGeometry args={[bw, bh, PLATE_T]} />
          <Mat color={p.color} glow={p.glow} metal={0.5} rough={0.45} />
        </mesh>
      ))}
    </>
  )
}

export function RibbonBody(p: { id: string; model: DriverModel; reversed: boolean; colors: EditorColors; glow: string | null }) {
  const s = ribbonShape(p.model)
  const isFoil = s !== null && 2 * s.aperture[0] < RIBBON_MAX_WIDTH
  const aw = s ? 2 * s.aperture[0] : 0
  const ah = s ? 2 * s.aperture[1] : 0
  const geom = useMemo(() => (isFoil ? foilGeometry(aw, ah) : pleatGeometry(aw, ah)), [isFoil, aw, ah])
  useEffect(() => () => geom.dispose(), [geom])
  if (!s) return null
  const c = p.colors
  const [bu, bv] = s.body
  const [hu, hv] = s.aperture
  const depth = Math.max(0.01, p.model.geometry.depth)
  // 진동판 면 z: 리본 박은 앞판 바로 뒤, AMT 주름 산은 앞판 뒷면
  const z0 = isFoil ? 0.0005 : 0
  // 자석 막대 폭 (리본: 슬롯 양옆, 몸통 안에 맞춤)
  const barW = Math.max(0.002, bu - hu - 0.001)
  return (
    <group rotation={p.reversed ? [0, Math.PI, 0] : [0, 0, 0]}>
      <FramePlate plate={s.plate} hole={s.aperture} color={c.frame} glow={p.glow} />
      {/* 창 안쪽 어두운 바닥 (진동판 뒤 공간) */}
      <mesh position={[0, 0, -(isFoil ? 0.004 : PLEAT_DEPTH + 0.001)]}>
        <planeGeometry args={[2 * hu, 2 * hv]} />
        <meshBasicMaterial color={c.hole} />
      </mesh>
      {/* 진동판 (움직임: 박·막 전체가 축 방향으로). 띠는 개구 외접 타원 */}
      <group scale={[hu * SQRT2, hv * SQRT2, 1]}>
        <MotionDiaphragm id={p.id} radius={1} z0={z0} colors={c} smokeDepth={Math.min(hu, hv) * SQRT2}>
          <group scale={[1 / (hu * SQRT2), 1 / (hv * SQRT2), 1]}>
            <mesh geometry={geom} position={[0, 0, z0]}>
              {isFoil ? (
                <Mat color={c.dome} glow={p.glow} metal={0.4} rough={0.3} side />
              ) : (
                <Mat color={c.dome} glow={p.glow} metal={0.2} rough={0.5} side vertexColors />
              )}
            </mesh>
          </group>
        </MotionDiaphragm>
      </group>
      {isFoil && (
        // 슬롯 양옆 자석 막대 (네오디뮴) — 박이 그 사이 자기장 안에서 움직인다
        <>
          {[1, -1].map((sg) => (
            <mesh key={sg} position={[sg * (hu + barW / 2 + 0.0005), 0, -depth * 0.35]}>
              <boxGeometry args={[barW, 2 * hv + 0.004, depth * 0.7]} />
              <Mat color={c.magnet} glow={p.glow} metal={0.7} rough={0.35} />
            </mesh>
          ))}
        </>
      )}
      {/* 뒤 몸통 (밀폐 캔): 구멍 크기 사각 */}
      <mesh position={[0, 0, -depth / 2 - 0.001]}>
        <boxGeometry args={[2 * bu * 0.98, 2 * bv * 0.98, depth - 0.002]} />
        <meshStandardMaterial color={c.frame} metalness={0.5} roughness={0.5} wireframe />
      </mesh>
    </group>
  )
}
