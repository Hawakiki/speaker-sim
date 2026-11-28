/**
 * 리뷰 글감: 측정·장면·판정에서 "이 제품만의 특징" 을 뽑는다 (순수 함수, 결정적). 글로 엮는 건 review.ts.
 *
 * 글감 하나 = 주제 (topic, 같은 주제는 글에 하나만) · 눈에 띄는 정도 (salience, 0–1.5) · 성격 (좋음/나쁨/이상함/정보) ·
 *   숫자 한 줄 (하이라이트) · 본문 문장 변형 · 헤드라인 변형 · 장점/단점 · 이런 분께/피하세요.
 * 기준 (숫자는 리뷰어 측정 — 문턱은 흔한 시판 제품 범위를 기준으로 "눈에 띄는" 쪽만):
 *   저음: f6 ≤ 40 Hz 이고 상자 ≤ 30 L 면 좋음, f6 ≥ 90 Hz 면 나쁨. 서브만 있는 장면은 f6 와 부피만.
 *   감도 (2.83 V/1 m 반공간): ≥ 92 dB 좋음, ≤ 82 dB 나쁨 (패시브만 — 100 dB 에 드는 앰프 W = 10^((100 − S)/10), 8 Ω 환산).
 *   청취창 σ: ≤ 0.9 dB 좋음, ≥ 2.5 dB 나쁨 (가장 큰 혹·골의 주파수·dB 를 함께).
 *   지향성 (스피노라마 지도, 대역 = [max(800 Hz, f3 하한), min(8 kHz, f3 상한)], 1 옥타브 이상일 때만):
 *     위아래 대칭 = |수직 +15° − 수직 −15°| 대역 평균 (동축이고 < 0.5 dB 면 좋음, 동축 아닌데 ≥ 3 dB 면 나쁨)
 *     위아래 간섭 딥 = 수직 ±15° 의 300 Hz–10 kHz 최저 (≤ −6 dB, 웨이 2개 이상)
 *     빔 = 음향 출력 DI 2–8 kHz 평균 ≥ 8 dB, 넓음 = 수평 60° 1–10 kHz 평균 ≥ −3 dB 이고 DI < 5 dB
 *   최대 음압: 저음 (f6 위 첫 톤)·고음 (대역 끝 톤) 에서 먼저 걸리는 한계 (행정·열·코일 사망·포트) 와 그 입력,
 *     상자 대비 = 측정 − (100 + 8·log₁₀(V/10 L)) (scores.ts expectedMaxSpl) — ±5 dB 넘으면 눈에 띔.
 *   코일 사망: 90 dB 레벨에서 죽는 톤 (가장 크게), 대역 안에서 최대 음압 한계가 코일 사망인 톤.
 *   포트 바람 소리: 저음 톤 (f6/1.5 위, 200 Hz 이하) 의 한계가 포트 공기 속도.
 *   PR·포트 동물원: 포트 + PR ≥ 3 이면 동물원, PR 이 있으면 PR.
 *   THD (90 dB): ≤ 0.15 % 좋음, ≥ 2 % 나쁨. 원가 대비 가격: < 1배 · ≥ 10배. 무게: ≥ 25 kg · ≤ 3 kg.
 *   철의 법칙: 한계 비 ρ ≥ 1 이면 이상함, 아니면 세 꼭짓점 (크기 log₂(10 L/V) · 저음 3·log₂(60 Hz/f3) · 효율 log₂(η₀/η₈₆))
 *     중 가장 낮은 것을 "버린 꼭짓점" 으로 (모두 η₀ 의 log₂ 몫 — η₀ ∝ f3³·V 라 같은 단위).
 *   현실성 < 85 · 유령 가지 (editor/orphanXover) · DSP 몰빵 EQ (채널 한 곳 부스트 합 ≥ 10 dB, linkwitz = 40·log₁₀(f₀/f_p)) ·
 *   설계 창 유닛 · 특이 진동판 (베릴륨·다이아몬드·세라믹·마그네슘·티타늄) · 최저 임피던스 < 3.2 Ω.
 * 서브우퍼 (m.sub, measure.ts 판별) 는 청취창·지향성 대신 서브 글감:
 *   통과대역 σ ≤ 0.6 dB 좋음, ≥ 1.5 dB 나쁨 ("원노트 베이스" — 가장 큰 굴곡의 주파수·dB 를 함께).
 *   저역 최대 음압 = 20–63 Hz 톤별 연속 최대 (몇 Hz 에서 몇 dB) 와 Pa 평균, 상자 대비 = 측정 − (106 + 8·log₁₀(V/30 L))
 *     (scores.ts expectedSubLfSpl): 평균 ≥ 108 dB 또는 +4 dB 면 좋음 (이웃 민원 농담), ≤ 100 dB 또는 −5 dB 면 나쁨.
 *   저역 THD (90 dB, f6–120 Hz 최대) ≤ 0.3 % 좋음, ≥ 2 % 나쁨. 포트 바람 소리는 같은 기준에 서브용 문장.
 */
import { orphanGroups } from '../editor/orphanXover'
import { sceneRealism } from '../editor/realism'
import { HF_WAY_SUFFIX } from '../scene/physics'
import type { DiaphragmMaterialId, SpeakerScene } from '../scene/types'
import { DIAPHRAGM_MATERIALS } from '../sim/materials'
import type { Measurement, SubMeasure } from './measure'
import { bassRelOctaves, etaFromSpl1W, expectedMaxSpl, expectedSubLfSpl } from './scores'
import { hz, num } from './verdicts'
import type { CostBreakdown, ProductDraft, Scores } from './types'

export type FactTone = 'good' | 'bad' | 'odd' | 'info'

export interface Fact {
  readonly id: string
  /** 같은 주제는 글에 하나만 */
  readonly topic: string
  readonly salience: number
  readonly tone: FactTone
  /** 숫자 한 줄 */
  readonly highlight: string
  /** 본문 문장 변형 (하나를 고름) */
  readonly lines: readonly string[]
  /** 헤드라인 변형 (제품 이름 포함) */
  readonly headlines: readonly string[]
  readonly pro?: string
  readonly con?: string
  readonly forWhom?: string
  readonly avoidIf?: string
}

export interface FactInput {
  /** 「제품 이름」 */
  readonly q: string
  readonly draft: ProductDraft
  readonly m: Measurement
  readonly cost: CostBreakdown
  readonly scores: Scores
  readonly ironRatio: number
  readonly ironEta0: number
}

export const won = (x: number): string =>
  x >= 1e8 ? `${num(x / 1e8, 1)}억 원` : x >= 1e4 ? `${Math.round(x / 1e4).toLocaleString('ko-KR')}만 원` : `${Math.round(x).toLocaleString('ko-KR')}원`
/**
 * 조사 고르기: 마지막 한글 글자에 받침이 있으면 a (을·이·과·은), 없으면 b (를·가·와·는).
 * 한글이 없으면 (숫자·영문 이름) a 쪽 — 괄호 안 영문 ("행정 (Xmax)") 은 건너뛰고 그 앞 한글을 본다.
 */
