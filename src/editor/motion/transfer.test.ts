import { describe, expect, it } from 'vitest'
import { ISOBARIC_TUNNEL_SUB, TWO_WAY_SEALED, HIDDEN_WOOFER_COAX } from '../../scene/examples'
import { chamberVolume } from '../../scene/geometry'
import { solveScene } from '../../scene/physics'
import type { SpeakerScene } from '../../scene/types'
import { STANDARD_AIR as air } from '../../sim/air'
import { logFrequencies } from '../../sim/sweep'
import { prTuningFrequency } from '../../sim/systems/passiveRadiator'
import { portLineTuningFrequency } from '../../sim/systems/vented'
import { ROOM_PRESETS } from '../room/presets'
import { applyRoomPreset } from '../room/roomOps'
import { motionElements, motionSpectra, type MotionSpectrum } from './transfer'
import { MOTION_PR, MOTION_PR_PARAMS, MOTION_VENTED } from './testScenes'

const F = logFrequencies(5, 5000, 24)
const mag = (s: MotionSpectrum, i: number) => Math.hypot(s.re[i], s.im[i])
const byId = (list: MotionSpectrum[], id: string) => {
  const s = list.find((x) => x.element.id === id)
  if (!s) throw new Error(id)
  return s
}
/** (주파수, 칸) 목록 (lo < f < hi) */
const bandOf = (lo: number, hi: number) => Array.from(F, (f, i) => [f, i] as const).filter(([f]) => f > lo && f < hi)
/** 위상차 (a − b) 를 (−180°, 180°] 로 */
const phaseDiffDeg = (a: MotionSpectrum, b: MotionSpectrum, i: number) => {
  const d = Math.atan2(a.im[i], a.re[i]) - Math.atan2(b.im[i], b.re[i])
  return (Math.atan2(Math.sin(d), Math.cos(d)) * 180) / Math.PI
}

