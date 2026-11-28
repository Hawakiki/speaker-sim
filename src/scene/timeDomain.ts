/**
 * 장면 → 축약 시간 영역 모델 (비선형 엔진) + 선형 보정.
 *
 * 축약 모델 = buildSceneCircuit 의 집중 정수 부분을 그대로, 주파수 의존 소자는 저주파에서 맞는 집중 정수로 바꾼다:
 *   크로스오버 R·L+DCR·C+ESR, 앰프 소스 (DF 저항, 케이블은 R(20 Hz) + L(1 kHz) 맞춤), 액티브 DSP (쌍선형 2차 구간,
 *     채널 지연은 뺌 — 아래 보정이 맡음), 드라이버 Re·Le·L2‖R2·Bl·Mmd·Rms·Cms·Sd (브레이크업 링 → 강체),
 *   방사 임피던스 → 질량 M ‖ 저항 Rp:  M = Im Z(ω₀)/ω₀,  Rp = M²ω₀²/Re Z(ω₀)  (ka₀ = 0.05) — 저주파 공기 질량과
 *     방사 저항 ρω²/(2πc) 가 정확, 고주파는 Rp (피스톤 1.44·ρc/S) 로 수렴,
 *   챔버: C₀ = V/(ρc²) ‖ 흡음재 (aC₀ 직렬 τ/(aC₀) — boxFill 의 C(ω) = C₀(1 + a/(1 + jωτ)) 와 정확히 같음) ‖ 누설 RaL,
 *   포트: 관 → 질량 ρ(L + Δ안)/S + 난류 손실 (비선형) + 입구 방사,  혼: 질량 ρ∫dx/S ‖ 목 저항 ρc/S_목 (차단 위에서 저항),
 *   압축 드라이버: 챔버 Vc/(ρc²) 분로 + 위상 플러그 질량, PR: 질량·저항·Cms·Sd² + 비선형 스프링.
 * 시간 영역으로 옮기기 어려운 선형 부분 (브레이크업 링, 혼·포트 전송선, 주파수 의존 방사, DSP 워핑·지연) 은 보정으로:
 *   K_j(f) = [전체 선형 모델의 방사체 j 음압 기여 / Vg] / [축약 모델 선형화 체적속도 U_red,j / 입력 1 V]
 *   청취점 음압 = Σ_j K_j ⊗ u_j(t)  (u_j = 엔진 출력). 작은 신호에서 K_j·U_red,j = 전체 모델 기여 그대로 → simulateScene 과 같다.
 * 방사체 순서·정체는 buildSceneCircuit probes.radiators 와 같다 (wayId·side 로 맞춤).
 */
import { designCoilFailC } from '../design/parts'
import { STANDARD_AIR, type Air } from '../sim/air'
import { fillRelaxationTime } from '../sim/boxFill'
import { amplifierOutputResistance, sourceImpedance as cableSourceImpedance } from '../sim/cable'
import { coneRadius, movingMassWithoutAir, suspensionResistance, type Driver } from '../sim/driver'
import {
  hornAcousticMass,
  hornMouthArea,
  hornMouthImpedance,
  hornThroatArea,
  openEndMass,
} from '../sim/horn'
import { GND, type ImpedanceFn } from '../sim/mna'
import { resolveNonlinearity, type DriverNonlinearity, type NonlinearInput } from '../sim/nonlinear/curves'
import {
  NonlinearEngine,
  type EngineDriver,
  type EngineOutput,
  type EnginePort,
  type EngineSpring,
  type Spectrum,
} from '../sim/nonlinear/engine'
import { bilinearSection, lowpassFactors, type AnalogSection, type Biquad } from '../sim/nonlinear/iir'
import { TdNetwork, type TdProbe } from '../sim/nonlinear/netlist'
import { pistonAirMassAcoustic, pistonRadiationImpedance } from '../sim/radiation'
import { prSuspensionResistance } from '../sim/systems/passiveRadiator'
import { boxCompliance, portArea, portInnerEndCorrection, portRadiationImpedance } from '../sim/systems/vented'
import { chamberVolume } from './geometry'
import {
  buildSceneCircuit,
  DEFAULT_QL,
  hfWayId,
  leakReferenceOmega,
  sceneDriver,
  sceneField,
  sceneHfDriver,
  sealedRearImpedance,
  solveScene,
  type FieldOptions,
  type SceneSolution,
} from './physics'
import type { Connector, DriverConnector, DspBlock, SpeakerScene, Vec3 } from './types'

/**
 * 포트 국부 손실 계수 k (난류): 날카로운 입구 0.5 + 출구 운동 에너지 1.0 (진동 흐름에서 두 끝이 번갈아 입·출구).
 * Δp = ½ρk·v² — 둥근 나팔 포트는 더 작다 (0.2–0.5). 근거: Idelchik 국부 손실 표, Vanderkooy "Nonlinearities in
 * loudspeaker ports" (AES 1998) 의 측정 범위.
 */
export const PORT_LOSS_K = 1.5
/** 방사 임피던스 맞춤 기준 ka */
export const RADIATION_FIT_KA = 0.05

export interface SceneEngineOptions {
  readonly fs: number
  readonly air?: Air
  /** 코일 가열 (기본 true) */
  readonly thermal?: boolean
  /** 진동판 운동 도플러 (기본 true) */
  readonly doppler?: boolean
  /** 도플러 방향 기준 청취 위치 (기본 scene.listening.position) */
  readonly listener?: Vec3
  /** 포트 손실 계수 (기본 PORT_LOSS_K, 0 = 난류 손실 없음) */
  readonly portLossK?: number
  /** 같은 요소 묶기 (mergePlan — 정확한 등가, 기본 false). 듣기 엔진이 켠다 */
  readonly merge?: boolean
}

