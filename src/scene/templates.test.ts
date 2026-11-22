import { describe, expect, it } from 'vitest'
import { spinAxes } from '../editor/directivity/compute'
import { importSceneJson } from '../editor/persist'
import { sceneRealism } from '../editor/realism'
import { responseFreqs } from '../editor/response/compute'
import { crossoverView } from '../editor/response/crossoverView'
import { assignSlots, colorIds } from '../editor/response/series'
import { wayCards } from '../editor/wayCards'
import { STANDARD_AIR as air } from '../sim/air'
import { EXAMPLE_SCENES, TEMPLATE_SCENES } from './examples'
import { simulateScene, solveScene } from './physics'
import { spinorama } from './spinorama'

describe('직접 튜닝한 작품 (템플릿)', () => {
  it('예제 목록에 들어 있고 이름이 겹치지 않는다', () => {
    for (const t of TEMPLATE_SCENES) expect(EXAMPLE_SCENES).toContain(t)
    const names = EXAMPLE_SCENES.map((s) => s.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it.each(TEMPLATE_SCENES.map((s) => [s.name, s] as const))('%s: 에디터 가져오기 검증 통과, 모든 부품 현실성 "불가능" 아님', (_n, s) => {
    const r = importSceneJson(JSON.stringify(s))
    expect(r.ok ? [] : r.errors).toEqual([])
    for (const it of sceneRealism(s).items) expect(it.report.grade, it.label).not.toBe('불가능')
  })

  // 템플릿은 "잘 만든 예" 라서 물리가 바뀌어 품질이 무너지면 알아채도록 지킨다 (튜닝 기준 = 자유 공간 + 회절)
  it.each(TEMPLATE_SCENES.map((s) => [s.name, s] as const))('%s: 교차점 경고 없음, 청취창 300 Hz–10 kHz 표준편차 < 1.2 dB', (_n, s) => {
    const f = responseFreqs('audible')
    const r = simulateScene(s, f, air, { space: 'freeSpace', diffraction: true })
    const v = crossoverView(s, r, wayCards(s), assignSlots(new Map(), colorIds(s)))
    expect(v.crosses.length).toBeGreaterThan(0)
    expect(v.crosses.map((c) => c.warning ?? null)).toEqual(v.crosses.map(() => null))
    const ax = spinAxes(s)!
    const lw = spinorama(solveScene(s, f, air), { center: ax.center, forward: ax.forward, up: [0, 1, 0] }).listeningWindow
    const ii = [...f.keys()].filter((i) => f[i] >= 300 && f[i] <= 10000)
    const m = ii.reduce((a, i) => a + lw[i], 0) / ii.length
    const sd = Math.sqrt(ii.reduce((a, i) => a + (lw[i] - m) ** 2, 0) / ii.length)
    expect(sd).toBeLessThan(1.2)
  }, 60_000)
})
