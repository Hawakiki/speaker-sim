/**
 * 과장광고 판정 (물리로 들통). 문구 목록은 ads.ts. 감점 규칙은 verdicts.ts 와 같다 (오해 6 · 거짓 15+ · 확인 불가 3).
 *
 * 쓰는 물리 (항목별 주석에 숫자):
 *   상반성 (reciprocity): 수동 선형 도선은 어느 방향으로 흘러도 같은 임피던스 → 방향을 바꿔도 0.000 dB
 *   노르트하임 규칙: 합금 비저항 ρ ≈ Σxᵢρᵢ + C·Σxᵢxⱼ — 섞을수록 커진다 (순금속보다 나쁨)
 *   12 V 차 전기: 전류 = P / (12 V × 앰프 효율 0.85)
 *   음향 출력: 반공간 1 m 에서 SPL L 이면 W = 2π·p²/(ρc), p = 20 µPa·10^(L/20)
 *   드브로이 파장 λ = h / (m·v)
 */
import { orphanGroups, deleteParts } from '../editor/orphanXover'
import { simulateScene } from '../scene/physics'
import { STANDARD_AIR } from '../sim/air'
import { AD_CATALOG } from './ads'
import { curveAt, type Measurement } from './measure'
import { hz, num, PENALTY, requiredTolerance, deviationAt, type VerdictResult } from './verdicts'
import type { SpecSheet } from './types'

export interface AdContext {
  readonly m: Measurement
  readonly sheet: SpecSheet
}

type Judge = (ctx: AdContext, value: number | undefined) => VerdictResult

const ok = (note: string): VerdictResult => ({ verdict: 'true', note, penalty: 0 })
const mislead = (note: string, penalty: number = PENALTY.misleading): VerdictResult => ({ verdict: 'misleading', note, penalty })
const unver = (note: string): VerdictResult => ({ verdict: 'unverifiable', note, penalty: PENALTY.unverifiable })
const lie = (note: string, excess = 0): VerdictResult => ({
  verdict: 'false',
  note,
  penalty: Math.min(PENALTY.falseMax, PENALTY.false + Math.max(0, Math.min(10, excess))),
})

/** 태양 광도 [W] (IAU 2015 공칭값) */
export const SUN_WATTS = 3.828e26
/** 승용차 큰 발전기 [A] */
export const CAR_ALTERNATOR_A = 250
/** 플랑크 상수 [J·s] */
const PLANCK = 6.626e-34

/** 반공간 1 m 에서 SPL L 의 음향 출력 [W] 의 log₁₀ */
export function log10AcousticWatts(spl: number): number {
  const rc = STANDARD_AIR.rho * STANDARD_AIR.c
  return Math.log10((2 * Math.PI) / rc) + 2 * Math.log10(20e-6) + spl / 10
}

const pow10Text = (lg: number) => `10^${Math.round(lg)}`

/** 출력 광고 공통: 배수 ratio 가 이 이하면 오해 */
function wattsAd(label: string, limitRatio: number): Judge {
  return ({ m }, v) => {
    const w = v ?? 0
    const P = m.sheet.powerRms
    const r = w / Math.max(P, 1e-6)
    if (r <= 1.25) return ok(`${label} ${num(w)} W — 측정 연속 정격 ${num(P)} W 안입니다.`)
    if (r <= limitRatio) return mislead(`${label} ${num(w)} W — 계속 낼 수 있는 건 ${num(P)} W 입니다 (${num(r)}배 부풀림).`)
    return lie(`${label} ${num(w)} W — 측정 연속 정격 ${num(P)} W 의 ${num(r)}배입니다.`, 5 * Math.log2(r / limitRatio))
  }
}

const has = (m: Measurement, mat: string) => m.drivers.some((d) => d.material === mat)

function coatAd(mat: 'beryllium' | 'diamond' | 'titanium', name: string, thick: string): Judge {
  return ({ m }) => {
    if (has(m, mat)) return ok(`진짜 ${name} 진동판이 들어 있습니다 — 코팅이 아니라 통째로입니다.`)
    const base = [...new Set(m.drivers.map((d) => d.material).filter((x) => x !== null))].join('·') || '강체 피스톤'
    return mislead(`${name} 진동판은 없습니다. 코팅이라면 바탕은 ${base} 이고, ${thick} 코팅으로는 진동판 강성·분할 진동이 거의 안 바뀝니다.`)
  }
}

