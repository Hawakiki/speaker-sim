/**
 * 장면 부품 목록 (원가·무게·스펙표 공통). 순수 함수.
 *
 * 유닛 크기 표기 (업계 관행): 콘은 프레임 바깥 지름을 시판 등급 인치로 (editor/panels/units nominalInches),
 *   돔은 돔 몸통 (설계 유닛 = domeBasisDiameter, 라이브러리 = 유효 지름의 0.8 배 — 서라운드가 반지름의 ≈ 10 % 씩 양쪽),
 *   리본·AMT 는 개구 세로 길이. 진동 지름 (effective) = √(4·Sd/π).
 * 무게 (근거 성격 — 시판 제품 사양표의 자릿수에 맞춘 추정):
 *   상자 = 판재 부피 (바깥 부피 − 안 부피 + 칸막이) × MDF 720 kg/m³ (상자 재질 필드가 없어 MDF 로 본다)
 *   설계 유닛 = design/designDriver 의 derived.totalMass (모터 + 프레임 + 진동계)
 *   라이브러리 유닛 = 100·D^2.3 kg (D = 프레임 지름 [m]: 1" 트위터 0.55 kg, 6.5" 1.65 kg, 10" 4.5 kg, 15" 10.8 kg),
 *     압축 드라이버 × 1.6 (무거운 자석·주물), 동축 + 0.15 kg (HF 모터)
 *   크로스오버: 필름 콘덴서 3 g + 2 g/µF, 공심 코일 0.2 kg × (τ / 2 ms)^1.5 (τ = L/DCR — 같은 모양 코일은 크기 c 에
 *     τ ∝ c², 질량 ∝ c³; 1 mH·0.5 Ω 18 AWG ≈ 200 g), 시멘트 저항 15 g
 *   PR = 진동 질량 + 프레임 (같은 크기 유닛 식 × 0.5), 포트 관 0.1 kg + 길이, 흡음재 = 충전 밀도 × 충전 부피,
 *   그릴 = 면적 × 두께 × 재질 밀도 + 프레임, 혼 = 겉넓이 × 5 mm × 1200 kg/m³ (ABS·주물 평균), 단자 0.1 kg,
 *   액티브 = 앰프 판 0.5 kg + 채널당 0.3 kg (방열판·전원)
 */
import { designDriver } from '../design/designDriver'
import { domeBasisDiameter, nominalInches } from '../editor/panels/units'
import { chamberVolume } from '../scene/geometry'
import { resolveGrilleMaterial } from '../scene/grille'
import type { Connector, DiaphragmMaterialId, DriverModel, Enclosure, HornSpec, SpeakerScene } from '../scene/types'
import { FIBERS } from '../sim/boxFill'
import type { DesignedDriver } from '../design/types'

export const MDF_DENSITY = 720

/** 유닛 한 개 (장면 연결체 하나) */
export interface DriverInfo {
  readonly connectorId: string
  readonly name: string
  readonly model: DriverModel
  readonly shape: 'cone' | 'dome' | 'ribbon'
  /** 업계 관행 표기 인치 (콘 = 프레임, 돔 = 몸통) */
  readonly frameInches: number
  /** 진동 지름 [인치] (√(4Sd/π)) */
  readonly effectiveInches: number
  readonly material: DiaphragmMaterialId | null
  /** 유닛 설계 창 결과 (있으면) */
  readonly designed: DesignedDriver | null
}

const INCH = 0.0254
const designCache = new WeakMap<DriverModel, DesignedDriver | null>()

/** 설계 유닛이면 designDriver 결과 (같은 모델 객체는 기억) */
export function designedOf(m: DriverModel): DesignedDriver | null {
  if (designCache.has(m)) return designCache.get(m) ?? null
  let r: DesignedDriver | null = null
  if (m.design) {
    try {
      r = designDriver(m.design, { id: m.id, name: m.name })
    } catch {
      r = null
    }
  }
  designCache.set(m, r)
  return r
}