/** 엔진 드라이버 정보 (engine.spec.drivers 와 같은 순서) */
export interface SceneEngineDriver {
  /** 웨이 id (동축 HF = hfWayId) — 묶음이면 대표 */
  readonly id: string
  readonly connectorId: string
  /** 묶은 웨이 id 전부 (대표 포함, 혼자면 [id]) */
  readonly members: readonly string[]
  /** 드라이버 한 개의 Re (묶음이어도 한 개 값) */
  readonly Re: number
  readonly Xmax: number
  readonly nl: DriverNonlinearity
}

/** 엔진 출력 (= 방사체, buildSceneCircuit probes.radiators 순서) */
export interface SceneEngineRadiator {
  readonly connectorId: string
  readonly wayId: string
  readonly kind: Connector['kind']
  readonly side: 'A' | 'B'
}

export interface SceneEngine {
  readonly engine: NonlinearEngine
  readonly radiators: readonly SceneEngineRadiator[]
  readonly drivers: readonly SceneEngineDriver[]
  /** 포트 (난류) 연결체 id → 체적속도 프로브·단면적 */
  readonly ports: readonly { readonly id: string; readonly probe: number; readonly area: number }[]
  /** PR 연결체 id → 변위 프로브 */
  readonly prs: readonly { readonly id: string; readonly probe: number; readonly Xmax: number }[]
}

const netNode = (n: string): string => (n === 'gnd' ? GND : `net:${n}`)
const chamberNode = (id: string): string => `ch:${id}`
const radKey = (wayId: string, side: 'A' | 'B') => `${wayId}|${side}`

/** 방사 임피던스 → 질량 M ‖ 저항 Rp (ka₀ = RADIATION_FIT_KA 에서 맞춤) */
export function radiationFit(z: ImpedanceFn, radius: number, air: Air): { readonly M: number; readonly Rp: number } {
  const w0 = (RADIATION_FIT_KA * air.c) / radius
  const Z = z(w0)
  const M = Z.im / w0
  return { M, Rp: (M * M * w0 * w0) / Z.re }
}

/**
 * DSP 블록 → 디지털 2차 구간 + 상수 게인 (scene/dsp.ts 의 아날로그 원형을 블록 주파수에서 사전 워핑한 쌍선형).
 */
export function dspSections(blocks: readonly DspBlock[], fs: number): { sections: Biquad[]; gain: number } {
  const sections: Biquad[] = []
  let gain = 1
  for (const b of blocks) {
    const w0 = 2 * Math.PI * b.freq
    const add = (num: AnalogSection, den: AnalogSection) => sections.push(bilinearSection(num, den, w0, fs))
    switch (b.kind) {
      case 'lowpass':
        for (const f of lowpassFactors(b.alignment, b.order)) add([1, 0, 0], f)
        break
      case 'highpass':
        // 1/D(1/s'): 인수 d₀ + d₁/s' + d₂/s'² → s'²/(d₂ + d₁s' + d₀s'²), 1차 s'/(d₁ + d₀s')
        for (const [d0, d1, d2] of lowpassFactors(b.alignment, b.order))
          if (d2 === 0) add([0, 1, 0], [d1, d0, 0])
          else add([0, 0, 1], [d2, d1, d0])
        break
      case 'peak': {
        const A = 10 ** (b.gainDb / 40)
        add([1, A / b.q, 1], [1, 1 / (A * b.q), 1])
        break
      }
      case 'lowshelf': {
        const A = 10 ** (b.gainDb / 40)
        const k = Math.sqrt(A) / b.q
        add([A, k, 1], [1, k, A])
        gain *= A
        break
      }
      case 'highshelf': {
        const A = 10 ** (b.gainDb / 40)
        const k = Math.sqrt(A) / b.q
        add([1, k, A], [A, k, 1])
        gain *= A
        break
      }
      case 'allpass':
        add([1, -1 / b.q, 1], [1, 1 / b.q, 1])
        break
      case 'linkwitz': {
        // (1 + s'/Q₀ + s'²)/(r² + (r/Q_p)s' + s'²), s' = s/ω₀, r = f_p/f₀ (scene/dsp.ts 와 같은 원형)
        const r = b.targetFreq / b.freq
        add([1, 1 / b.q, 1], [r * r, r / b.targetQ, 1])
        break
      }
    }
  }
  return { sections, gain }
}

function modelOf(scene: SpeakerScene, c: DriverConnector) {
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  if (!m) throw new Error(`${c.id}: 드라이버 모델 ${c.modelId} 없음`)
  return m
}

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2])
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0]
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/**
 * 같은 요소 묶음 계획 (엔진에서 하나로 풀 요소). 묶음 N 개 = 회로가 똑같은 복사본 N 개가 같은 마디 사이에 나란히:
 * 상태가 대칭이면 (같은 입력·같은 초기 0) 모든 복사본의 흐름이 같아 하나로 풀고 몫만 N 으로 나누는 것이 정확한 등가.
 *   포트: 같은 챔버 쌍 (방향 포함)·같은 단면·같은 길이.  PR: 같은 Sd·Mmd·Cms·Qms·추가 질량·Xmax·같은 양면.
 *   드라이버: 같은 모델 (혼·압축·동축 아님)·같은 앞뒤 면 (챔버·바깥), 그리고 전기적으로 나란히 —
 *     (가) 같은 단자 (+, −) 에 바로 물림, 또는 (나) 웨이마다 따로 둔 크로스오버가 값까지 똑같은 복사본
 *     (공유 마디 = 앰프 출력·gnd·채널 마디를 빼고 이어진 부품 덩어리가 + → +, − → − 를 지키는 동형).
 *     (나) 는 첫 복사본 부품만 남기고 임피던스를 1/N (R/N, L/N·DCR/N, C·N·ESR/N), 나머지 복사본 부품은 뺀다.
 * 방사체 위치는 묶지 않는다 (출력은 방사체마다, 도플러 지연도 방사체마다 그대로).
 */
