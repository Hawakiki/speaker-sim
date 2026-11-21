/**
 * 그릴 3D: 프레임 (외곽 − 개구, 깊이 = standoff 로 압출) + 개구를 덮는 막.
 * 막 질감은 절차적 캔버스 텍스처 (새 의존성 없음): 천 = 어두운 직물, 폼 = 큐브 무늬, 타공판 = 구멍 알파,
 * 메쉬 = 격자 알파 (순금은 금빛), 나무 살 = 살 알파, 통나무 = 나뭇결, 유리 = 투명.
 * 좌표: 상자 그룹 (위치·yaw) 안, 장착면 로컬 프레임 (x = u, y = v, z = 바깥 법선).
 */
import type { ThreeEvent } from '@react-three/fiber'
import { memo, useMemo } from 'react'
import {
  CanvasTexture,
  DoubleSide,
  ExtrudeGeometry,
  Matrix4,
  Path,
  Quaternion,
  RepeatWrapping,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Texture,
} from 'three'
import { grilleOpening, grilleOutline, resolveGrilleMaterial, type Pt } from '../../scene/grille'
import type { Enclosure, Grille, GrilleMaterialId } from '../../scene/types'
import type { EditorColors } from './colors'
import { localEnclosure } from './local'
import { faceFrame } from '../../scene/geometry'

export interface GrilleViewProps {
  readonly enclosure: Enclosure
  readonly grille: Grille
  readonly colors: EditorColors
  readonly selected: boolean
  /** 단면 보기로 숨긴 면이면 흐리게·클릭 없음 */
  readonly ghost: boolean
  readonly onSelect: (e: ThreeEvent<MouseEvent>, id: string) => void
}

const noRaycast = () => null

// ---------------------------------------------------------------------------
// 절차적 텍스처 (재질별 한 번만 만든다)
// ---------------------------------------------------------------------------

interface Look {
  readonly color: string
  readonly metalness: number
  readonly roughness: number
  /** 색 텍스처 (없으면 단색) */
  readonly map?: Texture
  /** 구멍 알파 (흰 = 막, 검정 = 구멍) */
  readonly alpha?: Texture
  /** 한 무늬 칸 크기 [m] (텍스처 반복) */
  readonly pitch: number
  readonly opacity: number
}

function canvas(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = c.getContext('2d')
  if (!g) return undefined
  draw(g, size)
  const t = new CanvasTexture(c)
  t.wrapS = RepeatWrapping
  t.wrapT = RepeatWrapping
  t.anisotropy = 4
  return t
}

const textures = new Map<string, Texture | undefined>()
function tex(key: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, color = true): Texture | undefined {
  if (!textures.has(key)) {
    const t = canvas(size, draw)
    if (t && color) t.colorSpace = SRGBColorSpace
    textures.set(key, t)
  }
  return textures.get(key)
}

/** 천: 어두운 평직 (가로·세로 실이 번갈아 위) */
const clothMap = () =>
  tex('cloth', 64, (g, s) => {
    g.fillStyle = '#1b1b1d'
    g.fillRect(0, 0, s, s)
    const n = 8
    const w = s / n
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        g.fillStyle = (i + j) % 2 === 0 ? '#2e2e33' : '#232327'
        if ((i + j) % 2 === 0) g.fillRect(i * w + 1, j * w + w * 0.2, w - 2, w * 0.6)
        else g.fillRect(i * w + w * 0.2, j * w + 1, w * 0.6, w - 2)
      }
  })

/** 폼: 큐브 (밝은 윗면·두 옆면 음영) 무늬 */
const foamMap = () =>
  tex('foam', 64, (g, s) => {
    const h = s / 2
    const quad = (x: number, y: number) => {
      g.fillStyle = '#3a3a3e'
      g.fillRect(x, y, h, h)
      g.fillStyle = '#2a2a2d'
      g.beginPath()
      g.moveTo(x, y + h)
      g.lineTo(x + h, y + h)
      g.lineTo(x + h, y)
      g.closePath()
      g.fill()
      g.fillStyle = '#4a4a4f'
      g.fillRect(x + h * 0.2, y + h * 0.2, h * 0.45, h * 0.45)
    }
    quad(0, 0)
    quad(h, h)
    g.save()
    g.translate(h, 0)
    quad(0, 0)
    g.restore()
    quad(0, h)
  })