/** 유닛 이름의 인치 표기 ("6.5\"") — 라이브러리 이름이 시판 표기를 이미 갖고 있으면 그것 */
function nameInches(name: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*(?:"|″|인치)/.exec(name)
  return m ? Number(m[1]) : null
}

export function driverInfos(scene: SpeakerScene): DriverInfo[] {
  const out: DriverInfo[] = []
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const m = scene.driverModels.find((x) => x.id === c.modelId)
    if (!m) continue
    const shape = m.geometry.diaphragm
    const dEff = Math.sqrt((4 * m.ts.Sd) / Math.PI)
    const designed = designedOf(m)
    let frameInches: number
    if (shape === 'ribbon') frameInches = Math.round(((m.geometry.ribbon?.height ?? dEff) / INCH) * 4) / 4
    else if (shape === 'cone') frameInches = nominalInches('cone', m.geometry.frameDiameter)
    else if (designed && m.design)
      frameInches = nominalInches(
        'dome',
        domeBasisDiameter(m.design.diaphragm.effectiveDiameter, m.design.suspension.surroundWidth, m.design.coil.diameter),
      )
    else frameInches = nameInches(m.name) ?? nominalInches('dome', 0.8 * dEff)
    out.push({
      connectorId: c.id,
      name: c.name,
      model: m,
      shape,
      frameInches,
      effectiveInches: dEff / INCH,
      material: m.material?.material ?? m.design?.diaphragm.material ?? null,
      designed,
    })
  }
  return out
}

/** 유닛 한 개 무게 [kg] */
export function driverMass(info: DriverInfo): number {
  if (info.designed) return info.designed.derived.totalMass
  const m = info.model
  const D = Math.max(m.geometry.frameDiameter, Math.sqrt((4 * m.ts.Sd) / Math.PI))
  let kg = 100 * D ** 2.3
  if (m.compression) kg *= 1.6
  if (m.coaxial) kg += 0.15
  return kg
}

/** 상자 판재 부피 [m³] (바깥 − 안 + 칸막이) */
export function panelVolume(e: Enclosure): number {
  const [x, y, z] = e.size
  const w = e.wall
  const ix = Math.max(0, x - 2 * w)
  const iy = Math.max(0, y - 2 * w)
  const iz = Math.max(0, z - 2 * w)
  let v = x * y * z - ix * iy * iz
  for (const d of e.dividers) v += d.thickness * (d.axis === 'x' ? iy * iz : d.axis === 'y' ? ix * iz : ix * iy)
  return v
}

/** 상자 겉넓이 [m²] (마감 면적) */
export function outerArea(e: Enclosure): number {
  const [x, y, z] = e.size
  return 2 * (x * y + y * z + x * z)
}

/** 혼 겉넓이 근사 [m²]: 원뿔대 옆넓이 (입 = 같은 넓이의 원) */
export function hornArea(h: HornSpec): number {
  const r1 = h.throatDiameter / 2
  const r2 = Math.sqrt((h.mouthWidth * h.mouthHeight) / Math.PI)
  return Math.PI * (r1 + r2) * Math.hypot(h.length, r2 - r1)
}

/** 공심 코일 질량 [kg] */
export function inductorMass(henries: number, dcr: number): number {
  const tau = henries / Math.max(dcr, 1e-4)
  return 0.2 * (tau / 2e-3) ** 1.5
}

const GRILLE_DENSITY: Readonly<Record<string, number>> = {
  cloth: 400,
  sculptedFoam: 30,
  perforatedSteel: 7850,
  metalMesh: 7850,
  goldMesh: 19300,
  woodSlats: 600,
  solidWood: 600,
  glass: 2500,
}