export interface MergePlan {
  /** 연결체 id → 묶음 연결체 id 목록 (대표 = [0], 혼자면 없음) */
  readonly groups: ReadonlyMap<string, readonly string[]>
  /** 크로스오버 부품 id → 복사본 수 N (임피던스 1/N), 0 = 뺌 (다른 복사본). 없으면 그대로 */
  readonly parts: ReadonlyMap<string, number>
}

/** 값이 같은지 (복사한 설계라 보통 비트 단위로 같음 — 직렬화 반올림만 허용, 상대 1e-12) */
const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b))

const sideKey = (s: Connector['sideA']) => (s.kind === 'chamber' ? `ch:${s.chamberId}` : 'out')

type Part = SpeakerScene['network']['parts'][number]

function partValues(p: Part): number[] {
  return p.kind === 'R' ? [p.ohms] : p.kind === 'L' ? [p.henries, p.dcr] : [p.farads, p.esr]
}

/**
 * 두 부품 덩어리의 동형 (되돌이 탐색): 공유 마디는 제자리, 시작 짝 (start) 을 지키며 부품을 종류·값이 같은 것끼리 잇는다.
 * 부품 수가 작아 (웨이 하나의 크로스오버 ≈ 4–20 개) 지수 탐색도 짧다.
 */
function isomorphic(p1: readonly Part[], p2: readonly Part[], shared: ReadonlySet<string>, start: readonly [string, string][]): boolean {
  if (p1.length !== p2.length) return false
  const fwd = new Map<string, string>()
  const back = new Map<string, string>()
  const bind = (a: string, b: string, undo: string[]): boolean => {
    if (shared.has(a) || shared.has(b)) return a === b
    const f = fwd.get(a)
    if (f !== undefined) return f === b
    if (back.has(b)) return false
    fwd.set(a, b)
    back.set(b, a)
    undo.push(a)
    return true
  }
  const unbind = (undo: string[]) => {
    for (const a of undo) {
      back.delete(fwd.get(a)!)
      fwd.delete(a)
    }
  }
  for (const [a, b] of start) if (!bind(a, b, [])) return false
  const used = new Array<boolean>(p2.length).fill(false)
  const done = new Array<boolean>(p1.length).fill(false)
  const mapped = (n: string) => shared.has(n) || fwd.has(n)
  const go = (left: number): boolean => {
    if (left === 0) return true
    // 이미 이어진 마디에 닿은 부품부터 (탐색 가지를 줄임)
    let i = p1.findIndex((p, k) => !done[k] && (mapped(p.a) || mapped(p.b)))
    if (i < 0) i = done.indexOf(false)
    const p = p1[i]
    const v = partValues(p)
    done[i] = true
    for (let j = 0; j < p2.length; j++) {
      const q = p2[j]
      if (used[j] || q.kind !== p.kind) continue
      const w = partValues(q)
      if (!v.every((x, k) => same(x, w[k]))) continue
      for (const [qa, qb] of [[q.a, q.b], [q.b, q.a]] as const) {
        const undo: string[] = []
        if (bind(p.a, qa, undo) && bind(p.b, qb, undo)) {
          used[j] = true
          if (go(left - 1)) return true
          used[j] = false
        }
        unbind(undo)
      }
    }
    done[i] = false
    return false
  }
  return go(p1.length)
}

