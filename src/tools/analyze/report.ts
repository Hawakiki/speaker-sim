/**
 * 설계 분석 보고서 (순수 함수 — 파일 읽기·출력은 tools/analyze.run.ts).
 * 코디네이터가 사용자 장면 JSON 을 검토할 때 매번 임시 스크립트를 쓰지 않도록 한 곳에 모은 것.
 *
 * 구역 (sections):
 *   summary  장면 개요 (상자·챔버 부피·연결체·크로스오버·청취점·문제·현실성)
 *   cards    웨이 카드 설정
 *   response 청취점 응답 (기준 300 Hz–3 kHz 평균 대비), 교차점, 임피던스, 편심·포트·PR
 *   spin     스피노라마 (정면·청취창 표준편차, SP DI, 위아래 ±10°·좌우 ±30° 지도)
 *   dist     클리펠식 왜곡·최대 음압 (레벨별 THD, 코일 온도, 한계 종류)
 *   room     방 응답 (장면에 방이 있을 때)
 */
import { spinAxes } from '../../editor/directivity/compute'
import { orphanGroups, orphanMessage } from '../../editor/orphanXover'
import { sceneRealism } from '../../editor/realism'
import { responseFreqs } from '../../editor/response/compute'
import { crossoverView } from '../../editor/response/crossoverView'
import { assignSlots, colorIds } from '../../editor/response/series'
import { wayCards } from '../../editor/wayCards'
import { simulateRoomScene } from '../../room/response'
import { chamberVolume, geometryIssues } from '../../scene/geometry'
import { measureDistortion, type MeasureSpace } from '../../scene/klippel'
import { HF_WAY_SUFFIX, simulateScene, solveScene, type SceneOptions } from '../../scene/physics'
import { MAP_ANGLES, spinorama } from '../../scene/spinorama'
import type { SpeakerScene, Vec3 } from '../../scene/types'
import { validateSceneRefs } from '../../scene/validate'
import { STANDARD_AIR as air } from '../../sim/air'
import { logFrequencies } from '../../sim/sweep'

export type Section = 'summary' | 'cards' | 'response' | 'spin' | 'dist' | 'room'
export const ALL_SECTIONS: readonly Section[] = ['summary', 'cards', 'response', 'spin', 'dist', 'room']

export interface ReportOptions {
  readonly sections?: readonly Section[]
  /** 'free' = 자유 공간 + 배플 회절 (기본, 사용자 튜닝 기준), 'half' = 반공간 */
  readonly space?: 'free' | 'half'
  /** 청취점 덮어쓰기 [m] */
  readonly listener?: Vec3
  /** 구동 전압 덮어쓰기 [V] (response 구역). 기본 = 장면 값 */
  readonly voltage?: number
  /** dist 레벨 [W, 8 Ω 기준]. 기본 [1, 10, 100] */
  readonly levels?: readonly number[]
  /** response 표 주파수 [Hz] */
  readonly points?: readonly number[]
}

const DEFAULT_POINTS = [20, 30, 40, 50, 80, 100, 200, 300, 500, 700, 1000, 1500, 2000, 3000, 4000, 6000, 8000, 10000, 15000]
const DIST_TONES = [25, 30, 40, 50, 80, 100, 200, 500, 1000, 2000, 3000, 5000, 10000]
const SPIN_POINTS = [300, 500, 1000, 2000, 3000, 4000, 6000, 10000]

