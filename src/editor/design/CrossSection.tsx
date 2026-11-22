/**
 * 실척 단면도 (SVG). 위 = 앞 (소리 나가는 쪽), 가운데 점선 = 진동 축, 좌우 대칭.
 *   - 부품마다 색 + 번호 풍선 (범례는 아래 목록 — 글자 대안), 금속 단면은 빗금
 *   - 치수: 유효 지름·프레임 지름·장착 깊이, 축척 막대, 실제 mm 격자
 *   - 상세 A: 자기 틈 확대 (코일·틈·윗판·극, 틈·코일 높이, ±Xmax·±Xmech 자)
 *   - x (앞 = +) 만큼 진동판·코일·보빈·더스트 캡이 움직이고, 서라운드·스파이더가 늘어난다
 * 좌표 계산은 sectionLayout.ts (순수), 여기는 화면 배치만.
 */
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DesignDerived } from '../../design'
import type { DriverDesign } from '../../scene/types'
import { DIAPHRAGM_MATERIALS } from '../../sim/materials'
import { MATERIAL_SHORT } from '../diaphragm'
import { inchText } from '../panels/units'
import { FORMER_LABEL, MAGNET_LABEL, SURROUND_LABEL, SURROUND_PROFILE_LABEL, WIRE_LABEL } from './options'
import { motionState, niceScaleLength, type Box, type SectionLayout } from './sectionLayout'

type Pt = readonly [number, number]
/** (z, r) [m] → 화면 [px] */
type Map2 = (z: number, r: number) => Pt

const mm = (m: number, d = 1) => `${Number((m * 1e3).toFixed(d))}`