/** 장면 → 같은 요소 묶음 계획 (MergePlan 설명) */
export function mergePlan(scene: SpeakerScene): MergePlan {
  const groups = new Map<string, readonly string[]>()
  const partScale = new Map<string, number>()
  const byKey = (items: readonly { id: string; key: string }[]) => {
    const m = new Map<string, string[]>()
    for (const x of items) {
      const g = m.get(x.key)
      if (g) g.push(x.id)
      else m.set(x.key, [x.id])
    }
    return [...m.values()]
  }
  const setGroup = (ids: readonly string[]) => {
    if (ids.length > 1) for (const id of ids) groups.set(id, ids)
  }
  // 포트·PR
  const ports = scene.connectors.flatMap((c) =>
    c.kind === 'port' ? [{ id: c.id, key: `${JSON.stringify(c.crossSection)}|${c.length}|${sideKey(c.sideA)}|${sideKey(c.sideB)}` }] : [],
  )
  byKey(ports).forEach(setGroup)
  const prs = scene.connectors.flatMap((c) =>
    c.kind === 'pr'
      ? [{ id: c.id, key: JSON.stringify([c.Sd, c.Mmd, c.Cms, c.Qms, c.addedMass, c.Xmax, sideKey(c.sideA), sideKey(c.sideB)]) }]
      : [],
  )
  byKey(prs).forEach(setGroup)

  // 드라이버: 묶을 수 있는 것 (모델이 혼·압축·동축 아님)
  const drivers = scene.connectors.filter((c): c is DriverConnector => {
    if (c.kind !== 'driver' || c.horn) return false
    const m = scene.driverModels.find((x) => x.id === c.modelId)
    return m !== undefined && !m.coaxial && !m.compression
  })
  const sig = (c: DriverConnector) => {
    const front = c.reversed ? c.sideB : c.sideA
    const rear = c.reversed ? c.sideA : c.sideB
    return `${c.modelId}|${c.reversed}|${sideKey(front)}|${sideKey(rear)}`
  }
  // (가) 같은 단자
  const direct = byKey(drivers.map((c) => ({ id: c.id, key: `${sig(c)}|${c.terminals.plus}|${c.terminals.minus}` })))
  // (나) 크로스오버 복사본: 공유 마디를 뺀 부품 덩어리 (union-find)
  const net = scene.network
  const shared = new Set<string>(['gnd', net.ampNode, ...(net.channels ?? []).map((c) => c.node)])
  const parent = new Map<string, string>()
  const find = (n: string): string => {
    let r = n
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    parent.set(n, r)
    return r
  }
  const touch = (n: string) => {
    if (!shared.has(n) && !parent.has(n)) parent.set(n, n)
  }
  const union = (a: string, b: string) => {
    touch(a)
    touch(b)
    if (shared.has(a) || shared.has(b)) return
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (const p of net.parts) union(p.a, p.b)
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    union(c.terminals.plus, c.terminals.minus)
    if (c.hfTerminals) union(c.hfTerminals.plus, c.hfTerminals.minus)
  }
  const compOf = (a: string, b: string) => (!shared.has(a) ? find(a) : !shared.has(b) ? find(b) : null)
  const compParts = new Map<string, Part[]>()
  for (const p of net.parts) {
    const k = compOf(p.a, p.b)
    if (k === null) continue
    const l = compParts.get(k)
    if (l) l.push(p)
    else compParts.set(k, [p])
  }
  const compDrivers = new Map<string, string[]>()
  for (const c of scene.connectors) {
    if (c.kind !== 'driver') continue
    for (const t of [c.terminals, c.hfTerminals]) {
      if (!t) continue
      const k = compOf(t.plus, t.minus)
      if (k === null) continue
      const l = compDrivers.get(k) ?? []
      if (!l.includes(c.id)) l.push(c.id)
      compDrivers.set(k, l)
    }
  }
  const conOf = (id: string) => drivers.find((c) => c.id === id)!
  // 덩어리 하나에 (가) 묶음 하나만 있는 단위 → 같은 서명·같은 크기끼리 동형 검사
  const units = direct.map((ids) => {
    const c = conOf(ids[0])
    const comp = compOf(c.terminals.plus, c.terminals.minus)
    const alone = comp !== null && (compDrivers.get(comp) ?? []).every((d) => ids.includes(d))
    return { ids, c, comp: alone ? comp : null }
  })
  const taken = new Set<number>()
  units.forEach((u, i) => {
    if (taken.has(i)) return
    const cls = [u]
    if (u.comp !== null) {
      const p1 = compParts.get(u.comp) ?? []
      for (let j = i + 1; j < units.length; j++) {
        const v = units[j]
        if (taken.has(j) || v.comp === null || v.ids.length !== u.ids.length || sig(v.c) !== sig(u.c)) continue
        const p2 = compParts.get(v.comp) ?? []
        const start: [string, string][] = [
          [u.c.terminals.plus, v.c.terminals.plus],
          [u.c.terminals.minus, v.c.terminals.minus],
        ]
        if (isomorphic(p1, p2, shared, start)) {
          cls.push(v)
          taken.add(j)
        }
      }
    }
    taken.add(i)
    setGroup(cls.flatMap((x) => x.ids))
    if (cls.length > 1) {
      for (const p of compParts.get(cls[0].comp!) ?? []) partScale.set(p.id, cls.length)
      for (const x of cls.slice(1)) for (const p of compParts.get(x.comp!) ?? []) partScale.set(p.id, 0)
    }
  })
  return { groups, parts: partScale }
}

