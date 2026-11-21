/**
 * 예제 장면 — 에디터·물리 엔진 양쪽 테스트의 기준.
 * 제품은 모두 가상. 치수 단위 m.
 */
import { designHighPass, designLowPass, lPad, zobel } from '../sim/crossover'
import type { DriverModel, SpeakerScene } from './types'

const MDF = 0.018

export const DRIVER_LIBRARY: readonly DriverModel[] = [
  {
    id: 'pb165',
    name: 'PB-165 우퍼 6.5"',
    role: 'woofer',
    ts: { Re: 5.6, Le: 0.45e-3, Fs: 38, Qms: 3.8, Qes: 0.42, Vas: 0.022, Sd: 0.0132, Xmax: 0.005 },
    geometry: {
      frameDiameter: 0.168,
      cutoutDiameter: 0.144,
      depth: 0.075,
      displacement: 0.6e-3,
      acousticCenterDepth: 0.025,
      diaphragm: 'cone',
    },
  },
  {
    id: 'tw25',
    name: 'TW-25 돔 트위터 1"',
    role: 'tweeter',
    ts: { Re: 4.8, Le: 0.05e-3, Fs: 650, Qms: 1.4, Qes: 0.9, Vas: 0.03e-3, Sd: 8.5e-4, Xmax: 0.0003 },
    geometry: {
      frameDiameter: 0.104,
      cutoutDiameter: 0.075,
      depth: 0.03,
      displacement: 0.08e-3,
      acousticCenterDepth: 0.002,
      diaphragm: 'dome',
    },
  },
  {
    id: 'sb1000',
    name: 'SB-1000 서브 10"',
    role: 'subwoofer',
    ts: { Re: 3.4, Le: 1.6e-3, Fs: 24, Qms: 5.2, Qes: 0.45, Vas: 0.06, Sd: 0.033, Xmax: 0.012 },
    geometry: {
      frameDiameter: 0.262,
      cutoutDiameter: 0.232,
      depth: 0.13,
      displacement: 2.2e-3,
      acousticCenterDepth: 0.045,
      diaphragm: 'cone',
    },
  },
  {
    // 3" 소프트 돔 미드레인지: 큰 자석(Bl ≈ 12 T·m), 가벼운 돔(Mms ≈ 6 g), Fs 380 Hz.
    // 값은 Mms = 6 g, Bl ≈ 12 에서 역산해 서로 일관되게 맞춤 (Vas = ρc²Sd²Cms, Qes = ωs·Mms·Re/Bl²)
    id: 'md75',
    name: 'MD-75 소프트 돔 미드 3"',
    role: 'midrange',
    ts: { Re: 6.2, Le: 0.15e-3, Fs: 380, Qms: 2.0, Qes: 0.62, Vas: 0.084e-3, Sd: 0.0045, Xmax: 0.0015 },
    geometry: {
      frameDiameter: 0.15,
      cutoutDiameter: 0.11,
      depth: 0.09,
      displacement: 0.7e-3,
      acousticCenterDepth: 0.008,
      diaphragm: 'dome',
    },
  },
  {
    // 15" 우퍼: Mms ≈ 120 g, Bl ≈ 18 T·m, Fs 28 Hz → Vas ≈ 279 L, η₀ ≈ 1.7 % (2.83 V 감도 ≈ 96 dB)
    id: 'wf380',
    name: 'WF-380 우퍼 15"',
    role: 'woofer',
    ts: { Re: 5.5, Le: 1.8e-3, Fs: 28, Qms: 4.0, Qes: 0.35, Vas: 0.279, Sd: 0.0855, Xmax: 0.008 },
    geometry: {
      frameDiameter: 0.39,
      cutoutDiameter: 0.35,
      depth: 0.17,
      displacement: 5.0e-3,
      acousticCenterDepth: 0.06,
      diaphragm: 'cone',
    },
  },
]

function model(id: string): DriverModel {
  const m = DRIVER_LIBRARY.find((d) => d.id === id)
  if (!m) throw new Error(`unknown driver model ${id}`)
  return m
}

const IDEAL_DRIVE = { voltage: 2.83, amplifier: { dampingFactor: 1e6 }, cable: null } as const

/** 크로스오버 코일 DCR 근사 [Ω/H] (얇은 공심 코일 ≈ 0.4 Ω/mH) — 에디터 자동 설계 기본값과 같음 */
export const XO_DCR_PER_HENRY = 400
/** 크로스오버 커패시터 ESR [Ω] (필름 커패시터 수준) — 에디터 자동 설계 기본값과 같음 */
export const XO_CAP_ESR = 0.02

