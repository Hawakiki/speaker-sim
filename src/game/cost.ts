/**
 * 원가 (BOM, 한 짝) [원]. 순수 함수 — 측정 없이 장면만으로 계산 (가볍다).
 *
 * 가격은 가상 시세: 2026 년 한국 OEM 공장 수량 단가 (수천 개 단위) 의 자릿수를 흉내 낸 값이다. 실제 견적이 아니고,
 * 근거 성격은 각 표 주석. 모든 항목은 크기·양·등급이 커지면 단조 증가한다 (시험이 확인).
 */
import { WIRE } from '../design/parts'
import type { DesignedDriver } from '../design/types'
import { chamberVolume } from '../scene/geometry'
import type { CoilFormerId, Connector, DiaphragmMaterialId, DriverModel, MagnetMaterialId, SpeakerScene, SurroundMaterialId } from '../scene/types'
import { STANDARD_AIR } from '../sim/air'
import { designedOf, driverInfos, grilleArea, hornArea, inductorMass, isActive, outerArea, panelVolume, type DriverInfo } from './parts'
import type { CostBreakdown } from './types'

/**
 * 진동판 재료·가공 [원/m²] (진동 면적 Sd 기준). 종이·PP 는 사출·초지 대량품, 금속 돔은 프레스,
 * 세라믹·베릴륨·다이아몬드는 소결·증착 — 1" 돔 (8.5 cm²) 하나에 세라믹 ≈ 10만, 베릴륨 ≈ 13만, 다이아몬드 ≈ 85만 원이 되게.
 */
export const DIAPHRAGM_PRICE: Readonly<Record<DiaphragmMaterialId, number>> = {
  paper: 25_000,
  polypropylene: 30_000,
  silk: 40_000,
  aluminum: 60_000,
  kevlar: 150_000,
  carbon: 200_000,
  titanium: 250_000,
  magnesium: 400_000,
  ceramic: 120_000_000,
  beryllium: 150_000_000,
  diamond: 1_000_000_000,
}

/** 자석 [원/kg] (페라이트 소결 ≈ 3천, NdFeB N38SH ≈ 9만, 주조 알니코 ≈ 7만 — 희토류·코발트 시세 자릿수) */
export const MAGNET_PRICE: Readonly<Record<MagnetMaterialId, number>> = { ferrite: 3_000, neodymium: 90_000, alnico: 70_000 }
/** 코일 선 [원/kg] (에나멜 동선은 구리 시세 + 가공) */
export const WIRE_PRICE = { copper: 25_000, ccaw: 20_000, aluminum: 18_000 } as const
/** 보빈 한 개 [원] */
export const FORMER_PRICE: Readonly<Record<CoilFormerId, number>> = { paper: 100, kapton: 600, glassFiber: 400, aluminum: 300 }
/** 서라운드 [원] (6.5" 기준, 면적에 비례) */
export const SURROUND_PRICE: Readonly<Record<SurroundMaterialId, number>> = { rubber: 600, foam: 300, cloth: 500, integral: 0 }
/** 강철 (판·극·프레임) [원/kg] — 프레스·선반 가공 포함 */
export const STEEL_PRICE = 2_500
/** MDF [원/m³] — 18 mm 4×8 판 (2.98 m²) ≈ 3.5만 원 */
export const MDF_PRICE = 650_000
/** 상자 마감 (비닐 랩) [원/m²] */
export const FINISH_PRICE = 8_000
/** 흡음재 [원/kg] */
export const FILL_PRICE = { polyester: 5_000, wool: 30_000, fiberglass: 4_000 } as const
/** 그릴 막 [원/m²] (순금 메쉬는 금 무게로 따로) */
export const GRILLE_PRICE: Readonly<Record<string, number>> = {
  cloth: 6_000,
  sculptedFoam: 10_000,
  perforatedSteel: 20_000,
  metalMesh: 25_000,
  woodSlats: 30_000,
  solidWood: 40_000,
  glass: 25_000,
}
/** 금 [원/g] (가상 시세) */
export const GOLD_PRICE_PER_G = 150_000

/** 원 단위 반올림 (10 원) */
const won = (x: number) => Math.round(x / 10) * 10

/** T/S → Bl²/Re [N²/W = kg/s] (모터 세기 — 같은 자석 재질이면 자석·철 양에 대략 비례) */
export function motorStrength(ts: DriverModel['ts']): number {
  const rc2 = STANDARD_AIR.rho * STANDARD_AIR.c * STANDARD_AIR.c
  const Cms = ts.Vas / (rc2 * ts.Sd * ts.Sd)
  const w = 2 * Math.PI * ts.Fs
  const Mms = 1 / (w * w * Cms)
  return (w * Mms) / ts.Qes
}

