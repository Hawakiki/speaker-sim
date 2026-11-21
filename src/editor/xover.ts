/**
 * 크로스오버 "자동 설계" 도우미 — 드라이버 하나(웨이)의 필터망을 sim/crossover.ts 헬퍼로 만든다. 순수 함수.
 *   앰프 노드 ─ 래더(로우패스: 직렬 L 먼저 / 하이패스: 직렬 C 먼저) ─ [L-pad] ─ 드라이버 + 단자
 *   밴드패스(3웨이 미드): 하이패스 래더(fc) 다음에 로우패스 래더(fcHigh) 를 잇는다. 두 래더가 서로 부하가 되므로
 *   두 차단이 가까우면 (fcHigh/fc < 약 4) 계산한 곡선과 어긋난다 — 응답 그래프로 확인.
 *   (선택) Zobel: 드라이버 + 단자 ─ Rz ─ Cz ─ gnd   (Rz = Re, Cz = Le/Re² → Re + jωLe 부하가 순저항 Re 로 보임)
 * 설계 R 은 공칭 임피던스 (기본: 드라이버 Re). 코일 DCR·커패시터 ESR 은 예제와 같은 근사값.
 */
import { XO_CAP_ESR, XO_DCR_PER_HENRY } from '../scene/examples'
import type { CrossoverPart, DriverConnector, SpeakerScene } from '../scene/types'
import { designHighPass, designLowPass, lPad, zobel, type Alignment } from '../sim/crossover'
import { allIds, networkNodes, uniqueId } from './ops'

export type WayFilter = 'lowpass' | 'highpass' | 'bandpass'

export interface WayDesign {
  readonly connectorId: string
  readonly filter: WayFilter
  readonly alignment: Alignment
  readonly order: number
  /** 차단 주파수 [Hz] (밴드패스는 아래쪽 = 하이패스 차단) */
  readonly fc: number
  /** 밴드패스 위쪽 차단 = 로우패스 차단 [Hz] (다른 필터는 무시) */
  readonly fcHigh: number
  /** 공칭 임피던스 [Ω] (래더·L-pad 설계 R) */
  readonly R: number
  /** L-pad 감쇠 [dB] (0 = 없음) */
  readonly lpadDb: number
  /** 드라이버 단자에 Zobel (모델 Re, Le) */
  readonly zobel: boolean
  /** 극성 반전 (+ 단자를 gnd 에) */
  readonly inverted: boolean
}

/** 정렬별 가능한 차수 (crossover.normalizedDenominator 와 같음) */
export const ORDERS: Readonly<Record<Alignment, readonly number[]>> = {
  butterworth: [1, 2, 3, 4],
  'linkwitz-riley': [2, 4],
  bessel: [2],
}

/** 차단 주파수 범위 [Hz] */
export const FC_RANGE = [20, 20000] as const
/** L-pad 범위 [dB] */
export const LPAD_RANGE = [0, 30] as const

function driverOf(scene: SpeakerScene, id: string): DriverConnector {
  const c = scene.connectors.find((x) => x.id === id)
  if (!c || c.kind !== 'driver') throw new Error(`드라이버 ${id} 가 없습니다`)
  return c
}

function modelTs(scene: SpeakerScene, c: DriverConnector) {
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) throw new Error(`${c.name}: 드라이버 모델 ${c.modelId} 가 없습니다`)
  return m.ts
}

/** 드라이버 역할에 맞는 시작값: 트위터 → 하이패스 3 kHz, 미드레인지 → 밴드패스 500 Hz–3 kHz + Zobel, 나머지 → 로우패스 + Zobel. R = Re */
export function defaultWayDesign(scene: SpeakerScene, connectorId: string): WayDesign {
  const c = driverOf(scene, connectorId)
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  const tweeter = m?.role === 'tweeter'
  const mid = m?.role === 'midrange'
  return {
    connectorId,
    filter: tweeter ? 'highpass' : mid ? 'bandpass' : 'lowpass',
    alignment: 'linkwitz-riley',
    order: 2,
    fc: tweeter ? 3000 : mid ? 500 : 2500,
    fcHigh: 3000,
    R: m?.ts.Re ?? 8,
    lpadDb: 0,
    zobel: !tweeter,
    inverted: c.terminals.plus === 'gnd',
  }
}

/**
 * 이 드라이버 "전용" 소자: 단자 노드에서 출발해 앰프 노드·gnd 를 지나지 않고 닿는 노드에 붙은 소자.
 * 다른 드라이버의 단자 노드가 거기 있으면 (망 공유) 자동 설계가 무엇을 바꿔야 할지 모르므로 Error.
 */
export function ownedParts(scene: SpeakerScene, connectorId: string): Set<string> {
  const c = driverOf(scene, connectorId)
  const amp = scene.network.ampNode
  const stop = (n: string) => n === amp || n === 'gnd'
  const seen = new Set<string>()
  const queue = [c.terminals.plus, c.terminals.minus].filter((n) => !stop(n))
  while (queue.length > 0) {
    const n = queue.pop() as string
    if (seen.has(n)) continue
    seen.add(n)
    for (const p of scene.network.parts)
      if (p.a === n || p.b === n) {
        const o = p.a === n ? p.b : p.a
        if (!stop(o) && !seen.has(o)) queue.push(o)
      }
  }
  for (const o of scene.connectors)
    if (o.kind === 'driver' && o.id !== c.id && [o.terminals.plus, o.terminals.minus].some((t) => seen.has(t)))
      throw new Error(`${c.name} 의 망을 ${o.name} 와(과) 같이 쓰고 있어 자동 설계를 할 수 없습니다. 소자를 직접 고치세요`)
  return new Set(scene.network.parts.filter((p) => seen.has(p.a) || seen.has(p.b)).map((p) => p.id))
}