describe('변위 전달 크기 = SceneResponse 규약', () => {
  const cases: [string, SpeakerScene][] = [
    ['2웨이 밀폐', TWO_WAY_SEALED],
    ['벤트', MOTION_VENTED],
    ['PR', MOTION_PR],
    ['아이소배릭 (안쪽 드라이버·챔버↔챔버 포트)', ISOBARIC_TUNNEL_SUB],
    ['동축 액티브', HIDDEN_WOOFER_COAX],
  ]
  for (const [name, scene] of cases) {
    it(`${name}: |x|·√2·Vg = excursionPeak (드라이버·PR), 포트 저역 = velocityPeak/ω`, () => {
      const sol = solveScene(scene, F, air)
      const sp = motionSpectra(scene, F, air)
      const vg = scene.drive.voltage
      for (const s of sp) {
        const id = s.element.id
        for (let i = 0; i < F.length; i++) {
          const x = mag(s, i) * Math.SQRT2 * vg
          if (s.element.kind === 'driver') expect(x / sol.drivers[id].excursionPeak[i]).toBeCloseTo(1, 9)
          else if (s.element.kind === 'pr') expect(x / sol.prs[id].excursionPeak[i]).toBeCloseTo(1, 9)
          else if (F[i] < 100) {
            // 포트: 두 끝 평균 (여기) ≤ 두 끝 중 큰 값 (velocityPeak). 두 끝 차이 = 관 안 공기 압축 몫 (V_관/V_챔버 ≈ 1 %,
            // 공진 근처에서 몇 배) 의 절반 → 아래로 5 % 까지
            const ref = sol.ports[id].velocityPeak[i] / (2 * Math.PI * F[i])
            expect(x / ref).toBeLessThan(1 + 1e-9)
            expect(x / ref).toBeGreaterThan(0.95)
          }
        }
      }
    })
  }

  it('바깥 면 요소: x = U_rad/(jω·S) (방사체 복소 체적속도와 부호·위상까지 같음, 강체 대역)', () => {
    for (const scene of [MOTION_VENTED, MOTION_PR, TWO_WAY_SEALED]) {
      const sol = solveScene(scene, F, air)
      const sp = motionSpectra(scene, F, air)
      const vg = scene.drive.voltage
      for (const r of sol.radiators) {
        const s = byId(sp, r.wayId)
        // 개구 면적: 드라이버·PR = Sd 원 (aperture 반경), 포트 = 단면
        const S = r.aperture.kind === 'circle' ? Math.PI * r.aperture.radius ** 2 : r.aperture.width * r.aperture.height
        for (let i = 0; i < F.length; i++) {
          // 브레이크업 진동판: 방사 U = Σ S_i·u_i (링마다 다름) ≠ Sd·코일 속도 — 움직임은 편심 계기와 같은 코일 변위를 쓴다.
          // 강체로 움직이는 저역 (우퍼 브레이크업 ≥ 1.9 kHz, 트위터 수십 kHz) 만 비교. 포트는 100 Hz 아래 (관 평균, 위와 같음)
          if (F[i] > (r.kind === 'port' ? 100 : 300)) continue
          const w = 2 * Math.PI * F[i]
          // U/(jω S) = (Ui − j·Ur)/(ω S)
          const re = r.uIm[i] / (w * S * vg)
          const im = -r.uRe[i] / (w * S * vg)
          const m = Math.hypot(re, im)
          // 드라이버·PR: 300 Hz 의 링 상대 운동 몫 (브레이크업 1.9 kHz 의 (f/fbu)² ≈ 2.5 %) 이 남는다 → 3 %
          const tol = r.kind === 'pr' ? 1e-9 : 0.03
          expect(Math.hypot(s.re[i] - re, s.im[i] - im) / m).toBeLessThan(tol)
        }
      }
    }
  })

  it('방이 있어도 변위는 같다 (방은 원거리 반사만 — 드라이버 부하·회로 불변, 방 듣기 "방 안"/"방 없이" 경로 공통)', () => {
    const roomed = applyRoomPreset(MOTION_VENTED, ROOM_PRESETS[0])
    expect(roomed.room).toBeDefined()
    const a = motionSpectra(MOTION_VENTED, F, air)
    const b = motionSpectra(roomed, F, air)
    a.forEach((s, j) => {
      expect(Array.from(b[j].re)).toEqual(Array.from(s.re))
      expect(Array.from(b[j].im)).toEqual(Array.from(s.im))
    })
  })

  it('요소 목록: 동축 HF·안쪽 드라이버 포함, 바깥 면 없는 요소는 exposed = false', () => {
    const iso = motionElements(ISOBARIC_TUNNEL_SUB)
    expect(iso.filter((e) => !e.exposed).length).toBeGreaterThan(0)
    const coax = motionElements(HIDDEN_WOOFER_COAX)
    expect(coax.some((e) => e.id.endsWith('#hf'))).toBe(true)
  })
})