/** 라이브러리 유닛 (설계 정보 없음): 크기·재질·모터 세기 표 */
function libraryDriverCost(m: DriverModel): number {
  const D = Math.max(m.geometry.frameDiameter, Math.sqrt((4 * m.ts.Sd) / Math.PI))
  const mat = m.material?.material ?? 'paper'
  const shape = m.geometry.diaphragm === 'cone' ? 1.13 : 1
  // 페라이트 모터 2천 + 모터 세기 1 kg/s 당 400 원 (6.5" 우퍼 Bl²/Re ≈ 11 → ≈ 6.5천 원)
  const motor = 2_000 + 400 * motorStrength(m.ts)
  const frame = 1_000 + 40_000 * D * D
  const cone = DIAPHRAGM_PRICE[mat] * m.ts.Sd * shape
  const coil = 1_500 + 800
  let extra = 0
  if (m.compression) extra += 20_000 // 위상 플러그·주물 하우징
  if (m.geometry.diaphragm === 'ribbon') extra += 15_000 // 리본·주름 막 조립
  if (m.coaxial) {
    const hf = m.coaxial
    extra += 2_000 + 400 * motorStrength(hf.ts) + DIAPHRAGM_PRICE[hf.material?.material ?? 'silk'] * hf.ts.Sd + 1_500
  }
  return motor + frame + cone + coil + extra + 2_000
}

/** 설계 유닛: 자석 재질·질량, 진동판 재질·면적, 코일 선 무게, 보빈, 철·프레임 */
function designedDriverCost(m: DriverModel, r: DesignedDriver): number {
  const d = m.design
  if (!d) return libraryDriverCost(m)
  const der = r.derived
  const magnet = MAGNET_PRICE[d.motor.magnet] * d.motor.magnetMass
  const steelFrame = STEEL_PRICE * Math.max(0, der.totalMass - d.motor.magnetMass - der.Mmd) + 1_500
  const area = d.diaphragm.shape === 'cone' ? 1.13 : 1
  const cone = DIAPHRAGM_PRICE[d.diaphragm.material] * der.Sd * area
  const wireMass = WIRE[d.coil.wire].rho * der.wireLength * Math.PI * (d.coil.wireDiameter / 2) ** 2
  const coil = WIRE_PRICE[d.coil.wire] * wireMass + 800 + 200 * d.coil.layers + FORMER_PRICE[d.coil.former]
  const sur = SURROUND_PRICE[d.suspension.surround] * Math.max(0.2, (d.diaphragm.effectiveDiameter / 0.14) ** 2) + 300
  const ring = d.motor.shortingRing ? 1_500 * (d.coil.diameter / 0.025) : 0
  const ferro = d.motor.ferrofluid ? 500 : 0
  return magnet + steelFrame + cone + coil + sur + ring + ferro + 2_000
}

/** 유닛 한 개 원가 [원] */
export function driverCost(info: DriverInfo): number {
  return info.designed ? designedDriverCost(info.model, info.designed) : libraryDriverCost(info.model)
}

/** 크로스오버 소자 원가 [원] */
export function partCost(p: SpeakerScene['network']['parts'][number]): number {
  if (p.kind === 'C') return 300 + 220 * p.farads * 1e6 // 폴리프로필렌 필름 µF 당
  if (p.kind === 'L') return 700 + WIRE_PRICE.copper * inductorMass(p.henries, p.dcr) // 공심 코일: 감기 + 구리 무게
  return 350 // 10 W 시멘트 저항
}

function connectorCost(c: Connector): { label: string; cost: number } | null {
  if (c.kind === 'port') {
    const x = c.crossSection
    const perim = x.shape === 'round' ? Math.PI * x.diameter : 2 * (x.width + x.height)
    return { label: `포트 ${c.name}`, cost: 500 + 15_000 * perim * c.length }
  }
  if (c.kind === 'pr') return { label: `PR ${c.name}`, cost: 3_000 + 60_000 * c.frameDiameter ** 2 + 2_000 * c.addedMass * 10 }
  if (c.kind === 'horn') return { label: `혼 ${c.name}`, cost: 3_000 + 25_000 * hornArea(c.spec) }
  if (c.horn) return { label: `혼 (${c.name})`, cost: 3_000 + 25_000 * hornArea(c.horn.spec) }
  return null
}

