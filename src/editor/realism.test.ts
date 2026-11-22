import { describe, expect, it } from 'vitest'
import { DOWNFIRING_SUB, DRIVER_LIBRARY, EXAMPLE_SCENES, HIDDEN_WOOFER_COAX, ISOBARIC_TUNNEL_SUB, TWO_WAY_SEALED } from '../scene/examples'
import { chamberVolume } from '../scene/geometry'
import { evaluateRealism, evaluateRealismWithDiaphragm } from '../realism/evaluate'
import { STANDARD_AIR } from '../sim/air'
import { simulateScene } from '../scene/physics'
import { logFrequencies } from '../sim/sweep'
import { DEFAULT_CABLE } from './model'
import { addConnector, addEnclosure, updateDrive } from './ops'
import { connectorRealism, GRADE_RANK, loadFindings, mountAxis, sceneRealism, seriesParallel } from './realism'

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
    // 같은 입력을 직접 만든 평가와 결과가 완전히 같음 (진동판 재질은 LF·HF 각자 것)
    if (!m.material || !m.coaxial.material) throw new Error('cx110 재질')
    expect(items[0].report).toEqual(
      evaluateRealismWithDiaphragm({ driver: { ...m.ts, frameDiameter: 0.13, axis: 'horizontal' }, diaphragm: { ...m.material, shape: 'cone' } }),
    )
    expect(items[1].report).toEqual(
      evaluateRealismWithDiaphragm({ driver: { ...m.coaxial.ts, axis: 'horizontal' }, diaphragm: { ...m.coaxial.material, shape: m.coaxial.diaphragm } }),
    )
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

  it('앰프 부하: 6.5" 우퍼 42개 병렬 → |Z|min ≈ Re/42, major, 분배 손실 ≈ 5 dB, 7 직렬 × 6 병렬 제안', () => {
    let s = addEnclosure({ ...TWO_WAY_SEALED, enclosures: [], chambers: [], connectors: [], driverModels: [], network: { ampNode: 'amp', parts: [] } }, {
      id: 'wall',
      size: [1.3, 1.7, 0.4],
    })
    for (let k = 0; k < 42; k++) s = addConnector(s, { template: { kind: 'driver', modelId: 'pb165' }, target: { kind: 'face', enclosureId: 'wall', face: '+z' } })
    s = updateDrive(s, { dampingFactor: 100, cable: DEFAULT_CABLE })
    expect(s.connectors).toHaveLength(42)
    const r = simulateScene(s, logFrequencies(20, 20000, 3), STANDARD_AIR)
    const [f] = loadFindings(s, r)
    expect(f.severity).toBe('major')
    // 보이스코일 42개 병렬의 직류 한계 Re/42 = 0.133 Ω. 최저 |Z| 는 그보다 조금 큼 (Le·운동 임피던스), 10 % 안
    expect(f.zMin).toBeGreaterThan(5.6 / 42)
    expect(f.zMin).toBeLessThan((5.6 / 42) * 1.1)
    // 소스 = 8/100 = 0.08 Ω + 구리 2.5 mm² 왕복 6 m ≈ 0.041 Ω
    expect(f.sourceOhms).toBeGreaterThan(0.115)
    expect(f.sourceOhms).toBeLessThan(0.13)
    expect(f.lossDb).toBeLessThan(-4.5)
    expect(f.lossDb).toBeGreaterThan(-6.5)
    expect(f.current).toBeCloseTo(2.83 / (f.zMin * 10 ** (-f.lossDb / 20)), 6)
    expect(f.message).toContain('7 직렬 × 6 병렬 ≈ 6.5 Ω')
    expect(seriesParallel(42, 5.6)).toEqual({ s: 7, p: 6, ohms: (5.6 * 7) / 6 })
    // 예제: 아이소배릭 (3.4 Ω 서브 2개 병렬 ≈ 1.7 Ω) 만 minor + 2 직렬 제안, 나머지는 경고 없음
    for (const ex of EXAMPLE_SCENES) {
      const fs = loadFindings(ex, simulateScene(ex, logFrequencies(20, 20000, 3), STANDARD_AIR))
      if (ex === ISOBARIC_TUNNEL_SUB) {
        expect(fs.map((x) => x.severity)).toEqual(['minor'])
        expect(fs[0].message).toContain('2 직렬 × 1 병렬 ≈ 6.8 Ω')
      } else expect(fs).toEqual([])
    }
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

describe('리본·AMT (진동판 형태를 현실성 규칙에 넘김)', () => {
  it.each(['rb60', 'amt25'])('2웨이 트위터 자리의 %s: 현실적 (재질 없는 AMT 도 RULES.ribbon 범위로)', (id) => {
    const m = DRIVER_LIBRARY.find((x) => x.id === id)!
    const s = {
      ...TWO_WAY_SEALED,
      connectors: TWO_WAY_SEALED.connectors.map((c) => (c.id === 'tweeter' ? { ...c, modelId: id } : c)),
      driverModels: [TWO_WAY_SEALED.driverModels[0], m],
    }
    const [item] = connectorRealism(s, conn(s, 'tweeter'))
    expect(item.report.grade, item.report.findings.map((f) => f.id).join()).toBe('현실적')
  })
})