/** 장면 → 비선형 엔진 */
export function createSceneEngine(scene: SpeakerScene, options: SceneEngineOptions): SceneEngine {
  const air = options.air ?? STANDARD_AIR
  const fs = options.fs
  const lossK = options.portLossK ?? PORT_LOSS_K
  const net = new TdNetwork()
  const probes: TdProbe[] = []
  const probe = (p: TdProbe) => probes.push(p) - 1
  let uid = 0
  const tmp = (s: string) => `${s}~${uid++}`
  const inputs: { sections: readonly Biquad[]; gain: number }[] = []
  const drivers: EngineDriver[] = []
  const driverInfo: SceneEngineDriver[] = []
  const ports: EnginePort[] = []
  const portInfo: { id: string; probe: number; area: number }[] = []
  const springs: EngineSpring[] = []
  const prInfo: { id: string; probe: number; Xmax: number }[] = []
  /** (wayId|side) → 체적속도 프로브 */
  const radProbe = new Map<string, number>()
  /** 연결체 id → LF 드라이버 번호 (도플러) */
  const lfIndex = new Map<string, number>()
  const plan: MergePlan = options.merge ? mergePlan(scene) : { groups: new Map(), parts: new Map() }
  /** 묶음 대표만 회로를 만든다: 연결체 id → 묶음 (혼자면 [id]) */
  const groupOf = (id: string): readonly string[] => plan.groups.get(id) ?? [id]

  // 앰프 소스 임피던스: R(20 Hz) + L(1 kHz) 맞춤 (케이블), 아니면 DF 저항
  const sourceZ = (a: string, b: string) => {
    if (scene.drive.cable) {
      const z = cableSourceImpedance(scene.drive.cable, scene.drive.amplifier, air)
      const R = z(2 * Math.PI * 20).re
      const w1 = 2 * Math.PI * 1000
      const L = z(w1).im / w1
      if (L > 0) {
        const mid = tmp('zs')
        net.resistor(a, mid, Math.max(0, R))
        net.inductor(mid, b, L)
      } else net.resistor(a, b, Math.max(0, R))
    } else net.resistor(a, b, amplifierOutputResistance(scene.drive.amplifier.dampingFactor))
  }
  const channels = scene.network.channels ?? []
  if (channels.length > 0) {
    for (const ch of channels) {
      const src = `amp:${ch.id}:src`
      net.source(src, GND)
      const { sections, gain } = dspSections(ch.dsp, fs)
      inputs.push({ sections, gain: gain * 10 ** (ch.gainDb / 20) * (ch.invert ? -1 : 1) })
      sourceZ(src, netNode(ch.node))
    }
  } else {
    net.source('amp:src', GND)
    inputs.push({ sections: [], gain: 1 })
    sourceZ('amp:src', netNode(scene.network.ampNode))
  }

  for (const p of scene.network.parts) {
    const a = netNode(p.a)
    const b = netNode(p.b)
    // 묶은 크로스오버 복사본: 첫 복사본만, 임피던스 1/N
    const N = plan.parts.get(p.id) ?? 1
    if (N === 0) continue
    switch (p.kind) {
      case 'R':
        net.resistor(a, b, p.ohms / N)
        break
      case 'L': {
        const mid = tmp(`xo:${p.id}`)
        net.resistor(a, mid, p.dcr / N)
        net.inductor(mid, b, p.henries / N)
        break
      }
      case 'C': {
        const mid = tmp(`xo:${p.id}`)
        net.resistor(a, mid, p.esr / N)
        net.capacitor(mid, b, p.farads * N)
        break
      }
    }
  }

  for (const ch of scene.chambers) {
    const V = chamberVolume(scene, ch.id)
    const C0 = boxCompliance(V, air)
    const node = chamberNode(ch.id)
    net.capacitor(node, GND, C0)
    const phi = ch.fill ? Math.min(1, Math.max(0, ch.fill.fraction)) : 0
    if (ch.fill && phi > 0) {
      const a = (air.gamma - 1) * phi
      const tau = fillRelaxationTime(ch.fill, air)
      const mid = tmp(`${node}.fill`)
      net.resistor(node, mid, tau / (a * C0))
      net.capacitor(mid, GND, a * C0)
    }
    const QL = ch.QL ?? DEFAULT_QL
    if (Number.isFinite(QL)) net.resistor(node, GND, QL / (leakReferenceOmega(scene, ch.id, air) * C0))
  }

  /**
   * 바깥 방사: 전류계 ─ (M ‖ Rp) ─ GND, 프로브 등록. N 개 묶음이면 방사 임피던스 N 개 나란히 (M/N, Rp/N) 이고
   * 방사체 하나의 체적속도 = 전체/N (프로브 배율 1/N) — 묶은 방사체마다 같은 프로브를 가리킨다 (keys).
   */
  const radiate = (node: string, z: ImpedanceFn, radius: number, keys: readonly string[]) => {
    const N = keys.length
    const mid = tmp('rad')
    const br = net.resistor(node, mid, 0)
    const { M, Rp } = radiationFit(z, radius, air)
    net.inductor(mid, GND, M / N)
    net.resistor(mid, GND, Rp / N)
    const p = probe({ kind: 'current', branch: br, ...(N > 1 ? { scale: 1 / N } : {}) })
    for (const k of keys) radProbe.set(k, p)
  }
  /** 면 하나: 챔버면 공기 질량 (N 개 나란히 = 1/N), 바깥이면 방사. ways = 묶은 웨이 id (대표 포함) */
  const attachFace = (con: Connector, side: 'A' | 'B', node: string, radius: number, ways: readonly string[] = [con.id]) => {
    const s = side === 'A' ? con.sideA : con.sideB
    if (s.kind === 'chamber') net.inductor(node, chamberNode(s.chamberId), pistonAirMassAcoustic(radius, air) / ways.length)
    else radiate(node, pistonRadiationImpedance(radius, air), radius, ways.map((w) => radKey(w, side)))
  }
  /** 혼 몸통: 질량 ρ∫dx/S ‖ 목 저항 ρc/S_목 */
  const hornBody = (a: string, b: string, spec: Parameters<typeof hornAcousticMass>[0]) => {
    net.inductor(a, b, hornAcousticMass(spec, air))
    net.resistor(a, b, (air.rho * air.c) / hornThroatArea(spec))
  }

  /**
   * 드라이버 (N 개 묶음이면 전기적으로 나란한 N 개 = 한 "큰" 드라이버): Re/N, Le/N, L2/N, R2/N, Bl 그대로,
   * Mmd·N, Rms·N, Cms/N, Sd·N → 코일 전류 = 합, 진동판 속도·변위 = 한 개 값, 힘·체적속도 = 합 (ways = 묶은 웨이 id).
   * 비선형 곡선·열 회로는 한 개 값 그대로 (엔진이 열 입력을 N 으로 나눔 — EngineDriver.count).
   */
  const addDriver = (d: Driver, plus: string, minus: string, front: string, rear: string, prefix: string, nlSpec: NonlinearInput | undefined, compression: boolean, ways: readonly string[], connectorId: string) => {
    const N = ways.length
    const n = (s: string) => `${prefix}.${s}`
    net.resistor(plus, n('e1'), d.Re / N)
    let e = n('e1')
    if (d.Le > 0) {
      net.inductor(e, n('e2'), d.Le / N)
      e = n('e2')
    }
    if (d.L2 > 0 && d.R2 > 0) {
      net.inductor(e, n('e3'), d.L2 / N)
      net.resistor(e, n('e3'), d.R2 / N)
      e = n('e3')
    }
    const qe = net.nonlinear(e, n('e4'))
    net.gyrator(n('e4'), minus, n('m0'), GND, d.Bl)
    const qm = net.nonlinear(n('m0'), n('m0q'))
    net.inductor(n('m0q'), n('m1'), movingMassWithoutAir(d, air) * N)
    net.resistor(n('m1'), n('m2'), suspensionResistance(d, air) * N)
    net.capacitor(n('m2'), n('m3'), d.Cms / N)
    net.transformer(n('m3'), GND, front, rear, d.Sd * N)
    const nl = resolveNonlinearity(nlSpec, { Xmax: d.Xmax, Sd: d.Sd }, { compression })
    drivers.push({
      id: ways[0],
      qe: qe.slot,
      qm: qm.slot,
      pI: probe({ kind: 'current', branch: qe.branch }),
      pU: probe({ kind: 'current', branch: qm.branch }),
      pX: probe({ kind: 'voltage', a: n('m2'), b: n('m3'), scale: d.Cms / N }),
      Re: d.Re / N,
      Bl: d.Bl,
      Kms: N / d.Cms,
      Le: d.Le / N,
      nl,
      ...(N > 1 ? { count: N } : {}),
    })
    driverInfo.push({ id: ways[0], connectorId, members: ways, Re: d.Re, Xmax: d.Xmax, nl })
    return drivers.length - 1
  }

  for (const con of scene.connectors) {
    const nA = `${con.id}:A`
    const nB = `${con.id}:B`
    // 묶음: 대표 (첫 연결체) 만 회로를 만들고, 나머지는 대표의 프로브·드라이버 번호를 같이 쓴다
    const ways = groupOf(con.id)
    if (ways[0] !== con.id) continue
    const N = ways.length
    switch (con.kind) {
      case 'driver': {
        const m = modelOf(scene, con)
        const d = sceneDriver(scene, con, air)
        const frontSide: 'A' | 'B' = con.reversed ? 'B' : 'A'
        const front = con.reversed ? nB : nA
        const rear = con.reversed ? nA : nB
        // 유닛 설계로 만든 모델인데 저장본에 사망 온도가 없으면 (예전 파일) 설계의 보빈·선재로 채운다
        const nlSpec = m.design && m.nonlinear?.coilFailC === undefined ? { ...m.nonlinear, coilFailC: designCoilFailC(m.design.coil) } : m.nonlinear
        const di = addDriver(d, netNode(con.terminals.plus), netNode(con.terminals.minus), front, rear, `drv:${con.id}`, nlSpec, m.compression !== undefined, ways, con.id)
        for (const w of ways) lfIndex.set(w, di)
        const a = coneRadius(d)
        const loaded = con.horn !== undefined || m.compression !== undefined
        for (const side of ['A', 'B'] as const) {
          const node = side === 'A' ? nA : nB
          if (m.sealedRear && side !== frontSide) {
            const z = sealedRearImpedance(d, air)(1)
            const mid = tmp('sealed')
            net.resistor(node, mid, z.re / N)
            net.inductor(mid, GND, z.im / N)
          } else if (loaded && side === frontSide) {
            // 압축 챔버 + 위상 플러그 → 혼 몸통 → 입 (방사 또는 챔버)
            let at = node
            const mouthKey = radKey(con.id, 'A')
            const thr = tmp('throat')
            const meter = net.resistor(at, thr, 0)
            at = thr
            const comp = m.compression
            if (comp) {
              net.capacitor(at, GND, comp.chamberVolume / (air.rho * air.c * air.c))
              if (comp.phasePlugLength > 0) {
                const se = (Math.PI * comp.exitDiameter * comp.exitDiameter) / 4
                const nx = tmp('exit')
                net.inductor(at, nx, (air.rho * comp.phasePlugLength) / se)
                at = nx
              }
            }
            const horn = con.horn
            if (horn) {
              const mouth = tmp('mouth')
              hornBody(at, mouth, horn.spec)
              at = mouth
            }
            const flush = !horn || horn.protrusion <= 0
            const exitRadius = comp ? comp.exitDiameter / 2 : a
            const s = con.sideA
            if (s.kind === 'chamber') {
              const area = horn ? hornMouthArea(horn.spec) : Math.PI * exitRadius * exitRadius
              net.inductor(at, chamberNode(s.chamberId), openEndMass(area, flush, air))
            } else {
              const z = horn ? hornMouthImpedance(horn.spec, flush, air) : pistonRadiationImpedance(exitRadius, air)
              const r = horn ? Math.sqrt(hornMouthArea(horn.spec) / Math.PI) : exitRadius
              const { M, Rp } = radiationFit(z, r, air)
              net.inductor(at, GND, M)
              net.resistor(at, GND, Rp)
              radProbe.set(mouthKey, probe({ kind: 'current', branch: meter }))
            }
          } else attachFace(con, side, node, a, ways)
        }
        const dh = sceneHfDriver(scene, con, air)
        if (dh && m.coaxial) {
          if (!con.hfTerminals) throw new Error(`${con.id}: 동축 유닛인데 hfTerminals 없음`)
          const way = hfWayId(con.id)
          addDriver(dh, netNode(con.hfTerminals.plus), netNode(con.hfTerminals.minus), `${way}:F`, `${way}:R`, `drv:${way}`, m.coaxial.nonlinear, false, [way], con.id)
          const z = sealedRearImpedance(dh, air)(1)
          const mid = tmp('sealed')
          net.resistor(`${way}:R`, mid, z.re)
          net.inductor(mid, GND, z.im)
          attachFace(con, frontSide, `${way}:F`, coneRadius(dh), [way])
        }
        break
      }
      case 'pr': {
        // N 개 나란히 (음향 영역): R/N, M/N, C·N. 비선형 스프링 압력·변위 프로브는 한 개 값 그대로
        const S2 = con.Sd * con.Sd
        const pr = { Sd: con.Sd, Mmd: con.Mmd, Cms: con.Cms, Qms: con.Qms, addedMass: con.addedMass }
        const n1 = tmp(`${con.id}.m`)
        const n2 = tmp(`${con.id}.m`)
        const n3 = tmp(`${con.id}.m`)
        net.resistor(nB, n1, prSuspensionResistance(pr, air) / S2 / N)
        net.inductor(n1, n2, (con.Mmd + con.addedMass) / S2 / N)
        net.capacitor(n2, n3, con.Cms * S2 * N)
        const q = net.nonlinear(n3, nA)
        const nl = resolveNonlinearity(undefined, { Xmax: con.Xmax, Sd: con.Sd })
        const pX = probe({ kind: 'voltage', a: n2, b: n3, scale: con.Cms * con.Sd })
        springs.push({ id: con.id, q: q.slot, pX, k0: 1 / con.Cms, area: con.Sd, xmax: nl.xmax, xmech: nl.xmech, kms: nl.kms })
        for (const w of ways) prInfo.push({ id: w, probe: pX, Xmax: con.Xmax })
        const a = Math.sqrt(con.Sd / Math.PI)
        attachFace(con, 'A', nA, a, ways)
        attachFace(con, 'B', nB, a, ways)
        break
      }
      case 'port': {
        // N 개 나란히: 관 질량 M/N, 입 방사 M/N·Rp/N. 체적속도 프로브 = 한 개 값 (전체/N) 이라 난류 압력 강하
        // q = ρk|U|U/(2S²) 의 계수·계기·바람 소리는 포트 하나 그대로
        const Sp = portArea(con.crossSection)
        const sA = con.sideA
        const sB = con.sideB
        const meterProbe = (br: ReturnType<typeof net.resistor>) => probe({ kind: 'current', branch: br, ...(N > 1 ? { scale: 1 / N } : {}) })
        const turbulence = (a: string, b: string, meter: number) => {
          if (lossK > 0) {
            const q = net.nonlinear(a, b)
            ports.push({ id: con.id, q: q.slot, pU: meter, coefficient: (air.rho * lossK) / (2 * Sp * Sp) })
          } else net.resistor(a, b, 0)
          for (const w of ways) portInfo.push({ id: w, probe: meter, area: Sp })
        }
        const dIn = portInnerEndCorrection(con.crossSection)
        if (sA.kind === 'chamber' && sB.kind === 'chamber') {
          const m1 = tmp(`${con.id}.t`)
          const m2 = tmp(`${con.id}.t`)
          const br = net.resistor(chamberNode(sB.chamberId), m1, 0)
          const meter = meterProbe(br)
          net.inductor(m1, m2, (air.rho * (con.length + 2 * dIn)) / Sp / N)
          turbulence(m2, chamberNode(sA.chamberId), meter)
        } else {
          const outSide: 'A' | 'B' = sA.kind === 'outside' ? 'A' : 'B'
          const inner = outSide === 'A' ? sB : sA
          if (inner.kind !== 'chamber') throw new Error(`${con.id}: 포트 안쪽이 챔버가 아님`)
          const mouth = outSide === 'A' ? nA : nB
          const m1 = tmp(`${con.id}.t`)
          const m2 = tmp(`${con.id}.t`)
          const br = net.resistor(chamberNode(inner.chamberId), m1, 0)
          const meter = meterProbe(br)
          net.inductor(m1, m2, (air.rho * (con.length + dIn)) / Sp / N)
          turbulence(m2, mouth, meter)
          const x = con.crossSection
          const r = x.shape === 'round' ? x.diameter / 2 : Math.sqrt(Sp / Math.PI)
          const { M, Rp } = radiationFit(portRadiationImpedance(x, air), r, air)
          net.inductor(mouth, GND, M / N)
          net.resistor(mouth, GND, Rp / N)
          for (const w of ways) radProbe.set(radKey(w, outSide), meter)
        }
        break
      }
      case 'horn': {
        const sB = con.sideB
        if (sB.kind !== 'chamber') throw new Error(`${con.id}: 혼 통로의 목 (B면) 은 챔버여야 합니다`)
        const spec = con.spec
        const t1 = tmp(`${con.id}.h`)
        const t2 = tmp(`${con.id}.h`)
        const br = net.resistor(chamberNode(sB.chamberId), t1, 0)
        net.inductor(t1, t2, openEndMass(hornThroatArea(spec), false, air))
        hornBody(t2, nA, spec)
        const sA = con.sideA
        if (sA.kind === 'chamber') net.inductor(nA, chamberNode(sA.chamberId), openEndMass(hornMouthArea(spec), false, air))
        else {
          const { M, Rp } = radiationFit(hornMouthImpedance(spec, true, air), Math.sqrt(hornMouthArea(spec) / Math.PI), air)
          net.inductor(nA, GND, M)
          net.resistor(nA, GND, Rp)
          radProbe.set(radKey(con.id, 'A'), probe({ kind: 'current', branch: br }))
        }
        break
      }
    }
  }

  // 출력 = 전체 모델 방사체 순서. 도플러: 드라이버 맨 진동판 (혼·압축 아님) 과 동축 HF (LF 변위)
  const full = buildSceneCircuit(scene, air).probes.radiators
  const listener = options.listener ?? scene.listening.position
  const outputs: EngineOutput[] = []
  const radiators: SceneEngineRadiator[] = []
  for (const r of full) {
    const wayId = r.wayId ?? r.connectorId
    const p = radProbe.get(radKey(wayId, r.side))
    if (p === undefined) throw new Error(`${wayId} ${r.side}: 축약 모델에 방사체 없음`)
    let motion: EngineOutput['motion']
    const con = scene.connectors.find((c) => c.id === r.connectorId)
    if (con?.kind === 'driver') {
      const m = modelOf(scene, con)
      const loaded = con.horn !== undefined || m.compression !== undefined
      const isHf = wayId === hfWayId(con.id)
      const lf = lfIndex.get(con.id)
      if (lf !== undefined && (isHf || !loaded)) {
        const frontSide = con.reversed ? 'B' : 'A'
        // 진동판 앞 방향 (월드): 앞면이 이 방사체 면이면 축, 아니면 반대 (HF 는 LF 앞면과 같은 면)
        const nFront: Vec3 = isHf || r.side === frontSide ? r.axis : [-r.axis[0], -r.axis[1], -r.axis[2]]
        const dHat = unit([listener[0] - r.position[0], listener[1] - r.position[1], listener[2] - r.position[2]])
        motion = { driver: lf, samplesPerMetre: (dot(nFront, dHat) * fs) / air.c }
      }
    }
    outputs.push({ id: radKey(wayId, r.side), probe: p, ...(motion ? { motion } : {}) })
    radiators.push({ connectorId: r.connectorId, wayId, kind: r.kind, side: r.side })
  }

  const engine = new NonlinearEngine(
    { net, probes, inputs, drivers, ports, springs, outputs },
    { fs, thermal: options.thermal, doppler: options.doppler },
  )
  return { engine, radiators, drivers: driverInfo, ports: portInfo, prs: prInfo }
}