const P = (q: Pt) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`

function boxPts(map: Map2, b: Box, dz: number, flip: number): string {
  return [map(b.z0 + dz, flip * b.r0), map(b.z1 + dz, flip * b.r0), map(b.z1 + dz, flip * b.r1), map(b.z0 + dz, flip * b.r1)].map(P).join(' ')
}

/** 서라운드 단면 경로 (안쪽 끝이 dz 만큼 움직임) */
function surroundPath(map: Map2, l: SectionLayout, dz: number, flip: number): string {
  const { rIn, rOut, z, roll, profile } = l.surround
  const k = 4 / 3
  const seg = (z0: number, r0: number, z1: number, r1: number, h: number) =>
    `C${P(map(z0 - k * h, flip * r0))} ${P(map(z1 - k * h, flip * r1))} ${P(map(z1, flip * r1))}`
  const start = `M${P(map(z + dz, flip * rIn))}`
  if (profile === 'flat' || roll === 0) return `${start} L${P(map(z, flip * rOut))}`
  if (profile === 'multiRoll') {
    const n = 3
    let d = start
    for (let i = 0; i < n; i++) {
      const t0 = i / n
      const t1 = (i + 1) / n
      d += seg(z + dz * (1 - t0), rIn + (rOut - rIn) * t0, z + dz * (1 - t1), rIn + (rOut - rIn) * t1, roll)
    }
    return d
  }
  return start + seg(z + dz, rIn, z, rOut, roll)
}

/** 스파이더 주름 (늘어날수록 주름이 펴짐) */
function spiderPath(map: Map2, l: SectionLayout, dz: number, stretch: number, flip: number): string {
  const s = l.spider
  if (!s) return ''
  const a: Pt = [s.z + dz, s.rIn]
  const b: Pt = [s.z, s.rOut]
  const vz = b[0] - a[0]
  const vr = b[1] - a[1]
  const len = Math.hypot(vz, vr) || 1
  const nz = -vr / len
  const nr = vz / len
  const amp = Math.min(1.1e-3, len * 0.07) * Math.max(0.12, 1 - 0.88 * Math.min(1, stretch))
  const n = 7
  const pts: string[] = []
  for (let k = 0; k <= 2 * n; k++) {
    const t = k / (2 * n)
    const w = k % 2 === 0 ? 0 : k % 4 === 1 ? 1 : -1
    pts.push(P(map(a[0] + vz * t + nz * amp * w, flip * (a[1] + vr * t + nr * amp * w))))
  }
  return `M${pts.join(' L')}`
}

/** 4분의 1 타원 (돔·더스트 캡): (z, r) 테두리 → (z − h, 0) 꼭대기 */
function quarterDome(map: Map2, z: number, r: number, h: number, flip: number): string {
  const c = 0.552
  return `M${P(map(z, flip * r))} C${P(map(z - h * c, flip * r))} ${P(map(z - h, flip * r * c))} ${P(map(z - h, 0))}`
}

interface PartsProps {
  readonly l: SectionLayout
  readonly design: DriverDesign
  readonly map: Map2
  /** px / m */
  readonly s: number
  readonly x: number
  readonly hatch: string
  readonly flip: 1 | -1
  /** 상세 그림: 코일 선 단면을 동그라미로 */
  readonly detail?: boolean
}

function Parts({ l, design, map, s, x, hatch, flip, detail }: PartsProps) {
  const st = motionState(l, x)
  const dz = st.dz
  const metal = (b: Box | null, cls: string, key: string, hatched = true) =>
    b && (
      <g key={key}>
        <polygon points={boxPts(map, b, 0, flip)} className={cls} />
        {hatched && <polygon points={boxPts(map, b, 0, flip)} fill={`url(#${hatch})`} className="ds-hatch" />}
      </g>
    )
  const vent = l.vent?.r1 ?? 0
  const pole = { ...l.pole, r0: Math.max(l.pole.r0, vent) }
  const back = { ...l.backPlate, r0: Math.max(l.backPlate.r0, vent) }
  const diaW = Math.max(l.diaphragmThickness * s, 1.6)
  const surW = Math.max(l.surround.thickness * s, 1.4)
  const dia = `ds-dia ds-dia-${design.diaphragm.material}`
  const sur = design.suspension.surround === 'integral' ? dia : `ds-sur ds-sur-${design.suspension.surround}`
  const warnSusp = st.stretch >= 1

  // 코일: 틈 안·밖 나눠 그림
  const c0 = l.coil.z0 + dz
  const c1 = l.coil.z1 + dz
  const g0 = Math.max(c0, l.gap.z0)
  const g1 = Math.min(c1, l.gap.z1)
  const coilBox = (z0: number, z1: number): Box => ({ z0, z1, r0: l.coil.r0, r1: l.coil.r1 })
  const coilCls = `ds-coil ds-coil-${design.coil.wire}`

  // 프레임: 콘은 다리 (가는 띠), 돔은 앞판에서 모터로 이어지는 몸통
  const tb = Math.max(0.6e-3, l.frameRadius * 0.018)
  const [fz, fr] = l.basket.from
  const [tz, tr] = l.basket.to
  const basket =
    l.shape === 'cone'
      ? [map(fz, flip * fr), map(fz, flip * (fr + tb * 2)), map(tz, flip * (tr + tb)), map(tz, flip * tr)]
      : [map(l.flange.z1, flip * l.flange.r0), map(l.flange.z1, flip * Math.max(l.flange.r0, l.frameRadius * 0.9)), map(tz, flip * (tr + tb)), map(tz, flip * tr)]

  return (
    <g>
      {l.rearChamber && (
        <g>
          <polygon points={boxPts(map, l.rearChamber.outer, 0, flip)} className="ds-frame" />
          <polygon
            points={boxPts(map, { z0: l.rearChamber.outer.z0, z1: l.rearChamber.outer.z1 - l.rearChamber.wall, r0: 0, r1: l.rearChamber.outer.r1 - l.rearChamber.wall }, 0, flip)}
            className="ds-air"
          />
        </g>
      )}
      <polygon points={basket.map(P).join(' ')} className="ds-frame" />
      {metal(l.flange, 'ds-frame', 'flange', false)}
      {metal(l.topPlate, 'ds-steel', 'tp')}
      {metal(pole, 'ds-steel', 'pole')}
      {metal(back, 'ds-steel', 'bp')}
      {metal(l.cupWall, 'ds-steel', 'cup')}
      {metal(l.magnet, `ds-mag ds-mag-${design.motor.magnet}`, 'mag', false)}
      {metal(l.shortingRing, 'ds-ring', 'ring', false)}
      {design.motor.ferrofluid && <polygon points={boxPts(map, l.gap, 0, flip)} className="ds-ferro" />}
      {l.spider && <path d={spiderPath(map, l, dz, st.stretch, flip)} className={warnSusp ? 'ds-spider ds-strain' : 'ds-spider'} />}
      <polygon points={boxPts(map, l.former, dz, flip)} className={`ds-former ds-former-${design.coil.former}`} />
      {c0 < g0 && <polygon points={boxPts(map, coilBox(c0, Math.min(g0, c1)), 0, flip)} className={`${coilCls} ds-out`} />}
      {g1 > g0 && <polygon points={boxPts(map, coilBox(g0, g1), 0, flip)} className={coilCls} />}
      {c1 > g1 && <polygon points={boxPts(map, coilBox(Math.max(g1, c0), c1), 0, flip)} className={`${coilCls} ds-out`} />}
      {detail && <CoilWires l={l} design={design} map={map} s={s} dz={dz} flip={flip} />}
      {l.shape === 'cone' ? (
        <path
          d={`M${P(map(l.rim.z + dz, flip * l.rim.r))} Q${P(map((l.rim.z + l.neck.z) / 2 - l.diaphragmDepth * 0.12 + dz, (flip * (l.rim.r + l.neck.r)) / 2))} ${P(map(l.neck.z + dz, flip * l.neck.r))}`}
          className={dia}
          style={{ strokeWidth: diaW }}
        />
      ) : (
        <>
          <path d={`${quarterDome(map, l.rim.z + dz, l.rim.r, l.diaphragmDepth, flip)} L${P(map(l.rim.z + dz, 0))} Z`} className={`${dia} ds-dome-fill`} />
          <path d={quarterDome(map, l.rim.z + dz, l.rim.r, l.diaphragmDepth, flip)} className={dia} style={{ strokeWidth: diaW }} />
        </>
      )}
      {l.dustCap && <path d={quarterDome(map, l.dustCap.z + dz, l.dustCap.r, l.dustCap.height, flip)} className="ds-cap" style={{ strokeWidth: Math.max(diaW * 0.8, 1.3) }} />}
      <path d={surroundPath(map, l, dz, flip)} className={`${sur} ${warnSusp ? 'ds-strain' : ''}`} style={{ strokeWidth: surW }} />
    </g>
  )
}

