/**
 * 3D 움직임: 진동판 (콘·돔·PR) 을 축 방향으로 x × 배율만큼 옮기고, 프레임 사이 최소~최대 범위를 반투명 띠 (장노출 잔상) 로,
 * 포트는 관 속 공기 덩어리가 들락날락 (관 밖으로 나가는 부분은 잘라서). Xmax 를 넘으면 띠 색 + "Xmax 140 %" 라벨 (색만으로 표시하지 않음).
 * 값은 motion/store 의 motionFrame() — 프레임마다 React 렌더 없이 useFrame 에서 객체 위치·크기만 바꾼다.
 * 부품 로컬 축 (meshes.tsx): +z = A면 법선. 드라이버 진동판은 reversed 그룹 안 (+z = 진동판 앞).
 * 코일 사망 (motion/burnt): 진동판에 그을음 + 연기 (BurntMark) — 움직임 표시를 꺼도 보인다.
 */
import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { DoubleSide, type Group, type Mesh, type MeshBasicMaterial } from 'three'
import { getBurntUnits, reducedMotion, subscribeBurnt } from '../motion/burnt'
import { addMotionWork, getMotionSettings, getMotionSource, motionFrame, subscribeMotion, type MotionView } from '../motion/store'
import type { EditorColors } from './colors'

const noRaycast = () => null
/** 띠를 그리는 최소 범위 [m, 화면] (이보다 짧으면 숨김) */
const BAND_MIN = 2e-4
/** 관 밖으로 나간 공기 덩어리를 관 끝에 남기는 판 두께 [m] */
const SLICE = 0.002
/** 경고 라벨 기준 (Xmax 대비) */
const OVER = 1

/** 이 요소가 지금 움직임 소스에 있는지 (설정·소스가 바뀔 때만 다시 렌더) */
function useActive(id: string): boolean {
  const s = useSyncExternalStore(subscribeMotion, getMotionSettings)
  const src = useSyncExternalStore(subscribeMotion, getMotionSource)
  return s.enabled && (src.source?.elements.some((e) => e.id === id) ?? false)
}

/** 요소 값 (배율·로컬 부호 적용, m) — 없으면 null */
function valuesOf(v: MotionView | null, id: string) {
  if (!v) return null
  const i = v.index.get(id)
  if (i === undefined) return null
  const e = v.elements[i]
  const k = v.scale * e.localSign
  const a = v.min[i] * k
  const b = v.max[i] * k
  return { lo: Math.min(a, b), hi: Math.max(a, b), x: v.last[i] * k, ratio: e.xmax > 0 ? v.hold[i] / e.xmax : 0 }
}

/**
 * 진동판: children (진동판 메시) 을 축 방향으로 움직이고 띠·라벨을 붙인다.
 * Xmax 라벨: 넘을 때만 보이고 (상태는 바뀔 때만 렌더), 글자 "Xmax 140 %" 는 ref 로 갱신.
 * @param radius 띠 반지름 [m]  @param z0 진동판 면 (띠 기준) z [m]  @param dome 돔이면 높이 / 반지름 (탄 표시 모양)
 */
