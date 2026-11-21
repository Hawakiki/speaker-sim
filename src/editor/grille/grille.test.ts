import { describe, expect, it } from 'vitest'
import { EXAMPLE_SCENES, TWO_WAY_SEALED } from '../../scene/examples'
import { polygonSelfIntersects, polygonArea, outlinePolygon } from '../../scene/grille'
import type { Grille, GrilleMaterialId, SpeakerScene } from '../../scene/types'
import { addFromLibrary, LIBRARY } from '../library'
import { allIds, deleteEnclosure, duplicateEnclosure } from '../ops'
import { exportScene, importSceneJson } from '../persist'
import { grilleProblems, grilleWarnings, sceneProblems } from '../problems'
import { sceneRealism } from '../realism'
import { validSelection } from '../selection'
import {
  addGrille,
  applyShapePreset,
  deleteGrille,
  formatPointsMm,
  GRILLE_DEFAULTS,
  MATERIAL_ORDER,
  moveGrille,
  parsePointsMm,
  setGrilleAttached,
  setGrilleMaterial,
  SHAPE_PRESET_LABEL,
  updateGrille,
  updateGrilleMaterial,
  type ShapePreset,
} from './ops'
import { grilleFindings } from './realism'

/** 2웨이 예제 앞면 (+z, 0.2 × 0.34 m) 에 기본 그릴 */
function withGrille(s: SpeakerScene = TWO_WAY_SEALED): { scene: SpeakerScene; id: string } {
  return addGrille(s, 'box', '+z')
}

const grilleOf = (s: SpeakerScene, id: string): Grille => s.grilles!.find((g) => g.id === id)!

describe('그릴 만들기', () => {
  it('기본값: 면 전체를 덮는 둥근 사각, 천, 깊이·폭 15 mm, 붙어 있음', () => {
    const { scene, id } = withGrille()
    const g = grilleOf(scene, id)
    expect(g.shape).toEqual({ kind: 'rect', width: 0.2, height: 0.34, cornerRadius: GRILLE_DEFAULTS.cornerRadius })
    expect(g.material).toEqual({ material: 'cloth' })
    expect(g.standoff).toBe(0.015)
    expect(g.frameWidth).toBe(0.015)
    expect(g.attached).toBe(true)
    expect(grilleProblems(scene)).toEqual([])
    expect(allIds(scene).has(id)).toBe(true)
  })

  it('라이브러리 "그릴" 항목: 선택한 면에 달고 그릴을 고른다', () => {
    const item = LIBRARY.find((i) => i.kind === 'grille')!
    const r = addFromLibrary(TWO_WAY_SEALED, item, { kind: 'enclosure', id: 'box', face: '+z' })
    expect(r.selection?.kind).toBe('grille')
    expect(r.scene.grilles).toHaveLength(1)
    expect(validSelection(r.scene, r.selection)).toEqual(r.selection)
  })

  it('지우기·떼기·상자 삭제·복제', () => {
    const { scene, id } = withGrille()
    expect(deleteGrille(scene, id).grilles).toEqual([])
    expect(grilleOf(setGrilleAttached(scene, id, false), id).attached).toBe(false)
    expect(deleteEnclosure(scene, 'box').grilles).toEqual([])
    const dup = duplicateEnclosure(scene, 'box', 'box2')
    expect(dup.grilles).toHaveLength(2)
    expect(new Set(dup.grilles!.map((g) => g.id)).size).toBe(2)
    expect(dup.grilles![1].enclosureId).toBe('box2')
  })
})