/** 상세 그림: 코일 선 단면 (층 × 감은 수) — 너무 많거나 작으면 그리지 않음 */
function CoilWires({ l, design, map, s, dz, flip }: { l: SectionLayout; design: DriverDesign; map: Map2; s: number; dz: number; flip: number }) {
  const pitch = design.coil.wireDiameter * 1.1
  const layers = Math.max(1, Math.round(design.coil.layers))
  const per = Math.floor((l.coil.z1 - l.coil.z0) / pitch)
  const rPx = (design.coil.wireDiameter / 2) * s
  if (rPx < 1.2 || per * layers > 600 || per < 1) return null
  const dr = (l.coil.r1 - l.coil.r0) / layers
  const out: ReactNode[] = []
  for (let j = 0; j < layers; j++)
    for (let i = 0; i < per; i++) {
      const [cx, cy] = map(l.coil.z0 + dz + pitch * (i + 0.5), flip * (l.coil.r0 + dr * (j + 0.5)))
      out.push(<circle key={`${j}:${i}`} cx={cx} cy={cy} r={Math.min(rPx, (dr * s) / 2) * 0.9} />)
    }
  return <g className="ds-wires">{out}</g>
}

export interface CrossSectionProps {
  readonly design: DriverDesign
  readonly derived: DesignDerived
  readonly layout: SectionLayout
  /** 변위 [m] (앞 = +) */
  readonly x: number
  readonly title: string
}

interface Callout {
  readonly n: number
  readonly name: string
  readonly spec: string
  readonly cls: string
  readonly at: Pt
}