/**
 * 2웨이 예제 크로스오버 설계값. 소자 값은 아래 twoWayNetwork 가 sim/crossover.ts 로 계산한다 (손으로 적은 값 없음).
 *
 * 목표: 기본 청취점 (트위터 축, 1 m) 에서 음향 교차 ≈ 2.5 kHz, 교차점에서 두 웨이가 각각 −6 dB·같은 위상
 * (음향 Linkwitz-Riley 2차처럼 합이 평탄). 전기 필터만 LR2 로 맞추면 안 되는 이유:
 *   - 우퍼 음향 = 전기 로우패스 × 보이스코일 Le 극 (Re/(2π·Le) = 5.6/(2π·0.45 mH) ≈ 1.98 kHz, 1차)
 *   - 트위터 음향 = 전기 하이패스 × 자기 2차 고역 (Fs 650 Hz, Qts 0.55 → 2.5 kHz 에서 위상 약 +30° 앞섬)
 *   - 경로차: 우퍼 음향 중심이 3.7 cm 멀다 (108 µs, 2.5 kHz 에서 약 −95°)
 * 그래서 전기 차단은 음향 목표에 맞춰 비대칭으로 둔다 (드라이버 자체 롤오프 포함, 1/12 oct 격자 탐색으로 고름):
 *   우퍼: Butterworth 2차 로우패스 2.7 kHz (R = 우퍼 Re) + Zobel (Rz = Re, Cz = Le/Re² → 필터가 보는 부하 = Re)
 *   트위터: Butterworth 2차 하이패스 3.3 kHz (R = 트위터 Re) + L-pad 6 dB
 *     (L-pad = 맨몸 감도 차: 2.83 V 에서 트위터 고원 ≈ 95 dB, 우퍼 ≈ 89 dB)
 *   극성: 둘 다 정상 (+). 트위터를 반전하면 교차점에 깊은 노치가 생긴다.
 * 결과 (halfSpace, physics.test 가 고정): 200 Hz–15 kHz 최대−최소 ≈ 1.0 dB (≈ ±0.5 dB),
 *   음향 교차 ≈ 2.47 kHz 에서 두 웨이 위상차 ≈ −4°, 트위터 반전 시 ≈ 29 dB 노치.
 *   freeSpace + 배플 회절: 배플 스텝 (저역 최대 −6 dB) 때문에 같은 범위 폭 ≈ 6 dB — 배플 스텝 보정은 넣지 않았다.
 */
export const TWO_WAY_DESIGN = {
  woofer: { alignment: 'butterworth', order: 2, fc: 2700, zobel: true },
  tweeter: { alignment: 'butterworth', order: 2, fc: 3300, lpadDb: 6 },
} as const

/** TWO_WAY_DESIGN → 크로스오버 소자 (노드: 우퍼 w+, Zobel 중간 wz, 트위터 하이패스 출력 t1, L-pad 뒤 t+) */
function twoWayNetwork(): SpeakerScene['network'] {
  const w = model('pb165').ts
  const t = model('tw25').ts
  const W = TWO_WAY_DESIGN.woofer
  const T = TWO_WAY_DESIGN.tweeter
  const lp = designLowPass(W.alignment, W.order, W.fc, w.Re).elements // [직렬 L, 병렬 C]
  const hp = designHighPass(T.alignment, T.order, T.fc, t.Re).elements // [직렬 C, 병렬 L]
  const z = zobel(w.Re, w.Le, 1)
  const pad = lPad(T.lpadDb, t.Re)
  return {
    ampNode: 'amp',
    parts: [
      { id: 'L1', kind: 'L', a: 'amp', b: 'w+', henries: lp[0].value, dcr: XO_DCR_PER_HENRY * lp[0].value },
      { id: 'C1', kind: 'C', a: 'w+', b: 'gnd', farads: lp[1].value, esr: XO_CAP_ESR },
      { id: 'Rz', kind: 'R', a: 'w+', b: 'wz', ohms: z.R },
      { id: 'Cz', kind: 'C', a: 'wz', b: 'gnd', farads: z.C, esr: XO_CAP_ESR },
      { id: 'C2', kind: 'C', a: 'amp', b: 't1', farads: hp[0].value, esr: XO_CAP_ESR },
      { id: 'L2', kind: 'L', a: 't1', b: 'gnd', henries: hp[1].value, dcr: XO_DCR_PER_HENRY * hp[1].value },
      { id: 'Rs', kind: 'R', a: 't1', b: 't+', ohms: pad.series },
      { id: 'Rp', kind: 'R', a: 't+', b: 'gnd', ohms: pad.parallel },
    ],
  }
}