describe('형상 규칙 (면 밖·꼬임·개구)', () => {
  it('면 밖으로 키우면 거부', () => {
    const { scene, id } = withGrille()
    expect(() => updateGrille(scene, id, { shape: { kind: 'rect', width: 0.3, height: 0.34, cornerRadius: 0 } })).toThrow(/면 밖/)
  })

  it('꼬인 다각형 (나비넥타이) 거부, 점 3개 미만 거부', () => {
    const { scene, id } = withGrille()
    const bow: [number, number][] = [[-0.05, -0.05], [0.05, 0.05], [0.05, -0.05], [-0.05, 0.05]]
    expect(() => updateGrille(scene, id, { shape: { kind: 'polygon', points: bow } })).toThrow(/교차/)
    expect(() => updateGrille(scene, id, { shape: { kind: 'polygon', points: [[0, 0], [0.01, 0]] } })).toThrow(/3개/)
  })

  it('프레임 폭이 너무 넓으면 (열린 곳 없음) 거부, 둥글기 > 깊이도 거부', () => {
    const { scene, id } = withGrille()
    expect(() => updateGrille(scene, id, { frameWidth: 0.1 })).toThrow(/구멍이 없/)
    expect(() => updateGrille(scene, id, { frameEdgeRadius: 0.02 })).toThrow(/둥글기/)
  })

  it('이동은 면 안으로 자른다', () => {
    const { scene, id } = withGrille()
    const small = updateGrille(scene, id, { shape: { kind: 'ellipse', width: 0.1, height: 0.1 } })
    const moved = moveGrille(small, id, [1, 1])
    const g = grilleOf(moved, id)
    expect(g.center[0]).toBeCloseTo(0.05, 9)
    expect(g.center[1]).toBeCloseTo(0.12, 9)
    expect(grilleProblems(moved)).toEqual([])
  })

  it.each(Object.keys(SHAPE_PRESET_LABEL) as ShapePreset[])('프리셋 %s: 면 안·꼬임 없음·열린 곳 있음', (preset) => {
    const { scene, id } = withGrille()
    const next = applyShapePreset(scene, id, preset)
    expect(grilleProblems(next)).toEqual([])
    const g = grilleOf(next, id)
    const outer = outlinePolygon(g.shape)
    expect(polygonSelfIntersects(outer)).toBe(false)
    expect(polygonArea(outer)).toBeGreaterThan(0)
  })

  it('별은 오목 다각형 (넓이 < 볼록 껍질)', () => {
    const { scene, id } = withGrille()
    const g = grilleOf(applyShapePreset(scene, id, 'star'), id)
    expect(g.shape.kind).toBe('polygon')
    const pts = g.shape.kind === 'polygon' ? g.shape.points : []
    const r = Math.max(...pts.map((p) => Math.hypot(p[0], p[1])))
    // 정오각형 (꼭짓점 반지름 r) 넓이보다 작음
    expect(polygonArea(pts)).toBeLessThan(((5 / 2) * r * r * Math.sin((2 * Math.PI) / 5)))
  })

  it('점 글자 왕복 (mm), 잘못된 줄은 줄 번호와 함께 거부', () => {
    const pts: [number, number][] = [[0, 0], [0.05, 0], [0.025, 0.04]]
    expect(parsePointsMm(formatPointsMm(pts))).toEqual(pts)
    expect(() => parsePointsMm('0, 0\n10 x\n5, 5')).toThrow(/2번째 줄/)
  })

  it('재질·선택 치수: 열린 비율은 타공판·메쉬·나무 살만, null 이면 기본값', () => {
    const { scene, id } = withGrille()
    expect(() => updateGrilleMaterial(scene, id, { openArea: 0.3 })).toThrow(/쓰지 않습니다/)
    const perf = updateGrilleMaterial(setGrilleMaterial(scene, id, 'perforatedSteel'), id, { openArea: 0.2, holeSize: 0.0015 })
    expect(grilleOf(perf, id).material).toEqual({ material: 'perforatedSteel', openArea: 0.2, holeSize: 0.0015 })
    const reset = updateGrilleMaterial(perf, id, { openArea: null, holeSize: null })
    expect(grilleOf(reset, id).material).toEqual({ material: 'perforatedSteel' })
    // 재질을 바꾸면 선택 치수는 비운다
    expect(grilleOf(setGrilleMaterial(perf, id, 'metalMesh'), id).material).toEqual({ material: 'metalMesh' })
  })
})

describe('저장', () => {
  it('그릴 장면 왕복 (별 모양 순금 메쉬 + 치수, 떼어 둔 폼)', () => {
    let { scene, id } = withGrille()
    scene = applyShapePreset(scene, id, 'star')
    scene = updateGrilleMaterial(setGrilleMaterial(scene, id, 'goldMesh'), id, { openArea: 0.5, holeSize: 0.0012, thickness: 0.0008 })
    const second = addGrille(scene, 'box', '-z')
    scene = setGrilleAttached(setGrilleMaterial(second.scene, second.id, 'sculptedFoam'), second.id, false)
    expect(importSceneJson(exportScene(scene))).toEqual({ ok: true, scene })
  })

  it('이전 파일 (grilles 없음) 은 그대로, 나쁜 그릴은 이유와 함께 거부', () => {
    const r = importSceneJson(exportScene(TWO_WAY_SEALED))
    expect(r.ok && r.scene.grilles).toBeUndefined()
    const { scene } = withGrille()
    const bad = JSON.parse(exportScene(scene))
    bad.grilles[0].material.material = 'unobtainium'
    const e = importSceneJson(JSON.stringify(bad))
    expect(e.ok).toBe(false)
    expect(!e.ok && e.errors[0]).toMatch(/grilles\[0\]\.material\.material/)
    // 모양은 맞지만 면 밖 → 엄격 가져오기는 거부, 자동 저장 복구 (strict false) 는 허용
    const out = JSON.parse(exportScene(scene))
    out.grilles[0].center = [0.5, 0]
    expect(importSceneJson(JSON.stringify(out)).ok).toBe(false)
    expect(importSceneJson(JSON.stringify(out), false).ok).toBe(true)
  })
})

