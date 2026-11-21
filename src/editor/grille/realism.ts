/**
 * 그릴 현실성 (규칙 숫자는 src/realism/rules.ts RULES.grille, 투과는 src/scene/grille.ts).
 *   막힌 판 (통나무·유리): 1 kHz 정면 손실 ≥ 6 dB → major "소리가 막힘"
 *   순금 메쉬: info "음향은 금속 메쉬와 같음" (감점 없음)
 * 점수·등급은 공통 규칙 (realismScore·realismGrade) 그대로.
 */
import { fmt, realismGrade, realismScore } from '../../realism/evaluate'
import { RULES } from '../../realism/rules'
import type { GrilleFinding } from '../../realism/types'
import { STANDARD_AIR, type Air } from '../../sim/air'
import { GRILLE_MATERIALS, insertionLossDb, resolveGrilleMaterial } from '../../scene/grille'
import type { Grille, SpeakerScene } from '../../scene/types'
import type { RealismItem } from '../realism'

/** 그릴 하나의 발견 (없으면 []) */
export function grilleFindings(g: Grille, air: Air = STANDARD_AIR): GrilleFinding[] {
  const r = RULES.grille
  const mat = g.material.material
  const info = GRILLE_MATERIALS[mat]
  const out: GrilleFinding[] = []
  if ((r.blockedMaterials as readonly string[]).includes(mat)) {
    const layer = resolveGrilleMaterial(g.material)
    const loss = insertionLossDb(layer, r.blockedAtHz, g.standoff, air)
    if (loss >= r.blockedDb) {
      const m = (info.density ?? 0) * layer.thickness
      out.push({
        id: 'grille.blocked',
        rule: 'grilleBlocked',
        target: 'grille.material',
        inputs: ['grille.material', 'grille.thickness'],
        severity: 'major',
        value: -loss,
        unit: 'dB',
        typicalRange: null,
        message: `소리가 막힘 (1 kHz −${fmt(loss)} dB). ${info.name}은 구멍이 없어 판이 떨려야만 소리가 나갑니다.`,
        detail: `질량 법칙 T₀ = 1/(1 + jωm/2ρc), 면밀도 m = ${fmt(m)} kg/m² (${fmt(layer.thickness * 1000)} mm), ${r.blockedAtHz} Hz 정면`,
      })
    }
  }
  if ((r.noEffect as readonly string[]).includes(mat)) {
    out.push({
      id: 'grille.noEffect',
      rule: 'grilleNoEffect',
      target: 'grille.material',
      inputs: ['grille.material'],
      severity: 'info',
      value: 0,
      unit: 'dB',
      typicalRange: null,
      message: `음향은 금속 메쉬와 같음. ${info.name}는 실제로 만들 수 있지만 구멍 모양이 같으면 소리도 같습니다.`,
      detail: '투과는 구멍 크기·열린 비율·두께로만 정해진다 (Maa 식) — 금속 종류 (밀도) 는 들어가지 않음',
    })
  }
  return out
}

/** 인스펙터·장면 요약용 항목 (발견이 없어도 점수 100 항목 하나) */
export function grilleRealism(_scene: SpeakerScene, g: Grille): RealismItem[] {
  const findings = grilleFindings(g)
  const score = realismScore(findings)
  return [{ key: `grille:${g.id}`, connectorId: g.id, grilleId: g.id, label: g.name, report: { score, grade: realismGrade(score, findings), findings } }]
}