/** 2웨이 밀폐형 북쉘프: 우퍼 + 돔 트위터, 음향 교차 ≈ 2.5 kHz (설계 근거는 TWO_WAY_DESIGN) */
export const TWO_WAY_SEALED: SpeakerScene = {
  version: 1,
  name: '2웨이 밀폐형 북쉘프',
  enclosures: [
    { id: 'box', name: '본체', size: [0.2, 0.34, 0.24], position: [0, 0.17, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 0.5 } }],
  connectors: [
    {
      id: 'woofer',
      name: '우퍼',
      kind: 'driver',
      modelId: 'pb165',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, -0.06] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'w+', minus: 'gnd' },
    },
    {
      id: 'tweeter',
      name: '트위터',
      kind: 'driver',
      modelId: 'tw25',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0.1] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      // 정상 극성 (TWO_WAY_DESIGN 주석: 반전하면 교차점 노치)
      terminals: { plus: 't+', minus: 'gnd' },
    },
  ],
  network: twoWayNetwork(),
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.27, 1.0] },
  driverModels: [model('pb165'), model('tw25')],
}

/**
 * 터널형 아이소배릭 서브: 칸막이로 앞 결합 챔버(작음) / 뒤 메인 챔버.
 * 앞 드라이버: 바깥 ↔ 결합 챔버, 뒤 드라이버(칸막이 장착): 결합 챔버 ↔ 메인 챔버. 두 드라이버 병렬 배선.
 * 기대: 단일 드라이버 Vas/2 처럼 동작 (같은 fc 에 박스 절반).
 */
export const ISOBARIC_TUNNEL_SUB: SpeakerScene = {
  version: 1,
  name: '터널형 아이소배릭 서브',
  enclosures: [
    {
      id: 'box',
      name: '본체',
      size: [0.34, 0.34, 0.5],
      position: [0, 0.17, 0],
      yawDeg: 0,
      wall: MDF,
      dividers: [{ id: 'div', axis: 'z', at: 0.62, thickness: MDF }],
    },
  ],
  chambers: [
    { id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 12, fraction: 0.8 } },
    { id: 'coupling', enclosureId: 'box', cell: 1 },
  ],
  connectors: [
    {
      id: 'front',
      name: '앞 드라이버',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'coupling' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
    {
      id: 'inner',
      name: '안쪽 드라이버',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'divider', enclosureId: 'box', dividerId: 'div', uv: [0, 0] },
      sideA: { kind: 'chamber', chamberId: 'coupling' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.17, 1.0] },
  driverModels: [model('sb1000')],
}

/** 4차 밴드패스: 칸막이 위 드라이버, 뒤 밀폐 챔버 + 앞 포트 챔버 */
export const BANDPASS_4TH: SpeakerScene = {
  version: 1,
  name: '4차 밴드패스 서브',
  enclosures: [
    {
      id: 'box',
      name: '본체',
      size: [0.36, 0.36, 0.6],
      position: [0, 0.18, 0],
      yawDeg: 0,
      wall: MDF,
      dividers: [{ id: 'div', axis: 'z', at: 0.45, thickness: MDF }],
    },
  ],
  chambers: [
    { id: 'sealed', enclosureId: 'box', cell: 0 },
    { id: 'ported', enclosureId: 'box', cell: 1 },
  ],
  connectors: [
    {
      id: 'sub',
      name: '서브우퍼',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'divider', enclosureId: 'box', dividerId: 'div', uv: [0, 0] },
      sideA: { kind: 'chamber', chamberId: 'ported' },
      sideB: { kind: 'chamber', chamberId: 'sealed' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
    {
      id: 'port',
      name: '포트',
      kind: 'port',
      mount: { kind: 'face', enclosureId: 'box', face: '+z', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'ported' },
      crossSection: { shape: 'round', diameter: 0.075 },
      length: 0.2,
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.18, 1.0] },
  driverModels: [model('sb1000')],
}

/** 다운파이어링 밀폐 서브: 아랫면(−y) 장착, 다리 높이 0.05 m */
export const DOWNFIRING_SUB: SpeakerScene = {
  version: 1,
  name: '다운파이어링 서브',
  enclosures: [
    { id: 'box', name: '본체', size: [0.36, 0.36, 0.36], position: [0, 0.05 + 0.18, 0], yawDeg: 0, wall: MDF, dividers: [] },
  ],
  chambers: [{ id: 'main', enclosureId: 'box', cell: 0, fill: { material: 'polyester', packingDensity: 10, fraction: 1 } }],
  connectors: [
    {
      id: 'sub',
      name: '서브우퍼',
      kind: 'driver',
      modelId: 'sb1000',
      mount: { kind: 'face', enclosureId: 'box', face: '-y', uv: [0, 0] },
      sideA: { kind: 'outside' },
      sideB: { kind: 'chamber', chamberId: 'main' },
      reversed: false,
      terminals: { plus: 'amp', minus: 'gnd' },
    },
  ],
  network: { ampNode: 'amp', parts: [] },
  drive: IDEAL_DRIVE,
  listening: { position: [0, 0.23, 1.0] },
  driverModels: [model('sb1000')],
}

export const EXAMPLE_SCENES: readonly SpeakerScene[] = [TWO_WAY_SEALED, ISOBARIC_TUNNEL_SUB, BANDPASS_4TH, DOWNFIRING_SUB]
