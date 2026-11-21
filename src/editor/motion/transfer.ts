/**
 * 움직임 전달 함수 (앰프 입력 1 V → 진동판·관 속 공기 변위 [m/V]), 복소 (위상 포함).
 *   장면 회로 (buildSceneCircuit) 를 주파수마다 풀어 프로브 분기의 복소 값을 그대로 쓴다 — 크기만 있는 SceneResponse 와 달리
 *   요소끼리의 상대 위상이 정확하다 (바깥에 닿지 않는 요소도 같은 풀이라 최소 위상 근사가 필요 없음).
 *     드라이버 (동축 HF 포함): x = u/(jω),   u = 진동판 (코일) 속도 [m/s], 앞으로 + (addDriver 반환 분기)
 *     PR:                     x = U/(jω·Sd), U = 진동판 체적속도 B → A
 *     포트:                   x = Ū/(jω·Sp), Ū = 관 양 끝 체적속도 평균 (관 가운데 공기 덩어리, 저주파에선 두 끝이 같음)
 *   모든 값은 RMS 풀이 ÷ 앰프 전압 Vg → 전달 함수 (단위 입력당). 크기 = excursionPeak/(√2·Vg) (SceneResponse 규약).
 * 부호 규약: 바깥에 닿은 면 쪽으로 나오는 변위가 + (바깥으로). 바깥에 닿지 않으면 드라이버는 앞, PR·관은 A면 쪽이 +.
 *   방사 분기 U_rad (solveScene 의 방사체) 와의 관계: 바깥 면 기준 x = U_rad/(jω·S) — 테스트가 확인.
 */
import { buildSceneCircuit, HF_WAY_SUFFIX } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { STANDARD_AIR, type Air } from '../../sim/air'
import type { Branch } from '../../sim/mna'

export type MotionKind = 'driver' | 'pr' | 'port'

/** 움직이는 요소 하나 */
export interface MotionElement {
  /** 웨이 id (드라이버 = 연결체 id, 동축 HF = hfWayId(연결체 id)), PR·포트 = 연결체 id */
  readonly id: string
  readonly connectorId: string
  readonly kind: MotionKind
  readonly label: string
  /** 편심 한계 [m] (드라이버·PR). 포트는 0 (편심 한계 없음) */
  readonly xmax: number
  /** 진동판 (포트는 단면) 등가 반지름 [m] = √(면적/π) — Xmax 기준 배율용 */
  readonly radius: number
  /** 바깥에 닿은 면이 있는지 (부호 기준) */
  readonly exposed: boolean
  /**
   * 신호 (+ = 바깥으로) → 부품 로컬 축 방향. 드라이버는 진동판 앞 (+z, reversed 면 meshes 가 뒤집음), PR·포트는 A면 (+z).
   * 바깥 면이 뒤/ B면이면 −1.
   */
  readonly localSign: 1 | -1
}

/** 요소별 복소 변위 전달 [m/V] (freqs 순서) */
export interface MotionSpectrum {
  readonly element: MotionElement
  readonly re: Float64Array
  readonly im: Float64Array
}

interface Probe {
  readonly element: MotionElement
  /** 더할 분기와 부호 (포트 = 두 끝 평균) */
  readonly branches: readonly Branch[]
  /** 체적속도 → 변위 면적 [m²] (드라이버 = 1: 분기가 이미 속도) */
  readonly area: number
  /** 회로 분기 방향 → 신호 부호 (바깥 + 규약) */
  readonly sign: 1 | -1
}

