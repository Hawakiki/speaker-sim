/**
 * 에디터 ↔ 현실성 모듈 (src/realism) 연결: 장면 부품 → RealismInput (SI) → evaluateRealism.
 *   드라이버: 모델 T/S (physics.sceneDriver 와 같은 값) + 프레임 지름 + 진동판 재질 (있으면). 동축 유닛은 LF·HF 를 따로 평가 (HF 는 프레임 없음)
 *   PR: 장면 값 그대로 (개수 1 — 장면에서는 PR 하나가 연결체 하나)
 *   포트: 단면 + 관 길이, 개수 1. 상자는 안쪽 챔버의 순부피 + 그 칸의 실제 안쪽 치수 (cellBounds)
 *   진동축: 장착면 법선이 위/아래 (±y 면, y 칸막이) 면 'vertical' → 자기 무게 처짐을 판정, 아니면 'horizontal'
 *   혼: 드라이버 앞 혼·압축 드라이버는 LF 보고서에 hornFindings 를 합치고, 혼 통로는 따로 한 항목
 * 응답 판정 (편심·포트 속도) 은 넣지 않는다 — 응답 그래프가 따로 보여 준다.
 */
import { boxVolume, cellBounds, chamberVolume, enclosureOf, mountPose } from '../scene/geometry'
import type { Connector, DriverModel, Side, SpeakerScene } from '../scene/types'
import { evaluateRealismWithDiaphragm, hornFindings, realismGrade, realismScore } from '../realism/evaluate'
import type { SceneResponse } from '../scene/physics'
import { STANDARD_AIR, type Air } from '../sim/air'
import { amplifierOutputResistance, sourceImpedance as cableSourceImpedance } from '../sim/cable'
import { Complex } from '../sim/complex'
import type { ImpedanceFn } from '../sim/mna'
import type { AnyFinding, Grade, MountAxis, RealismInput, RealismInputWithDiaphragm, RealismReport } from '../realism/types'
import { orphanGroups, seriesLc, seriesLcText } from './orphanXover'
import { grilleRealism } from './grille/realism'

export interface RealismItem {
  /** 연결체 id (동축 HF 는 `${id}#hf`) */
  readonly key: string
  readonly connectorId: string
  /** 화면 이름 ("동축 유닛 HF") */
  readonly label: string
  readonly report: RealismReport<AnyFinding>
  /** 그릴 항목이면 그릴 id (connectorId 대신 이것을 고른다) */
  readonly grilleId?: string
}

/** 장착 진동축 방향: 법선의 세로 성분이 크면 세로 (yaw 는 Y 축 회전이라 ±y 면·y 칸막이만 해당) */
export function mountAxis(scene: SpeakerScene, c: Connector): MountAxis {
  return Math.abs(mountPose(scene, c).normal[1]) > 0.5 ? 'vertical' : 'horizontal'
}

/** 부품 안쪽 공기 방: B면이 챔버면 그것, 아니면 A면 (칸막이·뒤집힌 배치) */
function innerChamber(c: Connector): string | null {
  const pick = (s: Side) => (s.kind === 'chamber' ? s.chamberId : null)
  return pick(c.sideB) ?? pick(c.sideA)
}

function boxOf(scene: SpeakerScene, chamberId: string | null): RealismInput['box'] {
  if (!chamberId) return undefined
  const ch = scene.chambers.find((x) => x.id === chamberId)
  if (!ch) return undefined
  const b = cellBounds(enclosureOf(scene, ch.enclosureId), ch.cell)
  const size: [number, number, number] = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  if (!(boxVolume(b) > 0)) return undefined
  return { Vb: chamberVolume(scene, chamberId), innerSize: size }
}

/** 드라이버 모델 → 현실성 입력 (LF 또는 동축 HF) */
export function driverRealismInput(m: DriverModel, way: 'lf' | 'hf', axis: MountAxis): RealismInputWithDiaphragm {
  if (way === 'hf') {
    if (!m.coaxial) throw new Error(`${m.name}: 동축 유닛이 아닙니다`)
    const x = m.coaxial
    return { driver: { ...x.ts, axis, diaphragm: x.diaphragm }, ...(x.material ? { diaphragm: { ...x.material, shape: x.diaphragm } } : {}) }
  }
  return {
    driver: { ...m.ts, frameDiameter: m.geometry.frameDiameter, axis, diaphragm: m.geometry.diaphragm },
    ...(m.material ? { diaphragm: { ...m.material, shape: m.geometry.diaphragm } } : {}),
  }
}

