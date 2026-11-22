import { describe, expect, it } from 'vitest'
import { TWO_WAY_SEALED } from '../scene/examples'
import { simulateScene } from '../scene/physics'
import { STANDARD_AIR } from '../sim/air'
import { logFrequencies } from '../sim/sweep'
import { defaultActiveWays, defaultCrossovers, designActive } from './dspOps'
import { applyOrphanCleanup, orphanCleanup, orphanGroups } from './orphanXover'

const toActive = () => {
  const ways = defaultActiveWays(TWO_WAY_SEALED)
  return designActive(TWO_WAY_SEALED, { ways, crossovers: defaultCrossovers(ways.length), alignment: 'linkwitz-riley', order: 4 })
}

describe('액티브 설계 뒤 예전 패시브 소자 정리', () => {
  it('패시브 장면 그대로면 정리할 것 없음', () => {
    expect(orphanCleanup(TWO_WAY_SEALED)).toBeNull()
  })

  it('패시브 2웨이 → 액티브 자동 설계: 예전 소자 전부와 그것만 물던 "앰프 1" 채널이 후보', () => {
    const s = toActive()
    const plan = orphanCleanup(s)
    expect(plan).not.toBeNull()
    expect(new Set(plan!.parts.map((p) => p.id))).toEqual(new Set(TWO_WAY_SEALED.network.parts.map((p) => p.id)))
    expect(plan!.channels.map((c) => c.node)).toEqual([TWO_WAY_SEALED.network.ampNode])
  })

  it('정리하면 유령 가지·빈 채널이 사라지고 소리는 그대로', () => {
    const s = toActive()
    const clean = applyOrphanCleanup(s, orphanCleanup(s)!)
    expect(orphanGroups(clean)).toEqual([])
    expect(orphanCleanup(clean)).toBeNull()
    expect(clean.network.parts).toEqual([])
    expect(clean.network.channels!.length).toBe(s.network.channels!.length - 1)
    const f = logFrequencies(20, 20000, 6)
    const a = simulateScene(s, f, STANDARD_AIR)
    const b = simulateScene(clean, f, STANDARD_AIR)
    for (let i = 0; i < f.length; i++) expect(b.splDb[i]).toBeCloseTo(a.splDb[i], 9)
  })
})
