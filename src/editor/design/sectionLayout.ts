/**
 * 실척 단면도 배치 (순수). 좌표 = (z, r) [m]: z = 축 방향 깊이 (장착면 0, 뒤쪽 +), r = 축에서 잰 반지름.
 * 치수는 D1 의 DesignDrawing 을 그대로 쓰고, 그림에 필요한 나머지 (플랜지 두께·스파이더 자리 등) 만 비례로 정한다.
 * 모터 뒤끝은 drawing.totalDepth 에 맞추되, 진동판이 −Xmech 까지 들어가도 모터에 닿지 않을 만큼은 뒤로 민다.
 * 움직임 x (앞 = +) 는 움직이는 부품을 z 로 −x 만큼 옮긴다 (motionState).
 */
import type { DesignDerived } from '../../design'
import type { DriverDesign } from '../../scene/types'

export interface Box {
  readonly z0: number
  readonly z1: number
  readonly r0: number
  readonly r1: number
}

export interface SectionLayout {
  readonly shape: 'cone' | 'dome'
  readonly frameRadius: number
  /** 유효 진동 반지름 (Sd 원) */
  readonly effectiveRadius: number
  readonly flange: Box
  /** 프레임 다리 (플랜지 안쪽 → 모터 윗판 바깥): 시작·끝 점 */
  readonly basket: { readonly from: readonly [number, number]; readonly to: readonly [number, number] }
  /** 서라운드: 안쪽 끝 (진동판과 붙음) 과 바깥 끝 (프레임) 의 반지름, 붙는 깊이, 굴림 높이 (앞 +) */
  readonly surround: { readonly rIn: number; readonly rOut: number; readonly z: number; readonly roll: number; readonly thickness: number; readonly profile: DriverDesign['suspension']['surroundProfile'] }
  /** 진동판 테두리 (서라운드 안쪽 끝) */
  readonly rim: { readonly z: number; readonly r: number }
  /** 콘 목 / 돔에서 보빈이 붙는 곳 */
  readonly neck: { readonly z: number; readonly r: number }
  /** 돔 높이 또는 콘 깊이 */
  readonly diaphragmDepth: number
  readonly diaphragmThickness: number
  /** 더스트 캡 (콘만): 붙는 반지름·깊이, 높이 */
  readonly dustCap: { readonly r: number; readonly z: number; readonly height: number } | null
  /** 스파이더 (콘만): 깊이, 안쪽 r (보빈), 바깥 r (프레임 다리) */
  readonly spider: { readonly z: number; readonly rIn: number; readonly rOut: number } | null
  /** 보빈 통 (z0 = 목, z1 = 코일 뒤 조금 더) */
  readonly former: Box
  /** 코일 감은 부분 (쉼 위치) */
  readonly coil: Box
  /** 자기 틈 (극 ↔ 윗판) */
  readonly gap: Box
  readonly topPlate: Box
  readonly pole: Box
  readonly magnet: Box
  readonly backPlate: Box
  /** 네오디뮴 안쪽 자석: 바깥 컵 벽 */
  readonly cupWall: Box | null
  readonly magnetInside: boolean
  readonly shortingRing: Box | null
  /** 극 가운데 공기 구멍 */
  readonly vent: Box | null
  /** 뒤 밀폐 공간 (바깥 상자, 벽 두께 포함) */
  readonly rearChamber: { readonly outer: Box; readonly wall: number } | null
  /** 그림 범위 (움직임 ±Xmech 포함) */
  readonly zMin: number
  readonly zMax: number
  readonly motorOuter: number
  /** 장착면에서 모터 (또는 뒤 공간) 뒤끝까지 */
  readonly depth: number
  readonly xmax: number
  readonly xmech: number
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

export function sectionLayout(design: DriverDesign, derived: DesignDerived): SectionLayout {
  const d = derived.drawing
  const shape = design.diaphragm.shape
  const xmech = Math.max(derived.Xmech, 0)
  const xmax = Math.max(derived.Xmax, 0)
  const frameR = Math.max(d.frameRadius, d.diaphragmRadius + d.surroundWidth)
  const tf = clamp(frameR * 0.05, 0.6e-3, 4e-3)
  const rIn = d.diaphragmRadius
  const rOut = d.diaphragmRadius + d.surroundWidth
  const zs = 0.4 * tf
  const depthD = Math.max(d.diaphragmDepth, 0)
  const coilR = d.coilRadius
  const coilH = d.coilHeight
  const gapH = d.gapHeight
  const gapW = Math.max(d.gapWidth, 0.2e-3)
  const poleR = Math.max(d.poleRadius, 0.5e-3)

  // 목 (보빈이 붙는 깊이)
  let neckZ: number
  if (shape === 'cone') neckZ = zs + depthD
  else if (coilR >= rIn) neckZ = zs
  else neckZ = zs - depthD * Math.sqrt(Math.max(0, 1 - (coilR / rIn) ** 2))

  // 윗판 앞면: totalDepth 에 맞춘 값과 최소 여유 중 큰 쪽
  const tp = Math.max(d.topPlateThickness, 0.3e-3)
  const bp = Math.max(d.backPlateThickness, 0.3e-3)
  const mh = Math.max(d.magnet.height, 0.3e-3)
  const anchored = d.totalDepth - bp - mh - tp
  const minClear = Math.max(xmech * 1.15 + 0.8e-3, coilH / 2 - gapH / 2 + xmech * 0.5 + 0.8e-3, 1e-3)
  const zTp = Math.max(anchored, neckZ + minClear)
  const gap: Box = { z0: zTp, z1: zTp + gapH, r0: poleR, r1: poleR + gapW }
  const zgc = zTp + gapH / 2
  const coilT = Math.max(gapW * 0.55, 0.15e-3)
  const coil: Box = { z0: zgc - coilH / 2, z1: zgc + coilH / 2, r0: coilR - coilT / 2, r1: coilR + coilT / 2 }
  const formerT = Math.max(coilT * 0.25, 0.08e-3)
  const former: Box = { z0: neckZ, z1: coil.z1 + Math.min(1e-3, coilH * 0.15), r0: coilR - coilT / 2 - formerT, r1: coilR - coilT / 2 }

  const inside = d.magnet.inside
  let topPlate: Box
  let pole: Box
  let magnet: Box
  let backPlate: Box
  let cupWall: Box | null = null
  let motorOuter: number
  if (!inside) {
    motorOuter = Math.max(d.magnet.outerRadius, gap.r1 + 2e-3)
    topPlate = { z0: zTp, z1: zTp + tp, r0: gap.r1, r1: motorOuter }
    const magInner = clamp(d.magnet.innerRadius, poleR + 0.3e-3, motorOuter - 0.5e-3)
    magnet = { z0: zTp + tp, z1: zTp + tp + mh, r0: magInner, r1: motorOuter }
    backPlate = { z0: magnet.z1, z1: magnet.z1 + bp, r0: 0, r1: motorOuter }
    pole = { z0: zTp, z1: magnet.z1, r0: 0, r1: poleR }
  } else {
    const magR = clamp(d.magnet.outerRadius, 0.5e-3, poleR)
    const wall = Math.max(0.8e-3, (gap.r1 + 2e-3) * 0.1)
    motorOuter = Math.max(gap.r1 + 1.5e-3 + wall, magR + 1.2e-3 + wall)
    pole = { z0: zTp, z1: zTp + tp, r0: 0, r1: poleR }
    topPlate = { z0: zTp, z1: zTp + tp, r0: gap.r1, r1: motorOuter }
    magnet = { z0: zTp + tp, z1: zTp + tp + mh, r0: 0, r1: magR }
    backPlate = { z0: magnet.z1, z1: magnet.z1 + bp, r0: 0, r1: motorOuter }
    cupWall = { z0: topPlate.z1, z1: magnet.z1, r0: motorOuter - wall, r1: motorOuter }
  }

  const shortingRing = design.motor.shortingRing
    ? { z0: zTp - Math.min(gapH * 0.3, 1e-3), z1: inside ? pole.z1 : zTp + tp + mh * 0.5, r0: poleR - Math.max(0.4e-3, poleR * 0.07), r1: poleR }
    : null
  const ventR = poleR > 5e-3 || design.rearChamber ? Math.min(poleR * 0.3, 6e-3) : 0
  const vent = ventR > 0 ? { z0: pole.z0, z1: backPlate.z1, r0: 0, r1: ventR } : null

  let rearChamber: SectionLayout['rearChamber'] = null
  let zBack = backPlate.z1
  if (design.rearChamber) {
    const V = design.rearChamber
    const target = Math.max(0.5 * (backPlate.z1 - zTp), 3e-3)
    const rc = clamp(Math.sqrt(V / (Math.PI * target)), Math.max(ventR, 1e-3) * 1.2, motorOuter)
    const depth = V / (Math.PI * rc * rc)
    const wall = Math.max(0.5e-3, rc * 0.06)
    rearChamber = { outer: { z0: backPlate.z1, z1: backPlate.z1 + depth + wall, r0: 0, r1: rc + wall }, wall }
    zBack = rearChamber.outer.z1
  }

  // 프레임 다리: 플랜지 안쪽 → 윗판 바깥 모서리
  const basket = { from: [tf, rOut + Math.max(0.5e-3, d.surroundWidth * 0.15)] as const, to: [zTp, motorOuter] as const }
  const basketR = (z: number) => {
    const t = clamp((z - basket.from[0]) / Math.max(1e-9, basket.to[0] - basket.from[0]), 0, 1)
    return basket.from[1] + (basket.to[1] - basket.from[1]) * t
  }

  let dustCap: SectionLayout['dustCap'] = null
  let spider: SectionLayout['spider'] = null
  if (shape === 'cone') {
    const r = Math.min(coilR * 1.18, rIn * 0.6)
    const t = rIn > coilR ? (r - coilR) / (rIn - coilR) : 0
    dustCap = { r, z: neckZ - t * depthD, height: r * 0.42 }
    const z = neckZ + (zTp - neckZ) * 0.5
    spider = { z, rIn: coilR, rOut: Math.max(coilR + 2e-3, basketR(z)) }
  }

  const front = Math.min(
    zs - Math.max(0, d.surroundRollHeight) - design.suspension.surroundThickness,
    shape === 'dome' ? zs - depthD : dustCap ? dustCap.z - dustCap.height : zs,
    0,
  )
  return {
    shape,
    frameRadius: frameR,
    effectiveRadius: design.diaphragm.effectiveDiameter / 2,
    flange: { z0: 0, z1: tf, r0: rOut, r1: frameR },
    basket,
    surround: { rIn, rOut, z: zs, roll: d.surroundRollHeight, thickness: design.suspension.surroundThickness, profile: design.suspension.surroundProfile },
    rim: { z: zs, r: rIn },
    neck: { z: neckZ, r: coilR },
    diaphragmDepth: depthD,
    diaphragmThickness: design.diaphragm.thickness,
    dustCap,
    spider,
    former,
    coil,
    gap,
    topPlate,
    pole,
    magnet,
    backPlate,
    cupWall,
    magnetInside: inside,
    shortingRing,
    vent,
    rearChamber,
    zMin: front - xmech,
    zMax: Math.max(zBack, d.totalDepth),
    motorOuter,
    depth: zBack,
    xmax,
    xmech,
  }
}

export interface MotionState {
  /** 움직이는 부품의 z 이동 = −x */
  readonly dz: number
  /** 틈 안에 든 코일 길이 / min(코일 높이, 틈 높이) (0~1) */
  readonly coilInGap: number
  /** |x| / Xmech (1 이상 = 서스펜션 끝) */
  readonly stretch: number
  /** |x| / Xmax */
  readonly linear: number
}

/** 변위 x [m] (앞 = +) 에서의 상태 */
export function motionState(l: SectionLayout, x: number): MotionState {
  const dz = -x
  const c0 = l.coil.z0 + dz
  const c1 = l.coil.z1 + dz
  const overlap = Math.max(0, Math.min(c1, l.gap.z1) - Math.max(c0, l.gap.z0))
  const ref = Math.min(l.coil.z1 - l.coil.z0, l.gap.z1 - l.gap.z0)
  return {
    dz,
    coilInGap: ref > 0 ? Math.min(1, overlap / ref) : 0,
    stretch: l.xmech > 0 ? Math.abs(x) / l.xmech : 0,
    linear: l.xmax > 0 ? Math.abs(x) / l.xmax : 0,
  }
}

/** 축척 막대 길이 [m]: 1·2·5 × 10ⁿ 중 목표 이하에서 가장 큰 값 */
export function niceScaleLength(target: number): number {
  if (!(target > 0)) return 1e-3
  const e = Math.floor(Math.log10(target))
  const b = 10 ** e
  for (const k of [5, 2, 1]) if (k * b <= target) return k * b
  return b
}
