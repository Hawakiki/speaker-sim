/**
 * 에디터 ↔ 현실성 모듈 (src/realism) 연결: 장면 부품 → RealismInput (SI) → evaluateRealism.
 *   드라이버: 모델 T/S (physics.sceneDriver 와 같은 값) + 프레임 지름. 동축 유닛은 LF·HF 를 따로 평가 (HF 는 프레임 없음)
 *   PR: 장면 값 그대로 (개수 1 — 장면에서는 PR 하나가 연결체 하나)
 *   포트: 단면 + 관 길이, 개수 1. 상자는 안쪽 챔버의 순부피 + 그 칸의 실제 안쪽 치수 (cellBounds)
 *   진동축: 장착면 법선이 위/아래 (±y 면, y 칸막이) 면 'vertical' → 자기 무게 처짐을 판정, 아니면 'horizontal'
 * 응답 판정 (편심·포트 속도) 은 넣지 않는다 — 응답 그래프가 따로 보여 준다.
 */
import { boxVolume, cellBounds, chamberVolume, enclosureOf, mountPose } from '../scene/geometry'
import type { Connector, DriverModel, Side, SpeakerScene } from '../scene/types'
import { evaluateRealism } from '../realism/evaluate'
import type { Grade, MountAxis, RealismInput, RealismReport } from '../realism/types'

export interface RealismItem {
  /** 연결체 id (동축 HF 는 `${id}#hf`) */
  readonly key: string
  readonly connectorId: string
  /** 화면 이름 ("동축 유닛 HF") */
  readonly label: string
  readonly report: RealismReport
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
export function driverRealismInput(m: DriverModel, way: 'lf' | 'hf', axis: MountAxis): RealismInput {
  if (way === 'hf') {
    if (!m.coaxial) throw new Error(`${m.name}: 동축 유닛이 아닙니다`)
    return { driver: { ...m.coaxial.ts, axis } }
  }
  return { driver: { ...m.ts, frameDiameter: m.geometry.frameDiameter, axis } }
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
      const lf: RealismItem = {
        key: c.id,
        connectorId: c.id,
        label: m.coaxial ? `${c.name} LF` : c.name,
        report: evaluateRealism(driverRealismInput(m, 'lf', axis)),
      }
      if (!m.coaxial) return [lf]
      return [lf, { key: `${c.id}#hf`, connectorId: c.id, label: `${c.name} HF`, report: evaluateRealism(driverRealismInput(m, 'hf', axis)) }]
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
      return [{ key: c.id, connectorId: c.id, label: c.name, report: evaluateRealism(input) }]
    }
    case 'port': {
      const input: RealismInput = { port: { ...c.crossSection, length: c.length, count: 1 }, box: safeBox(scene, c) }
      return [{ key: c.id, connectorId: c.id, label: c.name, report: evaluateRealism(input) }]
    }
  }
}

function safeBox(scene: SpeakerScene, c: Connector): RealismInput['box'] {
  try {
    return boxOf(scene, innerChamber(c))
  } catch {
    return undefined
  }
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
  const items = scene.connectors.flatMap((c) => connectorRealism(scene, c))
  if (items.length === 0) return { items, worst: null, worstCount: 0 }
  let worst: Grade = '현실적'
  for (const it of items) if (GRADE_RANK[it.report.grade] > GRADE_RANK[worst]) worst = it.report.grade
  return { items, worst, worstCount: items.filter((it) => it.report.grade === worst).length }
}