export function MotionDiaphragm(p: {
  id: string
  radius: number
  z0: number
  colors: EditorColors
  children: ReactNode
  dome?: number
  /** 늘린 그룹 안이면 연기 높이 단위 [m] (리본) */
  smokeDepth?: number
}) {
  const active = useActive(p.id)
  const group = useRef<Group>(null)
  const band = useRef<Mesh>(null)
  const mat = useRef<MeshBasicMaterial>(null)
  const [over, setOver] = useState(false)
  const overRef = useRef(false)
  const text = useRef<HTMLSpanElement>(null)
  const pctRef = useRef(-1)
  const showRatio = (ratio: number) => {
    const o = ratio > OVER
    if (o !== overRef.current) {
      overRef.current = o
      setOver(o)
      mat.current?.color.set(o ? p.colors.motionWarn : p.colors.motion)
    }
    const pct = Math.round(ratio * 100)
    if (o && text.current && pct !== pctRef.current) {
      pctRef.current = pct
      text.current.textContent = `Xmax ${pct} %`
    }
  }
  useFrame((state) => {
    const g = group.current
    if (!g) return
    if (!active) {
      if (g.position.z !== 0) g.position.z = 0
      return
    }
    const t0 = performance.now()
    const v = valuesOf(motionFrame(state.clock.elapsedTime), p.id)
    g.position.z = v?.x ?? 0
    const b = band.current
    if (b) {
      const span = v ? v.hi - v.lo : 0
      b.visible = span > BAND_MIN
      if (v && b.visible) {
        b.position.z = p.z0 + (v.lo + v.hi) / 2
        b.scale.y = span
      }
    }
    if (v) showRatio(v.ratio)
    addMotionWork(performance.now() - t0)
  })
  return (
    <>
      <group ref={group}>
        {p.children}
        <BurntMark id={p.id} radius={p.radius} z0={p.z0} dome={p.dome} depth={p.smokeDepth} />
      </group>
      {active && (
        <mesh ref={band} rotation={[Math.PI / 2, 0, 0]} scale={[p.radius, 1, p.radius]} visible={false} raycast={noRaycast}>
          <cylinderGeometry args={[1, 1, 1, 40, 1, true]} />
          <meshBasicMaterial ref={mat} color={over ? p.colors.motionWarn : p.colors.motion} transparent opacity={0.28} depthWrite={false} side={DoubleSide} />
        </mesh>
      )}
      {active && over && (
        <Html position={[0, p.radius * 0.6, p.z0 + 0.01]} center pointerEvents="none" zIndexRange={[20, 0]}>
          <span ref={text} className="ed-motion-xmax">
            Xmax 넘음
          </span>
        </Html>
      )}
    </>
  )
}

/** 탄 진동판 색 (그을음) · 연기 색, 연기 알갱이 수 · 한 알갱이가 올라가는 시간 [s] · 높이 (진동판 반지름 배) */
const CHAR_COLOR = '#2b1a10'
const SMOKE_COLOR = '#9a9a9a'
const SMOKE_PUFFS = 5
const SMOKE_LIFE_S = 2.4
const SMOKE_RISE = 2.2

/**
 * 코일 사망 표시 (motion/burnt): 진동판 앞에 그을린 원판 + 가벼운 연기 몇 알갱이 (진동판 앞 방향으로 피어오름).
 * 움직임 줄이기면 연기는 제자리 (흐린 알갱이 고정). 알갱이 SMOKE_PUFFS 개라 프레임 비용은 작다.
 */
