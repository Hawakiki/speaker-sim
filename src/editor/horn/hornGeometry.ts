/**
 * 혼 3D 기하 (새 의존성 없이 three 만). 혼 로컬 좌표: 축 = +z, z = 0 이 목, z = length 가 입. x = 장착면 u, y = v.
 *   둥근 혼 (입 가로 = 세로): LatheGeometry (회전체)
 *   사각 입 혼: 목 원 → 입 사각으로 섞는 로프트 (BufferGeometry 직접)
 * 단면 표본은 section.hornStations — 구간 경계의 계단은 같은 z 의 두 고리라 평평한 고리 면이 된다.
 */
import { BufferAttribute, BufferGeometry, LatheGeometry, Path, Shape, ShapeGeometry, Vector2 } from 'three'
import type { HornSpec } from '../../scene/types'
import { hornStations, isRoundMouth, squareBlend } from './section'

/** 둘레 꼭짓점 수 */
export const HORN_RING_SEGMENTS = 64

/** 단위 원 → 단위 사각 (각 θ 방향): 사각 점 = 방향 / max(|cos|, |sin|) */
function ringPoint(theta: number, blend: number): [number, number] {
  const c = Math.cos(theta)
  const s = Math.sin(theta)
  const k = 1 / Math.max(Math.abs(c), Math.abs(s))
  return [c * (1 - blend + blend * k), s * (1 - blend + blend * k)]
}

/** 혼 벽 표면 (양면 재질로 그린다). n = 축 방향 표본 칸 수 */
export function hornWallGeometry(spec: HornSpec, n = 40): BufferGeometry {
  const st = hornStations(spec, n)
  if (isRoundMouth(spec) && st.every((p) => p.w === p.h)) {
    // Lathe 는 Y 축 회전 → x 축으로 +90° 돌려 Y → Z
    const g = new LatheGeometry(
      st.map((p) => new Vector2(p.w / 2, p.x)),
      HORN_RING_SEGMENTS,
    )
    g.rotateX(Math.PI / 2)
    return g
  }
  const M = HORN_RING_SEGMENTS
  const L = spec.length
  const pos = new Float32Array(st.length * (M + 1) * 3)
  let k = 0
  for (const p of st) {
    const b = squareBlend(L > 0 ? p.x / L : 1)
    for (let j = 0; j <= M; j++) {
      // θ = −π/4 에서 시작 → 사각 모서리에 꼭짓점이 놓인다
      const [u, v] = ringPoint((j / M) * Math.PI * 2 - Math.PI / 4, b)
      pos[k++] = (u * p.w) / 2
      pos[k++] = (v * p.h) / 2
      pos[k++] = p.x
    }
  }
  const idx: number[] = []
  for (let i = 0; i < st.length - 1; i++)
    for (let j = 0; j < M; j++) {
      const a = i * (M + 1) + j
      const b = a + M + 1
      idx.push(a, b, a + 1, a + 1, b, b + 1)
    }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** 입 단면 외곽 (z = 입) 의 꼭짓점 [u, v] 목록 — 플랜지 구멍·선택 윤곽용 */
export function mouthOutline(spec: HornSpec): [number, number][] {
  const b = isRoundMouth(spec) ? 0 : squareBlend(1)
  return Array.from({ length: HORN_RING_SEGMENTS }, (_, j) => {
    const [u, v] = ringPoint((j / HORN_RING_SEGMENTS) * Math.PI * 2 - Math.PI / 4, b)
    return [(u * spec.mouthWidth) / 2, (v * spec.mouthHeight) / 2] as [number, number]
  })
}

/** 입 테두리 플랜지: 입 외곽 바깥으로 폭 rim [m] 의 평평한 판 (z = 0 평면, 법선 +z) */
export function mouthFlangeGeometry(spec: HornSpec, rim: number): ShapeGeometry {
  const hw = spec.mouthWidth / 2 + rim
  const hh = spec.mouthHeight / 2 + rim
  const outer = new Shape()
  if (isRoundMouth(spec)) outer.absarc(0, 0, hw, 0, Math.PI * 2, false)
  else {
    outer.moveTo(-hw, -hh)
    outer.lineTo(hw, -hh)
    outer.lineTo(hw, hh)
    outer.lineTo(-hw, hh)
    outer.closePath()
  }
  const hole = new Path()
  const pts = mouthOutline(spec)
  // 구멍은 바깥과 반대 방향 (시계 방향)
  for (let j = pts.length - 1; j >= 0; j--) {
    const [u, v] = pts[j]
    if (j === pts.length - 1) hole.moveTo(u, v)
    else hole.lineTo(u, v)
  }
  hole.closePath()
  outer.holes.push(hole)
  return new ShapeGeometry(outer, HORN_RING_SEGMENTS / 2)
}