/** 부품 이름표 (그림 번호 ↔ 범례). at = (z, r) */
function callouts(l: SectionLayout, design: DriverDesign, derived: DesignDerived, dz: number): Omit<Callout, 'n'>[] {
  const mid = (b: Box, move = 0): Pt => [(b.z0 + b.z1) / 2 + move, (b.r0 + b.r1) / 2]
  const list: Omit<Callout, 'n'>[] = [
    { name: '프레임', spec: `지름 ${mm(l.frameRadius * 2, 0)} mm`, cls: 'ds-frame', at: [(l.flange.z0 + l.flange.z1) / 2, l.flange.r1 * 0.97] },
    {
      name: '서라운드',
      spec: `${SURROUND_LABEL[design.suspension.surround]} · ${SURROUND_PROFILE_LABEL[design.suspension.surroundProfile]} · 폭 ${mm(design.suspension.surroundWidth)} mm`,
      cls: design.suspension.surround === 'integral' ? `ds-dia-${design.diaphragm.material}` : `ds-sur-${design.suspension.surround}`,
      at: [l.surround.z - l.surround.roll * 0.75 + dz / 2, (l.surround.rIn + l.surround.rOut) / 2],
    },
    {
      name: l.shape === 'cone' ? '진동판 (콘)' : '진동판 (돔)',
      spec: `${MATERIAL_SHORT[design.diaphragm.material]} · ${mm(design.diaphragm.thickness, 2)} mm`,
      cls: `ds-dia-${design.diaphragm.material}`,
      at: l.shape === 'cone' ? [(l.rim.z + l.neck.z) / 2 - l.diaphragmDepth * 0.06 + dz, (l.rim.r + l.neck.r) / 2] : [l.rim.z - l.diaphragmDepth * 0.7 + dz, l.rim.r * 0.7],
    },
  ]
  if (l.dustCap) list.push({ name: '더스트 캡', spec: '먼지 막이', cls: 'ds-cap', at: [l.dustCap.z - l.dustCap.height * 0.8 + dz, l.dustCap.r * 0.5] })
  if (l.spider) list.push({ name: '스파이더', spec: '아래 서스펜션', cls: 'ds-spider-sw', at: [l.spider.z + dz / 2, (l.spider.rIn + l.spider.rOut) / 2] })
  list.push(
    { name: '보빈', spec: FORMER_LABEL[design.coil.former], cls: `ds-former-${design.coil.former}`, at: [(l.former.z0 + l.coil.z0) / 2 + dz, l.former.r0] },
    {
      name: '보이스 코일',
      spec: `${WIRE_LABEL[design.coil.wire]} · 지름 ${mm(design.coil.diameter)} mm · ${Math.round(design.coil.layers)}층`,
      cls: `ds-coil-${design.coil.wire}`,
      at: mid(l.coil, dz),
    },
    { name: '윗판', spec: `두께 ${mm(l.topPlate.z1 - l.topPlate.z0)} mm`, cls: 'ds-steel', at: [(l.topPlate.z0 + l.topPlate.z1) / 2, l.topPlate.r1 * 0.8 + l.topPlate.r0 * 0.2] },
    { name: '극', spec: `지름 ${mm(l.pole.r1 * 2)} mm`, cls: 'ds-steel', at: [(l.pole.z0 + l.pole.z1) / 2, l.pole.r1 * 0.7] },
    {
      name: '자석',
      spec: `${MAGNET_LABEL[design.motor.magnet]} · ${Math.round(design.motor.magnetMass * 1000)} g${l.magnetInside ? ' · 극 안쪽' : ' · 링'}`,
      cls: `ds-mag-${design.motor.magnet}`,
      at: mid(l.magnet),
    },
    { name: '뒤판', spec: `틈 자속 ${derived.Bgap.toFixed(2)} T`, cls: 'ds-steel', at: [(l.backPlate.z0 + l.backPlate.z1) / 2, l.backPlate.r1 * 0.7] },
  )
  if (l.shortingRing) list.push({ name: '쇼팅 링', spec: '구리', cls: 'ds-ring', at: mid(l.shortingRing) })
  if (design.motor.ferrofluid) list.push({ name: '자성유체', spec: '틈 안 기름', cls: 'ds-ferro', at: [l.gap.z1 - (l.gap.z1 - l.gap.z0) * 0.15, (l.gap.r0 + l.gap.r1) / 2] })
  if (l.rearChamber && design.rearChamber)
    list.push({
      name: '뒤 밀폐 공간',
      spec: `${Number((design.rearChamber * 1e6).toPrecision(3))} cm³`,
      cls: 'ds-air',
      at: [(l.rearChamber.outer.z0 + l.rearChamber.outer.z1) / 2, l.rearChamber.outer.r1 * 0.45],
    })
  return list
}