describe('벤트형: 튜닝 주파수에서 콘이 거의 멈추고 포트가 크게', () => {
  // 해석 근거 (무손실 집중 정수): 콘 체적속도를 상자 컴플라이언스 Cab 와 포트 질량 Map 이 나눠 받는다.
  //   Up/Ud = −1/(1 − ω²/ωb²)·(…) → ωb = 1/√(Map·Cab) 에서 상자·포트 공진이 콘을 붙잡아 콘 변위가 최소, 포트/콘 비가 최대.
  const sp = motionSpectra(MOTION_VENTED, F, air)
  const cone = byId(sp, 'w')
  const port = byId(sp, 'port')
  const Vb = chamberVolume(MOTION_VENTED, 'main')
  // 관 압축성을 넣은 Helmholtz 튜닝 (흡음재 없는 상자라 이것이 실제 튜닝에 가장 가깝다)
  const fb = portLineTuningFrequency(Vb, { shape: 'round', diameter: 0.05, length: 0.15 }, air)
  const band = bandOf(15, 200)
  const argmin = (b: (readonly [number, number])[], y: (i: number) => number) =>
    b.reduce((a, c) => (y(c[1]) < y(a[1]) ? c : a))[1]

  it('콘 변위 (fb/2–1.5·fb 안의 골) 와 포트/콘 변위 비 최대가 fb 에', () => {
    // 콘 변위는 높은 쪽에서 질량 제어 (∝ 1/f²) 로 계속 줄어드므로 전체 최소가 아니라 두 봉우리 사이 골을 본다
    const iMin = argmin(bandOf(fb / 2, fb * 1.5), (i) => mag(cone, i))
    const iRatio = argmin(band, (i) => -mag(port, i) / mag(cone, i))
    // 허용 ±5 %: 누설 QL = 7 (병렬 저항이 골을 조금 옮김), 격자 간격 1/24 옥타브 = 2.9 %
    expect(F[iMin] / fb).toBeGreaterThan(0.95)
    expect(F[iMin] / fb).toBeLessThan(1.05)
    expect(F[iRatio] / fb).toBeGreaterThan(0.95)
    expect(F[iRatio] / fb).toBeLessThan(1.05)
  })

  it('포트 변위 절댓값 봉우리는 fb 바로 아래 (U/ω 가중) — fb 에서도 봉우리의 절반 이상', () => {
    // 포트 체적속도 봉우리는 fb 이지만 변위 = U/ω 라 낮은 쪽으로 조금 기운다 (관찰 포인트: "fb 근처에서 크게")
    const iPeak = argmin(band, (i) => -mag(port, i))
    expect(F[iPeak] / fb).toBeGreaterThan(0.6)
    expect(F[iPeak] / fb).toBeLessThan(1)
    const i = F.findIndex((f) => f >= fb)
    expect(mag(port, i) / mag(port, iPeak)).toBeGreaterThan(0.5)
  })

  it('fb 에서 포트 변위 ≫ 콘 변위, 콘 변위는 fb 아래·위 봉우리보다 훨씬 작다', () => {
    const i = F.findIndex((f) => f >= fb)
    const ratio = mag(port, i) / mag(cone, i)
    // 면적 비 Sd/Sp ≈ 6.8 에 공진 이득 (≈ QL 수준) 이 곱해짐 → 수십 배
    expect(ratio).toBeGreaterThan(20)
    const peakBelow = Math.max(...band.filter(([f]) => f < fb * 0.7).map(([, j]) => mag(cone, j)))
    expect(mag(cone, i) / peakBelow).toBeLessThan(0.3)
  })

  it('fb 아래 (0.5·fb): 콘과 포트는 반대로 (바깥 + 규약), fb 위 (2·fb): 같은 쪽', () => {
    // 저역: 상자 압력 강하가 포트 공기를 안으로 끌어들임 (콘이 나올 때 포트는 들어감 → 음향 상쇄 = 4차 롤오프)
    const lo = F.findIndex((f) => f >= fb * 0.5)
    expect(Math.abs(phaseDiffDeg(cone, port, lo))).toBeGreaterThan(150)
    const hi = F.findIndex((f) => f >= fb * 2)
    expect(Math.abs(phaseDiffDeg(cone, port, hi))).toBeLessThan(40)
  })
})

describe('PR: fb 아래에서 콘과 PR 은 반대로', () => {
  // 해석 근거: fb 아래 (특히 PR 자체 공진 fp 아래) PR 은 서스펜션 스티프니스가 지배 → 변위 = 상자 압력 × Sd/k (같은 위상).
  //   콘이 나오면 상자 압력이 떨어져 PR 이 안으로 → 바깥 + 규약에서 180°. fb 위는 질량 지배 → −ω²M 부호가 뒤집혀 같은 쪽.
  const sp = motionSpectra(MOTION_PR, F, air)
  const cone = byId(sp, 'w')
  const pr = byId(sp, 'pr')
  const Vb = chamberVolume(MOTION_PR, 'main')
  const fb = prTuningFrequency(Vb, MOTION_PR_PARAMS, 1, air)

  it('0.5·fb 에서 위상차 ≈ 180° (±25°: Qms = 6 서스펜션 손실 + 누설 QL = 7)', () => {
    const i = F.findIndex((f) => f >= fb * 0.5)
    expect(Math.abs(phaseDiffDeg(cone, pr, i))).toBeGreaterThan(155)
  })

  it('fb 근처에서 콘 변위 골 (fb/2–1.5·fb)', () => {
    const band = bandOf(fb / 2, fb * 1.5)
    const iMin = band.reduce((a, b) => (mag(cone, b[1]) < mag(cone, a[1]) ? b : a))[1]
    // ±7 %: prTuningFrequency 는 무손실 집중 정수, PR 서스펜션 손실 (Qms = 6) 과 누설이 골을 옮김 + 격자 2.9 %
    expect(F[iMin] / fb).toBeGreaterThan(0.93)
    expect(F[iMin] / fb).toBeLessThan(1.07)
  })
})