/** 가장 무거운 진동계 질량 [kg] (T/S 에서) */
function heaviestMms(m: Measurement): number {
  let best = 0
  for (const d of m.drivers) {
    const ts = d.model.ts
    const rc2 = STANDARD_AIR.rho * STANDARD_AIR.c ** 2
    const Cms = ts.Vas / (rc2 * ts.Sd * ts.Sd)
    best = Math.max(best, 1 / ((2 * Math.PI * ts.Fs) ** 2 * Cms))
  }
  return best || 0.01
}

export const AD_JUDGES: Readonly<Record<string, Judge>> = {
  pmpoPower: wattsAd('PMPO', 8),
  peakPower: wattsAd('PEAK', 4),
  maxWatts: wattsAd('MAX', 4),
  fuseSum: ({ m }, v) => {
    const w = v ?? 0
    const P = m.sheet.powerRms
    const amps = w / 14.4
    const note = `퓨즈 정격 합 ${num(w)} W (14.4 V 로 치면 퓨즈 ${num(amps)} A) — 퓨즈는 끊어지는 전류일 뿐입니다. 측정 연속 정격 ${num(P)} W.`
    return w <= 1.25 * P ? mislead(note) : lie(note, 5 * Math.log2(w / P / 2))
  },
  carAudio: ({ m }, v) => {
    const w = v ?? 20000
    const amps = w / (12 * 0.85)
    const P = m.sheet.powerRms
    if (amps > CAR_ALTERNATOR_A)
      return lie(
        `${num(w)} W ÷ 12 V ÷ 효율 0.85 ≈ ${num(amps)} A — 승용차 발전기는 ${CAR_ALTERNATOR_A} A 남짓, 배터리 선이 먼저 녹습니다. 측정 연속 정격 ${num(P)} W.`,
        10,
      )
    return w <= 1.25 * P ? ok(`${num(w)} W — 12 V 에서 ${num(amps)} A, 가능은 합니다. 측정 ${num(P)} W.`) : lie(`${num(w)} W — 측정 연속 정격 ${num(P)} W 입니다.`, 5 * Math.log2(w / P))
  },
  goatSpeaker: ({ m }) => {
    const big = Math.max(...m.drivers.map((d) => d.frameInches), 0)
    const xmax = Math.max(...m.drivers.map((d) => d.model.ts.Xmax), 0) * 1000
    const lg = log10AcousticWatts(1000)
    const suns = lg - Math.log10(SUN_WATTS)
    return lie(
      `하나씩 봅니다. 60인치 = 1.52 m (이 제품 가장 큰 유닛 ${num(big, 2)}″). 20000 W (측정 연속 ${num(m.sheet.powerRms)} W). ` +
        `XMAX 1 m (측정 ${num(xmax, 1)} mm — 1 m 면 콘이 방을 나갑니다). SPL 1000 dB: 공기 한계 ≈ 194 dB, ` +
        `1 m 에서 1000 dB 를 내려면 음향 출력 ≈ ${pow10Text(lg)} W = 태양 ${pow10Text(suns)} 개. GOAT 는 맞을지도 모릅니다 (염소 울음 ≈ 90 dB).`,
      10,
    )
  },
  dspFlat20Hz: ({ m, sheet }) => {
    const ch = m.scene.network.channels ?? []
    const dsp = ch.some((c) => c.dsp.some((b) => b.kind === 'linkwitz' || b.kind === 'lowshelf' || b.kind === 'peak'))
    const dev = deviationAt(m, 20)
    if (!dsp) return lie(`DSP 저음 보정이 없습니다 (${ch.length ? '액티브지만 저음 EQ 없음' : '패시브'}). 20 Hz 는 ${num(dev)} dB 입니다.`, 5)
    if (dev < -3) return lie(`DSP 를 넣어도 20 Hz 는 ${num(dev)} dB 입니다 — 플랫이 아닙니다.`, -dev - 3)
    const ratios = Object.values(m.excursionRatio).map((r) => curveAt(m.freqs, r, 20))
    const x = Math.max(0, ...ratios)
    if (x > 1) {
      const hidden = !sheet.graphs.distortion
      return mislead(
        `작은 신호 응답은 20 Hz 까지 플랫 (${num(dev)} dB) 이 맞습니다. 그런데 1 W (2.83 V) 에서 20 Hz 편심이 Xmax 의 ${num(x * 100, 0)} % 입니다 — 조금만 키워도 찌그러집니다.${hidden ? ' 최대 음압 그래프를 숨긴 이유가 이거군요.' : ''}`,
        hidden ? 10 : PENALTY.misleading,
      )
    }
    return ok(`20 Hz ${num(dev)} dB, 1 W 편심도 Xmax 의 ${num(x * 100, 0)} % — DSP 보정이 진짜 일을 합니다.`)
  },
  hqResBadge: ({ m }) => {
    const dev = deviationAt(m, 40000)
    if (dev >= -10) return ok(`40 kHz 에서 ${num(dev)} dB — 초음파까지 실제로 나옵니다 (박쥐가 좋아합니다).`)
    return lie(`인증 흉내 배지입니다. 40 kHz 에서 ${num(dev)} dB — 고해상도 인증 기준 (40 kHz 재생) 에 못 미칩니다.`, (-dev - 10) / 3)
  },
  range5to50k: ({ m }) => {
    const need = requiredTolerance(m, 5, 50000)
    const r = m.sheet.range3dB
    if (need <= 3.25) return ok(`5 Hz–50 kHz 가 ±3 dB 안입니다. 이건 그냥 기적입니다.`)
    if (need <= 10) return mislead(`5 Hz–50 kHz 가 참이 되려면 ±${num(need)} dB 가 필요합니다 (측정 ±3 dB ${hz(r[0])}–${hz(r[1])}).`)
    return lie(`5 Hz–50 kHz 가 참이 되려면 ±${num(need)} dB 가 필요합니다 — 그 끝은 사실상 무음입니다 (측정 ±3 dB ${hz(r[0])}–${hz(r[1])}).`, (need - 10) / 3)
  },
  phantomPhaseNetwork: ({ m }) => {
    const groups = orphanGroups(m.scene)
    if (groups.length === 0) return lie('회로도를 다 뒤졌지만 그런 회로가 없습니다. 이름만 있는 유령입니다.', 5)
    const ids = groups.flatMap((g) => g.parts.map((p) => p.id))
    let zNote = ''
    try {
      const clean = deleteParts(m.scene, ids)
      const f = m.freqs
      const z0 = Math.min(...m.half.impedanceMag)
      const z1 = Math.min(...simulateScene(clean, f, STANDARD_AIR, { space: 'halfSpace' }).impedanceMag)
      zNote = ` 최저 임피던스를 ${num(z1, 2)} Ω → ${num(z0, 2)} Ω 로 끌어내립니다.`
    } catch {
      zNote = ''
    }
    return mislead(`있긴 있습니다: 드라이버에 안 이어진 유령 가지 ${ids.join(', ')}. 하는 일은 위상 정렬이 아니라 앰프 전류 먹기입니다.${zNote}`)
  },
  cableDirection: () =>
    lie('수동 도선은 상반성 (reciprocity) 이 성립합니다 — 어느 방향으로 흘러도 저항·인덕턴스가 같아 방향을 바꿔도 0.000 dB 입니다. 화살표는 인쇄입니다.', 3),
  ofcSilverWiring: ({ m }) => {
    // 내부 배선 왕복 1 m, 1.5 mm² : 구리 R = 1.724e-8·1/1.5e-6 ≈ 11.5 mΩ, 순은은 전도율 +6 % → ΔR ≈ 0.7 mΩ
    const Z = m.active ? 8 : m.sheet.impedanceNominal
    const dR = 0.0115 * (1 - 1 / 1.06)
    const db = 20 * Math.log10((Z + dR) / Z)
    return mislead(`정말 썼다 쳐도 배선 1 m 저항 차이 ≈ ${num(dR * 1000, 2)} mΩ, 공칭 ${num(Z)} Ω 에서 ${db.toFixed(4)} dB 입니다.`)
  },
  audioGradeCaps: ({ m }) => {
    const caps = m.scene.network.parts.filter((p) => p.kind === 'C')
    if (caps.length === 0) return lie('패시브 크로스오버 콘덴서가 하나도 없습니다.', 3)
    const esr = Math.max(...caps.map((c) => (c.kind === 'C' ? c.esr : 0)))
    return mislead(`콘덴서 ${caps.length}개 — 소리를 정하는 건 µF 값과 ESR (여기 최대 ${num(esr, 3)} Ω) 입니다. 같은 값이면 "오디오 등급" 도 응답이 같습니다.`)
  },
  cryoTreated: () => unver('얼렸다 녹였는지는 측정으로 알 수 없습니다. 녹은 뒤 구리 결정·저항이 측정 가능하게 바뀐다는 근거도 없습니다.'),
  berylliumCoat: coatAd('beryllium', '베릴륨', '몇 µm'),
  diamondCoat: coatAd('diamond', '다이아몬드', '몇 µm'),
  titaniumCoat: coatAd('titanium', '티타늄', '몇 µm'),
  grapheneCoat: ({ m }) => {
    const base = [...new Set(m.drivers.map((d) => d.material).filter((x) => x !== null))].join('·') || '강체 피스톤'
    return mislead(`그래핀 한 겹은 0.34 nm 입니다. 진동판 바탕은 ${base} — 원자 한 겹 칠해도 강성은 그대로입니다.`)
  },
  auAgPdAlloy: () =>
    lie(
      '노르트하임 규칙: 합금 비저항은 섞을수록 커집니다 (ρ ≈ Σxᵢρᵢ + C·Σxᵢxⱼ). 금-은-팔라듐 합금 ≈ 15 µΩ·cm 로 구리 (1.7) 의 약 9배 — ' +
        '같은 코일이면 Re 가 9배, 같은 Re 면 선 무게 9배로 감도가 떨어집니다. 이 제품 코일은 구리 계열입니다.',
      5,
    ),
  gotldPlated: () => lie('주기율표에 Gotld (Gt) 원소는 없습니다. 업계 최초인 건 맞습니다.', 0),
  burnIn200h: () =>
    mislead('새 서스펜션은 처음 몇 시간에 Fs 가 몇 % 내려가는 게 맞지만 (응답 차이 ≈ 0.5 dB 이하, 공진 근처만) 200시간 "필수" 근거는 없습니다. 200시간 동안 길들여지는 건 귀입니다.'),
  grammophyTuned: () => unver('누가 튜닝했는지는 측정 마이크에 안 잡힙니다. 응답 그래프가 대신 말합니다.'),
  militaryGrade: () => unver('MIL 규격은 낙하·진동·습도 시험이지 음질 규격이 아닙니다. 시험 성적서가 없어 확인할 수 없습니다.'),
  quantumSound: ({ m }) => {
    const mms = heaviestMms(m)
    const v = 2 * Math.PI * 50 * 1e-3 // 50 Hz·1 mm 편심 봉우리 속도
    const lambda = PLANCK / (mms * v)
    return lie(`진동판 (${num(mms * 1000, 1)} g, ${num(v, 2)} m/s) 의 드브로이 파장은 ${lambda.toExponential(1)} m — 양자 효과는 원자 크기에서나 나옵니다. 스피커는 고전 역학입니다.`, 3)
  },
  handmadeLimited: (_c, v) => unver(`${num(v ?? 0)}대 한정·수작업인지는 측정으로 알 수 없습니다. 손으로 만들어도 물리는 같습니다.`),
  heavyPremium: ({ m }, v) => {
    const w = v ?? m.sheet.weightKg
    const real = m.sheet.weightKg
    if (w > real * 1.1) return lie(`${num(w)} kg 라 했지만 측정 ${num(real)} kg 입니다.`, 5 * Math.log2(w / real))
    const plate = Math.max(0, w - real)
    return mislead(`${num(real)} kg 맞습니다. 다만 무게는 음질이 아닙니다 — 철판 추 ${num(plate || 5)} kg 를 넣으면 원가만 오르고 응답은 그대로입니다.`)
  },
}

/** 광고 하나 판정 (목록에 없는 id 는 확인 불가) */
export function judgeAd(ctx: AdContext, id: string, value: number | undefined): VerdictResult {
  const j = AD_JUDGES[id]
  if (!j) return unver(`알 수 없는 광고 문구 (${id}) 입니다.`)
  return j(ctx, value ?? AD_CATALOG[id]?.defaultValue)
}