/** 설계값 검사 */
export function checkWayDesign(d: WayDesign): void {
  if (!ORDERS[d.alignment].includes(d.order)) throw new Error(`이 정렬은 ${ORDERS[d.alignment].join(', ')}차만 됩니다`)
  if (!(d.fc >= FC_RANGE[0] && d.fc <= FC_RANGE[1])) throw new Error(`차단 주파수는 ${FC_RANGE[0]}~${FC_RANGE[1]} Hz 입니다`)
  if (d.filter === 'bandpass') {
    if (!(d.fcHigh >= FC_RANGE[0] && d.fcHigh <= FC_RANGE[1])) throw new Error(`위쪽 차단 주파수는 ${FC_RANGE[0]}~${FC_RANGE[1]} Hz 입니다`)
    if (!(d.fcHigh > d.fc)) throw new Error('밴드패스의 위쪽 차단 주파수는 아래쪽보다 높아야 합니다')
  }
  if (!(Number.isFinite(d.R) && d.R > 0)) throw new Error('공칭 임피던스는 0 보다 커야 합니다')
  if (!(d.lpadDb >= LPAD_RANGE[0] && d.lpadDb <= LPAD_RANGE[1])) throw new Error(`L-pad 는 ${LPAD_RANGE[0]}~${LPAD_RANGE[1]} dB 입니다`)
}

/**
 * 웨이 하나를 새로 설계: 그 드라이버 전용 소자를 지우고 새 망을 만든 뒤 단자를 잇는다.
 * 노드 이름: `${id}.1`, `${id}.2`… (마지막이 + 단자), 소자 id: `${id}-L1`, `${id}-C2`, `${id}-Rs`… (장면 안 유일).
 */
export function designWay(scene: SpeakerScene, d: WayDesign): SpeakerScene {
  checkWayDesign(d)
  const c = driverOf(scene, d.connectorId)
  const ts = modelTs(scene, c)
  const owned = ownedParts(scene, c.id)
  const kept = scene.network.parts.filter((p) => !owned.has(p.id))
  const base: SpeakerScene = { ...scene, network: { ...scene.network, parts: kept } }

  const ids = allIds(base)
  const used = new Set(networkNodes(base))
  for (const o of scene.connectors) if (o.kind === 'driver') [o.terminals.plus, o.terminals.minus].forEach((t) => used.add(t))
  let k = 0
  const node = () => {
    let n: string
    do n = `${c.id}.${++k}`
    while (used.has(n))
    used.add(n)
    return n
  }
  const partId = (suffix: string) => {
    const id = uniqueId(ids, `${c.id}-${suffix}`)
    ids.add(id)
    return id
  }

  const parts: CrossoverPart[] = []
  const L = (a: string, b: string, h: number, tag: string): CrossoverPart => ({
    id: partId(tag),
    kind: 'L',
    a,
    b,
    henries: h,
    dcr: XO_DCR_PER_HENRY * h,
  })
  const C = (a: string, b: string, f: number, tag: string): CrossoverPart => ({ id: partId(tag), kind: 'C', a, b, farads: f, esr: XO_CAP_ESR })
  const R = (a: string, b: string, ohms: number, tag: string): CrossoverPart => ({ id: partId(tag), kind: 'R', a, b, ohms })

  // 소스 쪽부터 소자 순서: 밴드패스는 하이패스(fc) → 로우패스(fcHigh)
  const elements =
    d.filter === 'lowpass'
      ? designLowPass(d.alignment, d.order, d.fc, d.R).elements
      : d.filter === 'highpass'
        ? designHighPass(d.alignment, d.order, d.fc, d.R).elements
        : [
            ...designHighPass(d.alignment, d.order, d.fc, d.R).elements,
            ...designLowPass(d.alignment, d.order, d.fcHigh, d.R).elements,
          ]
  let cur = scene.network.ampNode
  elements.forEach((el, i) => {
    const tag = `${el.type}${i + 1}`
    if (el.position === 'series') {
      const next = node()
      parts.push(el.type === 'L' ? L(cur, next, el.value, tag) : C(cur, next, el.value, tag))
      cur = next
    } else parts.push(el.type === 'L' ? L(cur, 'gnd', el.value, tag) : C(cur, 'gnd', el.value, tag))
  })
  if (d.lpadDb > 0) {
    const pad = lPad(d.lpadDb, d.R)
    const next = node()
    parts.push(R(cur, next, pad.series, 'Rs'), R(next, 'gnd', pad.parallel, 'Rp'))
    cur = next
  }
  if (d.zobel && ts.Le > 0) {
    const z = zobel(ts.Re, ts.Le, 1)
    const mid = node()
    parts.push(R(cur, mid, z.R, 'Rz'), C(mid, 'gnd', z.C, 'Cz'))
  }
  // 1차 하이패스 + L-pad 없음처럼 마지막 직렬 소자가 없으면 cur = 앰프 노드일 수 없음 (래더 첫 소자는 항상 직렬)
  const terminals = d.inverted ? { plus: 'gnd', minus: cur } : { plus: cur, minus: 'gnd' }
  return {
    ...base,
    network: { ...base.network, parts: [...kept, ...parts] },
    connectors: base.connectors.map((x) => (x.id === c.id ? { ...c, terminals } : x)),
  }
}