/** 장면 → 요소 목록 + 회로 프로브 (회로는 그대로 다시 쓸 수 있게 같이 돌려줌) */
function probesOf(scene: SpeakerScene, air: Air) {
  const { circuit, probes } = buildSceneCircuit(scene, air)
  const out: Probe[] = []
  const byId = new Map(scene.connectors.map((c) => [c.id, c] as const))
  for (const d of probes.drivers) {
    const isHf = d.id.endsWith(HF_WAY_SUFFIX)
    const cid = isHf ? d.id.slice(0, -HF_WAY_SUFFIX.length) : d.id
    const con = byId.get(cid)
    if (con?.kind !== 'driver') continue
    const model = scene.driverModels.find((m) => m.id === con.modelId)
    const frontSide = con.reversed ? con.sideB : con.sideA
    const rearSide = con.reversed ? con.sideA : con.sideB
    // HF 는 뒤가 늘 밀폐 → 앞면만 본다. LF 는 뒤 밀폐 (sealedRear) 면 뒤가 어디에도 닿지 않음
    const rearOut = !isHf && !model?.sealedRear && rearSide.kind === 'outside'
    const frontOut = frontSide.kind === 'outside'
    const sign: 1 | -1 = !frontOut && rearOut ? -1 : 1
    const label = model?.coaxial ? `${con.name} ${isHf ? 'HF' : 'LF'}` : con.name
    const xmax = (isHf ? model?.coaxial?.ts.Xmax : model?.ts.Xmax) ?? 0
    const sd = (isHf ? model?.coaxial?.ts.Sd : model?.ts.Sd) ?? 0
    out.push({
      element: { id: d.id, connectorId: cid, kind: 'driver', label, xmax, radius: Math.sqrt(sd / Math.PI), exposed: frontOut || rearOut, localSign: sign },
      branches: [d.cone],
      area: 1,
      sign,
    })
  }
  for (const p of probes.prs) {
    const con = byId.get(p.id)
    if (con?.kind !== 'pr') continue
    const aOut = con.sideA.kind === 'outside'
    const bOut = con.sideB.kind === 'outside'
    // 분기 B → A: A 가 바깥이면 그대로, B 가 바깥이면 반대
    const sign: 1 | -1 = bOut && !aOut ? -1 : 1
    out.push({
      element: {
        id: p.id,
        connectorId: p.id,
        kind: 'pr',
        label: con.name,
        xmax: con.Xmax,
        radius: Math.sqrt(p.Sd / Math.PI),
        exposed: aOut || bOut,
        localSign: sign,
      },
      branches: [p.branch],
      area: p.Sd,
      sign,
    })
  }
  for (const p of probes.ports) {
    const con = byId.get(p.id)
    if (con?.kind !== 'port') continue
    const aOut = con.sideA.kind === 'outside'
    const bOut = con.sideB.kind === 'outside'
    // 바깥 포트: 분기 방향 = 챔버 → 입구 = 바깥으로 (+). 로컬 축은 입구가 A면이면 +z, B면이면 −z.
    // 챔버 ↔ 챔버: 분기 B → A = 로컬 +z
    out.push({
      element: {
        id: p.id,
        connectorId: p.id,
        kind: 'port',
        label: con.name,
        xmax: 0,
        radius: Math.sqrt(p.area / Math.PI),
        exposed: aOut || bOut,
        localSign: bOut ? -1 : 1,
      },
      branches: p.ends,
      area: p.area,
      sign: 1,
    })
  }
  return { circuit, probes: out }
}

/** 장면의 움직이는 요소 (회로 순서: 드라이버 → PR → 포트) */
export function motionElements(scene: SpeakerScene, air: Air = STANDARD_AIR): MotionElement[] {
  return probesOf(scene, air).probes.map((p) => p.element)
}

/**
 * 복소 변위 전달 [m/V] (f > 0 만, f = 0 칸은 0 — filters.ts 가 극한으로 채움).
 *   x = sign · ΣU_k/(n·S) / (jω) / Vg
 */
export function motionSpectra(scene: SpeakerScene, freqs: Float64Array, air: Air = STANDARD_AIR): MotionSpectrum[] {
  const { circuit, probes } = probesOf(scene, air)
  const vg = scene.drive.voltage
  const nf = freqs.length
  const out = probes.map((p) => ({ element: p.element, re: new Float64Array(nf), im: new Float64Array(nf) }))
  for (let i = 0; i < nf; i++) {
    const f = freqs[i]
    if (!(f > 0)) continue
    const w = 2 * Math.PI * f
    const sol = circuit.solve(w)
    probes.forEach((p, j) => {
      let ur = 0
      let ui = 0
      for (const b of p.branches) {
        const u = sol.current(b)
        ur += u.re
        ui += u.im
      }
      const k = p.sign / (p.branches.length * p.area * w * vg)
      // (ur + j·ui)/(jω) = (ui − j·ur)/ω
      out[j].re[i] = ui * k
      out[j].im[i] = -ur * k
    })
  }
  return out
}