const hz = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(2)}k` : `${+f.toFixed(1)}`)
const sgn = (x: number, d = 1) => (Number.isFinite(x) ? (x > 0 ? '+' : '') + x.toFixed(d) : '-')

/** 로그 격자에서 hz 이상인 첫 칸 */
const nearest = (freqs: Float64Array, f: number) => {
  const i = freqs.findIndex((x) => x >= f)
  return i < 0 ? freqs.length - 1 : i
}
const range = (freqs: Float64Array, lo: number, hi: number) => [...freqs.keys()].filter((i) => freqs[i] >= lo && freqs[i] <= hi)
const mean = (arr: ArrayLike<number>, ii: readonly number[]) => ii.reduce((a, i) => a + arr[i], 0) / ii.length
const sd = (arr: ArrayLike<number>, ii: readonly number[]) => {
  const m = mean(arr, ii)
  return Math.sqrt(ii.reduce((a, i) => a + (arr[i] - m) ** 2, 0) / ii.length)
}

/** 드라이버 웨이 id → Xmax [m] */
function xmaxOf(scene: SpeakerScene, wayId: string): number {
  const hf = wayId.endsWith(HF_WAY_SUFFIX)
  const cid = hf ? wayId.slice(0, -HF_WAY_SUFFIX.length) : wayId
  const c = scene.connectors.find((x) => x.id === cid)
  if (c?.kind !== 'driver') return NaN
  const m = scene.driverModels.find((x) => x.id === c.modelId)
  return (hf ? m?.coaxial?.ts.Xmax : m?.ts.Xmax) ?? NaN
}

function summary(scene: SpeakerScene, out: string[]) {
  out.push(`## 개요: ${scene.name}`)
  out.push(`구동 ${scene.drive.voltage.toFixed(2)} V · 청취점 ${scene.listening.position.map((x) => x.toFixed(3)).join(', ')} · 방 ${scene.room ? scene.room.size.join('×') + ' m' : '없음'} · 그릴 ${scene.grilles?.length ?? 0}`)
  for (const e of scene.enclosures)
    out.push(`상자 ${e.id}: ${e.size.map((x) => (x * 100).toFixed(1)).join(' × ')} cm, 위치 ${e.position.map((x) => x.toFixed(3)).join(', ')}, 칸막이 ${e.dividers.length}`)
  out.push('챔버: ' + scene.chambers.map((c) => `${c.id} ${(chamberVolume(scene, c.id) * 1e3).toFixed(1)} L${c.fill ? ` (${c.fill.material})` : ''}`).join(' · '))
  for (const c of scene.connectors) {
    const at = c.mount.kind === 'face' ? c.mount.face : `칸막이 ${c.mount.dividerId}`
    const side = (s: typeof c.sideA) => (s.kind === 'chamber' ? s.chamberId : '바깥')
    let detail = ''
    if (c.kind === 'driver') {
      const m = scene.driverModels.find((x) => x.id === c.modelId)
      detail = `${c.modelId}${m?.material ? ` ${m.material.material} ${(m.material.thickness * 1e6).toFixed(0)}µm` : ''}${c.reversed ? ' 뒤집힘' : ''}${c.horn ? ` 혼 ${c.horn.spec.profile} ${hz(c.horn.spec.mouthWidth * 1000)}mm 입` : ''}`
    } else if (c.kind === 'port') {
      const x = c.crossSection
      detail = `${x.shape === 'round' ? `Ø${(x.diameter * 1000).toFixed(0)}` : `${(x.width * 1000).toFixed(0)}×${(x.height * 1000).toFixed(0)}`} mm × ${(c.length * 1000).toFixed(0)} mm`
    } else if (c.kind === 'pr') detail = `Sd ${(c.Sd * 1e4).toFixed(0)} cm² Mmd ${(c.Mmd * 1e3).toFixed(0)}+${(c.addedMass * 1e3).toFixed(0)} g`
    else detail = `${c.spec.profile} 목 Ø${(c.spec.throatDiameter * 1000).toFixed(0)} → 입 ${(c.spec.mouthWidth * 1000).toFixed(0)}×${(c.spec.mouthHeight * 1000).toFixed(0)} mm, ${(c.spec.length * 1000).toFixed(0)} mm`
    out.push(`  ${c.kind} ${c.id} "${c.name}" ${at} uv ${c.mount.uv.map((x) => x.toFixed(3)).join(',')} A=${side(c.sideA)} B=${side(c.sideB)} · ${detail}`)
  }
  const ch = scene.network.channels
  out.push(`크로스오버: ${ch ? `액티브 ${ch.length}채널` : `패시브 소자 ${scene.network.parts.length}개`}`)
  const issues = [...validateSceneRefs(scene), ...geometryIssues(scene)]
  out.push(`문제: ${issues.length ? issues.join(' / ') : '없음'}`)
  // 에디터 정보줄의 "유령 가지" 와 같은 판정 (드라이버 없이 앰프·gnd 에 걸린 소자 묶음)
  for (const g of orphanGroups(scene)) out.push(`유령 가지: ${orphanMessage(scene, g)}`)
  const real = sceneRealism(scene).items
  out.push('현실성: ' + real.map((it) => `${it.label} ${it.report.grade}`).join(' · '))
  // 정보 (info) 아닌 판정만 이유와 함께 (무엇 때문에 의심·비현실적인지)
  for (const it of real)
    for (const f of it.report.findings)
      if (f.severity !== 'info') out.push(`  ${it.label} [${f.severity}] ${f.id}: ${f.message} (${f.detail})`)
}