/** 풍선 자리: 순서대로 최소 간격, [lo, hi] 안 (넘치면 간격을 줄임) */
function spread(vs: readonly number[], gap: number, lo: number, hi: number): number[] {
  const n = vs.length
  if (n === 0) return []
  const g = Math.min(gap, n > 1 ? (hi - lo) / (n - 1) : gap)
  const out = vs.map((v) => Math.min(hi, Math.max(lo, v)))
  for (let i = 1; i < n; i++) out[i] = Math.max(out[i], out[i - 1] + g)
  if (out[n - 1] > hi) {
    out[n - 1] = hi
    for (let i = n - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - g)
  }
  return out
}

export function CrossSection(p: CrossSectionProps) {
  const l = p.layout
  const x = p.x
  const uid = useId().replace(/:/g, '')
  const boxRef = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(640)
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver((e) => setW(Math.max(300, Math.floor(e[0].contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ---- 배치: 왼쪽 큰 그림 (위 = 앞), 오른쪽 (좁으면 아래) 상세 A ----
  const side = W >= 680
  const insetW = side ? Math.min(250, Math.max(210, W * 0.27)) : Math.min(W - 16, 340)
  const insetH = 330
  const mainW = side ? W - insetW - 12 : W
  const TOP = 64
  const BOTTOM = 70
  const LEFT = 62
  const RIGHT = 52
  const zSpan = Math.max(1e-3, l.zMax - l.zMin)
  const R = l.frameRadius
  const maxH = 560
  const s = Math.min((mainW - LEFT - RIGHT) / (2 * R), (maxH - TOP - BOTTOM) / zSpan)
  const cx = LEFT + (mainW - LEFT - RIGHT) / 2
  const oy = TOP
  const map: Map2 = (z, r) => [cx + r * s, oy + (z - l.zMin) * s]
  const bottomY = oy + zSpan * s
  const mainH = bottomY + BOTTOM
  const H = side ? Math.max(mainH, insetH + 12) : mainH + insetH + 16
  const dz = motionState(l, x).dz
  const left = cx - R * s
  const right = cx + R * s

  // 격자 (실제 mm, 축에서 대칭)
  const gridStep = niceScaleLength(26 / s)
  const grid: ReactNode[] = []
  for (let z = Math.ceil(l.zMin / gridStep) * gridStep; z <= l.zMax + 1e-9; z += gridStep) {
    const gy = map(z, 0)[1]
    grid.push(<line key={`gz${z.toFixed(6)}`} x1={left} x2={right} y1={gy} y2={gy} />)
  }
  for (let r = 0; r <= R + 1e-9; r += gridStep)
    for (const f of r === 0 ? [1] : [1, -1]) {
      const gx = cx + f * r * s
      grid.push(<line key={`gr${f}${r.toFixed(6)}`} x1={gx} x2={gx} y1={oy} y2={bottomY} />)
    }

  // 풍선 (오른쪽 반의 부품 → 오른쪽 세로 열)
  const raw = callouts(l, p.design, p.derived, dz)
    .map((c) => ({ ...c, px: map(c.at[0], c.at[1]) }))
    .sort((a, b) => a.px[1] - b.px[1])
  const by = spread(
    raw.map((c) => c.px[1]),
    21,
    oy - 4,
    bottomY + 8,
  )
  const bx = Math.min(mainW - 12, right + 30)
  const calls = raw.map((c, i) => ({ ...c, n: i + 1, by: by[i] }))

  // 축척 막대
  const scaleLen = niceScaleLength(120 / s)

  // ---- 상세 A: 자기 틈 확대 (위 = 앞) ----
  const coilH = l.coil.z1 - l.coil.z0
  const gapH = l.gap.z1 - l.gap.z0
  const pad = 0.2 * Math.max(coilH, gapH) + Math.max(l.xmax * 1.25, Math.min(l.xmech, Math.max(coilH, gapH)) * 0.6)
  const az0 = Math.min(l.coil.z0, l.gap.z0) - pad
  const az1 = Math.max(l.coil.z1, l.gap.z1) + pad
  const gw = l.gap.r1 - l.gap.r0
  const ar0 = l.gap.r0 - Math.max(gw * 2.4, 0.8e-3)
  const ar1 = l.gap.r1 + Math.max(gw * 2.4, 0.8e-3)
  const ix = side ? mainW + 12 : 8
  const iy = side ? 0 : mainH + 8
  const clipX = ix + 46
  const clipY = iy + 42
  const iw = insetW - 46 - 40
  const ih = insetH - 42 - 54
  const sI = Math.min(iw / (ar1 - ar0), ih / (az1 - az0))
  const zc = (az0 + az1) / 2
  const rc = (ar0 + ar1) / 2
  const icx = clipX + iw / 2
  const icy = clipY + ih / 2
  const mapI: Map2 = (z, r) => [icx + (r - rc) * sI, icy + (z - zc) * sI]
  const mag = sI / s
  const [mkx, mky] = map((az0 + az1) / 2, rc)
  const mkr = Math.max(9, (Math.max(az1 - az0, ar1 - ar0) * s) / 2)
  const coilMid = (l.coil.z0 + l.coil.z1) / 2
  const rulerX = clipX + iw + 22
  const ry = (dx: number) => mapI(coilMid - dx, 0)[1]
  const yTop = clipY
  const yBot = clipY + ih

  const desc = `${p.design.diaphragm.shape === 'cone' ? '콘' : '돔'} 유닛 단면, 위가 앞입니다. 프레임 지름 ${mm(R * 2, 0)} mm, 유효 지름 ${mm(l.effectiveRadius * 2, 0)} mm, 장착 깊이 ${mm(l.depth, 0)} mm. 코일 높이 ${mm(coilH)} mm, 틈 높이 ${mm(gapH)} mm. 부품 이름은 아래 번호 목록에 있습니다.`
  const clampY = (v: number) => Math.min(yBot, Math.max(yTop, v))

  return (
    <div ref={boxRef} className="ds-section">
      <svg width={W} height={H} role="img" aria-labelledby={`${uid}t ${uid}d`}>
        <title id={`${uid}t`}>{p.title}</title>
        <desc id={`${uid}d`}>{desc}</desc>
        <defs>
          <pattern id={`${uid}h`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" className="ds-hatch-line" />
          </pattern>
          <clipPath id={`${uid}c`}>
            <rect x={clipX} y={clipY} width={iw} height={ih} rx="4" />
          </clipPath>
          <marker id={`${uid}a`} viewBox="0 0 8 8" refX="4" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,1 L7,4 L0,7 Z" className="ds-arrow" />
          </marker>
        </defs>

        <rect x="0" y="0" width={mainW} height={mainH} rx="8" className="ds-paper" />
        <g className="ds-grid">{grid}</g>
        {/* 진동 축 + 장착면 + 앞 표시 */}
        <line className="ds-axis" x1={cx} x2={cx} y1={oy - 30} y2={bottomY + 12} />
        <line className="ds-mount" x1={left - 10} x2={right + 6} y1={map(0, 0)[1]} y2={map(0, 0)[1]} />
        <text className="ds-note" x={left - 12} y={map(0, 0)[1] + 3} textAnchor="end">
          장착면
        </text>
        <g className="ds-front">
          <line x1={cx + 36} x2={cx + 36} y1={oy - 20} y2={oy - 50} markerEnd={`url(#${uid}a)`} />
          <text x={cx + 42} y={oy - 40}>
            앞 (소리)
          </text>
        </g>

        <Parts l={l} design={p.design} map={map} s={s} x={x} hatch={`${uid}h`} flip={-1} />
        <Parts l={l} design={p.design} map={map} s={s} x={x} hatch={`${uid}h`} flip={1} />

        {/* 풍선 */}
        <g className="ds-callouts">
          {calls.map((c) => (
            <g key={c.n}>
              <polyline points={`${bx - 10},${c.by} ${right + 6},${c.by} ${c.px[0]},${c.px[1]}`} className="ds-leader" />
              <circle cx={c.px[0]} cy={c.px[1]} r="2.2" className="ds-dot" />
              <circle cx={bx} cy={c.by} r="9.5" className="ds-balloon" />
              <text x={bx} y={c.by + 3.6} className="ds-balloon-n">
                {c.n}
              </text>
            </g>
          ))}
        </g>

        {/* 치수 */}
        <Dim x1={cx - l.effectiveRadius * s} y1={oy - 12} x2={cx + l.effectiveRadius * s} y2={oy - 12} label={`유효 ⌀${mm(l.effectiveRadius * 2, 0)} (${inchText(l.effectiveRadius * 2)})`} marker={`${uid}a`} accent />
        <Dim x1={left} y1={bottomY + 22} x2={right} y2={bottomY + 22} label={`프레임 ⌀${mm(R * 2, 0)} mm (${inchText(R * 2, 1)})`} marker={`${uid}a`} />
        <Dim x1={left - 34} y1={map(0, 0)[1]} x2={left - 34} y2={map(l.depth, 0)[1]} label={`깊이 ${mm(l.depth, 0)}`} vertical marker={`${uid}a`} />

        {/* 축척 막대 */}
        <g className="ds-scale" transform={`translate(12,${bottomY + 46})`}>
          <rect x="0" y="0" width={(scaleLen * s) / 2} height="5" className="ds-scale-a" />
          <rect x={(scaleLen * s) / 2} y="0" width={(scaleLen * s) / 2} height="5" className="ds-scale-b" />
          <text x={scaleLen * s + 6} y="6">
            {mm(scaleLen, 1)} mm · 격자 {mm(gridStep, 1)} mm
          </text>
        </g>

        {/* 상세 A 표시 */}
        <circle cx={mkx} cy={mky} r={mkr} className="ds-detail-mark" />
        <text x={mkx + mkr * 0.72 + 3} y={mky - mkr * 0.72 - 3} className="ds-detail-letter">
          A
        </text>

        {/* 상세 A */}
        <g className="ds-inset">
          <rect x={ix} y={iy} width={insetW} height={insetH} rx="8" className="ds-inset-bg" />
          <text x={ix + 12} y={iy + 18} className="ds-inset-title">
            상세 A · 자기 틈 ×{mag >= 10 ? Math.round(mag) : mag.toFixed(1)}
          </text>
          <text x={ix + 12} y={iy + 33} className="ds-note">
            틈 너비 {mm(gw, 2)} mm · 코일 {l.coil.z1 - l.coil.z0 > gapH ? '오버행' : '언더행'}
          </text>
          <rect x={clipX} y={clipY} width={iw} height={ih} rx="4" className="ds-paper" />
          <g clipPath={`url(#${uid}c)`}>
            <Parts l={l} design={p.design} map={mapI} s={sI} x={x} hatch={`${uid}h`} flip={1} detail />
            <line className="ds-axis-faint" x1={clipX} x2={clipX + iw} y1={mapI(l.gap.z0, 0)[1]} y2={mapI(l.gap.z0, 0)[1]} />
            <line className="ds-axis-faint" x1={clipX} x2={clipX + iw} y1={mapI(l.gap.z1, 0)[1]} y2={mapI(l.gap.z1, 0)[1]} />
          </g>
          {/* 왼쪽: 틈 높이 (고정), 코일 높이 (움직임) */}
          <Dim x1={ix + 16} y1={mapI(l.gap.z0, 0)[1]} x2={ix + 16} y2={mapI(l.gap.z1, 0)[1]} label={`틈 ${mm(gapH)}`} vertical marker={`${uid}a`} small accent />
          <Dim
            x1={ix + 34}
            y1={clampY(mapI(l.coil.z0 + dz, 0)[1])}
            x2={ix + 34}
            y2={clampY(mapI(l.coil.z1 + dz, 0)[1])}
            label={`코일 ${mm(coilH)}`}
            vertical
            marker={`${uid}a`}
            small
            copper
          />
          {/* 오른쪽: ±Xmax·±Xmech 자 (코일 가운데 쉼 위치 기준) */}
          <g className="ds-ruler">
            <line x1={rulerX} x2={rulerX} y1={yTop} y2={yBot} className="ds-ruler-base" />
            {l.xmech > 0 && <rect x={rulerX - 3} y={clampY(Math.min(ry(l.xmech), ry(-l.xmech)))} width="6" height={clampY(Math.max(ry(l.xmech), ry(-l.xmech))) - clampY(Math.min(ry(l.xmech), ry(-l.xmech)))} className="ds-ruler-mech" />}
            {l.xmax > 0 && <rect x={rulerX - 3} y={clampY(Math.min(ry(l.xmax), ry(-l.xmax)))} width="6" height={clampY(Math.max(ry(l.xmax), ry(-l.xmax))) - clampY(Math.min(ry(l.xmax), ry(-l.xmax)))} className="ds-ruler-lin" />}
            <line x1={rulerX - 7} x2={rulerX + 7} y1={ry(0)} y2={ry(0)} className="ds-ruler-zero" />
            <path d={`M${rulerX + 5},${clampY(ry(x))} l8,-5 v10 Z`} className="ds-ruler-now" />
          </g>
          <text x={ix + 12} y={iy + insetH - 26} className="ds-note">
            <tspan className="ds-key-lin">■</tspan> ±Xmax {mm(l.xmax, 2)} mm <tspan className="ds-key-mech">■</tspan> ±Xmech {mm(l.xmech, 2)} mm
          </text>
          <text x={ix + 12} y={iy + insetH - 10} className="ds-note">
            ▶ 지금 {x >= 0 ? '+' : '−'}
            {mm(Math.abs(x), 2)} mm · 위가 앞
          </text>
        </g>
      </svg>
      <ol className="ds-legend" aria-label="부품 목록 (그림 번호 순)">
        {calls.map((c) => (
          <li key={c.n}>
            <span className="ds-legend-n" aria-hidden="true">
              {c.n}
            </span>
            <span className={`ds-swatch ${c.cls}`} aria-hidden="true" />
            <span className="ds-legend-name">{c.name}</span>
            <span className="ds-legend-spec">{c.spec}</span>
          </li>
        ))}
      </ol>
      <p className="ed-hint">
        진동판 재질 {DIAPHRAGM_MATERIALS[p.design.diaphragm.material].name} · 코일{' '}
        {p.derived.hang === 'overhung' ? '오버행 (코일이 틈보다 김)' : p.derived.hang === 'underhung' ? '언더행 (코일이 틈보다 짧음)' : '틈과 같은 높이'}
      </p>
    </div>
  )
}

function Dim(p: {
  x1: number
  y1: number
  x2: number
  y2: number
  label: string
  vertical?: boolean
  marker: string
  accent?: boolean
  copper?: boolean
  small?: boolean
}) {
  const mx = (p.x1 + p.x2) / 2
  const my = (p.y1 + p.y2) / 2
  const cls = `ds-dim${p.accent ? ' ds-dim-accent' : ''}${p.copper ? ' ds-dim-copper' : ''}${p.small ? ' ds-dim-small' : ''}`
  return (
    <g className={cls}>
      <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} markerStart={`url(#${p.marker})`} markerEnd={`url(#${p.marker})`} />
      {p.vertical ? (
        <text x={mx - 5} y={my} transform={`rotate(-90 ${mx - 5} ${my})`} textAnchor="middle">
          {p.label}
        </text>
      ) : (
        <text x={mx} y={my - 5} textAnchor="middle">
          {p.label}
        </text>
      )}
    </g>
  )
}