/** 방사체별 보정 K_j(f) [Pa/(m³/s)] 와 전체 선형 음압 (입력 1 V 당) */
export interface SceneCorrection {
  readonly freqs: Float64Array
  /** 방사체별 (SceneEngine.radiators 순서) */
  readonly K: readonly Spectrum[]
  /** 전체 선형 모델 청취점 음압 [Pa / V] (같은 위상 기준) */
  readonly linear: Spectrum
  /** 축약 모델 선형 체적속도 [m³/s / V] (엔진 출력, 도플러 기본 지연 포함) */
  readonly reduced: readonly Spectrum[]
  readonly referenceDistance: number
}

/** |U_red| 가 이 비율 (최대 대비) 아래면 나눗셈을 정칙화 (−100 dB) */
const CORRECTION_FLOOR = 1e-5

/**
 * K_j = (전체 모델 방사체 j 기여 / Vg) / U_red,j.  sol 을 주면 (같은 freqs 로 푼 solveScene) 다시 풀지 않는다.
 * 정칙화: K = c·conj(U)/(|U|² + ε²), ε = CORRECTION_FLOOR·max|U_j|.
 */
export function sceneCorrection(
  scene: SpeakerScene,
  se: SceneEngine,
  freqs: Float64Array,
  field: FieldOptions & { readonly listener?: Vec3 } = {},
  sol?: SceneSolution,
): SceneCorrection {
  const air = STANDARD_AIR
  const s = sol ?? solveScene(scene, freqs, air)
  const f = sceneField(s, field.listener ?? scene.listening.position, field)
  const V = scene.drive.voltage
  const red = se.engine.linearResponse(freqs).outputs
  const nf = freqs.length
  const K = red.map((U, j) => {
    const c = f.radiators[j]
    let mx = 0
    for (let i = 0; i < nf; i++) mx = Math.max(mx, Math.hypot(U.re[i], U.im[i]))
    const eps2 = (CORRECTION_FLOOR * mx) ** 2
    const re = new Float64Array(nf)
    const im = new Float64Array(nf)
    for (let i = 0; i < nf; i++) {
      const cr = c.re[i] / V
      const ci = c.im[i] / V
      const d = U.re[i] * U.re[i] + U.im[i] * U.im[i] + eps2
      re[i] = d > 0 ? (cr * U.re[i] + ci * U.im[i]) / d : 0
      im[i] = d > 0 ? (ci * U.re[i] - cr * U.im[i]) / d : 0
    }
    return { re, im }
  })
  const linear = { re: f.re.map((x) => x / V), im: f.im.map((x) => x / V) }
  return { freqs, K, linear, reduced: red, referenceDistance: f.referenceDistance }
}