describe('문제·경고', () => {
  it('면 밖 그릴은 계산을 막는 문제 (그릴 id 로 시작)', () => {
    const { scene, id } = withGrille()
    const g = grilleOf(scene, id)
    const s2 = { ...scene, grilles: [{ ...g, center: [0.2, 0] as const }] }
    const pr = sceneProblems(s2)
    expect(pr.some((m) => m.startsWith(`${id}:`) && m.includes('면 밖'))).toBe(true)
  })

  it('프레임이 진동판을 일부 가리면 경고 (계산은 그대로)', () => {
    const { scene, id } = withGrille()
    // 트위터 (v = 0.1, Sd 반경 ≈ 12.5 mm) 가 위쪽 안쪽 모서리 (v = 0.17 − 폭) 에 걸리게 폭 60 mm
    const s2 = updateGrille(scene, id, { frameWidth: 0.06 })
    const w = grilleWarnings(s2)
    expect(w.some((x) => x.connectorId === 'tweeter' && x.kind === 'partial')).toBe(true)
    expect(sceneProblems(s2)).toEqual([])
    // 폭 80 mm: 트위터 가운데가 프레임 밑
    const s3 = updateGrille(scene, id, { frameWidth: 0.08 })
    expect(grilleWarnings(s3).some((x) => x.connectorId === 'tweeter' && x.kind === 'covered')).toBe(true)
    // 떼어 두면 경고 없음
    expect(grilleWarnings(setGrilleAttached(s2, id, false))).toEqual([])
  })
})

describe('현실성', () => {
  it('통나무·유리: major "소리가 막힘 (1 kHz −XX dB)", 순금 메쉬: info, 나머지: 판정 없음', () => {
    const { scene, id } = withGrille()
    for (const m of MATERIAL_ORDER) {
      const f = grilleFindings(grilleOf(setGrilleMaterial(scene, id, m), id))
      if (m === 'solidWood' || m === 'glass') {
        expect(f.map((x) => x.severity)).toEqual(['major'])
        expect(f[0].message).toMatch(/^소리가 막힘 \(1 kHz −\d+(\.\d+)? dB\)/)
        expect(f[0].value).toBeLessThan(-30)
      } else if (m === 'goldMesh') {
        expect(f.map((x) => x.severity)).toEqual(['info'])
        expect(f[0].message).toContain('음향은 금속 메쉬와 같음')
      } else expect(f).toEqual([])
    }
  })

  it('예제 장면에 막히지 않는 그릴 (천·폼·타공·메쉬·순금·나무 살) 을 달아도 현실성 등급이 그대로', () => {
    const ok: GrilleMaterialId[] = ['cloth', 'sculptedFoam', 'perforatedSteel', 'metalMesh', 'goldMesh', 'woodSlats']
    for (const ex of EXAMPLE_SCENES) {
      const base = sceneRealism(ex)
      for (const m of ok) {
        let s = ex
        for (const e of ex.enclosures) {
          const r = addGrille(s, e.id, '+z')
          s = setGrilleMaterial(r.scene, r.id, m)
        }
        const sum = sceneRealism(s)
        expect(sum.worst, `${ex.name} + ${m}`).toBe(base.worst)
      }
    }
  })

  it('떼어 둔 그릴은 현실성 요약에서 빠진다', () => {
    const { scene, id } = withGrille()
    const wood = setGrilleMaterial(scene, id, 'solidWood')
    expect(sceneRealism(wood).items.some((it) => it.grilleId === id)).toBe(true)
    expect(sceneRealism(setGrilleAttached(wood, id, false)).items.some((it) => it.grilleId === id)).toBe(false)
  })
})
