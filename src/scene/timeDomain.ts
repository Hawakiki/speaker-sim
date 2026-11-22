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
}

/** 엔진 드라이버 정보 (engine.spec.drivers 와 같은 순서) */
export interface SceneEngineDriver {
  /** 웨이 id (동축 HF = hfWayId) */
  readonly id: string
  readonly connectorId: string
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
    switch (p.kind) {
      case 'R':
        net.resistor(a, b, p.ohms)
        break
      case 'L': {
        const mid = tmp(`xo:${p.id}`)
        net.resistor(a, mid, p.dcr)
        net.inductor(mid, b, p.henries)
        break
      }
      case 'C': {
        const mid = tmp(`xo:${p.id}`)
        net.resistor(a, mid, p.esr)
        net.capacitor(mid, b, p.farads)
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

  /** 바깥 방사: 전류계 ─ (M ‖ Rp) ─ GND, 프로브 등록 */
  const radiate = (node: string, z: ImpedanceFn, radius: number, key: string) => {
    const mid = tmp('rad')
    const br = net.resistor(node, mid, 0)
    const { M, Rp } = radiationFit(z, radius, air)
    net.inductor(mid, GND, M)
    net.resistor(mid, GND, Rp)
    radProbe.set(key, probe({ kind: 'current', branch: br }))
  }
  const attachFace = (con: Connector, side: 'A' | 'B', node: string, radius: number, wayId = con.id) => {
    const s = side === 'A' ? con.sideA : con.sideB
    if (s.kind === 'chamber') net.inductor(node, chamberNode(s.chamberId), pistonAirMassAcoustic(radius, air))
    else radiate(node, pistonRadiationImpedance(radius, air), radius, radKey(wayId, side))
  }
  /** 혼 몸통: 질량 ρ∫dx/S ‖ 목 저항 ρc/S_목 */
  const hornBody = (a: string, b: string, spec: Parameters<typeof hornAcousticMass>[0]) => {
    net.inductor(a, b, hornAcousticMass(spec, air))
    net.resistor(a, b, (air.rho * air.c) / hornThroatArea(spec))
  }

  const addDriver = (d: Driver, plus: string, minus: string, front: string, rear: string, prefix: string, nlSpec: NonlinearInput | undefined, compression: boolean, way: string, connectorId: string) => {
    const n = (s: string) => `${prefix}.${s}`
    net.resistor(plus, n('e1'), d.Re)
    let e = n('e1')
    if (d.Le > 0) {
      net.inductor(e, n('e2'), d.Le)
      e = n('e2')
    }
    if (d.L2 > 0 && d.R2 > 0) {
      net.inductor(e, n('e3'), d.L2)
      net.resistor(e, n('e3'), d.R2)
      e = n('e3')
    }
    const qe = net.nonlinear(e, n('e4'))
    net.gyrator(n('e4'), minus, n('m0'), GND, d.Bl)
    const qm = net.nonlinear(n('m0'), n('m0q'))
    net.inductor(n('m0q'), n('m1'), movingMassWithoutAir(d, air))
    net.resistor(n('m1'), n('m2'), suspensionResistance(d, air))
    net.capacitor(n('m2'), n('m3'), d.Cms)
    net.transformer(n('m3'), GND, front, rear, d.Sd)
    const nl = resolveNonlinearity(nlSpec, { Xmax: d.Xmax, Sd: d.Sd }, { compression })
    drivers.push({
      id: way,
      qe: qe.slot,
      qm: qm.slot,
      pI: probe({ kind: 'current', branch: qe.branch }),
      pU: probe({ kind: 'current', branch: qm.branch }),
      pX: probe({ kind: 'voltage', a: n('m2'), b: n('m3'), scale: d.Cms }),
      Re: d.Re,
      Bl: d.Bl,
      Kms: 1 / d.Cms,
      Le: d.Le,
      nl,
    })
    driverInfo.push({ id: way, connectorId, Re: d.Re, Xmax: d.Xmax, nl })
    return drivers.length - 1
  }

  for (const con of scene.connectors) {
    const nA = `${con.id}:A`
    const nB = `${con.id}:B`
    switch (con.kind) {
      case 'driver': {
        const m = modelOf(scene, con)
        const d = sceneDriver(scene, con, air)
        const frontSide: 'A' | 'B' = con.reversed ? 'B' : 'A'
        const front = con.reversed ? nB : nA
        const rear = con.reversed ? nA : nB
        const di = addDriver(d, netNode(con.terminals.plus), netNode(con.terminals.minus), front, rear, `drv:${con.id}`, m.nonlinear, m.compression !== undefined, con.id, con.id)
        lfIndex.set(con.id, di)
        const a = coneRadius(d)
        const loaded = con.horn !== undefined || m.compression !== undefined
        for (const side of ['A', 'B'] as const) {
          const node = side === 'A' ? nA : nB
          if (m.sealedRear && side !== frontSide) {
            const z = sealedRearImpedance(d, air)(1)
            const mid = tmp('sealed')
            net.resistor(node, mid, z.re)
            net.inductor(mid, GND, z.im)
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
          } else attachFace(con, side, node, a)
        }
        const dh = sceneHfDriver(scene, con, air)
        if (dh && m.coaxial) {
          if (!con.hfTerminals) throw new Error(`${con.id}: 동축 유닛인데 hfTerminals 없음`)
          const way = hfWayId(con.id)
          addDriver(dh, netNode(con.hfTerminals.plus), netNode(con.hfTerminals.minus), `${way}:F`, `${way}:R`, `drv:${way}`, m.coaxial.nonlinear, false, way, con.id)
          const z = sealedRearImpedance(dh, air)(1)
          const mid = tmp('sealed')
          net.resistor(`${way}:R`, mid, z.re)
          net.inductor(mid, GND, z.im)
          attachFace(con, frontSide, `${way}:F`, coneRadius(dh), way)
        }
        break
      }
      case 'pr': {
        const S2 = con.Sd * con.Sd
        const pr = { Sd: con.Sd, Mmd: con.Mmd, Cms: con.Cms, Qms: con.Qms, addedMass: con.addedMass }
        const n1 = tmp(`${con.id}.m`)
        const n2 = tmp(`${con.id}.m`)
        const n3 = tmp(`${con.id}.m`)
        net.resistor(nB, n1, prSuspensionResistance(pr, air) / S2)
        net.inductor(n1, n2, (con.Mmd + con.addedMass) / S2)
        net.capacitor(n2, n3, con.Cms * S2)
        const q = net.nonlinear(n3, nA)
        const nl = resolveNonlinearity(undefined, { Xmax: con.Xmax, Sd: con.Sd })
        const pX = probe({ kind: 'voltage', a: n2, b: n3, scale: con.Cms * con.Sd })
        springs.push({ id: con.id, q: q.slot, pX, k0: 1 / con.Cms, area: con.Sd, xmax: nl.xmax, xmech: nl.xmech, kms: nl.kms })
        prInfo.push({ id: con.id, probe: pX, Xmax: con.Xmax })
        const a = Math.sqrt(con.Sd / Math.PI)
        attachFace(con, 'A', nA, a)
        attachFace(con, 'B', nB, a)
        break
      }
      case 'port': {
        const Sp = portArea(con.crossSection)
        const sA = con.sideA
        const sB = con.sideB
        const turbulence = (a: string, b: string, meter: number) => {
          if (lossK > 0) {
            const q = net.nonlinear(a, b)
            ports.push({ id: con.id, q: q.slot, pU: meter, coefficient: (air.rho * lossK) / (2 * Sp * Sp) })
          } else net.resistor(a, b, 0)
          portInfo.push({ id: con.id, probe: meter, area: Sp })
        }
        const dIn = portInnerEndCorrection(con.crossSection)
        if (sA.kind === 'chamber' && sB.kind === 'chamber') {
          const m1 = tmp(`${con.id}.t`)
          const m2 = tmp(`${con.id}.t`)
          const br = net.resistor(chamberNode(sB.chamberId), m1, 0)
          const meter = probe({ kind: 'current', branch: br })
          net.inductor(m1, m2, (air.rho * (con.length + 2 * dIn)) / Sp)
          turbulence(m2, chamberNode(sA.chamberId), meter)
        } else {
          const outSide: 'A' | 'B' = sA.kind === 'outside' ? 'A' : 'B'
          const inner = outSide === 'A' ? sB : sA
          if (inner.kind !== 'chamber') throw new Error(`${con.id}: 포트 안쪽이 챔버가 아님`)
          const mouth = outSide === 'A' ? nA : nB
          const m1 = tmp(`${con.id}.t`)
          const m2 = tmp(`${con.id}.t`)
          const br = net.resistor(chamberNode(inner.chamberId), m1, 0)
          const meter = probe({ kind: 'current', branch: br })
          net.inductor(m1, m2, (air.rho * (con.length + dIn)) / Sp)
          turbulence(m2, mouth, meter)
          const x = con.crossSection
          const r = x.shape === 'round' ? x.diameter / 2 : Math.sqrt(Sp / Math.PI)
          const { M, Rp } = radiationFit(portRadiationImpedance(x, air), r, air)
          net.inductor(mouth, GND, M)
          net.resistor(mouth, GND, Rp)
          radProbe.set(radKey(con.id, outSide), meter)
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