/** 부품 하나의 현실성 (동축은 LF·HF 2개, 계산할 수 없으면 []) */
export function connectorRealism(scene: SpeakerScene, c: Connector): RealismItem[] {
  let axis: MountAxis
  try {
    axis = mountAxis(scene, c)
  } catch {
    return []
  }
  switch (c.kind) {
    case 'driver': {
      const m = scene.driverModels.find((x) => x.id === c.modelId)
      if (!m) return []
      // 혼·압축 드라이버: 혼 규칙 (입 크기, 압축비, 혼 없는 압축 드라이버) 을 LF 보고서에 합친다
      const base = evaluateRealismWithDiaphragm(driverRealismInput(m, 'lf', axis))
      const horn = c.horn || m.compression ? hornFindings({ horn: c.horn?.spec, Sd: m.ts.Sd, compression: m.compression }) : []
      const lf: RealismItem = {
        key: c.id,
        connectorId: c.id,
        label: m.coaxial ? `${c.name} LF` : c.name,
        report: withFindings(base, horn),
      }
      if (!m.coaxial) return [lf]
      return [lf, { key: `${c.id}#hf`, connectorId: c.id, label: `${c.name} HF`, report: evaluateRealismWithDiaphragm(driverRealismInput(m, 'hf', axis)) }]
    }
    case 'pr': {
      const input: RealismInput = {
        pr: {
          Sd: c.Sd,
          Mmd: c.Mmd,
          Cms: c.Cms,
          Qms: c.Qms,
          addedMass: c.addedMass,
          Xmax: c.Xmax,
          count: 1,
          frameDiameter: c.frameDiameter,
          axis,
        },
        box: safeBox(scene, c),
      }
      return [{ key: c.id, connectorId: c.id, label: c.name, report: evaluateRealismWithDiaphragm(input) }]
    }
    case 'port': {
      const input: RealismInput = { port: { ...c.crossSection, length: c.length, count: 1 }, box: safeBox(scene, c) }
      return [{ key: c.id, connectorId: c.id, label: c.name, report: evaluateRealismWithDiaphragm(input) }]
    }
    case 'horn':
      // 혼 통로: 입 크기 대비 차단 (길이·접음은 기하 검사 몫)
      return [{ key: c.id, connectorId: c.id, label: c.name, report: withFindings({ score: 100, grade: '현실적', findings: [] }, hornFindings({ horn: c.spec })) }]
  }
}

const SEVERITY_RANK = { impossible: 0, major: 1, minor: 2, info: 3 } as const

/** 보고서에 발견을 더하고 점수·등급을 다시 계산 (없으면 그대로) */
function withFindings(r: RealismReport<AnyFinding>, extra: readonly AnyFinding[]): RealismReport<AnyFinding> {
  if (extra.length === 0) return r
  const findings = [...r.findings, ...extra].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
  const score = realismScore(findings)
  return { score, grade: realismGrade(score, findings), findings }
}