function cards(scene: SpeakerScene, out: string[]) {
  out.push('## 웨이 카드')
  for (const c of wayCards(scene)) {
    const s = c.settings
    const filt = s.filter === 'bandpass' ? `BP ${hz(s.fc)}–${hz(s.fcHigh)}` : s.filter === 'lowpass' ? `LP ${hz(s.fc)}` : s.filter === 'highpass' ? `HP ${hz(s.fc)}` : '없음'
    out.push(`  ${c.label} [${c.status}] ${filt} ${s.alignment} ${s.order}차 레벨 ${sgn(s.levelDb)} dB 극성 ${s.inverted ? '−' : '+'}${s.zobel ? ' Zobel' : ''}${s.delay ? ` 지연 ${(s.delay * 1000).toFixed(3)} ms` : ''}`)
  }
}

function response(scene: SpeakerScene, opts: ReportOptions, out: string[]) {
  const s = opts.voltage ? { ...scene, drive: { ...scene.drive, voltage: opts.voltage } } : scene
  const f = logFrequencies(10, 20000, 48)
  const space: SceneOptions = opts.space === 'half' ? { space: 'halfSpace' } : { space: 'freeSpace', diffraction: true }
  const r = simulateScene(s, f, air, { ...space, ...(opts.listener ? { listener: opts.listener } : {}) })
  const ref = mean(r.splDb, range(f, 300, 3000))
  const firstAbove = (d: number) => {
    for (const i of f.keys()) if (r.splDb[i] >= ref - d) return f[i]
    return NaN
  }
  const band = range(f, 150, 12000).map((i) => r.splDb[i] - ref)
  out.push(`## 응답 (${opts.space === 'half' ? '반공간' : '자유 공간 + 회절'}, ${s.drive.voltage.toFixed(2)} V)`)
  out.push(`300 Hz–3 kHz 평균 ${ref.toFixed(1)} dB · f3 ${hz(firstAbove(3))} f6 ${hz(firstAbove(6))} f10 ${hz(firstAbove(10))} Hz · 150 Hz–12 kHz ${sgn(Math.min(...band))} ~ ${sgn(Math.max(...band))} dB`)
  out.push('  ' + (opts.points ?? DEFAULT_POINTS).map((h) => `${hz(h)}:${sgn(r.splDb[nearest(f, h)] - ref)}`).join(' '))
  const v = crossoverView(s, r, wayCards(s), assignSlots(new Map(), colorIds(s)))
  for (const c of v.crosses)
    out.push(`  교차 ${hz(c.f)} Hz: 각 ${c.levelsDb.map((x) => sgn(x)).join(' / ')} dB, 합계 이탈 ${sgn(c.deviationDb)} dB${c.warning ? ` ⚠${c.warning === 'dip' ? '패임' : '솟음'}` : ''}${c.designOff.length ? ` (설계 ${c.designOff.map(hz).join(', ')} 와 다름)` : ''}`)
  for (const b of v.buried) out.push(`  묻힌 웨이: ${JSON.stringify(b)}`)
  const zr = range(f, 15, 20000)
  const zi = zr.reduce((a, i) => (r.impedanceMag[i] < r.impedanceMag[a] ? i : a), zr[0])
  out.push(`  임피던스 최저 ${r.impedanceMag[zi].toFixed(2)} Ω @ ${hz(f[zi])} Hz`)
  // 편심 최대는 20 Hz 위에서 (밀폐형은 아래로 갈수록 평평하게 커져 10 Hz 값이 늘 최대가 되므로)
  const lb = range(f, 20, 20000)
  for (const [id, d] of Object.entries(r.drivers)) {
    const xi = lb.reduce((a, i) => (d.excursionPeak[i] > d.excursionPeak[a] ? i : a), lb[0])
    const xm = xmaxOf(s, id)
    out.push(`  편심 ${id}: ${(d.excursionPeak[xi] * 1000).toFixed(2)} mm @ ${hz(f[xi])} Hz${Number.isFinite(xm) ? ` (Xmax ${(xm * 1000).toFixed(1)} mm 의 ${((d.excursionPeak[xi] / xm) * 100).toFixed(0)}%)` : ''}`)
  }
  for (const [id, p] of Object.entries(r.ports)) {
    const v0 = Math.max(...range(f, 10, 500).map((i) => p.velocityPeak[i]))
    out.push(`  포트 ${id}: 최대 ${v0.toFixed(2)} m/s (바람 소리 시작 ≈ 17 m/s 까지 ${((s.drive.voltage * 17) / v0).toFixed(1)} V)`)
  }
  for (const [id, p] of Object.entries(r.prs)) out.push(`  PR ${id}: 최대 편심 ${(Math.max(...range(f, 10, 500).map((i) => p.excursionPeak[i])) * 1000).toFixed(2)} mm`)
}

