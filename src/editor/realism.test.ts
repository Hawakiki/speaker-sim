import { describe, expect, it } from 'vitest'
import { DOWNFIRING_SUB, EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, TWO_WAY_SEALED } from '../scene/examples'
import { chamberVolume } from '../scene/geometry'
import { evaluateRealism } from '../realism/evaluate'
import { STANDARD_AIR } from '../sim/air'
import { addConnector } from './ops'
import { connectorRealism, GRADE_RANK, mountAxis, sceneRealism } from './realism'

const conn = (s: typeof TWO_WAY_SEALED, id: string) => {
  const c = s.connectors.find((x) => x.id === id)
  if (!c) throw new Error(id)
  return c
}

describe('에디터 현실성: 부품 → evaluateRealism 입력', () => {
  it('동축 유닛: LF (모델 T/S + 프레임) 와 HF (coaxial T/S, 프레임 없음) 를 따로, 앞면이라 horizontal', () => {
    const items = connectorRealism(HIDDEN_WOOFER_COAX, conn(HIDDEN_WOOFER_COAX, 'coax'))
    expect(items.map((x) => [x.key, x.label])).toEqual([
      ['coax', '동축 유닛 LF'],
      ['coax#hf', '동축 유닛 HF'],
    ])
    const m = HIDDEN_WOOFER_COAX.driverModels.find((x) => x.id === 'cx110')
    if (!m?.coaxial) throw new Error('cx110')
    // 같은 입력을 직접 만든 평가와 결과가 완전히 같음 (기존 evaluateRealism 결과 불변)
    expect(items[0].report).toEqual(evaluateRealism({ driver: { ...m.ts, frameDiameter: 0.13, axis: 'horizontal' } }))
    expect(items[1].report).toEqual(evaluateRealism({ driver: { ...m.coaxial.ts, axis: 'horizontal' } }))
  })

  it('진동축: y 칸막이에 단 숨은 우퍼는 vertical (처짐 판정이 "모름" info 가 아님)', () => {
    const w = conn(HIDDEN_WOOFER_COAX, 'woofer1')
    expect(mountAxis(HIDDEN_WOOFER_COAX, w)).toBe('vertical')
    expect(mountAxis(HIDDEN_WOOFER_COAX, conn(HIDDEN_WOOFER_COAX, 'coax'))).toBe('horizontal')
    const ids = connectorRealism(HIDDEN_WOOFER_COAX, w)[0].report.findings.map((f) => f.id)
    expect(ids).not.toContain('driver.sag.unknown')
  })

  it('PR: 위/아래 면이면 세로 처짐 판정 (x = m·g·Cms), 앞면이면 처짐 없음', () => {
    // 무거운 진동판 + 말랑한 서스펜션: (60 + 100) g × 9.81 × 2 mm/N = 3.14 mm = Xmax 8 mm 의 39 % → major (≥ 35 %)
    const pr = { kind: 'pr', Sd: 0.0214, Mmd: 0.06, Cms: 2e-3, Qms: 10, addedMass: 0.1, Xmax: 0.008, frameDiameter: 0.21 } as const
    const up = addConnector(DOWNFIRING_SUB, { id: 'prUp', template: pr, target: { kind: 'face', enclosureId: 'box', face: '+y' } })
    const sag = connectorRealism(up, conn(up, 'prUp'))[0].report.findings.find((f) => f.rule === 'sag')
    expect(sag?.id).toBe('pr.sag.vertical')
    expect(sag?.severity).toBe('major')
    expect(sag?.value).toBeCloseTo(0.16 * 9.80665 * 2e-3 * 1e3, 9)
    const front = addConnector(DOWNFIRING_SUB, { id: 'prF', template: pr, target: { kind: 'face', enclosureId: 'box', face: '+z' } })
    expect(connectorRealism(front, conn(front, 'prF'))[0].report.findings.some((f) => f.rule === 'sag')).toBe(false)
    // PR 상자 부피 = 안쪽 챔버 순부피: 값 = Vap/Vb, Vap = ρc²·Sd²·Cms
    const vap = connectorRealism(up, conn(up, 'prUp'))[0].report.findings.find((f) => f.id === 'pr.vap.saturated')
    const { rho, c } = STANDARD_AIR
    expect(vap?.value).toBeCloseTo((rho * c * c * 0.0214 ** 2 * 2e-3) / chamberVolume(up, 'main'), 9)
  })

  it('포트: 상자 안쪽 실제 치수로 관 맞춤 판정 (추정 치수면 info, 실제 치수면 minor)', () => {
    // 2웨이 상자 안쪽 최대 치수 = 340 − 2·18 = 304 mm. 관 500 mm + 지름 50 mm = 550 mm → 1.8배 (< 2) → minor
    const tpl = { kind: 'port', crossSection: { shape: 'round', diameter: 0.05 }, length: 0.5 } as const
    const s = addConnector(TWO_WAY_SEALED, { id: 'p', template: tpl, target: { kind: 'face', enclosureId: 'box', face: '-z' } })
    const fit = connectorRealism(s, conn(s, 'p'))[0].report.findings.find((f) => f.id === 'port.fit')
    expect(fit?.severity).toBe('minor')
    expect(fit?.detail).toContain('최대 내부 치수 30.4 cm')
    const est = evaluateRealism({ port: { ...tpl.crossSection, length: 0.5, count: 1 }, box: { Vb: chamberVolume(s, 'main') } })
    expect(est.findings.find((f) => f.id === 'port.fit')?.severity).toBe('info')
  })

  it('장면 요약: 가장 나쁜 등급과 그 개수, 모든 예제에서 계산됨', () => {
    for (const s of EXAMPLE_SCENES) {
      const r = sceneRealism(s)
      const n = s.connectors.reduce((k, c) => k + (c.kind === 'driver' && s.driverModels.find((m) => m.id === c.modelId)?.coaxial ? 2 : 1), 0)
      expect(r.items).toHaveLength(n)
      expect(r.worst).not.toBeNull()
      const worst = Math.max(...r.items.map((x) => GRADE_RANK[x.report.grade]))
      expect(r.worst && GRADE_RANK[r.worst]).toBe(worst)
      expect(r.worstCount).toBe(r.items.filter((x) => GRADE_RANK[x.report.grade] === worst).length)
    }
  })
})