function safeBox(scene: SpeakerScene, c: Connector): RealismInput['box'] {
  try {
    return boxOf(scene, innerChamber(c))
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// 장면 단위: 앰프가 보는 임피던스 최저값
// ---------------------------------------------------------------------------

/**
 * |Z|min 기준 [Ω]: 2 Ω 미만 = 흔치 않음 (가정용 앰프 대부분이 4 Ω, 좋아야 2 Ω 까지 안정 규격),
 * 1 Ω 미만 = 비현실적 (1 Ω 안정 카오디오 모노블록 밖 — 전류·발열·보호 회로가 버티지 못함)
 */
export const LOAD_LIMITS = { minor: 2, major: 1 } as const
/** 판정 대역 [Hz] */
export const LOAD_BAND = [20, 20000] as const
/** |Z|min 주파수와 직렬 LC 공진 주파수가 이 비율 안이면 원인 후보 (±10 %) */
export const LC_MATCH = 0.1

export interface LoadFinding {
  readonly id: string
  readonly severity: 'minor' | 'major'
  /** 액티브 채널 id (패시브 null) */
  readonly channelId: string | null
  /** "앰프" 또는 채널 이름 */
  readonly label: string
  /** 최저 |Z| [Ω] 과 그 주파수 [Hz] */
  readonly zMin: number
  readonly fAt: number
  /** 그 주파수 전류 [A RMS] = Vg / |Z + Zs| */
  readonly current: number
  /** 소스 임피던스 크기 |Zs| [Ω] (앰프 출력 저항 + 케이블) */
  readonly sourceOhms: number
  /** 전압 분배 손실 [dB] = 20·log10(|Z| / |Z + Zs|) (≤ 0) */
  readonly lossDb: number
  readonly message: string
  readonly detail: string
}

/** 직렬 s × 병렬 p 배선 제안: s·p = n 이고 Re·s/p 가 4~8 Ω 가운데 (≈ 5.7 Ω) 에 가장 가까운 것 */
export function seriesParallel(n: number, Re: number): { s: number; p: number; ohms: number } | null {
  let best: { s: number; p: number; ohms: number } | null = null
  for (let s = 1; s <= n; s++) {
    if (n % s !== 0) continue
    const p = n / s
    const ohms = (Re * s) / p
    if (!best || Math.abs(Math.log(ohms / Math.sqrt(32))) < Math.abs(Math.log(best.ohms / Math.sqrt(32)))) best = { s, p, ohms }
  }
  return best && best.s > 1 ? best : null
}

const f2 = (x: number) => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2))

/**
 * 앰프 (액티브면 채널마다) 가 보는 |Z| 최저값 판정. 응답 결과가 필요하다.
 * 소스 임피던스 Zs = 앰프 출력 저항 8/DF (+ 케이블 직렬 임피던스) — physics.buildSceneCircuit 과 같은 식.
 */