/** 둥근 구멍 알파: 한 칸에 구멍 하나 (지름 비율 = √(4σ/π) × 칸) */
const holeAlpha = (openArea: number) => {
  const r = Math.min(0.48, Math.sqrt(openArea / Math.PI))
  const key = `hole:${r.toFixed(2)}`
  return tex(
    key,
    64,
    (g, s) => {
      g.fillStyle = '#ffffff'
      g.fillRect(0, 0, s, s)
      g.fillStyle = '#000000'
      g.beginPath()
      g.arc(s / 2, s / 2, r * s, 0, 2 * Math.PI)
      g.fill()
    },
    false,
  )
}

/** 메쉬 격자 알파: 철사 폭 = (1 − √σ) × 칸 */
const meshAlpha = (openArea: number) => {
  const wire = Math.max(0.08, 1 - Math.sqrt(openArea))
  return tex(
    `mesh:${wire.toFixed(2)}`,
    64,
    (g, s) => {
      g.fillStyle = '#000000'
      g.fillRect(0, 0, s, s)
      g.fillStyle = '#ffffff'
      const w = wire * s
      g.fillRect(0, 0, s, w)
      g.fillRect(0, 0, w, s)
    },
    false,
  )
}

/** 나무 살 알파: 세로 살 (살 폭 = (1 − σ) × 칸) */
const slatAlpha = (openArea: number) => {
  const solid = Math.min(0.95, Math.max(0.05, 1 - openArea))
  return tex(
    `slat:${solid.toFixed(2)}`,
    64,
    (g, s) => {
      g.fillStyle = '#000000'
      g.fillRect(0, 0, s, s)
      g.fillStyle = '#ffffff'
      g.fillRect(0, 0, solid * s, s)
    },
    false,
  )
}

/** 나뭇결 */
const woodMap = () =>
  tex('wood', 128, (g, s) => {
    g.fillStyle = '#8a6440'
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 24; i++) {
      const y = (i / 24) * s + Math.sin(i * 1.7) * 2
      g.strokeStyle = i % 3 === 0 ? '#6e4e30' : '#9b7450'
      g.lineWidth = 1 + (i % 4 === 0 ? 1.5 : 0)
      g.beginPath()
      g.moveTo(0, y)
      for (let x = 0; x <= s; x += 8) g.lineTo(x, y + Math.sin((x / s) * Math.PI * 2 + i) * 2.5)
      g.stroke()
    }
  })

function lookOf(material: GrilleMaterialId, openArea: number, holeSize: number): Look {
  const pitchOf = (d: number) => Math.max(0.003, d * Math.sqrt(Math.PI / (4 * Math.max(0.02, openArea))))
  switch (material) {
    case 'cloth':
      return { color: '#ffffff', metalness: 0, roughness: 1, map: clothMap(), pitch: 0.004, opacity: 0.92 }
    case 'sculptedFoam':
      return { color: '#ffffff', metalness: 0, roughness: 1, map: foamMap(), pitch: 0.03, opacity: 1 }
    case 'perforatedSteel':
      return { color: '#8d9299', metalness: 0.7, roughness: 0.45, alpha: holeAlpha(openArea), pitch: pitchOf(holeSize), opacity: 1 }
    case 'metalMesh':
      return { color: '#9aa0a8', metalness: 0.8, roughness: 0.4, alpha: meshAlpha(openArea), pitch: Math.max(0.003, holeSize * 1.3), opacity: 1 }
    case 'goldMesh':
      return { color: '#d4a62a', metalness: 1, roughness: 0.25, alpha: meshAlpha(openArea), pitch: Math.max(0.003, holeSize * 1.3), opacity: 1 }
    case 'woodSlats':
      return {
        color: '#ffffff',
        metalness: 0,
        roughness: 0.8,
        map: woodMap(),
        alpha: slatAlpha(openArea),
        pitch: Math.max(0.006, holeSize / Math.max(0.02, openArea)),
        opacity: 1,
      }
    case 'solidWood':
      return { color: '#ffffff', metalness: 0, roughness: 0.75, map: woodMap(), pitch: 0.12, opacity: 1 }
    case 'glass':
      return { color: '#bfe3f0', metalness: 0.1, roughness: 0.05, pitch: 1, opacity: 0.28 }
  }
}