function spin(scene: SpeakerScene, out: string[]) {
  const ax = spinAxes(scene)
  if (!ax) return out.push('## 스피노라마: 기준 웨이 없음')
  const f = responseFreqs('audible')
  const sp = spinorama(solveScene(scene, f, air), { center: ax.center, forward: ax.forward, up: [0, 1, 0] })
  const ii = range(f, 300, 10000)
  out.push(`## 스피노라마 (기준 ${ax.label})`)
  out.push(`300 Hz–10 kHz 표준편차: 정면 ${sd(sp.onAxis, ii).toFixed(2)} · 청취창 ${sd(sp.listeningWindow, ii).toFixed(2)} · 예상 실내 ${sd(sp.pir, ii).toFixed(2)} dB`)
  out.push('  SP DI ' + SPIN_POINTS.map((h) => `${hz(h)}:${sp.spDi[nearest(f, h)].toFixed(1)}`).join(' '))
  const row = (map: readonly Float64Array[], deg: number) => map[MAP_ANGLES.indexOf(deg)]
  for (const [name, map, degs] of [
    ['수직', sp.verticalMap, [10, -10]],
    ['수평', sp.horizontalMap, [30, -30]],
  ] as const)
    for (const d of degs) out.push(`  ${name} ${sgn(d, 0)}° ` + SPIN_POINTS.map((h) => `${hz(h)}:${sgn(row(map, d)[nearest(f, h)])}`).join(' '))
}