export function loadFindings(scene: SpeakerScene, r: SceneResponse, air: Air = STANDARD_AIR): LoadFinding[] {
  const zs: ImpedanceFn | number = scene.drive.cable
    ? cableSourceImpedance(scene.drive.cable, scene.drive.amplifier, air)
    : amplifierOutputResistance(scene.drive.amplifier.dampingFactor)
  const Zs = (w: number) => (typeof zs === 'number' ? new Complex(zs, 0) : zs(w))
  const Vg = scene.drive.voltage
  const channels = scene.network.channels ?? []
  const targets =
    channels.length > 0
      ? channels.flatMap((ch) => (r.channels[ch.id] ? [{ id: ch.id, label: `채널 "${ch.name}"`, node: ch.node, mag: r.channels[ch.id].impedanceMag, ph: r.channels[ch.id].impedancePhase }] : []))
      : [{ id: null, label: '앰프', node: scene.network.ampNode, mag: r.impedanceMag, ph: r.impedancePhase }]
  const out: LoadFinding[] = []
  for (const t of targets) {
    let k = -1
    for (let i = 0; i < r.freqs.length; i++) {
      if (r.freqs[i] < LOAD_BAND[0] || r.freqs[i] > LOAD_BAND[1]) continue
      if (k < 0 || t.mag[i] < t.mag[k]) k = i
    }
    if (k < 0) continue
    const z = t.mag[k]
    if (!(z < LOAD_LIMITS.minor)) continue
    const w = 2 * Math.PI * r.freqs[k]
    const zl = Complex.polar(z, t.ph[k])
    const s = Zs(w)
    const tot = zl.add(s).abs()
    const current = Vg / tot
    const lossDb = 20 * Math.log10(z / tot)
    const severity = z < LOAD_LIMITS.major ? 'major' : 'minor'
    // 이 노드에 바로 달린 드라이버 웨이 수 → 직렬-병렬 제안 (모두 같은 Re 라고 보고 첫 웨이 Re)
    const ways = scene.connectors.flatMap((c) => {
      if (c.kind !== 'driver') return []
      const m = scene.driverModels.find((x) => x.id === c.modelId)
      const res: number[] = []
      if ([c.terminals.plus, c.terminals.minus].includes(t.node) && m) res.push(m.ts.Re)
      if (c.hfTerminals && [c.hfTerminals.plus, c.hfTerminals.minus].includes(t.node) && m?.coaxial) res.push(m.coaxial.ts.Re)
      return res
    })
    const sp = ways.length > 1 ? seriesParallel(ways.length, ways[0]) : null
    // 원인 후보: 이 노드에서 gnd 로 가는 직렬 LC 중 공진이 |Z|min 주파수 ±10 % 안 (가까운 순)
    const lcs = seriesLc(scene, t.node)
      .filter((x) => Math.abs(x.f0 / r.freqs[k] - 1) <= LC_MATCH)
      .sort((a, b) => Math.abs(Math.log(a.f0 / r.freqs[k])) - Math.abs(Math.log(b.f0 / r.freqs[k])))
    const ghostIds = new Set(orphanGroups(scene).flatMap((g) => g.parts.map((p) => p.id)))
    const ghost = lcs.some((x) => ghostIds.has(x.l.id) && ghostIds.has(x.c.id))
    const fix =
      lcs.length > 0
        ? ` 원인 후보: ${lcs.map((x) => seriesLcText(scene, x)).join(', ')}.${
            ghost
              ? ' 연결된 드라이버가 없는 가지입니다. 문제 목록에서 "지우기" 를 누르세요.'
              : ' L·C 사이 노드에 드라이버나 저항이 있는지 확인하세요.'
          }`
        : sp
          ? ` 직렬-병렬로 이으세요: ${ways.length}개면 ${sp.s} 직렬 × ${sp.p} 병렬 ≈ ${f2(sp.ohms)} Ω 입니다.`
          : ' 드라이버를 직렬로 묶거나 임피던스가 높은 유닛을 쓰세요.'
    const head = `${t.label}가 보는 임피던스가 ${f2(r.freqs[k])} Hz 에서 ${f2(z)} Ω 까지 내려갑니다.`
    const message =
      severity === 'major'
        ? `${head} 1 Ω 안정 카오디오 앰프 밖의 값입니다. ${Vg} V 에서 ${f2(current)} A 가 흐르고, 소스 ${f2(s.abs())} Ω 과 전압 분배로 ${f2(-lossDb)} dB 를 잃습니다.${fix}`
        : `${head} 많은 앰프가 2 Ω 까지만 안정합니다. ${Vg} V 에서 ${f2(current)} A, 분배 손실 ${f2(-lossDb)} dB 입니다.${fix}`
    out.push({
      id: `load.${t.id ?? 'amp'}`,
      severity,
      channelId: t.id,
      label: t.label,
      zMin: z,
      fAt: r.freqs[k],
      current,
      sourceOhms: s.abs(),
      lossDb,
      message,
      detail: `|Z|min = ${f2(z)} Ω @ ${f2(r.freqs[k])} Hz, |Zs| = ${f2(s.abs())} Ω (8/DF${scene.drive.cable ? ' + 케이블' : ''}), I = Vg/|Z + Zs|, 손실 = 20·log10(|Z|/|Z + Zs|)`,
    })
  }
  return out
}

/** 등급 나쁜 순서 (0 = 현실적) */
export const GRADE_RANK: Readonly<Record<Grade, number>> = { 현실적: 0, '조금 의심': 1, 비현실적: 2, 불가능: 3 }

export interface SceneRealismSummary {
  readonly items: readonly RealismItem[]
  /** 가장 나쁜 등급 (평가한 부품이 없으면 null) */
  readonly worst: Grade | null
  /** 그 등급인 항목 수 */
  readonly worstCount: number
}

/** 장면 전체: 부품별 평가 + 가장 나쁜 등급과 그 개수 */
export function sceneRealism(scene: SpeakerScene): SceneRealismSummary {
  // 붙은 그릴도 부품처럼 평가 (떼어 둔 그릴은 계산에서 빠지므로 판정도 뺀다)
  const items = [
    ...scene.connectors.flatMap((c) => connectorRealism(scene, c)),
    ...(scene.grilles ?? []).filter((g) => g.attached).flatMap((g) => grilleRealism(scene, g)),
  ]
  if (items.length === 0) return { items, worst: null, worstCount: 0 }
  let worst: Grade = '현실적'
  for (const it of items) if (GRADE_RANK[it.report.grade] > GRADE_RANK[worst]) worst = it.report.grade
  return { items, worst, worstCount: items.filter((it) => it.report.grade === worst).length }
}