// ---------------------------------------------------------------------------
// 기하
// ---------------------------------------------------------------------------

const toV2 = (p: readonly Pt[]) => p.map(([u, v]) => new Vector2(u, v))

export const GrilleView = memo(function GrilleView(p: GrilleViewProps) {
  const { enclosure: e, grille: g, colors: c } = p
  const layer = useMemo(() => resolveGrilleMaterial(g.material), [g.material])
  const geo = useMemo(() => {
    const outer = grilleOutline(g)
    const opening = grilleOpening(g)
    const frameShape = new Shape(toV2(outer))
    if (opening) frameShape.holes.push(new Path(toV2(opening)))
    const depth = Math.max(g.standoff, 0.0005)
    const frame = g.frameWidth > 0 ? new ExtrudeGeometry(frameShape, { depth, bevelEnabled: false, curveSegments: 1 }) : null
    const membrane = opening ? new ShapeGeometry(new Shape(toV2(opening))) : null
    return { frame, membrane, depth }
  }, [g])
  const pose = useMemo(() => {
    const f = faceFrame(localEnclosure(e), g.face)
    const basis = new Matrix4().makeBasis(new Vector3(...f.u), new Vector3(...f.v), new Vector3(...f.normal))
    return { position: f.center as unknown as [number, number, number], quaternion: new Quaternion().setFromRotationMatrix(basis) }
  }, [e, g.face])
  const look = lookOf(layer.material, layer.openArea, layer.holeSize)
  // ShapeGeometry UV = 면 좌표 [m] → 한 칸 pitch 마다 반복
  for (const t of [look.map, look.alpha]) t?.repeat.set(1 / look.pitch, 1 / look.pitch)
  const faint = p.ghost || !g.attached
  const fade = faint ? 0.25 : 1
  const click = p.ghost ? undefined : (ev: ThreeEvent<MouseEvent>) => p.onSelect(ev, g.id)
  const hot = p.selected
  return (
    <group position={[e.position[0], e.position[1], e.position[2]]} rotation={[0, (e.yawDeg * Math.PI) / 180, 0]}>
      <group position={pose.position} quaternion={pose.quaternion}>
        {geo.frame && (
          <mesh geometry={geo.frame} raycast={p.ghost ? noRaycast : undefined} onClick={click}>
            <meshStandardMaterial
              key={faint ? 'f' : 's'}
              color={layer.material === 'goldMesh' ? '#b8901f' : '#1e1e20'}
              metalness={layer.material === 'goldMesh' ? 1 : 0.1}
              roughness={0.6}
              transparent={faint}
              opacity={fade}
              depthWrite={!faint}
              emissive={hot ? c.select : '#000000'}
              emissiveIntensity={hot ? 0.35 : 0}
            />
          </mesh>
        )}
        {geo.membrane && (
          <mesh geometry={geo.membrane} position={[0, 0, geo.depth + 0.0003]} raycast={p.ghost ? noRaycast : undefined} onClick={click}>
            <meshStandardMaterial
              key={`${layer.material}:${faint}`}
              color={look.color}
              map={look.map ?? null}
              alphaMap={look.alpha ?? null}
              alphaTest={look.alpha ? 0.5 : 0}
              metalness={look.metalness}
              roughness={look.roughness}
              transparent={look.opacity < 1 || faint}
              opacity={look.opacity * fade}
              depthWrite={look.opacity >= 1 && !faint}
              side={DoubleSide}
              emissive={hot ? c.select : '#000000'}
              emissiveIntensity={hot ? 0.18 : 0}
            />
          </mesh>
        )}
      </group>
    </group>
  )
})
