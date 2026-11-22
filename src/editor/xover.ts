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
import { allIds, networkNodes, terminalPairs, uniqueId, type DriverWay } from './ops'

/** none = 필터 없음 (앰프에 바로, L-pad·Zobel 만 가능) */
export type WayFilter = 'none' | 'lowpass' | 'highpass' | 'bandpass'

export interface WayDesign {
  readonly connectorId: string
  /** 동축 유닛이면 'lf' (콘) / 'hf' (돔). 기본 'lf' */
  readonly way?: DriverWay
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

/** 웨이의 T/S·역할 (동축 HF 는 coaxial 부분) */
function wayModel(scene: SpeakerScene, c: DriverConnector, way: DriverWay) {
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) throw new Error(`${c.name}: 드라이버 모델 ${c.modelId} 가 없습니다`)
  if (way === 'lf') return { ts: m.ts, role: m.role }
  if (!m.coaxial || !c.hfTerminals) throw new Error(`${c.name} 은(는) 동축 유닛이 아닙니다`)
  return { ts: m.coaxial.ts, role: m.coaxial.role }
}

function wayTerminals(c: DriverConnector, way: DriverWay) {
  const t = way === 'hf' ? c.hfTerminals : c.terminals
  if (!t) throw new Error(`${c.name} 은(는) 동축 유닛이 아닙니다`)
  return t
}

/**
 * 드라이버 역할에 맞는 시작값: 트위터 → 하이패스 3 kHz, 미드레인지 → 밴드패스 500 Hz–3 kHz + Zobel, 나머지 → 로우패스 + Zobel. R = Re.
 * 동축 유닛: LF 는 로우패스 3 kHz (바로 위에서 HF 에 넘김), HF 는 coaxial.role 로 (보통 트위터 → 하이패스).
 */
export function defaultWayDesign(scene: SpeakerScene, connectorId: string, way: DriverWay = 'lf'): WayDesign {
  const c = driverOf(scene, connectorId)
  const { ts, role } = wayModel(scene, c, way)
  const coaxLf = way === 'lf' && c.hfTerminals !== undefined
  const tweeter = role === 'tweeter'
  const mid = role === 'midrange' && !coaxLf
  return {
    connectorId,
    way,
    filter: tweeter ? 'highpass' : mid ? 'bandpass' : 'lowpass',
    alignment: 'linkwitz-riley',
    order: 2,
    fc: tweeter ? 3000 : mid ? 500 : coaxLf ? 3000 : 2500,
    fcHigh: 3000,
    R: ts.Re,
    lpadDb: 0,
    zobel: !tweeter,
    inverted: wayTerminals(c, way).plus === 'gnd',
  }
}

/**
 * 이 웨이 "전용" 소자: 단자 노드에서 출발해 앰프 노드·gnd 를 지나지 않고 닿는 노드에 붙은 소자.
 * 다른 웨이 (다른 드라이버, 같은 동축의 다른 쪽) 단자 노드가 거기 있으면 (망 공유) 자동 설계가 무엇을 바꿔야 할지 모르므로 Error.
 */
export function ownedParts(scene: SpeakerScene, connectorId: string, way: DriverWay = 'lf'): Set<string> {
  const c = driverOf(scene, connectorId)
  const mine = wayTerminals(c, way)
  const amp = scene.network.ampNode
  const stop = (n: string) => n === amp || n === 'gnd'
  const seen = new Set<string>()
  const queue = [mine.plus, mine.minus].filter((n) => !stop(n))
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
    for (const t of terminalPairs(o)) {
      if (t === mine) continue
      if ([t.plus, t.minus].some((n) => seen.has(n))) {
        const who = o.id === c.id ? `같은 유닛의 ${way === 'lf' ? 'HF' : 'LF'}` : o.name
        throw new Error(`${c.name} 의 망을 ${who} 와(과) 같이 쓰고 있어 자동 설계를 할 수 없습니다. 소자를 직접 고치세요`)
      }
    }
  return new Set(scene.network.parts.filter((p) => seen.has(p.a) || seen.has(p.b)).map((p) => p.id))
}

/** 설계값 검사 */
export function checkWayDesign(d: WayDesign): void {
  if (d.filter !== 'none' && !ORDERS[d.alignment].includes(d.order))
    throw new Error(`이 정렬은 ${ORDERS[d.alignment].join(', ')}차만 됩니다`)
  if (d.filter !== 'none' && !(d.fc >= FC_RANGE[0] && d.fc <= FC_RANGE[1])) throw new Error(`차단 주파수는 ${FC_RANGE[0]}~${FC_RANGE[1]} Hz 입니다`)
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
 * 동축 HF 웨이 (d.way = 'hf') 는 `${id}.hf.1`, `${id}.hf-C1` 처럼 이름 앞에 .hf 를 붙이고 hfTerminals 를 잇는다. 패시브 장면만.
 */
export function designWay(scene: SpeakerScene, d: WayDesign): SpeakerScene {
  checkWayDesign(d)
  if ((scene.network.channels ?? []).length > 0) throw new Error('액티브 장면에서는 패시브 자동 설계를 쓸 수 없습니다. 액티브 자동 설계를 쓰세요')
  const way = d.way ?? 'lf'
  const c = driverOf(scene, d.connectorId)
  const { ts } = wayModel(scene, c, way)
  const owned = ownedParts(scene, c.id, way)
  // 노드·소자 이름 앞부분: 동축 HF 는 `${id}.hf`
  const prefix = way === 'hf' ? `${c.id}.hf` : c.id
  const kept = scene.network.parts.filter((p) => !owned.has(p.id))
  const base: SpeakerScene = { ...scene, network: { ...scene.network, parts: kept } }

  const ids = allIds(base)
  const used = new Set(networkNodes(base))
  for (const o of scene.connectors) for (const t of terminalPairs(o)) [t.plus, t.minus].forEach((n) => used.add(n))
  let k = 0
  const node = () => {
    let n: string
    do n = `${prefix}.${++k}`
    while (used.has(n))
    used.add(n)
    return n
  }
  const partId = (suffix: string) => {
    const id = uniqueId(ids, `${prefix}-${suffix}`)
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
    d.filter === 'none'
      ? []
      : d.filter === 'lowpass'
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
  // 필터 없음·L-pad 없음이면 cur = 앰프 노드 (드라이버가 앰프에 바로). 래더 첫 소자는 항상 직렬
  const terminals = d.inverted ? { plus: 'gnd', minus: cur } : { plus: cur, minus: 'gnd' }
  return {
    ...base,
    network: { ...base.network, parts: [...kept, ...parts] },
    connectors: base.connectors.map((x) => (x.id === c.id ? (way === 'hf' ? { ...c, hfTerminals: terminals } : { ...c, terminals }) : x)),
  }
}