export function josa(word: string, a: string, b: string): string {
  const s = word.replace(/\s*\([^)]*\)\s*$/, '')
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s.charCodeAt(i)
    if (c >= 0xac00 && c <= 0xd7a3) return `${word}${(c - 0xac00) % 28 === 0 ? b : a}`
    if (/[0-9A-Za-z]/.test(s[i])) break
  }
  return `${word}${a}`
}
const L = (v: number) => `${num(v * 1000, 1)} L`
const db = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${num(Math.abs(x), d)} dB`
const watts = (v: number) => `${num((v * v) / 8, v * v < 80 ? 1 : 0)} W`
const ETA_86 = etaFromSpl1W(86)

const idx = (f: ArrayLike<number>, lo: number, hi: number) => {
  const out: number[] = []
  for (let i = 0; i < f.length; i++) if (f[i] >= lo && f[i] <= hi) out.push(i)
  return out
}
const meanOf = (a: ArrayLike<number>, ii: readonly number[]) => (ii.length ? ii.reduce((s, i) => s + a[i], 0) / ii.length : NaN)

/** 웨이·포트·PR id → 화면 이름 */
export function partName(scene: SpeakerScene, id: string | null): string {
  if (!id) return '어딘가'
  const hf = id.endsWith(HF_WAY_SUFFIX)
  const cid = hf ? id.slice(0, -HF_WAY_SUFFIX.length) : id
  const c = scene.connectors.find((x) => x.id === cid)
  return `${c?.name ?? cid}${hf ? ' HF' : ''}`
}

const LIMIT_TEXT = { excursion: '진동판 행정 (Xmax)', thermal: '코일 열', coilDeath: '코일 사망', port: '공기 속도 (바람 소리)' } as const
const MAGNET = { ferrite: '페라이트', neodymium: '네오디뮴', alnico: '알니코' } as const
const EXOTIC: readonly DiaphragmMaterialId[] = ['beryllium', 'diamond', 'ceramic', 'magnesium', 'titanium']
export const matName = (id: DiaphragmMaterialId): string => DIAPHRAGM_MATERIALS[id].name.replace(/\s*\(.*\)$/, '')
/** 혼·웨이브가이드·압축 드라이버가 있음 */
export const hasHorn = (m: Measurement): boolean =>
  m.drivers.some((d) => d.model.compression) || m.scene.connectors.some((c) => c.kind === 'horn' || (c.kind === 'driver' && c.horn !== undefined))
/** 서브우퍼 (measure.ts 판별) */
const subOnly = (m: Measurement) => m.sub !== null

// ---------------------------------------------------------------------------
// 주제별
// ---------------------------------------------------------------------------

function bassFact(x: FactInput): Fact {
  const { m, q } = x
  const f6 = m.sheet.f6
  const V = m.volume
  if (subOnly(m)) {
    const deep = f6 <= 30
    return {
      id: 'bass.sub',
      topic: 'bass',
      salience: deep ? 0.75 : 0.5,
      tone: deep ? 'good' : 'info',
      highlight: `저음 −6 dB: ${hz(f6)} (상자 ${L(V)})`,
      lines: [
        `${L(V)} 상자에서 −6 dB 가 ${hz(f6)} 입니다.${deep ? ' 바지가 펄럭이는 대역입니다.' : ''}`,
        `서브우퍼답게 숫자는 저음 하나입니다: ${hz(f6)} (−6 dB), 상자 ${L(V)}.`,
      ],
      headlines: deep
        ? [`${q} ${hz(f6)}, 아랫집에서 먼저 연락이 왔다`, `${q} ${L(V)} 에서 ${hz(f6)} — 바닥이 운다`]
        : [`${q} ${hz(f6)} 에서 멈추는 서브`, `${q} 서브인데 ${hz(f6)}`],
      pro: deep ? `${hz(f6)} 까지 내려가는 깊은 저음` : undefined,
      forWhom: deep ? '영화 폭발음을 몸으로 느끼고 싶은 분' : '작은 방에 서브를 처음 들이는 분',
      avoidIf: deep ? '층간 소음에 민감한 집' : undefined,
    }
  }
  const oct = bassRelOctaves(m)
  const rel = Number.isFinite(oct) ? oct : 0
  if (f6 <= 40 && V <= 0.03)
    return {
      id: 'bass.deepSmall',
      topic: 'bass',
      salience: 0.75 + Math.max(0, Math.min(0.4, 0.2 * rel)),
      tone: 'good',
      highlight: `저음 −6 dB: ${hz(f6)} (상자 ${L(V)})`,
      lines: [
        `${L(V)} 상자에서 −6 dB 가 ${hz(f6)} 입니다. 이 크기에서 이만큼 내려가는 건 성실한 설계입니다.`,
        `크기를 보고 저음을 기대하지 않았는데, 마이크는 ${hz(f6)} (−6 dB) 를 찍었습니다. 상자는 ${L(V)} 뿐입니다.`,
        `저음이 상자 크기 (${L(V)}) 를 배신합니다 — 좋은 쪽으로. −6 dB ${hz(f6)}.`,
      ],
      headlines: [`${q} ${L(V)} 에서 ${hz(f6)} — 상자가 거짓말을 한다`, `${q} 작은 몸, ${hz(f6)} 저음`, `${q} 이 크기에 ${hz(f6)}? 다시 쟀다`],
      pro: `${L(V)} 에 −6 dB ${hz(f6)} 의 저음`,
      forWhom: '서브우퍼 없이 책상 위에서 저음까지 원하는 분',
    }
  if (f6 <= 40)
    return {
      id: 'bass.deep',
      topic: 'bass',
      salience: 0.45,
      tone: 'good',
      highlight: `저음 −6 dB: ${hz(f6)} (상자 ${L(V)})`,
      lines: [`큰 상자 (${L(V)}) 값을 합니다: −6 dB ${hz(f6)}.`, `저음은 ${hz(f6)} (−6 dB) 까지 — ${L(V)} 의 공기가 일을 합니다.`],
      headlines: [`${q} ${hz(f6)} 까지 내려가는 큰 상자`, `${q} ${L(V)} 의 공기가 일한다`],
      pro: `−6 dB ${hz(f6)} 의 깊은 저음`,
      forWhom: '서브우퍼 없이 오르간 저음까지 듣고 싶은 분',
      avoidIf: '좁은 방 (큰 상자가 방 공진을 깨웁니다)',
    }
  if (f6 >= 90)
    return {
      id: 'bass.shallow',
      topic: 'bass',
      salience: 0.45 + Math.min(0.4, (f6 - 90) / 150),
      tone: 'bad',
      highlight: `저음 −6 dB: ${hz(f6)} (상자 ${L(V)})`,
      lines: [
        `저음은 ${hz(f6)} (−6 dB) 에서 퇴근합니다. 베이스 기타 맨 아래 줄 (41 Hz) 은 배음으로만 들립니다.`,
        `−6 dB 가 ${hz(f6)} 입니다. 킥 드럼의 "쿵" 보다 "탁" 이 먼저 옵니다.`,
      ],
      headlines: [`${q} 저음은 ${hz(f6)} 에서 퇴근한다`, `${q} "쿵" 대신 "탁", ${hz(f6)}`],
      con: `저음이 ${hz(f6)} (−6 dB) 에서 끝남`,
      forWhom: '서브우퍼와 같이 쓸 분',
      avoidIf: '서브 없이 전자음악·영화를 크게 들을 분',
    }
  return {
    id: 'bass.mid',
    topic: 'bass',
    salience: 0.15,
    tone: 'info',
    highlight: `저음 −6 dB: ${hz(f6)} (상자 ${L(V)})`,
    lines: [`저음은 −6 dB ${hz(f6)}, 상자 ${L(V)} 에 걸맞은 숫자입니다.`],
    headlines: [`${q} ${L(V)}, ${hz(f6)}, 딱 그만큼`],
  }
}

function sensFact(x: FactInput): Fact | null {
  const { m, q } = x
  const S = m.sheet.sensitivity2V83
  const horn = hasHorn(m)
  const w100 = 10 ** ((100 - S) / 10)
  if (S >= 92)
    return {
      id: 'sens.high',
      topic: 'sens',
      salience: 0.55 + Math.min(0.4, (S - 92) / 10) + (horn ? 0.15 : 0),
      tone: 'good',
      highlight: `감도 ${num(S)} dB (2.83 V/1 m)${m.active ? ' — 내장 앰프 이득 포함' : ` — 100 dB 에 ${num(w100, 2)} W`}`,
      lines: [
        `감도 ${num(S)} dB (2.83 V/1 m)${horn ? ' — 혼이 공기를 붙잡아 소리를 그대로 밀어냅니다' : ''}. ${m.active ? '내장 앰프가 힘들 일이 없습니다.' : `1 m 100 dB 에 ${num(w100, 2)} W 면 됩니다.`}`,
        `${num(S)} dB 감도${horn ? ' (혼 덕분)' : ''}. 볼륨을 조금만 올려도 방이 찹니다.`,
      ],
      headlines: [`${q} 감도 ${num(S)} dB, 속삭여도 들린다`, `${q} ${horn ? '혼이 ' : ''}${num(S)} dB 로 밀어붙인다`],
      pro: `높은 감도 ${num(S)} dB${horn ? ' (혼)' : ''}`,
      forWhom: m.active ? '큰 방·작업실에서 크게 틀 분' : '출력 작은 진공관 앰프를 쓰는 분',
    }
  if (S <= 82 && !m.active)
    return {
      id: 'sens.low',
      topic: 'sens',
      salience: 0.5 + Math.min(0.5, (82 - S) / 12),
      tone: 'bad',
      highlight: `감도 ${num(S)} dB (2.83 V/1 m) — 100 dB 에 ${num(w100, 0)} W (8 Ω 환산)`,
      lines: [
        `감도는 ${num(S)} dB 입니다. 1 m 에서 100 dB 를 내려면 앰프가 ${num(w100, 0)} W 를 줘야 합니다.`,
        `앰프를 먹고 자라는 스피커입니다: 감도 ${num(S)} dB, 100 dB 에 ${num(w100, 0)} W.`,
        `${num(S)} dB 감도는 앰프 회사가 좋아할 숫자입니다 — 100 dB 에 ${num(w100, 0)} W.`,
      ],
      headlines: [
        `${q} 앰프를 먹고 자란다 (감도 ${num(S)} dB)`,
        `${q} 100 dB 에 ${num(w100, 0)} W, 앰프 회사 후원인가`,
        `${q} ${num(S)} dB, 볼륨 노브가 닳는다`,
        `${q} 앰프 ${num(w100, 0)} W 를 준비하십시오`,
        `${q} 감도 ${num(S)} dB 의 식욕`,
      ],
      con: `낮은 감도 ${num(S)} dB — 100 dB 에 ${num(w100, 0)} W`,
      forWhom: '힘 좋은 앰프가 이미 있는 분',
      avoidIf: '작은 앰프·진공관 앰프를 쓸 분',
    }
  return null
}

/** 서브: 통과대역 고르기 (청취창 σ 대신) */
function subFlatFact(x: FactInput, u: SubMeasure): Fact {
  const { m, q } = x
  const ii = idx(m.freqs, u.band[0], u.band[1])
  const mu = meanOf(m.lw, ii)
  let wi = ii[0] ?? 0
  for (const i of ii) if (Math.abs(m.lw[i] - mu) > Math.abs(m.lw[wi] - mu)) wi = i
  const dev = m.lw[wi] - mu
  const where = `${hz(m.freqs[wi])} 에 ${db(dev)}`
  const band = `${hz(u.band[0])}–${hz(u.band[1])}`
  const sd = u.sd
  const highlight = `통과대역 (${band}) 표준편차 ${num(sd, 2)} dB (가장 큰 굴곡: ${where})`
  if (sd <= 0.6)
    return {
      id: 'flat.subGood',
      topic: 'flat',
      salience: 0.45 + Math.min(0.3, (0.6 - sd) * 0.8),
      tone: 'good',
      highlight,
      lines: [
        `${band} 통과대역이 σ ${num(sd, 2)} dB 로 고릅니다 — 베이스 줄마다 크기가 같아 "한 음만 붕" 하는 일이 없습니다.`,
        `저음이 음마다 고르게 나옵니다: ${band} 에서 σ ${num(sd, 2)} dB, 가장 큰 굴곡도 ${where} 뿐.`,
      ],
      headlines: [`${q} ${band} 를 자로 그었다 (σ ${num(sd, 2)} dB)`],
      pro: `고른 통과대역 (${band} σ ${num(sd, 2)} dB)`,
    }
  if (sd >= 1.5) {
    const f = hz(m.freqs[wi])
    const bump = dev > 0
    return {
      id: 'flat.subBad',
      topic: 'flat',
      salience: 0.55 + Math.min(0.4, (sd - 1.5) / 4),
      tone: 'bad',
      highlight,
      lines: bump
        ? [
            `통과대역 (${band}) 이 울퉁불퉁합니다: σ ${num(sd, 2)} dB, ${where}. 베이스 라인에서 그 음만 "붕" 튀어나옵니다.`,
            `${f} 에서 ${db(dev)} — 원노트 베이스입니다 (통과대역 σ ${num(sd, 2)} dB).`,
          ]
        : [
            `통과대역 (${band}) 이 고르지 않습니다: σ ${num(sd, 2)} dB, ${where}. 그 근처 베이스 음은 작게 묻힙니다.`,
            `${f} 가 ${db(dev)} 빠집니다 (통과대역 σ ${num(sd, 2)} dB) — 서브 크로스오버를 그 아래로 내려야 이어집니다.`,
          ],
      headlines: bump
        ? [`${q} ${f} 한 음만 붕붕 (σ ${num(sd, 2)} dB)`, `${q} 원노트 베이스, ${db(dev)}`]
        : [`${q} ${f} 에서 저음이 ${db(dev)} 꺼진다`, `${q} 통과대역 σ ${num(sd, 2)} dB, 고르지 않은 쿵`],
      con: `고르지 않은 통과대역 (σ ${num(sd, 2)} dB, ${where})`,
      avoidIf: '베이스 라인을 음마다 또렷하게 듣고 싶은 분',
    }
  }
  return {
    id: 'flat.subMid',
    topic: 'flat',
    salience: 0.12,
    tone: 'info',
    highlight,
    lines: [`통과대역 ${band} σ ${num(sd, 2)} dB, 가장 큰 굴곡은 ${where} 입니다.`],
    headlines: [`${q} ${band}, σ ${num(sd, 2)} dB`],
  }
}

function flatFact(x: FactInput): Fact {
  const { m, q } = x
  if (m.sub) return subFlatFact(x, m.sub)
  const sd = m.sheet.listeningWindowSd
  const r = m.sheet.range3dB
  let ii = idx(m.freqs, Math.max(300, r[0]), Math.min(10000, r[1]))
  if (ii.length < 2) ii = idx(m.freqs, r[0], r[1])
  let wi = ii[0] ?? 0
  for (const i of ii) if (Math.abs(m.lw[i] - m.ref) > Math.abs(m.lw[wi] - m.ref)) wi = i
  const dev = m.lw[wi] - m.ref
  const where = `${hz(m.freqs[wi])} 에 ${db(dev)}`
  if (sd <= 0.9)
    return {
      id: 'flat.good',
      topic: 'flat',
      salience: 0.5 + Math.min(0.4, (0.9 - sd) * 0.8),
      tone: 'good',
      highlight: `청취창 표준편차 ${num(sd, 2)} dB (가장 큰 굴곡: ${where})`,
      lines: [
        `청취창 표준편차 ${num(sd, 2)} dB — 마이크를 ±30° 흔들어도 곡선이 자를 대고 그은 듯합니다.`,
        `응답이 평평합니다: 청취창 σ ${num(sd, 2)} dB, 가장 큰 굴곡도 ${where} 뿐입니다.`,
        `측정 마이크가 지루해할 만큼 평탄합니다 (σ ${num(sd, 2)} dB).`,
      ],
      headlines: [`${q} 자를 대고 그은 응답 (σ ${num(sd, 2)} dB)`, `${q} σ ${num(sd, 2)} dB, 측정 마이크가 졸았다`, `${q} 평평함의 끝, ${num(sd, 2)} dB`],
      pro: `평탄한 응답 (청취창 σ ${num(sd, 2)} dB)`,
      forWhom: '녹음·믹싱처럼 정확한 소리가 필요한 분',
    }
  if (sd >= 2.5)
    return {
      id: 'flat.bad',
      topic: 'flat',
      salience: 0.5 + Math.min(0.4, (sd - 2.5) / 3),
      tone: 'bad',
      highlight: `청취창 표준편차 ${num(sd, 2)} dB (가장 큰 굴곡: ${where})`,
      lines: [
        `응답이 울퉁불퉁합니다: 청취창 σ ${num(sd, 2)} dB, ${where}.`,
        `${hz(m.freqs[wi])} 에서 ${db(dev)} 가 튑니다. 청취창 σ ${num(sd, 2)} dB — 같은 곡도 악기마다 크기가 달라집니다.`,
      ],
      headlines: [`${q} ${hz(m.freqs[wi])} 에 ${db(dev)} 혹이 났다`, `${q} 울퉁불퉁 σ ${num(sd, 2)} dB`],
      con: `굴곡 큰 응답 (σ ${num(sd, 2)} dB, ${where})`,
      avoidIf: '모니터처럼 정확한 소리를 원하는 분',
    }
  return {
    id: 'flat.mid',
    topic: 'flat',
    salience: 0.12,
    tone: 'info',
    highlight: `청취창 표준편차 ${num(sd, 2)} dB (가장 큰 굴곡: ${where})`,
    lines: [`청취창 σ ${num(sd, 2)} dB, 가장 큰 굴곡은 ${where} 입니다.`],
    headlines: [`${q} σ ${num(sd, 2)} dB, 무난한 곡선`],
  }
}

function dirFacts(x: FactInput): Fact[] {
  const { m, q } = x
  const d = m.directivity
  if (!d || subOnly(m)) return []
  const r = m.sheet.range3dB
  const lo = Math.max(800, r[0])
  const hi = Math.min(8000, r[1])
  if (hi / lo < 2) return []
  const row = (map: readonly Float64Array[], a: number) => map[d.angles.indexOf(a)]
  const out: Fact[] = []
  const ii = idx(m.freqs, lo, hi)
  const up = row(d.vertical, 15)
  const down = row(d.vertical, -15)
  const asym = meanOf(Float64Array.from(ii, (i) => Math.abs(up[i] - down[i])), [...ii.keys()])
  const asymDb = asym < 0.005 ? '0.01 dB 미만' : `${num(asym, 2)} dB`
  const coax = m.drivers.some((x) => x.model.coaxial)
  const ways = m.sheet.crossoverHz.length + 1
  if (coax && asym < 0.5)
    out.push({
      id: 'dir.coaxSym',
      topic: 'dir',
      salience: 1.0,
      tone: 'good',
      highlight: `위 15° 와 아래 15° 응답 차이: 평균 ${asymDb} (${hz(lo)}–${hz(hi)})`,
      lines: [
        `동축이라 위아래가 대칭입니다: 위 15° 와 아래 15° 가 평균 ${asymDb} 차이. 의자 높이를 신경 쓸 필요가 없습니다.`,
        `마이크를 위로 15°, 아래로 15° 옮겨도 곡선이 같습니다 (차이 ${asymDb}) — 트위터가 우퍼 한가운데 있는 덕입니다.`,
      ],
      headlines: [`${q} 위에서 들어도 아래에서 들어도 (차이 ${asymDb})`, `${q} 동축의 위아래 대칭, ${asymDb}`],
      pro: `위아래 대칭 지향성 (동축, 차이 ${asymDb})`,
      forWhom: '서서도 앉아서도 듣는 분, 모니터를 눕혀 쓸 분',
    })
  else if (!coax && ways >= 2 && asym >= 3)
    out.push({
      id: 'dir.asym',
      topic: 'dir',
      salience: 0.35 + Math.min(0.3, (asym - 3) / 10),
      tone: 'bad',
      highlight: `위 15° 와 아래 15° 응답 차이: 평균 ${asymDb}`,
      lines: [`위 15° 와 아래 15° 가 평균 ${asymDb} 다릅니다. 귀 높이를 트위터에 맞추십시오.`],
      headlines: [`${q} 귀 높이가 맞아야 들린다`],
      con: `위아래로 고개를 움직이면 소리가 달라짐 (${asymDb})`,
    })
  if (ways >= 2) {
    let dip = 0
    let dipF = 0
    for (const i of idx(m.freqs, Math.max(300, r[0]), Math.min(10000, r[1])))
      for (const v of [up[i], down[i]])
        if (v < dip) {
          dip = v
          dipF = m.freqs[i]
        }
    if (dip <= -6) {
      const xo = m.sheet.crossoverHz.length ? m.sheet.crossoverHz.reduce((a, b) => (Math.abs(Math.log(b / dipF)) < Math.abs(Math.log(a / dipF)) ? b : a)) : NaN
      const near = Number.isFinite(xo) && Math.abs(Math.log2(xo / dipF)) < 0.5
      out.push({
        id: 'dir.vdip',
        topic: 'dir',
        salience: 0.4 + Math.min(0.5, (-dip - 6) / 20),
        tone: 'bad',
        highlight: `수직 ±15° 간섭 골: ${hz(dipF)} 에서 ${db(dip)}${near ? ` (교차 ${hz(xo)} 근처)` : ''}`,
        lines: [
          `위아래 15° 에서 ${hz(dipF)} 가 ${db(dip)} 빠집니다${near ? ` — 교차 ${hz(xo)} 에서 두 유닛 소리가 길이 차이로 서로 지웁니다` : ''}. 일어서면 그 대역이 비어 들립니다.`,
          `서서 들으면 ${hz(dipF)} 에 구멍이 납니다 (수직 15°, ${db(dip)})${near ? `. 교차 ${hz(xo)} 의 위아래 간섭입니다` : ''}.`,
        ],
        headlines: [`${q} 일어서면 ${hz(dipF)} 가 사라진다`, `${q} 수직 15° 의 ${db(dip, 0)} 구멍`],
        con: `위아래 간섭 골 ${hz(dipF)} ${db(dip)}`,
        avoidIf: '서서 듣거나 스탠드 없이 바닥에 둘 분',
      })
    }
  }
  const di = meanOf(d.spDi, idx(m.freqs, 2000, 8000))
  const h60 = meanOf(row(d.horizontal, 60), idx(m.freqs, 1000, 10000))
  const horn = hasHorn(m)
  if (di >= 8)
    out.push({
      id: 'dir.beam',
      topic: 'beam',
      salience: 0.6 + Math.min(0.4, (di - 8) / 5) + (horn ? 0.2 : 0),
      tone: 'info',
      highlight: `지향 지수 (2–8 kHz) ${num(di)} dB, 수평 60° ${db(h60)}`,
      lines: [
        `${horn ? '혼이' : '배플이'} 소리를 손전등처럼 모읍니다: 지향 지수 ${num(di)} dB, 옆 60° 는 ${db(h60)}. 방 벽 반사가 줄어 또렷하지만, 자리를 벗어나면 고음이 사라집니다.`,
        `빔이 좁습니다 (DI ${num(di)} dB, 수평 60° ${db(h60)}). 정해진 자리에서 들을 스피커입니다.`,
      ],
      headlines: [`${q} 손전등 같은 빔 (DI ${num(di)} dB)`, `${q} 60° 옆으로 가면 ${db(h60, 0)}`],
      pro: `좁은 빔으로 방 반사가 적음 (DI ${num(di)} dB)`,
      con: `자리를 벗어나면 고음이 줄어듦 (수평 60° ${db(h60)})`,
      forWhom: '정해진 자리에서 정확하게 들을 분 (작업실)',
      avoidIf: '거실 여기저기서 들을 분',
    })
  else if (h60 >= -3 && di < 5)
    out.push({
      id: 'dir.wide',
      topic: 'beam',
      salience: 0.25,
      tone: 'good',
      highlight: `수평 60° (1–10 kHz 평균) ${db(h60)}, 지향 지수 ${num(di)} dB`,
      lines: [`소리가 넓게 퍼집니다: 옆 60° 에서도 ${db(h60)}. 소파 끝자리도 손해가 적습니다.`],
      headlines: [`${q} 소파 끝자리도 ${db(h60, 0)}`],
      pro: `넓은 지향성 (수평 60° ${db(h60)})`,
      forWhom: '여럿이 함께 듣는 거실',
    })
  return out
}

function limitFacts(x: FactInput): Fact[] {
  const { m, q } = x
  const t = m.dist.tones
  const out: Fact[] = []
  const name = (i: number) => partName(m.scene, m.dist.limitId[i])
  // 코일 사망
  const deathIds = [...new Set(m.dist.death90.map((d) => d.id))]
  if (deathIds.length) {
    const who = deathIds.map((id) => partName(m.scene, id)).join('·')
    const fs = m.dist.death90.map((d) => hz(d.f)).join(', ')
    out.push({
      id: 'limit.death90',
      topic: 'death',
      salience: 1.5,
      tone: 'bad',
      highlight: `코일 사망: 90 dB 레벨 (${num(m.dist.w90, 2)} W) 에서 ${who} — ${fs}`,
      lines: [
        `90 dB 를 계속 틀면 (${num(m.dist.w90, 2)} W) ${who} 보이스 코일이 ${fs} 에서 탑니다 — 측정 중 연기 냄새가 났습니다.`,
        `거실 음량 (90 dB, ${num(m.dist.w90, 2)} W) 에서 ${who} 코일이 죽습니다 (${fs}). 클리페 화면에 THD 대신 "사망" 이 떴습니다.`,
      ],
      headlines: [`${q} 90 dB 에서 코일이 탄다`, `${q} ${num(m.dist.w90, 1)} W 의 장례식`, `${q} 측정실에 연기가 났다`],
      con: `90 dB (${num(m.dist.w90, 2)} W) 에서 ${who} 코일 사망`,
      avoidIf: '음악을 90 dB 이상으로 듣는 모든 분',
    })
  }
  const deathBand = m.dist.band.filter((i) => m.dist.limitKind[i] === 'coilDeath' && !m.dist.death90.some((d) => d.f === t[i]))
  if (deathBand.length) {
    const i = deathBand.reduce((a, b) => (m.dist.volts[b] < m.dist.volts[a] ? b : a))
    out.push({
      id: 'limit.deathBand',
      topic: 'death',
      salience: 1.0,
      tone: 'bad',
      highlight: `코일 사망 한계: ${hz(t[i])} 에서 ${m.active ? `${num(m.dist.envelope[i])} dB` : watts(m.dist.volts[i])} (${name(i)})`,
      lines: [
        `${hz(t[i])} 에서는 ${m.active ? `${num(m.dist.envelope[i])} dB 를` : `${watts(m.dist.volts[i])} 를`} 넘기면 ${name(i)} 코일이 먼저 죽습니다 — 열로 줄어들 틈도 없이.`,
      ],
      headlines: [`${q} ${hz(t[i])} 에서 ${name(i)} 코일이 운다`],
      con: `${hz(t[i])} 에서 ${m.active ? `${num(m.dist.envelope[i])} dB` : watts(m.dist.volts[i])} 넘으면 코일 사망`,
    })
  }
  if (m.sub) out.push(subLimitFact(x, m.sub))
  else limitKindFact(x, out)
  // 포트 바람 소리
  const portI = [...t.keys()].filter((i) => m.dist.limitKind[i] === 'port' && t[i] >= m.sheet.f6 / 1.5 && t[i] <= 200)
  if (portI.length) {
    const i = portI.reduce((a, b) => (m.dist.envelope[b] < m.dist.envelope[a] ? b : a))
    const spl = m.dist.envelope[i]
    out.push({
      id: 'port.noise',
      topic: 'port',
      salience: 0.5 + (spl < 100 ? 0.35 : 0),
      tone: 'bad',
      highlight: `포트 바람 소리: ${hz(t[i])} 에서 ${num(spl)} dB${m.active ? '' : ` (${watts(m.dist.volts[i])})`} 부터 (${name(i)})`,
      lines: m.sub
        ? [
            `${hz(t[i])} 를 ${num(spl)} dB 넘게 틀면 ${name(i)} 에서 바람이 붑니다 (공기 속도 17 m/s 넘음) — 이웃은 저음보다 "휘익" 을 먼저 듣습니다.`,
            `${josa(name(i), '이', '가')} ${hz(t[i])} · ${num(spl)} dB 부터 휘파람을 붑니다. 영화 폭발 장면에 바람 효과음이 덤으로 붙습니다.`,
          ]
        : [
            `${name(i)} 에서 바람이 붑니다: ${hz(t[i])} 를 ${num(spl)} dB 넘게 틀면 공기 속도가 17 m/s 를 넘어 "휘익" 소리가 납니다.`,
            `${hz(t[i])} 에서 ${num(spl)} dB 부터 ${josa(name(i), '이', '가')} 휘파람을 붑니다. 포트를 넓히거나 하나 더 뚫을 자리입니다.`,
          ],
      headlines: [`${q} ${hz(t[i])} 에서 휘파람을 분다`, `${q} 포트에서 바람이 분다 (${num(spl, 0)} dB)`],
      con: `포트 바람 소리 (${hz(t[i])}, ${num(spl)} dB 부터)`,
    })
  }
  return out
}

/** 서브: 저역 최대 음압 (몇 Hz 에서 몇 dB) — 풀레인지의 100 Hz–10 kHz 대역 평균 대신 */
function subLimitFact(x: FactInput, u: SubMeasure): Fact {
  const { m, q } = x
  const t = m.dist.tones
  const env = m.dist.envelope
  const lf = u.lfMaxSpl
  const list = u.lfTones.map((i) => `${hz(t[i])} ${num(env[i], 0)} dB`).join(' · ')
  const lowI = u.lfTones[0]
  const loudI = u.lfTones.reduce((a, b) => (env[b] > env[a] ? b : a), u.lfTones[0])
  const dv = m.volume > 0 ? lf - expectedSubLfSpl(m.volume) : 0
  const tone: FactTone = lf >= 108 || dv >= 4 ? 'good' : lf <= 100 || dv <= -5 ? 'bad' : 'info'
  const gate = lowI === undefined ? '' : ` ${hz(t[lowI])} 를 막는 건 ${partName(m.scene, m.dist.limitId[lowI])} ${LIMIT_TEXT[m.dist.limitKind[lowI] ?? 'thermal']} 입니다.`
  const rel = m.volume > 0 ? ` 상자 ${L(m.volume)} 서브치고 ${dv >= 0 ? `${num(dv)} dB 큽니다` : `${num(-dv)} dB 작습니다`}.` : ''
  const loud = loudI === undefined ? '' : `${hz(t[loudI])} 에서 ${num(env[loudI])} dB`
  return {
    id: 'limit.sub',
    topic: 'limit',
    salience: 0.45 + Math.min(0.4, Math.abs(dv) / 12) + (tone === 'good' ? 0.15 : 0),
    tone,
    highlight: `1 m 연속 최대 (저역): ${list} — 20–63 Hz 평균 ${num(lf)} dB`,
    lines:
      tone === 'good'
        ? [
            `${loud} — 관리사무소 안내 방송을 각오하십시오. 20–63 Hz 평균 ${num(lf)} dB (${list}).${rel}`,
            `아랫집 천장 등이 흔들리는 숫자입니다: 20–63 Hz 평균 ${num(lf)} dB, 가장 큰 곳은 ${loud}.${gate}`,
          ]
        : tone === 'bad'
          ? [
              `20–63 Hz 평균 ${num(lf)} dB 로 서브치고 얌전합니다 (${list}) — 이웃과는 사이좋게 지내시겠습니다.${rel}`,
              `볼륨을 끝까지 돌려도 저역 평균 ${num(lf)} dB.${gate} 층간 소음 민원은 걱정 없습니다.`,
            ]
          : [`저역 연속 최대는 ${list} — 20–63 Hz 평균 ${num(lf)} dB.${rel}${gate}`, `20–63 Hz 를 평균 ${num(lf)} dB 까지 밉니다 (가장 큰 곳 ${loud}).${gate}`],
    headlines:
      tone === 'good'
        ? [`${q} ${loud}, 이웃이 먼저 항복한다`, `${q} 20–63 Hz 평균 ${num(lf, 0)} dB, 관리사무소가 연락했다`]
        : tone === 'bad'
          ? [`${q} 서브인데 ${num(lf, 0)} dB 에서 숨이 찬다`]
          : [`${q} 저역 ${num(lf, 0)} dB 까지`],
    pro: tone === 'good' ? `큰 저역 최대 음압 (20–63 Hz 평균 ${num(lf)} dB)` : undefined,
    con: tone === 'bad' ? `작은 저역 최대 음압 (20–63 Hz 평균 ${num(lf)} dB)` : undefined,
    forWhom: tone === 'good' ? '영화관 폭발음을 거실에서 재현하고 싶은 분' : undefined,
    avoidIf: tone === 'good' ? '아파트 위아래층과 사이가 애매한 분' : tone === 'bad' ? '큰 방을 저음으로 채우고 싶은 분' : undefined,
  }
}

/** 풀레인지: 1 m 연속 최대 음압과 먼저 걸리는 한계 종류 (저음·고음) */
function limitKindFact(x: FactInput, out: Fact[]): void {
  const { m, q } = x
  const t = m.dist.tones
  const name = (i: number) => partName(m.scene, m.dist.limitId[i])
  const band = m.dist.band
  const lowI = [...t.keys()].find((i) => t[i] >= m.sheet.f6) ?? band[0]
  const highI = band[band.length - 1]
  if (lowI === undefined || highI === undefined) return
  const at = (i: number) =>
    `${hz(t[i])} 는 ${num(m.dist.envelope[i])} dB${m.active ? '' : ` (${watts(m.dist.volts[i])})`} 에서 ${name(i)} ${LIMIT_TEXT[m.dist.limitKind[i] ?? 'thermal']}`
  const limBare = lowI === highI ? at(lowI) : `${at(lowI)}, ${at(highI)}`
  const lim = `${josa(limBare, '이', '가')} 먼저 막습니다`
  const lowLimit = LIMIT_TEXT[m.dist.limitKind[lowI] ?? 'thermal']
  const ms = m.sheet.maxSpl
  const dv = m.volume > 0 ? ms - expectedMaxSpl(m.volume) : 0
  const tone: FactTone = ms >= 112 || dv >= 5 ? 'good' : ms <= 98 || dv <= -5 ? 'bad' : 'info'
  const rel = m.volume > 0 ? ` 상자 ${L(m.volume)} 치고 ${dv >= 0 ? `${num(dv)} dB 큽니다` : `${num(-dv)} dB 작습니다`}.` : ''
  out.push({
    id: 'limit.kind',
    topic: 'limit',
    salience: 0.3 + Math.min(0.5, Math.abs(dv) / 15) + (ms >= 112 ? 0.2 : 0),
    tone,
    highlight: `1 m 연속 최대 ${num(ms)} dB — ${limBare}`,
    lines: [
      `1 m 연속 최대 음압은 ${num(ms)} dB 입니다.${rel} 어디서 막히나: ${lim}.`,
      `볼륨을 끝까지 돌려 보니 ${lim} — 대역 평균 ${num(ms)} dB.${rel}`,
    ],
    headlines:
      tone === 'good'
        ? [`${q} ${num(ms)} dB, 이웃이 먼저 항복한다`, `${q} 볼륨을 끝까지 돌려도 ${num(ms)} dB`]
        : tone === 'bad'
          ? [`${q} ${num(ms)} dB 에서 숨이 찬다`, `${q} 크게 틀면 ${josa(lowLimit, '이', '가')} 먼저 (${num(ms)} dB)`]
          : [`${q} ${num(ms)} dB 까지, ${josa(lowLimit, '이', '가')} 문지기`, `${q} ${hz(t[lowI])} 의 문지기는 ${lowLimit}`],
    pro: tone === 'good' ? `큰 최대 음압 (1 m 연속 ${num(ms)} dB)` : undefined,
    con: tone === 'bad' ? `작은 최대 음압 (1 m 연속 ${num(ms)} dB, ${name(lowI)} ${lowLimit})` : undefined,
    forWhom: tone === 'good' ? '파티·큰 방에서 크게 틀 분' : undefined,
    avoidIf: tone === 'bad' ? '큰 방에서 크게 들을 분' : undefined,
  })
}

/** 서브: 저역 (f6–120 Hz) 90 dB 왜곡 */
function subThdFact(x: FactInput, u: SubMeasure): Fact | null {
  const { m, q } = x
  const v = u.lfThd
  if (!Number.isFinite(v)) return null
  const f = hz(m.dist.tones[u.lfThdTone])
  const highlight = `90 dB 에서 저역 THD 최대 ${num(v, 2)} % (${f})`
  if (v <= 0.3)
    return {
      id: 'thd.subLow',
      topic: 'thd',
      salience: 0.45 + Math.min(0.3, (0.3 - v) * 1.5),
      tone: 'good',
      highlight,
      lines: [`90 dB 에서 저역 왜곡이 가장 나쁜 ${f} 도 ${num(v, 2)} % — 서브에서 보기 드문 숫자입니다.`, `서브인데 고조파가 조용합니다: 저역 THD 최대 ${num(v, 2)} % (${f}, 90 dB).`],
      headlines: [`${q} 저역 왜곡 ${num(v, 2)} %, 깨끗한 쿵`],
      pro: `낮은 저역 왜곡 (90 dB 에서 ${num(v, 2)} %)`,
    }
  if (v >= 2)
    return {
      id: 'thd.subHigh',
      topic: 'thd',
      salience: 0.5 + Math.min(0.4, (v - 2) / 10),
      tone: 'bad',
      highlight,
      lines: [`${f} 를 90 dB 로 틀면 THD ${num(v, 2)} % — 저음 대신 배음이 "부르르" 섞입니다.`, `저역 왜곡이 ${f} 에서 ${num(v, 2)} % 까지 오릅니다 (90 dB). 서브 몫의 대역이라 더 아픕니다.`],
      headlines: [`${q} ${f} 에서 ${num(v, 1)} % 부르르`],
      con: `저역 왜곡 ${num(v, 2)} % (90 dB, ${f})`,
    }
  return null
}

function thdFact(x: FactInput): Fact | null {
  const { m, q } = x
  if (m.sub) return subThdFact(x, m.sub)
  const v = m.sheet.thdAt90
  if (!Number.isFinite(v)) return null
  const fin = m.dist.band.filter((i) => Number.isFinite(m.dist.thd90[i]))
  const wi = fin.reduce((a, b) => (m.dist.thd90[b] > m.dist.thd90[a] ? b : a), fin[0] ?? 0)
  const f = hz(m.dist.tones[wi])
  if (v <= 0.15)
    return {
      id: 'thd.low',
      topic: 'thd',
      salience: 0.45 + Math.min(0.3, (0.15 - v) * 3),
      tone: 'good',
      highlight: `90 dB 에서 THD 최대 ${num(v, 2)} % (${f})`,
      lines: [`90 dB 에서 THD 최대 ${num(v, 2)} % — 클리페 화면의 고조파 막대가 바닥에 붙어 있습니다.`, `왜곡은 찾기가 어렵습니다: 90 dB 에서 가장 나쁜 곳 (${f}) 도 ${num(v, 2)} %.`],
      headlines: [`${q} 왜곡 ${num(v, 2)} %, 고조파가 숨었다`],
      pro: `낮은 왜곡 (90 dB 에서 ${num(v, 2)} %)`,
    }
  if (v >= 2)
    return {
      id: 'thd.high',
      topic: 'thd',
      salience: 0.5 + Math.min(0.4, (v - 2) / 10),
      tone: 'bad',
      highlight: `90 dB 에서 THD 최대 ${num(v, 2)} % (${f})`,
      lines: [`90 dB 에서 ${f} 의 THD 가 ${num(v, 2)} % 입니다. 그 대역은 원래 없던 배음이 섞여 탁해집니다.`, `왜곡이 ${f} 에서 ${num(v, 2)} % 까지 오릅니다 (90 dB).`],
      headlines: [`${q} ${f} 에서 ${num(v, 1)} % 찌그러진다`],
      con: `왜곡 ${num(v, 2)} % (90 dB, ${f})`,
    }
  return null
}

function zooFacts(x: FactInput): Fact[] {
  const { m, q } = x
  const ports = m.scene.connectors.filter((c) => c.kind === 'port').length
  const prs = m.scene.connectors.filter((c) => c.kind === 'pr').length
  if (ports + prs >= 3)
    return [
      {
        id: 'zoo',
        topic: 'zoo',
        salience: 0.75,
        tone: 'odd',
        highlight: `통로: 포트 ${ports}개 · PR ${prs}개`,
        lines: [`포트 ${ports}개와 PR ${prs}개가 한 상자에 삽니다. 포트 동물원입니다 — 먹이는 저음입니다.`, `상자에 구멍과 진동판이 ${ports + prs}개 (포트 ${ports} · PR ${prs}). 통로마다 튜닝이 달라 저음이 여러 번 숨을 쉽니다.`],
        headlines: [`${q} 포트 동물원 개장 (${ports + prs}마리)`, `${q} 구멍 ${ports}개, 진동판 ${prs}장`],
      },
    ]
  if (prs >= 1)
    return [
      {
        id: 'pr',
        topic: 'zoo',
        salience: 0.35,
        tone: 'good',
        highlight: `패시브 라디에이터 ${prs}장`,
        lines: [`포트 대신 패시브 라디에이터 ${prs}장이 저음을 밀어냅니다 — 바람 소리가 날 구멍이 없습니다.`, `PR ${prs}장: 저음 구멍 대신 고무 진동판이라 휘파람이 없습니다.`],
        headlines: [`${q} 구멍 대신 PR ${prs}장`],
        pro: `포트 바람 소리 없음 (PR ${prs}장)`,
      },
    ]
  return []
}

function designFact(x: FactInput): Fact | null {
  const { m, q } = x
  const d = m.drivers.find((i) => i.designed && i.model.design)
  if (!d?.designed || !d.model.design) return null
  const der = d.designed.derived
  const mot = d.model.design.motor
  const sr = der.surroundResonance
  const srText = Number.isFinite(sr) && sr > 100 && sr < 10000 ? ` 서라운드 공진 ${hz(sr)} 에 작은 골이 있습니다.` : ''
  return {
    id: 'design',
    topic: 'design',
    salience: 0.55,
    tone: 'info',
    highlight: `직접 설계한 유닛 「${d.name}」: Xmax ${num(der.Xmax * 1000, 1)} mm · ${MAGNET[mot.magnet]} ${num(mot.magnetMass * 1000, 0)} g · Bl ${num(der.Bl, 1)} T·m`,
    lines: [
      `${josa(`「${d.name}」`, '은', '는')} 이 회사가 직접 설계한 유닛입니다: 행정 Xmax ${num(der.Xmax * 1000, 1)} mm, ${MAGNET[mot.magnet]} 자석 ${num(mot.magnetMass * 1000, 0)} g, 서라운드 폭 ${num(d.model.design.suspension.surroundWidth * 1000, 1)} mm.${srText}`,
      `유닛부터 직접 만들었습니다 (「${d.name}」 — Xmax ${num(der.Xmax * 1000, 1)} mm, Bl ${num(der.Bl, 1)} T·m, 자석 ${num(mot.magnetMass * 1000, 0)} g).${srText}`,
    ],
    headlines: [`${q} 유닛까지 손수 감았다 (Xmax ${num(der.Xmax * 1000, 1)} mm)`],
    pro: `직접 설계한 유닛 (Xmax ${num(der.Xmax * 1000, 1)} mm)`,
  }
}

function materialFact(x: FactInput): Fact | null {
  const { m, q, cost } = x
  const ex = m.drivers.filter((d) => d.material !== null && EXOTIC.includes(d.material))
  if (!ex.length) return null
  const mats = [...new Set(ex.map((d) => d.material as DiaphragmMaterialId))]
  const names = mats.map(matName).join('·')
  const who = ex.map((d) => d.name).join('·')
  const share = cost.total > 0 ? (100 * cost.drivers) / cost.total : 0
  const fancy = mats.some((k) => k === 'beryllium' || k === 'diamond')
  return {
    id: 'material',
    topic: 'material',
    salience: 0.45 + (fancy ? 0.2 : 0),
    tone: 'info',
    highlight: `${names} 진동판 (${who}) — 유닛 값이 원가의 ${num(share, 0)} %`,
    lines: [
      `${who} 진동판은 ${names} 입니다. 가볍고 단단해 분할 진동이 대역 위로 밀려납니다. 유닛 값이 원가의 ${num(share, 0)} % 입니다.`,
      `${names} 진동판 (${who}). 단단함은 측정에 나오고, 값은 원가표에 나옵니다 (유닛 ${num(share, 0)} %).`,
    ],
    headlines: [`${q} ${names} 진동판의 값어치`, `${q} ${names}, 원가표가 먼저 반응했다`],
    pro: `${names} 진동판`,
  }
}

function priceFact(x: FactInput): Fact | null {
  const { draft, cost, scores, q } = x
  const unitCost = cost.total * draft.units
  if (!(unitCost > 0)) return null
  const mult = draft.price / unitCost
  if (mult < 1)
    return {
      id: 'price.loss',
      topic: 'price',
      salience: 0.9,
      tone: 'odd',
      highlight: `판매가 ÷ 원가 ${num(mult, 2)}배 — 하나 팔 때마다 ${won(unitCost - draft.price)} 손해`,
      lines: [`원가보다 싸게 팝니다: 하나 팔 때마다 ${won(unitCost - draft.price)} 손해. 소비자는 고맙지만 회계팀은 웁니다.`],
      headlines: [`${q} 팔수록 손해 (${won(unitCost - draft.price)}씩)`, `${q} 회계팀이 우는 가격`],
      pro: '원가보다 싼 값',
      forWhom: '회사가 망하기 전에 사 두려는 분',
    }
  if (mult >= 10)
    return {
      id: 'price.greed',
      topic: 'price',
      salience: 0.7,
      tone: 'bad',
      highlight: `판매가 ÷ 원가 ${num(mult)}배`,
      lines: [`판매가가 원가의 ${num(mult)}배입니다. 이 값의 대부분은 광고 문구 인쇄비로 보입니다.`, `원가 ${won(unitCost)} 짜리를 ${won(draft.price)} 에 팝니다 (${num(mult)}배).`],
      headlines: [`${q} 원가의 ${num(mult, 0)}배, 브랜드 스티커 값`, `${q} ${won(draft.price)} 의 비밀은 원가 ${won(unitCost)}`],
      con: `원가의 ${num(mult)}배 가격`,
      avoidIf: '가격 대비 성능을 따지는 분',
    }
  if (scores.price >= 90 && scores.spec >= 60)
    return {
      id: 'price.value',
      topic: 'price',
      salience: 0.25,
      tone: 'good',
      highlight: `판매가 ${won(draft.price)} — 원가의 ${num(mult)}배, 성능 대비 적당`,
      lines: [`이 성능에 ${won(draft.price)}이면 지갑이 먼저 웃습니다.`, `${won(draft.price)} 에 이 측정값이면 남는 장사는 사는 쪽입니다.`],
      headlines: [`${q} ${won(draft.price)} 에 이 성능`],
      pro: `가격 대비 성능 (${won(draft.price)})`,
      forWhom: '첫 하이파이를 들이는 분',
    }
  return null
}

function weightFact(x: FactInput): Fact | null {
  const { m, q } = x
  const kg = m.sheet.weightKg
  if (kg >= 25)
    return {
      id: 'weight.heavy',
      topic: 'weight',
      salience: 0.45,
      tone: 'odd',
      highlight: `무게 한 짝 ${num(kg)} kg`,
      lines: [`한 짝 ${num(kg)} kg 입니다. 택배 기사님께 미리 사과드립니다.`, `무게 ${num(kg)} kg — 스탠드보다 허리를 먼저 챙기십시오.`],
      headlines: [`${q} 한 짝 ${num(kg)} kg, 허리가 먼저 리뷰했다`],
      avoidIf: '이사가 잦은 분',
    }
  if (kg <= 3)
    return {
      id: 'weight.light',
      topic: 'weight',
      salience: 0.3,
      tone: 'info',
      highlight: `무게 한 짝 ${num(kg)} kg`,
      lines: [`한 짝 ${num(kg)} kg, 한 손으로 듭니다.`],
      headlines: [`${q} ${num(kg)} kg 의 가벼움`],
    }
  return null
}

const IRON_VERTICES = ['크기', '저음', '효율'] as const
type IronVertex = (typeof IRON_VERTICES)[number]
/** 철의 법칙 세 꼭짓점 중 가장 크게 내준 것 (머리 주석 — 모두 η₀ 의 log₂ 몫) */
export function ironLostVertex(m: Measurement, eta0: number): IronVertex {
  const v: Record<IronVertex, number> = { 크기: Math.log2(0.01 / m.volume), 저음: 3 * Math.log2(60 / m.f3Half), 효율: Math.log2(eta0 / ETA_86) }
  return IRON_VERTICES.reduce<IronVertex>((a, b) => (v[b] < v[a] ? b : a), IRON_VERTICES[0])
}

function ironFact(x: FactInput): Fact | null {
  const { m, q, ironRatio, ironEta0 } = x
  if (!(m.volume > 0) || !Number.isFinite(ironRatio)) return null
  const f3 = m.f3Half
  if (ironRatio >= 1)
    return {
      id: 'iron.over',
      topic: 'iron',
      salience: 0.8,
      tone: 'odd',
      highlight: `철의 법칙 한계의 ${num(ironRatio * 100, 0)} % (상자 ${L(m.volume)} · f3 ${hz(f3)} · η₀ ${num(ironEta0 * 100, 2)} %)`,
      lines: [
        `철의 법칙 (η₀ ∝ f3³·V) 한계의 ${num(ironRatio * 100, 0)} % — 한계 위입니다. 계산을 세 번 했습니다. ${m.active ? 'DSP 가 앰프 힘으로 저음을 사 왔습니다.' : '정렬이 대역을 좁혀 효율을 몰아 쓴 결과입니다.'}`,
      ],
      headlines: [`${q} 철의 법칙을 넘었다 (${num(ironRatio * 100, 0)} %)`, `${q} 물리 선생님이 다시 계산했다`],
    }
  const lost = ironLostVertex(m, ironEta0)
  const kept = IRON_VERTICES.filter((k) => k !== lost)
  const obj = (k: IronVertex) => josa(k, '을', '를')
  const keptText = `${josa(kept[0], '과', '와')} ${josa(kept[1], '을', '를')}`
  return {
    id: 'iron.trade',
    topic: 'iron',
    salience: 0.3 + (ironRatio < 0.1 ? 0.2 : 0),
    tone: 'info',
    highlight: `철의 법칙: 한계의 ${num(ironRatio * 100, 0)} % — 상자 ${L(m.volume)} · f3 ${hz(f3)} · η₀ ${num(ironEta0 * 100, 2)} %`,
    lines: [
      `철의 법칙 세 꼭짓점 (크기·저음·효율) 중 ${keptText} 챙기고 ${obj(lost)} 버렸습니다: 상자 ${L(m.volume)}, f3 ${hz(f3)}, 효율 ${num(ironEta0 * 100, 2)} %.`,
      `크기·저음·효율은 셋 다 가질 수 없습니다. 이 제품은 ${obj(lost)} 내줬습니다 (상자 ${L(m.volume)} · f3 ${hz(f3)} · η₀ ${num(ironEta0 * 100, 2)} %, 한계의 ${num(ironRatio * 100, 0)} %).`,
    ],
    headlines: [`${q} ${obj(lost)} 버리고 ${keptText} 얻었다`, `${q} 세 꼭짓점 중 ${lost}만 포기했다`],
  }
}

function oddFacts(x: FactInput): Fact[] {
  const { m, q, scores } = x
  const out: Fact[] = []
  let ghost: string[] = []
  try {
    ghost = orphanGroups(m.scene).flatMap((g) => g.parts.map((p) => p.id))
  } catch {
    ghost = []
  }
  if (ghost.length)
    out.push({
      id: 'ghost',
      topic: 'ghost',
      salience: 0.9,
      tone: 'odd',
      highlight: `유령 가지: 드라이버에 안 이어진 소자 ${ghost.join(', ')}`,
      lines: [`회로도를 따라가다 유령을 만났습니다: ${ghost.join(', ')} 는 어떤 유닛에도 안 이어진 채 앰프 전류만 먹습니다.`, `크로스오버에 소리와 상관없는 가지 (${ghost.join(', ')}) 가 있습니다. 하는 일은 앰프 데우기입니다.`],
      headlines: [`${q} 회로 속 유령 (${ghost.length}개)`, `${q} 크로스오버에 아무도 안 사는 방`],
      con: `소리와 상관없는 유령 소자 ${ghost.length}개`,
    })
  const ch = m.scene.network.channels ?? []
  let best = 0
  let bestCh = ''
  for (const c of ch) {
    let b = 0
    for (const k of c.dsp) {
      if ((k.kind === 'peak' || k.kind === 'lowshelf' || k.kind === 'highshelf') && k.gainDb > 0) b += k.gainDb
      if (k.kind === 'linkwitz' && k.targetFreq < k.freq) b += 40 * Math.log10(k.freq / k.targetFreq)
    }
    if (b > best) {
      best = b
      bestCh = c.name
    }
  }
  if (best >= 10)
    out.push({
      id: 'dsp',
      topic: 'dsp',
      salience: 0.6 + Math.min(0.3, (best - 10) / 30),
      tone: 'odd',
      highlight: `DSP 부스트 합: ${bestCh} 채널 +${num(best)} dB`,
      lines: [`DSP 가 ${bestCh} 채널에 +${num(best)} dB 를 몰빵했습니다. 응답은 펴지지만 그만큼 앰프와 진동판이 일합니다.`, `${bestCh} 채널 EQ 를 더하면 +${num(best)} dB — 물리가 못 한 일을 앰프에 외주 줬습니다.`],
      headlines: [`${q} DSP 몰빵 +${num(best, 0)} dB`, `${q} 물리 대신 EQ (+${num(best, 0)} dB)`],
    })
  if (scores.realism < 85) {
    let label = ''
    try {
      const r = sceneRealism(m.scene)
      const worst = [...r.items].sort((a, b) => a.report.score - b.report.score)[0]
      label = worst ? `${worst.label} (${worst.report.grade})` : ''
    } catch {
      label = ''
    }
    out.push({
      id: 'realism',
      topic: 'realism',
      salience: 0.6 + Math.min(0.4, (85 - scores.realism) / 100),
      tone: 'bad',
      highlight: `현실성 ${num(scores.realism, 0)}점${label ? ` — ${label}` : ''}`,
      lines: [`현실성 ${num(scores.realism, 0)}점: ${josa(label || '몇몇 부품', '은', '는')} 실제 공장에서 만들기 어렵습니다. 측정은 했지만 양산은 다른 문제입니다.`],
      headlines: [`${q} 측정은 됐는데 공장이 거절했다`, `${q} 현실성 ${num(scores.realism, 0)}점의 꿈`],
      con: `만들기 어려운 부품 (현실성 ${num(scores.realism, 0)}점)`,
    })
  }
  if (!m.active && m.sheet.impedanceMin < 3.2)
    out.push({
      id: 'imp.low',
      topic: 'imp',
      salience: 0.45 + Math.min(0.3, (3.2 - m.sheet.impedanceMin) / 4),
      tone: 'bad',
      highlight: `최저 임피던스 ${num(m.sheet.impedanceMin, 2)} Ω`,
      lines: [`임피던스가 ${num(m.sheet.impedanceMin, 2)} Ω 까지 내려갑니다. 약한 앰프는 땀을 흘립니다.`],
      headlines: [`${q} ${num(m.sheet.impedanceMin, 1)} Ω, 앰프가 땀을 흘린다`],
      con: `낮은 최저 임피던스 ${num(m.sheet.impedanceMin, 2)} Ω`,
      avoidIf: '저가 리시버 앰프를 쓸 분',
    })
  if (m.active)
    out.push({
      id: 'active',
      topic: 'active',
      salience: 0.15,
      tone: 'good',
      highlight: `앰프 내장 (채널 ${ch.length}개)`,
      lines: [`앰프가 들어 있어 (채널 ${ch.length}개) 앰프를 고를 걱정이 없습니다.`],
      headlines: [`${q} 꽂으면 끝, 앰프 ${ch.length}채널 내장`],
      pro: `앰프 내장 (${ch.length}채널)`,
      forWhom: '앰프 고르기가 귀찮은 분',
    })
  return out
}

/** 모든 글감 (눈에 띄는 순) */
export function collectFacts(x: FactInput): Fact[] {
  const all: (Fact | null)[] = [
    bassFact(x),
    sensFact(x),
    flatFact(x),
    ...dirFacts(x),
    ...limitFacts(x),
    thdFact(x),
    ...zooFacts(x),
    designFact(x),
    materialFact(x),
    priceFact(x),
    weightFact(x),
    ironFact(x),
    ...oddFacts(x),
  ]
  return all.filter((f): f is Fact => f !== null).sort((a, b) => b.salience - a.salience || a.id.localeCompare(b.id))
}

/** 글의 뼈대: 주제가 겹치지 않게 가장 눈에 띄는 2–4개 (salience ≥ 0.3, 모자라면 위에서 2개) */
export function pickSkeleton(facts: readonly Fact[], max = 4): Fact[] {
  const out: Fact[] = []
  const topics = new Set<string>()
  for (const f of facts) {
    if (out.length >= max) break
    if (topics.has(f.topic) || (f.salience < 0.3 && out.length >= 2)) continue
    topics.add(f.topic)
    out.push(f)
  }
  return out
}