export function grilleArea(g: NonNullable<SpeakerScene['grilles']>[number]): number {
  const s = g.shape
  if (s.kind === 'rect') return s.width * s.height
  if (s.kind === 'ellipse') return (Math.PI * s.width * s.height) / 4
  let a = 0
  const p = s.points
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i]
    const [x2, y2] = p[(i + 1) % p.length]
    a += x1 * y2 - x2 * y1
  }
  return Math.abs(a) / 2
}

/** 그릴 막 질량 [kg] (열린 비율만큼 덜어냄) */
export function grilleMass(g: NonNullable<SpeakerScene['grilles']>[number]): number {
  const layer = resolveGrilleMaterial(g.material)
  const solid = layer.model === 'perforated' || layer.model === 'slits' ? 1 - layer.openArea : 1
  return grilleArea(g) * layer.thickness * (GRILLE_DENSITY[g.material.material] ?? 1000) * solid + 0.05
}

export const isActive = (scene: SpeakerScene): boolean => (scene.network.channels?.length ?? 0) > 0

/** 상자 안 공기 부피 합 [m³] */
export const netVolume = (scene: SpeakerScene): number =>
  scene.chambers.reduce((a, ch) => {
    try {
      return a + Math.max(0, chamberVolume(scene, ch.id))
    } catch {
      return a
    }
  }, 0)

export interface WeightLine {
  readonly label: string
  readonly kg: number
}

/** 한 짝 무게 내역 [kg] */
export function weightLines(scene: SpeakerScene, drivers: readonly DriverInfo[] = driverInfos(scene)): WeightLine[] {
  const out: WeightLine[] = []
  for (const e of scene.enclosures) out.push({ label: `상자 ${e.name}`, kg: panelVolume(e) * MDF_DENSITY })
  for (const d of drivers) out.push({ label: d.name, kg: driverMass(d) })
  let xo = 0
  for (const p of scene.network.parts)
    xo += p.kind === 'C' ? 0.003 + 2e3 * p.farads : p.kind === 'L' ? inductorMass(p.henries, p.dcr) : 0.015
  if (xo > 0) out.push({ label: '크로스오버', kg: xo })
  for (const c of scene.connectors) out.push(...connectorWeight(c))
  for (const ch of scene.chambers)
    if (ch.fill) {
      let V = 0
      try {
        V = chamberVolume(scene, ch.id)
      } catch {
        V = 0
      }
      const kg = ch.fill.packingDensity * ch.fill.fraction * V
      if (kg > 0) out.push({ label: `흡음재 (${ch.id})`, kg })
    }
  for (const g of scene.grilles ?? []) if (g.attached) out.push({ label: `그릴 ${g.name}`, kg: grilleMass(g) })
  out.push({ label: '단자', kg: 0.1 })
  const nch = scene.network.channels?.length ?? 0
  if (nch > 0) out.push({ label: '내장 앰프·DSP', kg: 0.5 + 0.3 * nch })
  return out
}

function connectorWeight(c: Connector): WeightLine[] {
  if (c.kind === 'port') {
    const x = c.crossSection
    const perim = x.shape === 'round' ? Math.PI * x.diameter : 2 * (x.width + x.height)
    return [{ label: `포트 ${c.name}`, kg: 0.05 + perim * c.length * 2e-3 * 1200 }]
  }
  if (c.kind === 'pr') return [{ label: `PR ${c.name}`, kg: c.Mmd + c.addedMass + 50 * c.frameDiameter ** 2.3 }]
  if (c.kind === 'horn') return [{ label: `혼 ${c.name}`, kg: hornArea(c.spec) * 5e-3 * 1200 }]
  if (c.horn) return [{ label: `혼 (${c.name})`, kg: hornArea(c.horn.spec) * 5e-3 * 1200 }]
  return []
}

/** 흡음재 섬유 종류 이름 (원가 표용) */
export const FILL_NAMES: Readonly<Record<keyof typeof FIBERS, string>> = { polyester: '폴리에스터 솜', wool: '양모', fiberglass: '유리섬유' }