/** 원가 내역 (한 짝) */
export function costBreakdown(scene: SpeakerScene, drivers: readonly DriverInfo[] = driverInfos(scene)): CostBreakdown {
  const lines: { label: string; cost: number }[] = []
  const push = (label: string, cost: number) => {
    lines.push({ label, cost: won(cost) })
    return won(cost)
  }
  let drv = 0
  for (const d of drivers) drv += push(d.name, driverCost(d))

  let xo = 0
  const parts = scene.network.parts
  const nC = parts.filter((p) => p.kind === 'C')
  const nL = parts.filter((p) => p.kind === 'L')
  const nR = parts.filter((p) => p.kind === 'R')
  if (nC.length) xo += push(`필름 콘덴서 ${nC.length}개 (${(nC.reduce((a, p) => a + p.farads, 0) * 1e6).toFixed(1)} µF)`, nC.reduce((a, p) => a + partCost(p), 0))
  if (nL.length) xo += push(`공심 코일 ${nL.length}개 (${(nL.reduce((a, p) => a + p.henries, 0) * 1e3).toFixed(2)} mH)`, nL.reduce((a, p) => a + partCost(p), 0))
  if (nR.length) xo += push(`저항 ${nR.length}개`, nR.reduce((a, p) => a + partCost(p), 0))
  if (parts.length) xo += push('크로스오버 기판', 1_200 + 80 * parts.length)

  let cab = 0
  for (const e of scene.enclosures) {
    cab += push(`상자 판재 ${e.name} (MDF ${(e.wall * 1000).toFixed(0)} mm)`, MDF_PRICE * panelVolume(e))
    cab += push(`가공·마감 ${e.name}`, 3_000 + FINISH_PRICE * outerArea(e))
  }
  const holes = scene.connectors.length
  if (holes) cab += push(`구멍 가공 ${holes}개`, 500 * holes)
  for (const ch of scene.chambers) {
    if (!ch.fill) continue
    let V = 0
    try {
      V = chamberVolume(scene, ch.id)
    } catch {
      V = 0
    }
    const kg = ch.fill.packingDensity * ch.fill.fraction * V
    if (kg > 0) cab += push(`흡음재 (${ch.id})`, 200 + FILL_PRICE[ch.fill.material] * kg)
  }
  for (const c of scene.connectors) {
    const x = connectorCost(c)
    if (x) cab += push(x.label, x.cost)
  }
  for (const g of scene.grilles ?? []) {
    if (!g.attached) continue
    const A = grilleArea(g)
    if (g.material.material === 'goldMesh') {
      // 순금 메쉬: 0.6 mm 두께 × 막힌 몫 41 % × 19.3 g/cm³
      const grams = A * (g.material.thickness ?? 0.6e-3) * (1 - (g.material.openArea ?? 0.59)) * 19.3e6
      cab += push(`그릴 ${g.name} (순금 ${grams.toFixed(0)} g)`, 1_500 + GOLD_PRICE_PER_G * grams)
    } else cab += push(`그릴 ${g.name}`, 1_500 + (GRILLE_PRICE[g.material.material] ?? 20_000) * A)
  }
  const active = isActive(scene)
  cab += push(active ? '입력 단자 (전원·XLR)' : '스피커 단자', active ? 4_000 : 1_500)

  let elec = 0
  const ch = scene.network.channels ?? []
  if (active) {
    // 채널 앰프 출력 = 그 채널이 구동하는 유닛 정격 (모르면 50 W)
    const watts = ch.map((c) => channelWatts(scene, c.node))
    watts.forEach((w, i) => (elec += push(`D 급 앰프 ${ch[i].name} (${w.toFixed(0)} W)`, 3_000 + 40 * w)))
    elec += push(`DSP (${ch.length} 채널)`, 15_000 + 2_000 * ch.length)
    elec += push('전원부', 8_000 + 25 * watts.reduce((a, w) => a + w, 0))
  }

  let labor = 0
  labor += push('조립', 6_000 + 1_500 * scene.connectors.length + 200 * parts.length)
  labor += push('측정 검사', 5_000 + (active ? 5_000 : 0))

  const total = drv + xo + cab + elec + labor
  return { drivers: drv, crossover: xo, cabinet: cab, electronics: elec, labor, total, lines }
}

/** 액티브 채널이 구동하는 유닛 정격 합 [W] */
function channelWatts(scene: SpeakerScene, node: string): number {
  let w = 0
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    const m = scene.driverModels.find((x) => x.id === c.modelId)
    if (!m) continue
    // 채널 노드가 단자에 바로 닿는 유닛만 (채널 뒤 패시브 소자를 거치는 유닛은 모름 → 아래 50 W)
    const lf = c.terminals.plus === node || c.terminals.minus === node
    const hf = c.hfTerminals?.plus === node || c.hfTerminals?.minus === node
    if (lf) w += m.nonlinear?.powerRating ?? designedOf(m)?.derived.powerRating ?? 50
    if (hf) w += m.coaxial?.nonlinear?.powerRating ?? 30
  }
  return w > 0 ? w : 50
}