function BurntMark(p: { id: string; radius: number; z0: number; dome?: number; depth?: number }) {
  // 연기가 오르는 축 (z) 의 길이 단위 [m]: 보통 반지름, 늘린 그룹 안 (리본) 이면 실제 크기
  const zr = p.depth ?? p.radius
  const burnt = useSyncExternalStore(subscribeBurnt, getBurntUnits).has(p.id)
  const puffs = useRef<(Mesh | null)[]>([])
  const still = useRef(reducedMotion())
  useFrame((state) => {
    if (!burnt) return
    const t0 = performance.now()
    const t = still.current ? 0.6 : state.clock.elapsedTime
    puffs.current.forEach((m, i) => {
      if (!m) return
      const u = ((t / SMOKE_LIFE_S + i / SMOKE_PUFFS) % 1 + 1) % 1
      const a = (i * 2.4) % (2 * Math.PI)
      const front = p.z0 + 0.002 + (p.dome ?? 0) * p.radius
      m.position.set(Math.cos(a) * p.radius * 0.35 * (1 + u), Math.sin(a) * p.radius * 0.35 * (1 + u), front + u * SMOKE_RISE * zr)
      const k = 0.25 + 0.5 * u
      m.scale.set(p.radius * k, p.radius * k, zr * k)
      const mat = m.material as MeshBasicMaterial
      mat.opacity = 0.35 * Math.sin(Math.PI * u)
    })
    addMotionWork(performance.now() - t0)
  })
  if (!burnt) return null
  return (
    <>
      {p.dome ? (
        // 돔: 같은 모양 반구를 조금 크게 덮음
        <mesh position={[0, 0, p.z0]} rotation={[Math.PI / 2, 0, 0]} scale={[1.02, p.dome * 1.04, 1.02]} raycast={noRaycast}>
          <sphereGeometry args={[p.radius, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshBasicMaterial color={CHAR_COLOR} transparent opacity={0.85} depthWrite={false} />
        </mesh>
      ) : (
        <mesh position={[0, 0, p.z0 + 0.0008]} raycast={noRaycast}>
          <circleGeometry args={[p.radius * 0.98, 40]} />
          <meshBasicMaterial color={CHAR_COLOR} transparent opacity={0.85} depthWrite={false} />
        </mesh>
      )}
      {Array.from({ length: SMOKE_PUFFS }, (_, i) => (
        <mesh key={i} ref={(m) => void (puffs.current[i] = m)} raycast={noRaycast} renderOrder={12}>
          <sphereGeometry args={[1, 10, 8]} />
          <meshBasicMaterial color={SMOKE_COLOR} transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
    </>
  )
}

/**
 * 포트 공기 덩어리: 관 (로컬 z = 0 … −L) 속 짧은 기둥이 변위만큼 들락날락. 관 밖으로 나간 부분은 잘라서 그린다.
 * @param shape 둥근 관이면 반지름, 사각이면 폭·높이 [m]
 */
export function PortSlug(p: {
  id: string
  length: number
  shape: { kind: 'round'; r: number } | { kind: 'rect'; w: number; h: number }
  colors: EditorColors
}) {
  const active = useActive(p.id)
  const slug = useRef<Mesh>(null)
  const band = useRef<Mesh>(null)
  const L = p.length
  const h = Math.min(L * 0.3, 0.04)
  const c0 = -L / 2
  /**
   * [a, b] 를 관 [−L, 0] 안으로 자르고 메시에 넣음. keep 이면 관 밖으로 다 나가도 그 끝에 얇은 판 (SLICE) 으로 남김
   * (공기 덩어리가 관 끝을 넘어 들락날락한다는 표시)
   */
  const place = (m: Mesh | null, a: number, b: number, minSpan: number, keep: boolean) => {
    if (!m) return
    let lo = Math.max(-L, Math.min(a, b))
    let hi = Math.min(0, Math.max(a, b))
    if (keep && hi - lo < SLICE) {
      const end = Math.max(a, b) > 0 ? 0 : -L
      lo = end === 0 ? -SLICE : -L
      hi = lo + SLICE
    }
    m.visible = hi - lo > minSpan
    if (!m.visible) return
    m.position.z = (lo + hi) / 2
    m.scale.y = hi - lo
  }
  useFrame((state) => {
    if (!active) return
    const t0 = performance.now()
    const v = valuesOf(motionFrame(state.clock.elapsedTime), p.id)
    const x = v?.x ?? 0
    place(slug.current, c0 + x - h / 2, c0 + x + h / 2, 0, true)
    if (v) place(band.current, c0 + v.lo - h / 2, c0 + v.hi + h / 2, h + BAND_MIN, false)
    else if (band.current) band.current.visible = false
    addMotionWork(performance.now() - t0)
  })
  if (!active) return null
  // 단위 높이 기둥 (y 축) 을 x 축으로 90° 돌려 z 축 기둥으로 — scale.y 가 길이
  const geom = (inset: number) =>
    p.shape.kind === 'round' ? (
      <cylinderGeometry args={[p.shape.r * inset, p.shape.r * inset, 1, 32]} />
    ) : (
      <boxGeometry args={[p.shape.w * inset, 1, p.shape.h * inset]} />
    )
  // 관은 상자 안이라 판에 가린다 → 깊이 검사 없이 (벽 너머로 비쳐 보이게) 맨 나중에 그림
  return (
    <>
      <mesh ref={band} rotation={[Math.PI / 2, 0, 0]} visible={false} raycast={noRaycast} renderOrder={10}>
        {geom(0.97)}
        <meshBasicMaterial
          color={p.colors.motion}
          transparent
          opacity={0.2}
          depthWrite={false}
          depthTest={false}
          side={DoubleSide}
        />
      </mesh>
      <mesh ref={slug} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, c0]} scale={[1, h, 1]} raycast={noRaycast} renderOrder={11}>
        {geom(0.94)}
        <meshBasicMaterial color={p.colors.motionAir} transparent opacity={0.6} depthWrite={false} depthTest={false} />
      </mesh>
    </>
  )
}
