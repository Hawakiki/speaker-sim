/**
 * 혼 3D: 벽 (회전체·로프트) + 입 테두리 플랜지 (+ 구면파 혼 입술), 접힌 혼 통로는 상자 안 몸통을 단순 상자 + "접힘" 라벨.
 * 부품 로컬 축 (meshes.tsx): +z = A면 법선, 원점 = 장착 표면. throatZ = 목이 놓이는 z (입은 throatZ + length).
 * 기하는 spec 이 바뀔 때만 다시 만든다 (문자열 키) — 끌기 중 위치만 바뀌면 그대로.
 */
import { useEffect, useMemo } from 'react'
import { BoxGeometry, CanvasTexture, DoubleSide, SRGBColorSpace } from 'three'
import type { HornSpec } from '../../scene/types'
import type { EditorColors } from '../viewport/colors'
import { hornWallGeometry, mouthFlangeGeometry } from './hornGeometry'
import { hornVolume, isRoundMouth } from './section'

/** 플랜지 폭 [m]: 입 크기의 6 %, 4~25 mm */
const flangeRim = (s: HornSpec) => Math.min(0.025, Math.max(0.004, 0.06 * Math.min(s.mouthWidth, s.mouthHeight)))

function Mat(p: { color: string; glow: string | null; metal?: number; rough?: number }) {
  return (
    <meshStandardMaterial
      color={p.color}
      metalness={p.metal ?? 0.2}
      roughness={p.rough ?? 0.55}
      side={DoubleSide}
      emissive={p.glow ?? '#000000'}
      emissiveIntensity={p.glow ? 0.3 : 0}
    />
  )
}

/** 혼 벽 + 입 플랜지. throatZ 에 목, 입은 throatZ + length */
export function HornShell(p: { spec: HornSpec; throatZ: number; color: string; colors: EditorColors; glow: string | null }) {
  const key = JSON.stringify(p.spec)
  const { wall, flange } = useMemo(() => {
    const s = JSON.parse(key) as HornSpec
    return { wall: hornWallGeometry(s), flange: mouthFlangeGeometry(s, flangeRim(s)) }
  }, [key])
  useEffect(
    () => () => {
      wall.dispose()
      flange.dispose()
    },
    [wall, flange],
  )
  const s = p.spec
  const mouthZ = p.throatZ + s.length
  const rim = flangeRim(s)
  return (
    <group>
      <mesh geometry={wall} position={[0, 0, p.throatZ]}>
        <Mat color={p.color} glow={p.glow} />
      </mesh>
      {/* 플랜지는 입보다 0.5 mm 앞 → 장착면 (z = 0) 과 같은 면이 아님 (z-파이팅 없음) */}
      <mesh geometry={flange} position={[0, 0, mouthZ + 5e-4]}>
        <Mat color={p.color} glow={p.glow} metal={0.3} rough={0.45} />
      </mesh>
      {s.profile === 'spherical' && isRoundMouth(s) && (
        // 구면파 혼: 입이 바깥으로 말린 입술
        <mesh position={[0, 0, mouthZ - rim * 0.6]}>
          <torusGeometry args={[s.mouthWidth / 2 + rim * 0.4, rim * 0.8, 12, 64]} />
          <Mat color={p.color} glow={p.glow} metal={0.3} rough={0.45} />
        </mesh>
      )}
    </group>
  )
}

/**
 * 접힌 혼 통로: 입 (z = 0) 뒤로 상자 모양 몸통. 깊이 = 혼 공기 부피 ÷ 입 넓이, 상자 안쪽 여유 maxDepth 를 넘지 않게.
 * 몸통은 입보다 벽 두께만큼 크게, 입 자리에는 어두운 판.
 */
export function FoldedHornBody(p: { spec: HornSpec; maxDepth: number; colors: EditorColors; glow: string | null }) {
  const s = p.spec
  const t = 0.012
  const area = s.mouthWidth * s.mouthHeight
  const depth = Math.max(0.03, Math.min(p.maxDepth, hornVolume(s) / Math.max(area, 1e-6)))
  const key = `${s.mouthWidth}:${s.mouthHeight}:${depth}`
  const box = useMemo(() => {
    const [w, h, d] = key.split(':').map(Number)
    return new BoxGeometry(w + 2 * t, h + 2 * t, d)
  }, [key])
  useEffect(() => () => box.dispose(), [box])
  const c = p.colors
  return (
    <group>
      <mesh geometry={box} position={[0, 0, -depth / 2 - 1e-3]}>
        <meshStandardMaterial
          color={c.port}
          roughness={0.75}
          transparent
          opacity={0.85}
          side={DoubleSide}
          emissive={p.glow ?? '#000000'}
          emissiveIntensity={p.glow ? 0.3 : 0}
        />
      </mesh>
      <mesh position={[0, 0, -2e-3]}>
        <planeGeometry args={[s.mouthWidth, s.mouthHeight]} />
        <meshBasicMaterial color={c.hole} />
      </mesh>
      <LabelSprite text={`접힘 · 펼친 길이 ${Math.round(s.length * 1000)} mm`} position={[0, s.mouthHeight / 2 + t + 0.03, -depth / 2]} />
    </group>
  )
}

/** 글자 높이 [m] (화면 라벨) */
const LABEL_HEIGHT = 0.03

/**
 * 3D 글자 라벨: 캔버스에 그린 글자를 스프라이트로 (항상 카메라를 봄, 다른 물체에 가리지 않음).
 * 어두운 바탕 + 밝은 글자 (대비 15:1) — 테마와 상관없이 읽힌다. 같은 뜻은 객체 목록 글자 ("· 접힘") 로도 알린다.
 */
function LabelSprite(p: { text: string; position: readonly [number, number, number] }) {
  const tex = useMemo(() => {
    const px = 32
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const font = `600 ${px}px system-ui, sans-serif`
    ctx.font = font
    const w = Math.ceil(ctx.measureText(p.text).width) + px
    canvas.width = w
    canvas.height = Math.round(px * 1.6)
    ctx.font = font
    ctx.fillStyle = 'rgba(20, 20, 19, 0.88)'
    ctx.beginPath()
    ctx.roundRect(0, 0, canvas.width, canvas.height, px * 0.25)
    ctx.fill()
    ctx.fillStyle = '#f2f0ea'
    ctx.textBaseline = 'middle'
    ctx.fillText(p.text, px / 2, canvas.height / 2)
    const t = new CanvasTexture(canvas)
    t.colorSpace = SRGBColorSpace
    return { t, aspect: canvas.width / canvas.height }
  }, [p.text])
  useEffect(() => () => tex?.t.dispose(), [tex])
  if (!tex) return null
  const h = LABEL_HEIGHT * 1.6
  return (
    <sprite position={p.position as [number, number, number]} scale={[h * tex.aspect, h, 1]} renderOrder={20} raycast={() => null}>
      <spriteMaterial map={tex.t} depthTest={false} depthWrite={false} transparent toneMapped={false} />
    </sprite>
  )
}