function dist(scene: SpeakerScene, opts: ReportOptions, out: string[]) {
  const space: MeasureSpace = opts.space === 'half' ? 'halfSpace' : 'freeSpaceDiffraction'
  const d = measureDistortion(scene, { levels: opts.levels ?? [1, 10, 100], tones: DIST_TONES, space })
  out.push(`## 왜곡·최대 음압 (${(d.ms / 1000).toFixed(1)} s) · 정격 ` + d.drivers.map((x) => `${x.id} ${x.powerRating.toFixed(0)} W${x.ratingDefault ? '(기본)' : ''}`).join(', '))
  out.push('  코일 정격/사망 온도 ' + d.drivers.map((x) => `${x.id} ${x.coilRatedC.toFixed(0)}/${x.coilFailC.toFixed(0)} °C${x.failDefault ? '(어림)' : ''}`).join(', '))
  for (const lv of d.levels) {
    // 코일 사망 칸 (그 레벨·톤을 계속 틀면 탐): THD 대신 "사망:<유닛>"
    const thd = DIST_TONES.map((t, i) => {
      const k = lv.coilDeath[i]
      if (k >= 0) return `${hz(t)}:사망(${d.drivers[k].id})`
      return `${hz(t)}:${Number.isFinite(lv.thd[i]) ? (lv.thd[i] * 100).toFixed(1) : '-'}`
    }).join(' ')
    const ex = d.drivers.map((x, k) => `${x.id} ${(Math.max(...Array.from(lv.excursionRatio[k])) * 100).toFixed(0)}%`).join(', ')
    const coil = lv.coilTempC.map((c, k) => (c >= d.drivers[k].coilFailC ? `사망(${d.drivers[k].coilFailC.toFixed(0)})` : c.toFixed(0))).join('/')
    out.push(`  ${lv.watts} W (${lv.volts.toFixed(1)} V) THD% ${thd}`)
    out.push(`     편심/Xmax 최대 ${ex} · 코일 (분홍 잡음 정상 상태) ${coil} °C`)
  }
  const m = d.maxSpl
  out.push('  최대 SPL ' + DIST_TONES.map((t, i) => `${hz(t)}:${m.envelope[i].toFixed(0)}(${m.limits[m.limiting[i]]?.kind ?? '-'} ${m.limits[m.limiting[i]]?.id ?? ''})`).join(' '))
}

function room(scene: SpeakerScene, out: string[]) {
  if (!scene.room) return out.push('## 방: 없음')
  const f = logFrequencies(10, 20000, 48)
  const rr = simulateRoomScene(scene, f, air).room
  const ref = mean(rr.splDb, range(f, 300, 3000))
  const lo = range(f, 20, 300).map((i) => rr.splDb[i] - ref)
  out.push(`## 방 ${scene.room.size.join(' × ')} m (가구 ${scene.room.furniture?.length ?? 0}종)`)
  out.push(`20–300 Hz ${sgn(Math.max(...lo))} / ${sgn(Math.min(...lo))} dB · 슈뢰더 ${hz(rr.schroederHz)} Hz · RT60 (Eyring) ` + rr.rt60.bands.map((b, i) => `${hz(b)}:${rr.rt60.eyring[i].toFixed(2)}`).join(' '))
  const third = (h: number) => {
    const ii = range(f, h * 2 ** (-1 / 6), h * 2 ** (1 / 6))
    return 10 * Math.log10(ii.reduce((a, i) => a + 10 ** (rr.splDb[i] / 10), 0) / ii.length) - ref
  }
  out.push('  1/3 옥타브 ' + [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200].map((h) => `${hz(h)}:${sgn(third(h))}`).join(' '))
}

/** 보고서 문자열 */
export function analyzeScene(scene: SpeakerScene, opts: ReportOptions = {}): string {
  const out: string[] = []
  const sections = opts.sections ?? ALL_SECTIONS
  for (const sec of sections) {
    if (sec === 'summary') summary(scene, out)
    else if (sec === 'cards') cards(scene, out)
    else if (sec === 'response') response(scene, opts, out)
    else if (sec === 'spin') spin(scene, out)
    else if (sec === 'dist') dist(scene, opts, out)
    else room(scene, out)
  }
  return out.join('\n')
}
