/**
 * 듣기 창: 내 음원 → 지금 설계 / 고정한 설계 / 평탄 기준 / (방 모드) 같은 설계 방 없이 IR → 내 재생 장비.
 *   - 경로를 함께 돌리고 선택만 바꾼다 (같은 재생 장비 → 들리는 차이 = 설계 차이). 1·2·3·4 키, 스페이스 = 재생.
 *   - 방 모드 (M6b): 지금 설계 = 실내 IR (저역 모드 + 초기 반사 + 잔향 꼬리). 4 = 같은 설계를 방 없이 (방이 더한 몫 A/B).
 *     스냅샷은 찍은 때의 공간 IR 그대로.
 *   - 음량 맞춤 (기본 켬): K 가중 음량을 평탄 기준에 맞춤. 끄면 실제 감도 차이 (2.83 V 기준) 그대로.
 *   - 계기 (AudioWorklet): 가상 청취 음량에서 필요한 앰프 전압 기준 편심·포트 속도·전압·전력. 정보만 (자동 리미터·EQ 없음).
 *   - 음원 파일은 이 브라우저 안에서만 (decodeAudioData). 업로드·외부 전송 없음.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { pinkNoisePsd } from '../../audio/loudness'
import { pinkNoise } from '../../audio/signals'
import { P_REF } from '../../sim/air'
import type { SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { EditorHelpKey } from '../help/editorHelpText'
import { setBurntUnits } from '../motion/burnt'
import { MotionPanel } from '../motion/MotionPanel'
import { CheckField, NumberField } from '../panels/fields'
import { DB } from '../panels/units'
import type { SpaceMode } from '../response/compute'
import { createAudioHolder, type ListenAudio } from './audioHolder'
import { representativeSegment, type IrSet, type ListenMode, type ListenStage } from './compute'
import type { IrData, MeterFrame } from './graph'
import {
  DIGITAL_SCALE,
  flatPath,
  meterLevel,
  pathGains,
  psdRms,
  sensitivityDb,
  VIRTUAL_SPL_DEFAULT,
  VIRTUAL_SPL_RANGE,
  voltageScale,
  type MeterLevel,
  type PathId,
} from './levels'
import { formatTime, type LoopRange } from './player'
import { useListenIr, usePsd } from './useListenIr'
import { AMBIENT_C, coilCelsius, NEAR_MELT_C } from '../../sim/nonlinear/failure'
import type { NonlinearSet } from './nlCompute'
import {
  coilRows,
  deadArray,
  engineMeterValues,
  EVENT_LOG_LIMIT,
  maxFrame,
  newDeaths,
  nonlinearPathData,
  reduceFrames,
  rememberDead,
  rememberTemps,
  type CoilEvent,
  type CoilRow,
  type DeadMemory,
  type TempMemory,
} from './nlMeters'
import type { NlMeterFrame } from './nlRenderer'
import { useNonlinear } from './useNonlinear'
import { AHEAD_SWITCH_LOAD, aheadLead } from './nlAhead'
import meterWorkletUrl from './meter.worklet.ts?worker&url'
import nonlinearWorkletUrl from './nonlinear.worklet.ts?worker&url'

interface Props {
  readonly scene: SpeakerScene
  readonly space: SpaceMode
}

type Audio = ListenAudio

interface SourceInfo {
  readonly name: string
  readonly kind: 'file' | 'test'
  readonly duration: number
  readonly channels: number
  /** 파일 형식 표시 (확장자 · 크기) */
  readonly format: string
}

interface Snapshot {
  readonly set: IrSet
  readonly at: string
}

const PATH_LABEL: Readonly<Record<PathId, string>> = {
  current: '지금 설계',
  snapshot: '고정한 설계',
  flat: '평탄 기준',
  dry: '같은 설계, 방 없이 (무향)',
}
const PATH_KEY: Readonly<Record<PathId, string>> = { current: '1', snapshot: '2', flat: '3', dry: '4' }
const PATH_ORDER: readonly PathId[] = ['current', 'snapshot', 'flat', 'dry']

const STAGE_LABEL: Readonly<Record<ListenStage, string>> = {
  modes: '저역 모드',
  early: '직접음·초기 반사',
  tail: '잔향 꼬리',
  mix: '합치기',
  anechoic: '방 없는 소리·계기',
}

/** 공간 이름 (상태·스냅샷 표시) */
const SPACE_NAME: Readonly<Record<ListenMode, string>> = {
  room: '방 안',
  halfSpace: '반공간',
  freeSpaceDiffraction: '자유 공간 + 회절',
}

/** 계기 화면 갱신 간격 [ms] · 최근 최댓값 창 [프레임 = 0.05 s] */
const METER_UI_MS = 125
const HOLD_FRAMES = 20

const SENS_VOLTS = 2.83

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))

/** 초 → 화면 낭독용 "1분 23초" */
function spokenTime(s: number): string {
  const m = Math.floor(s / 60)
  const r = Math.floor(s - m * 60)
  return m > 0 ? `${m}분 ${r}초` : `${r}초`
}

const db = (g: number) => `${g >= 1 ? '+' : '−'}${Math.abs(20 * Math.log10(g)).toFixed(1)} dB`

const scaled = (ir: Float32Array) => ir.map((v) => v * DIGITAL_SCALE)
/** 설계 경로 IR: 방 모드면 [왼쪽 귀, 오른쪽 귀] (잔향 꼬리만 다름), 아니면 모노 */
const setIr = (set: IrSet): IrData => (set.irRight ? [scaled(set.ir), scaled(set.irRight)] : scaled(set.ir))

/** 계기 행 하나 (화면 값) */
interface MeterRow {
  readonly key: string
  readonly label: string
  readonly help: 'exc' | 'port'
  readonly unit: string
  readonly factor: number
  readonly limit: number
}

export function ListenWindow(p: Props) {
  // 오디오 문맥은 창이 열려 있는 동안만 (사용자 동작 전이면 멈춘 상태 → 재생 때 resume)
  const [holder] = useState(() => createAudioHolder(meterWorkletUrl, nonlinearWorkletUrl))
  const { audio, error: audioError } = useSyncExternalStore(holder.subscribe, holder.get)
  const fs = audio?.ctx.sampleRate ?? null
  const ir = useListenIr(p.scene, p.space, fs)
  const psdOf = usePsd()

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [selected, setSelected] = useState<PathId>('current')
  const [match, setMatch] = useState(true)
  const [virtualSpl, setVirtualSpl] = useState(VIRTUAL_SPL_DEFAULT)
  const [source, setSource] = useState<SourceInfo | null>(null)
  const [psd, setPsd] = useState<Float64Array | null>(null)
  const [loadMsg, setLoadMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState<{ start: number; end: number; on: boolean }>({ start: 0, end: 0, on: false })

  const cur = ir.last
  const flat = useMemo(() => (cur ? flatPath(cur) : null), [cur])
  const effPsd = useMemo(() => psd ?? (fs ? pinkNoisePsd(fs) : null), [psd, fs])
  const available = (id: PathId) => (id === 'snapshot' ? snapshot !== null : id === 'dry' ? !!cur?.dry : true)
  const sel: PathId = available(selected) ? selected : 'current'
  const inRoom = cur?.space === 'room'

  // ---- 비선형 (실제 한계): 켜면 '지금 설계' 경로가 엔진 워크릿 + 방사체별 FIR (끄면 아무것도 만들지 않음) ----
  const [nlOn, setNlOn] = useState(false)
  const [chuffOn, setChuffOn] = useState(true)
  // 워크릿 경로가 실제로 돌고 있는지 (켜고 계산·모듈 준비가 끝난 뒤 true)
  const [nlRunning, setNlRunning] = useState(false)
  const [nlFailed, setNlFailed] = useState(false)
  const nl = useNonlinear(p.scene, p.space, cur, nlOn)
  const nlSet = nlOn ? nl.last : null
  const temps = useRef<TempMemory>(new Map())
  // 코일 사망: 설계를 바꿔도 이어 받는 사망 기억 · 사건 기록 · 앞 계기 묶음 (새 사망 찾기) · 유닛 보호
  const deadMem = useRef<DeadMemory>(new Map())
  const lastNlFrame = useRef<NlMeterFrame | null>(null)
  const eventSeq = useRef(0)
  const [events, setEvents] = useState<readonly CoilEvent[]>([])
  const [protectOn, setProtectOn] = useState(false)
  const addEvents = useCallback((list: readonly Omit<CoilEvent, 'seq'>[]) => {
    if (list.length === 0) return
    setEvents((prev) => [...list.map((e) => ({ ...e, seq: ++eventSeq.current })), ...prev].slice(0, EVENT_LOG_LIMIT))
  }, [])

  // ---- IR 를 그래프에 (바뀐 것만, 쉬는 컨볼버로 교차 페이드) ----
  useEffect(() => {
    if (!audio || !cur || !flat) return
    if (!nlRunning) audio.graph.setIr('current', setIr(cur))
    audio.graph.setIr('flat', scaled(flat.ir))
    if (cur.dry) audio.graph.setIr('dry', scaled(cur.dry.ir))
    else audio.graph.clearIr('dry')
  }, [audio, cur, flat, nlRunning])
  // 미리 계산 모드 (nlAhead): 실시간 부하가 AHEAD_SWITCH_LOAD 를 넘으면 켜고, 비선형을 끌 때까지 유지
  const [nlAhead, setNlAhead] = useState(false)
  const aheadLoad = useRef<number | null>(null)
  const aheadSource = nlAhead ? source : null
  useEffect(() => {
    if (!audio || !nlSet) return
    let alive = true
    const player = audio.player
    const buf = player.audioBuffer
    // 미리 계산은 음원 PCM 이 있어야 (없으면 실시간 — 재생할 것도 없음)
    const ahead =
      nlAhead && buf
        ? {
            source: { L: buf.getChannelData(0), R: buf.numberOfChannels >= 2 ? buf.getChannelData(1) : null },
            makeWorker: makeAheadWorker,
            resume: () => {
              if (!player.playing) return null
              const when = audio.ctx.currentTime + aheadLead(aheadLoad.current)
              return { kind: 'start' as const, when, at: player.positionAt(when), loop: player.loop }
            },
          }
        : null
    player.setLead(ahead ? aheadLead(aheadLoad.current) : 0)
    void audio.graph.setNonlinear(nonlinearPathData(nlSet, temps.current, deadMem.current), ahead).then((ok) => {
      if (!alive) return
      setNlRunning(ok)
      setNlFailed(!ok)
    })
    return () => {
      alive = false
    }
    // aheadSource: 미리 계산 중 새 음원이면 작업 스레드에 새 PCM (실시간이면 음원이 바뀌어도 경로 그대로)
  }, [audio, nlSet, nlAhead, aheadSource])
  useEffect(() => {
    if (!audio) return
    audio.player.setOnTransport((e) => audio.graph.nonlinearTransport(e))
    return () => audio.player.setOnTransport(null)
  }, [audio])
  const toggleNonlinear = (on: boolean) => {
    setNlOn(on)
    if (!on) {
      void audio?.graph.setNonlinear(null)
      setNlRunning(false)
      setNlFailed(false)
      setNlAhead(false)
      audio?.player.setLead(0)
      // 끄면 새 유닛들로 (다시 켜면 처음부터) — 사건 기록도 지움
      deadMem.current = new Map()
      lastNlFrame.current = null
      setEvents([])
    }
  }
  useEffect(() => {
    audio?.graph.setNonlinearProtection(protectOn)
  }, [audio, protectOn])
  /** 수리: 죽은 코일을 새 유닛으로 (온도 기억도 0) */
  const repair = () => {
    if (!audio || !nlSet) return
    audio.graph.nonlinearRepair()
    const fixed = coilRows(nlSet, lastNlFrame.current).filter((r) => r.state === 'dead')
    const t = new Map(temps.current)
    for (const d of nlSet.drivers) if (fixed.some((r) => r.id === d.id)) for (const id of d.ids) t.set(id, [0, 0])
    temps.current = t
    deadMem.current = new Map()
    const at = Date.now()
    const position = audio.player.loaded ? audio.player.position() : null
    addEvents(fixed.map((r) => ({ at, position, label: r.label, side: sideOf(r), celsius: AMBIENT_C, cause: 'repair' as const })))
  }
  useEffect(() => {
    if (audio && snapshot) audio.graph.setIr('snapshot', setIr(snapshot.set))
  }, [audio, snapshot])

  // ---- 선택·음량 맞춤 ----
  const gains = useMemo(() => {
    if (!cur || !flat || !effPsd || !fs) return null
    return pathGains(
      effPsd,
      fs,
      { current: cur.power, snapshot: snapshot?.set.power ?? null, flat: flat.power, dry: cur.dry?.power ?? null },
      match,
    )
  }, [cur, flat, effPsd, fs, snapshot, match])
  useEffect(() => {
    if (audio && gains) audio.graph.select(sel, gains)
  }, [audio, gains, sel])

  // ---- 계기: 선택한 설계의 필터 (평탄 기준은 계기 없음). 방 없이 = 지금 설계 필터 (전기·기계량은 방과 무관) ----
  const meterSet: IrSet | null = sel === 'current' || sel === 'dry' ? cur : sel === 'snapshot' ? (snapshot?.set ?? null) : null
  // 가상 청취 음량의 기준 응답: 방 없이 경로는 무향 청취 위치 음압
  const meterPower = sel === 'dry' ? (cur?.dry?.power ?? null) : (meterSet?.power ?? null)
  const kv = useMemo(
    () => (meterPower && effPsd ? voltageScale(effPsd, meterPower, virtualSpl) : 0),
    [meterPower, effPsd, virtualSpl],
  )
  const [meterOn, setMeterOn] = useState(false)
  useEffect(() => {
    if (!audio) return
    let alive = true
    void audio.graph
      .setMeters(meterSet ? { peaks: meterSet.meters.map((m) => m.ir), amps: meterSet.amps } : null)
      .then((ok) => {
        if (alive) setMeterOn(ok)
      })
    return () => {
      alive = false
    }
  }, [audio, meterSet])
  useEffect(() => {
    audio?.graph.setVoltageScale(kv)
  }, [audio, kv])
  // 비선형 엔진의 앰프 배율: 늘 지금 설계 기준 (다른 경로를 골라도 엔진은 같은 전압으로 돌아 코일 온도가 이어짐)
  const kvCur = useMemo(
    () => (cur && effPsd ? voltageScale(effPsd, cur.power, virtualSpl) : 0),
    [cur, effPsd, virtualSpl],
  )
  useEffect(() => {
    audio?.graph.setNonlinearKv(kvCur)
  }, [audio, kvCur])
  useEffect(() => {
    audio?.graph.setNonlinearChuff(chuffOn)
  }, [audio, chuffOn])

  // 비선형 계기: 워크릿 묶음 → 최근 1 s 최댓값 + 최대 기록, 부하 (실시간 대비), 리미터
  const nlFrames = useRef<NlMeterFrame[]>([])
  const nlMax = useRef<NlMeterFrame | null>(null)
  const nlLoad = useRef<{ busy: number; audio: number }>({ busy: 0, audio: 0 })
  /** 미리 계산 상태: 앞선 양 [s], 작업 스레드 부하, 모자라 끊긴 길이 누적 [s] */
  const nlAheadView = useRef<AheadView | null>(null)
  const [nlView, setNlView] = useState<NlView>({ set: null, hold: null, max: null, load: null, limiterDb: 0, ahead: null })
  useEffect(() => {
    if (!audio || !nlSet || !nlRunning) return
    nlFrames.current = []
    nlLoad.current = { busy: 0, audio: 0 }
    nlAheadView.current = null
    // 새 엔진 (설계 바꿈): 앞 묶음은 옛 드라이버 순서 → 버리고, 이어 받은 사망 기억을 앞 상태로
    lastNlFrame.current = null
    const startDead = deadArray(nlSet, deadMem.current)
    let realtimeMs = 0
    audio.graph.setNonlinearListener((m) => {
      if (m.kind === 'ahead') {
        // 작업 스레드 상태: 다음 시작 지연을 계산 속도에 맞춘다
        aheadLoad.current = m.load
        audio.player.setLead(aheadLead(m.load))
        nlAheadView.current = { ...(nlAheadView.current ?? { underrun: 0 }), lead: m.lead, load: m.load }
        return
      }
      if (m.kind !== 'meter') return
      if (m.ahead) {
        const a = nlAheadView.current
        nlAheadView.current = { lead: m.ahead.lead, load: a?.load ?? null, underrun: (a?.underrun ?? 0) + m.ahead.underrun }
      } else {
        // 실시간: 1 초 넘게 잰 부하가 한도를 넘으면 미리 계산으로
        realtimeMs += m.audioMs
        const l = nlLoad.current
        if (realtimeMs > 1000 && l.audio > 0 && (0.95 * l.busy + 0.05 * m.loadMs) / (0.95 * l.audio + 0.05 * m.audioMs) > AHEAD_SWITCH_LOAD) {
          aheadLoad.current = (0.95 * l.busy + 0.05 * m.loadMs) / (0.95 * l.audio + 0.05 * m.audioMs)
          setNlAhead(true)
        }
      }
      const f = nlFrames.current
      f.push(m.frame)
      if (f.length > HOLD_FRAMES) f.shift()
      nlMax.current = maxFrame(nlMax.current, m.frame)
      const l = nlLoad.current
      // 부하: 최근 값 쪽으로 (지수 평균, ≈ 1 s)
      l.busy = 0.95 * l.busy + 0.05 * m.loadMs
      l.audio = 0.95 * l.audio + 0.05 * m.audioMs
      // 설계를 바꿔도 코일 온도를 이어 받게 드라이버 id 로 기억 (묶은 웨이마다)
      temps.current = rememberTemps(temps.current, nlSet, m.frame)
      // 코일 사망: 새로 죽은 (드라이버, 채널) → 사건 기록, 기억 (설계를 바꿔도 탄 코일은 그대로)
      const born = newDeaths(nlSet, lastNlFrame.current?.dead ?? startDead, m.frame)
      if (born.length > 0) {
        const at = Date.now()
        const position = audio.player.loaded ? audio.player.position() : null
        addEvents(born.map((b) => ({ at, position, label: nlSet.drivers[b.index].label, side: b.side, celsius: coilCelsius(b.rise), cause: 'thermal' as const })))
      }
      deadMem.current = rememberDead(deadMem.current, nlSet, m.frame)
      lastNlFrame.current = m.frame
    })
    const t = window.setInterval(() => {
      const l = nlLoad.current
      setNlView({
        set: nlSet,
        hold: reduceFrames(nlFrames.current),
        max: nlMax.current,
        load: l.audio > 0 ? l.busy / l.audio : null,
        limiterDb: audio.graph.limiterReduction(),
        ahead: audio.graph.nonlinearAhead ? (nlAheadView.current ?? { lead: 0, load: aheadLoad.current, underrun: 0 }) : null,
      })
    }, METER_UI_MS)
    return () => {
      window.clearInterval(t)
      audio.graph.setNonlinearListener(null)
    }
  }, [audio, nlSet, nlRunning, addEvents])
  // 3D 뷰의 탄 진동판 (motion/burnt): 죽은 웨이 id (묶은 웨이 모두). 비선형을 끄거나 창을 닫으면 지움
  const burntKey =
    nlRunning && nlSet && nlView.set === nlSet
      ? coilRows(nlSet, nlView.hold)
          .flatMap((r, i) => (r.state === 'dead' ? nlSet.drivers[i].ids : []))
          .join('|')
      : ''
  useEffect(() => {
    setBurntUnits(burntKey ? burntKey.split('|') : [])
  }, [burntKey])
  useEffect(() => () => setBurntUnits([]), [])
  // 엔진 값을 보여 줄 때: 비선형이 돌고 지금 설계를 듣는 중 (같은 전압 기준)
  const engineMeters = nlRunning && sel === 'current' && nlView.set === nlSet && nlSet !== null

  // 계기 값: 워크릿 프레임 → 최근 1 s 최댓값 + 재생 중 최대 기록 → 8 Hz 로 화면에
  const frames = useRef<MeterFrame[]>([])
  const maxRef = useRef<{ peaks: number[]; power: number[]; inst: number[]; vpk: number[] } | null>(null)
  // set = 값이 속한 설계 (설계·선택이 바뀌면 옛 값은 버림 — 렌더 중에 비교)
  const [meterView, setMeterView] = useState<{ set: IrSet | null; hold: MeterFrame | null; max: typeof maxRef.current }>({
    set: null,
    hold: null,
    max: null,
  })
  useEffect(() => {
    if (!audio) return
    frames.current = []
    maxRef.current = null
    audio.graph.setMeterListener((m) => {
      const f = frames.current
      f.push(m)
      if (f.length > HOLD_FRAMES) f.shift()
      const mx = maxRef.current
      const upd = (a: number[] | undefined, b: Float32Array) => Array.from(b, (v, i) => Math.max(v, a?.[i] ?? 0))
      maxRef.current = {
        peaks: upd(mx?.peaks, m.peaks),
        power: upd(mx?.power, m.power),
        inst: upd(mx?.inst, m.instPower),
        vpk: upd(mx?.vpk, m.voltagePeak),
      }
    })
    const t = window.setInterval(() => {
      const f = frames.current
      if (f.length === 0) return
      const red = (pick: (m: MeterFrame) => Float32Array) => {
        const out = new Float32Array(pick(f[0]).length)
        for (const m of f) pick(m).forEach((v, i) => (out[i] = Math.max(out[i], v)))
        return out
      }
      setMeterView({
        set: meterSet,
        hold: {
          peaks: red((m) => m.peaks),
          power: red((m) => m.power),
          instPower: red((m) => m.instPower),
          voltagePeak: red((m) => m.voltagePeak),
        },
        max: maxRef.current,
      })
    }, METER_UI_MS)
    return () => {
      window.clearInterval(t)
      audio.graph.setMeterListener(null)
    }
  }, [audio, meterSet])
  const resetMax = () => {
    maxRef.current = null
    frames.current = []
    setMeterView({ set: null, hold: null, max: null })
    nlMax.current = null
    nlFrames.current = []
  }
  const shownMeters = meterView.set === meterSet ? meterView : { set: null, hold: null, max: null }

  // ---- 재생 ----
  useEffect(() => {
    if (!audio) return
    audio.player.setOnEnded(() => setPlaying(false))
    return () => audio.player.setOnEnded(null)
  }, [audio])
  const togglePlay = useCallback(() => {
    if (!audio?.player.loaded) return
    if (audio.player.playing) {
      audio.player.pause()
      setPlaying(false)
    } else {
      void audio.ctx.resume()
      audio.player.play()
      setPlaying(true)
    }
  }, [audio])

  const loadBuffer = async (buf: AudioBuffer, info: Omit<SourceInfo, 'duration' | 'channels'>) => {
    if (!audio) return
    audio.player.load(buf)
    setPlaying(false)
    setLoop({ start: 0, end: buf.duration, on: false })
    setSource({ ...info, duration: buf.duration, channels: buf.numberOfChannels })
    resetMax()
    const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i))
    setPsd(null)
    setPsd(await psdOf(representativeSegment(chans, buf.sampleRate)))
  }

  const openFile = async (file: File) => {
    if (!audio) return
    setLoadMsg({ text: `${file.name} 여는 중…`, error: false })
    try {
      const data = await file.arrayBuffer()
      const buf = await audio.ctx.decodeAudioData(data)
      const ext = file.name.includes('.') ? file.name.split('.').pop()?.toUpperCase() : (file.type || '알 수 없음')
      await loadBuffer(buf, { name: file.name, kind: 'file', format: `${ext} · ${(file.size / 1e6).toFixed(1)} MB` })
      setLoadMsg({ text: `${file.name} 을(를) 열었습니다 (이 브라우저 안에서만 씁니다)`, error: false })
    } catch {
      setLoadMsg({ text: `${file.name}: 이 브라우저가 풀 수 없는 형식입니다`, error: true })
    }
  }

  const loadPink = async () => {
    if (!audio) return
    const n = 1 << 19
    const x = pinkNoise(n, audio.ctx.sampleRate, 1)
    const buf = audio.ctx.createBuffer(2, n, audio.ctx.sampleRate)
    buf.copyToChannel(x as Float32Array<ArrayBuffer>, 0)
    buf.copyToChannel(x as Float32Array<ArrayBuffer>, 1)
    await loadBuffer(buf, { name: '핑크 잡음 (−20 dBFS RMS)', kind: 'test', format: '코드로 만든 신호' })
    setLoadMsg({ text: '시험 신호 (핑크 잡음) 를 넣었습니다', error: false })
  }

  const fileRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const f = e.dataTransfer.files?.[0]
    setDragOver(false)
    if (!f) return
    e.preventDefault()
    void openFile(f)
  }

  const takeSnapshot = () => {
    if (!cur) return
    const d = new Date()
    setSnapshot({ set: cur, at: `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}` })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return
    const path = (Object.keys(PATH_KEY) as PathId[]).find((k) => PATH_KEY[k] === e.key)
    if (path) {
      e.preventDefault()
      if (available(path)) setSelected(path)
    } else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      togglePlay()
    }
  }

  useEffect(() => {
    const range: LoopRange | null = loop.on ? { start: loop.start, end: loop.end } : null
    audio?.player.setLoop(range)
  }, [audio, loop])

  const progressText = ir.progress
    ? `${STAGE_LABEL[ir.progress.stage]} ${Math.round(ir.progress.fraction * 100)} %`
    : ''
  const status = cur
    ? `${SPACE_NAME[cur.space]} · IR N = ${cur.n} · 길이 ${((cur.ir.length / cur.fs) * 1000).toFixed(0)} ms · fs ${(cur.fs / 1000).toFixed(1)} kHz · 계산 ${cur.ms.toFixed(0)} ms (${ir.worker ? '작업 스레드' : '메인 스레드'})`
    : ir.problems
      ? '계산할 수 없습니다'
      : audioError
        ? `소리 장치를 열 수 없습니다: ${audioError}`
        : `계산 중…${progressText ? ` ${progressText}` : ''}`
  const room = cur?.room ?? null
  // 1 kHz 옥타브 RT60 (꼬리에 쓴 Eyring 값)
  const rt1k = room ? room.t60[room.bands.indexOf(1000)] : null

  return (
    <div
      className={dragOver ? 'ed-listen drag' : 'ed-listen'}
      onKeyDown={onKeyDown}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <Help topic="listenStatus">
        {(h) => (
          <p className="ed-hint ed-resp-status" role="status">
            {status}
            {cur && ir.busy ? ` · 다시 계산 중…${progressText ? ` ${progressText}` : ''}` : ''}
            {cur && !cur.converged ? ' · 꼬리가 다 담기지 않았습니다' : ''}
            {h}
          </p>
        )}
      </Help>
      {ir.progress && (
        <progress
          className="ed-listen-progress"
          max={1}
          value={ir.progress.fraction}
          aria-label={`듣기 계산 진행: ${progressText}`}
        />
      )}
      {ir.problems && (
        <div className="ed-resp-problem" role="alert">
          <strong>계산하지 않음</strong> — 장면에 문제가 있습니다{cur ? '. 마지막 설계 소리를 그대로 들려줍니다' : ''}.
          <ul>
            {ir.problems.slice(0, 3).map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      <ul className="ed-listen-notes">
        {inRoom && room ? (
          <>
            <Help topic="listenRoomIr">
              {(h) => (
                <li>
                  방 안 청취 위치에서 듣습니다. 실내 임펄스 응답 길이 {((cur.ir.length / cur.fs) * 1000).toFixed(0)} ms
                  {rt1k !== null ? ` · 울림 시간 (1 kHz) ${rt1k.toFixed(2)} 초` : ''}.{h}
                </li>
              )}
            </Help>
            <Help topic="listenRoomModes">
              {(h) => (
                <li>
                  {Math.round(room.toHz)} Hz 아래는 방 모드 {room.modeCount}개를 정확히 더합니다 ({Math.round(room.fromHz)}–
                  {Math.round(room.toHz)} Hz 에서 이어 붙임).{h}
                </li>
              )}
            </Help>
            <Help topic="listenEarly">
              {(h) => (
                <li>
                  직접음과 {room.maxOrder}번까지 튄 반사는 벽 위치대로 계산합니다.{h}
                </li>
              )}
            </Help>
            <Help topic="listenTail">
              {(h) => (
                <li>
                  그 뒤 잔향 꼬리는 {room.tailStartMs.toFixed(0)}–{room.tailFullMs.toFixed(0)} ms 사이에 서서히 켜집니다.{h}
                </li>
              )}
            </Help>
          </>
        ) : (
          <Help topic="listenSpace">
            {(h) => (
              <li>
                {cur?.space === 'halfSpace'
                  ? '반공간 (무한 배플, 반사 없음) 으로 듣습니다.'
                  : '자유 공간 + 배플 회절 (반사 없음) 로 듣습니다. 방 안 소리는 공간 모드를 "방" 으로 바꾸면 들립니다.'}
                {h}
              </li>
            )}
          </Help>
        )}
        <Help topic="listenHeadphones">
          {(h) =>
            inRoom ? (
              <li className="ed-listen-warn" role="note">
                <strong>헤드폰으로 들으세요.</strong> 스피커로 들으면 이 방의 울림 위에 지금 앉은 방의 울림이 한 번 더 겹칩니다.
                {h}
              </li>
            ) : (
              <li>
                헤드폰을 권장합니다. 들리는 소리는 내 재생 장비와 방을 한 번 더 거칩니다.
                {h}
              </li>
            )
          }
        </Help>
      </ul>

      <section className="ed-listen-sec" aria-labelledby="ed-listen-src">
        <h3 id="ed-listen-src">음원</h3>
        <div className="ed-listen-row">
          <Help topic="listenSource">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={() => fileRef.current?.click()} disabled={!audio}>
                  음원 열기…
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="audio/*,.wav,.flac,.mp3,.ogg,.oga,.opus,.m4a,.aac"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void openFile(f)
                  }}
                />
                {h}
              </span>
            )}
          </Help>
          <Help topic="listenTestSignal">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={() => void loadPink()} disabled={!audio}>
                  시험 신호 (핑크 잡음)
                </button>
                {h}
              </span>
            )}
          </Help>
        </div>
        <p className="ed-hint">파일을 이 창에 끌어 놓아도 됩니다. 파일은 올리지 않고 이 브라우저 안에서만 씁니다.</p>
        {loadMsg && (
          <p className={loadMsg.error ? 'ed-field-error' : 'ed-hint'} role={loadMsg.error ? 'alert' : 'status'}>
            {loadMsg.text}
          </p>
        )}
        {source && (
          <p className="ed-listen-file">
            <strong>{source.name}</strong> · {source.format} · {formatTime(source.duration)} ·{' '}
            {source.channels >= 2 ? '스테레오' : '모노'}
            {source.channels >= 2 && (
              <Help topic="listenStereo">{(h) => <> (두 채널에 같은 스피커 모델{h})</>}</Help>
            )}
          </p>
        )}
      </section>

      <Transport audio={audio} source={source} playing={playing} onToggle={togglePlay} loop={loop} onLoop={setLoop} />

      <section className="ed-listen-sec" aria-labelledby="ed-listen-ab">
        <h3 id="ed-listen-ab">비교</h3>
        <Help topic="listenAb">
          {(h) => (
            <fieldset className="ed-group ed-listen-paths">
              <legend>
                듣는 소리 (1 · 2 · 3 · 4 키){h}
              </legend>
              {PATH_ORDER.map((id) => (
                <label key={id} className="ed-listen-path">
                  <input
                    type="radio"
                    name="ed-listen-path"
                    value={id}
                    checked={sel === id}
                    disabled={!available(id)}
                    aria-keyshortcuts={PATH_KEY[id]}
                    onChange={() => setSelected(id)}
                  />
                  <span>
                    {PATH_KEY[id]}. {id === 'current' && inRoom ? '지금 설계, 방 안' : PATH_LABEL[id]}
                    {id === 'snapshot' &&
                      (snapshot ? ` (${snapshot.at} 고정 · ${SPACE_NAME[snapshot.set.space]})` : ' (아직 없음)')}
                    {id === 'dry' && !cur?.dry ? ' (방 모드에서만)' : ''}
                  </span>
                  <span className="ed-listen-gain">
                    {gains && available(id) ? (match ? `맞춤 ${db(gains[id])}` : '맞춤 끔') : ''}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </Help>
        {inRoom && (
          <Help topic="listenDry">
            {(h) => (
              <p className="ed-hint">
                1 과 4 를 바꿔 들으면 방이 더한 소리 (반사·울림·저음 봉우리) 만 들립니다.
                {gains && match ? ` 음량 맞춤으로 방 안 소리를 ${db(gains.current / gains.dry)} (방 없이 대비) 맞췄습니다.` : ''}
                {h}
              </p>
            )}
          </Help>
        )}
        <div className="ed-listen-row">
          <Help topic="listenSnapshot">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={takeSnapshot} disabled={!cur}>
                  지금 설계 고정
                </button>
                {h}
              </span>
            )}
          </Help>
          <Help topic="listenFlat">
            {(h) => (
              <span className="ed-tool ed-hint">
                평탄 기준 = 지금 설계와 같은 크기의 이상적 스피커{h}
              </span>
            )}
          </Help>
        </div>
        <CheckField label="음량 맞춤" help="listenMatch" checked={match} onChange={setMatch} />
        {!match && (
          <p className="ed-hint" role="status">
            음량 맞춤을 껐습니다. 실제 감도 차이가 그대로 들립니다. 큰 쪽이 좋게 들리는 착각을 조심하세요.
          </p>
        )}
        <Help topic="listenSensitivity">
          {(h) => (
            <p className="ed-hint">
              감도 ({SENS_VOLTS} V, 청취 위치): 지금 설계 {cur ? `${sensitivityDb(cur, SENS_VOLTS).toFixed(1)} dB` : '—'}
              {cur?.dry && inRoom
                ? ` (방 안 울림 포함) · 방 없이 ${(20 * Math.log10((cur.dry.passbandPa * SENS_VOLTS) / P_REF)).toFixed(1)} dB`
                : ''}
              {snapshot ? ` · 고정한 설계 ${sensitivityDb(snapshot.set, SENS_VOLTS).toFixed(1)} dB` : ''}
              {h}
            </p>
          )}
        </Help>
      </section>

      <section className="ed-listen-sec" aria-labelledby="ed-listen-nl">
        <h3 id="ed-listen-nl">실제 한계</h3>
        <CheckField label="비선형 (실제 한계)" help="listenNonlinear" checked={nlOn} onChange={toggleNonlinear} />
        {nlOn && (
          <NonlinearStatus
            state={nl}
            set={nlSet}
            running={nlRunning}
            failed={nlFailed}
            view={nlView}
            volts={cur && effPsd ? kvCur * psdRms(effPsd) : null}
            virtualSpl={virtualSpl}
            selected={sel}
            chuff={chuffOn}
            onChuff={setChuffOn}
            protect={protectOn}
            onProtect={setProtectOn}
            events={events}
            onRepair={repair}
          />
        )}
      </section>

      <section className="ed-listen-sec" aria-labelledby="ed-listen-meter">
        <h3 id="ed-listen-meter">계기</h3>
        <NumberField
          label="가상 청취 음량"
          help="listenVirtualSpl"
          value={virtualSpl}
          unit={DB}
          min={VIRTUAL_SPL_RANGE[0]}
          max={VIRTUAL_SPL_RANGE[1]}
          step={1}
          digits={0}
          onCommit={setVirtualSpl}
        />
        <p className="ed-hint">
          청취 위치 dB SPL (가중 없음) 기준 가상 값입니다. 실제 크기는 내 볼륨입니다.
          {meterSet && effPsd ? ` 필요한 앰프 전압 ≈ ${(kv * psdRms(effPsd)).toFixed(1)} V RMS${psd ? '' : ' (음원이 없어 핑크 잡음 기준)'}.` : ''}
        </p>
        {sel === 'flat' ? (
          <p className="ed-hint">평탄 기준은 이상적 스피커라 계기가 없습니다. 1 이나 2 를 고르세요.</p>
        ) : meterSet ? (
          <>
            <Meters
              set={meterSet}
              view={shownMeters}
              playing={playing}
              on={meterOn}
              onReset={resetMax}
              engine={
                engineMeters && nlSet
                  ? {
                      hold: engineMeterValues(meterSet.meters, nlSet, nlView.hold),
                      max: engineMeterValues(meterSet.meters, nlSet, nlView.max),
                      chuff: meterSet.meters.map((m) => {
                        const i = nlSet.ports.findIndex((x) => x.id === m.id)
                        return m.kind === 'port' && i >= 0 ? (nlView.hold?.chuff[i] ?? 0) : 0
                      }),
                    }
                  : null
              }
            />
            {engineMeters && nlSet && <CoilMeters set={nlSet} hold={nlView.hold} max={nlView.max} protect={protectOn} />}
          </>
        ) : null}
      </section>
      {/* 움직임 (3D) · 사인 톤 — src/editor/motion */}
      <MotionPanel
        audio={audio}
        scene={p.scene}
        current={cur}
        snapshot={snapshot?.set ?? null}
        selected={sel}
        kv={kv}
        musicPlaying={playing}
        onToneStart={() => playing && togglePlay()}
        nonlinear={nlRunning && nlSet && sel === 'current' ? nlSet.motion : null}
      />
    </div>
  )
}

/** 설명 버튼 + 카드: 렌더 함수에 버튼을 넘기고 카드는 뒤에 */
function Help(p: { topic: EditorHelpKey; children: (button: ReactNode) => ReactNode }) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(h) => (
        <>
          {p.children(h.button)}
          {h.panel}
        </>
      )}
    </EditorHelpTip>
  )
}

function Transport(p: {
  audio: Audio | null
  source: SourceInfo | null
  playing: boolean
  onToggle: () => void
  loop: { start: number; end: number; on: boolean }
  onLoop: (l: { start: number; end: number; on: boolean }) => void
}) {
  const [pos, setPos] = useState(0)
  const player = p.audio?.player
  useEffect(() => {
    if (!player) return
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      if (t - last > 100) {
        last = t
        setPos(player.position())
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [player])
  const dur = p.source?.duration ?? 0
  const disabled = !p.source
  return (
    <section className="ed-listen-sec" aria-labelledby="ed-listen-tr">
      <h3 id="ed-listen-tr">재생</h3>
      <Help topic="listenTransport">
        {(h) => (
          <div className="ed-listen-row">
            <button type="button" onClick={p.onToggle} disabled={disabled} aria-keyshortcuts="Space">
              {p.playing ? '멈춤' : '재생'}
            </button>
            <button type="button" onClick={() => player?.seek(p.loop.on ? p.loop.start : 0)} disabled={disabled}>
              처음으로
            </button>
            <input
              type="range"
              className="ed-listen-seek"
              min={0}
              max={Math.max(dur, 0.1)}
              step={0.1}
              value={Math.min(pos, dur)}
              disabled={disabled}
              aria-label="재생 위치"
              aria-valuetext={`${spokenTime(pos)} / ${spokenTime(dur)}`}
              onChange={(e) => {
                const t = Number(e.target.value)
                player?.seek(t)
                setPos(t)
              }}
            />
            <span className="ed-listen-time" aria-hidden="true">
              {formatTime(pos)} / {formatTime(dur)}
            </span>
            {h}
          </div>
        )}
      </Help>
      <Help topic="listenLoop">
        {(h) => (
          <div className="ed-listen-row">
            <label>
              <input
                type="checkbox"
                checked={p.loop.on}
                disabled={disabled || p.loop.end - p.loop.start < 0.1}
                onChange={(e) => p.onLoop({ ...p.loop, on: e.target.checked })}
              />{' '}
              구간 반복
            </label>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                const t = player?.position() ?? 0
                p.onLoop({ ...p.loop, start: t, end: Math.max(p.loop.end, t + 0.5 > dur ? dur : p.loop.end) })
              }}
            >
              시작 = 지금
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                const t = player?.position() ?? 0
                if (t > p.loop.start + 0.1) p.onLoop({ ...p.loop, end: t, on: true })
              }}
            >
              끝 = 지금
            </button>
            <span className="ed-listen-time">
              {formatTime(p.loop.start)} – {formatTime(p.loop.end)}
            </span>
            {h}
          </div>
        )}
      </Help>
    </section>
  )
}

const LEVEL_TEXT: Readonly<Record<MeterLevel, string>> = { ok: '✓ 여유', warn: '! 주의', over: '✕ 넘침' }

function Meters(p: {
  set: IrSet
  view: { hold: MeterFrame | null; max: { peaks: number[]; power: number[]; inst: number[]; vpk: number[] } | null }
  playing: boolean
  on: boolean
  onReset: () => void
  /** 비선형 엔진 실제 값 (편심 m·포트 속도 m/s, 행 순서) — 있으면 선형 계기 대신. chuff = 바람 소리가 난 비율 */
  engine: { hold: (number | undefined)[]; max: (number | undefined)[]; chuff: number[] } | null
}) {
  const rows: MeterRow[] = p.set.meters.map((m) => ({
    key: m.id,
    label: m.kind === 'port' ? `${m.label} 공기 속도` : `${m.label} 편심`,
    help: m.kind === 'port' ? 'port' : 'exc',
    unit: m.kind === 'port' ? 'm/s' : 'mm',
    factor: m.kind === 'port' ? 1 : 1000,
    limit: m.limit,
  }))
  const { hold, max } = p.view
  const fmt = (v: number | undefined, d = 1) => (v === undefined ? '—' : v.toFixed(d))
  const out = hold?.peaks[0]
  const outMax = max?.peaks[0]
  const outDb = (v: number | undefined) => (v === undefined ? '—' : v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dBFS` : '−∞ dBFS')
  return (
    <>
      {!p.on && <p className="ed-hint">계기를 켤 수 없습니다 (이 브라우저가 오디오 워크릿을 지원하지 않음).</p>}
      {p.on && !p.playing && !hold && <p className="ed-hint">재생하면 값이 나옵니다.</p>}
      <div className="ed-table-wrap">
        <table className="ed-listen-meters">
          <caption className={p.engine ? 'ed-hint ed-listen-caption' : 'ed-visually-hidden'}>
            {p.engine
              ? '계기: 진동판·포트 값은 비선형 엔진의 실제 값 (벽에 막히면 멈춤), 앰프는 선형 계산'
              : '계기: 최근 1초 최댓값, 재생 중 최대 기록, 한계 대비 비율과 상태'}
          </caption>
          <thead>
            <tr>
              <th scope="col">항목</th>
              <th scope="col">최근 1초</th>
              <th scope="col">최대 기록</th>
              <th scope="col">한계 대비</th>
              <th scope="col">상태</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const v = p.engine ? p.engine.hold[i] : hold?.peaks[1 + i]
              const m = p.engine ? p.engine.max[i] : max?.peaks[1 + i]
              const ratio = r.limit > 0 && m !== undefined ? m / r.limit : null
              const lv = ratio === null ? null : meterLevel(ratio)
              const chuffing = (p.engine?.chuff[i] ?? 0) > 0
              return (
                <tr key={r.key} className={lv ? `lv-${lv}` : undefined}>
                  <th scope="row">
                    {r.help === 'port' ? (
                      <Help topic="listenMeterPort">{(h) => <>{r.label}{h}</>}</Help>
                    ) : (
                      <Help topic="listenMeterExcursion">{(h) => <>{r.label}{h}</>}</Help>
                    )}
                  </th>
                  <td>{v === undefined ? '—' : `${fmt(v * r.factor, 2)} ${r.unit}`}</td>
                  <td>{m === undefined ? '—' : `${fmt(m * r.factor, 2)} ${r.unit}`}</td>
                  <td>
                    {ratio === null ? (
                      '—'
                    ) : (
                      <span className="ed-listen-bar">
                        <span className="ed-listen-bar-fill" style={{ width: `${Math.min(100, ratio * 100)}%` }} />
                        <span className="ed-listen-bar-text">
                          {(ratio * 100).toFixed(0)} % ({r.help === 'port' ? `${r.limit} m/s` : `Xmax ${fmt(r.limit * 1000, 1)} mm`})
                        </span>
                      </span>
                    )}
                  </td>
                  <td>
                    {lv ? LEVEL_TEXT[lv] : '—'}
                    {chuffing ? ' · 바람 소리 남' : ''}
                  </td>
                </tr>
              )
            })}
            {p.set.amps.map((a, i) => (
              <tr key={`amp:${a.id}`}>
                <th scope="row">
                  <Help topic="listenMeterAmp">{(h) => <>{a.label}{h}</>}</Help>
                </th>
                <td>
                  {hold ? `${fmt(hold.voltagePeak[i])} V 피크 · ${fmt(hold.power[i], 2)} W 평균` : '—'}
                </td>
                <td>{max ? `${fmt(max.vpk[i])} V · ${fmt(max.inst[i], 1)} W 순간` : '—'}</td>
                <td>—</td>
                <td>{max ? `평균 최대 ${fmt(max.power[i], 2)} W` : '—'}</td>
              </tr>
            ))}
            <tr className={outMax !== undefined && outMax >= 1 ? 'lv-over' : undefined}>
              <th scope="row">
                <Help topic="listenMeterOutput">{(h) => <>내 장비로 나가는 크기{h}</>}</Help>
              </th>
              <td>{outDb(out)}</td>
              <td>{outDb(outMax)}</td>
              <td>—</td>
              <td>{outMax === undefined ? '—' : outMax >= 1 ? '✕ 잘림' : '✓ 여유'}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <Help topic="listenMeterReset">
        {(h) => (
          <span className="ed-tool">
            <button type="button" onClick={p.onReset}>
              최대 기록 지우기
            </button>
            {h}
          </span>
        )}
      </Help>
    </>
  )
}

/** 미리 계산 상태 (화면) */
interface AheadView {
  readonly lead: number
  readonly load: number | null
  readonly underrun: number
}

/** 비선형 계기 화면 값 */
interface NlView {
  readonly set: NonlinearSet | null
  readonly hold: NlMeterFrame | null
  readonly max: NlMeterFrame | null
  readonly load: number | null
  readonly limiterDb: number
  /** 미리 계산 모드면 그 상태, 실시간이면 null */
  readonly ahead: AheadView | null
}

const makeAheadWorker = () => new Worker(new URL('./nlAhead.worker.ts', import.meta.url), { type: 'module' })

/** 품질 경고 기준: 블록 예산을 넘겨 반복을 줄인 샘플 비율 · 엔진 부하 (실시간 대비 — 다른 오디오 처리 몫을 남김) */
const DEGRADED_WARN = 0.001
const LOAD_WARN = 0.7

const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)} %`

function NonlinearStatus(p: {
  state: ReturnType<typeof useNonlinear>
  set: NonlinearSet | null
  running: boolean
  failed: boolean
  view: NlView
  volts: number | null
  virtualSpl: number
  selected: PathId
  chuff: boolean
  onChuff: (v: boolean) => void
  protect: boolean
  onProtect: (v: boolean) => void
  events: readonly CoilEvent[]
  onRepair: () => void
}) {
  const s = p.set
  const st = p.state
  // 사망 알림: 계기 값이 이 설계 것일 때만
  const dead = s && p.view.set === s ? coilRows(s, p.view.hold).filter((r) => r.state === 'dead') : []
  const status = p.failed
    ? '비선형 소리를 켤 수 없습니다 (이 브라우저가 오디오 워크릿을 지원하지 않음). 선형 소리를 그대로 들려줍니다.'
    : st.error
      ? `엔진을 만들지 못했습니다: ${st.error}`
      : !s
        ? `엔진 준비 중…${st.progress !== null ? ` ${Math.round(st.progress * 100)} %` : ''}`
        : `${s.drivers.map((d) => d.label).join(' · ')} 엔진으로 듣습니다. 방사체 ${s.radiatorCount}개 → 소리 필터 ${s.groups.length}개` +
          `${s.grouped ? ' (같은 신호끼리 묶음)' : ''}.${st.busy ? ' 바뀐 설계를 다시 계산 중…' : ''}${p.running ? '' : ' 켜는 중…'}`
  const hold = p.view.hold
  const quality = hold && (hold.degraded > DEGRADED_WARN || hold.failures > 0)
  const ahead = p.view.ahead
  const heavy = p.running && !ahead && p.view.load !== null && p.view.load > LOAD_WARN
  const outside = s?.ports.some((x) => x.output >= 0) ?? false
  return (
    <>
      <Help topic="listenNonlinearStatus">
        {(h) => (
          <p className="ed-hint">
            <span role="status">{status}</span>
            {s && <span className="ed-motion-stats"> 계산 {s.ms.toFixed(0)} ms · FIR N = {s.n}</span>}
            {h}
          </p>
        )}
      </Help>
      <Help topic="listenNonlinearLevel">
        {(h) => (
          <p className="ed-hint">
            가상 청취 음량 {p.virtualSpl} dB 를 내는 앰프 전압
            {p.volts !== null ? ` ≈ ${p.volts.toFixed(1)} V RMS` : ''} 를 엔진에 그대로 넣습니다. 들리는 크기는 내 볼륨
            그대로라, 음량을 올리면 커지는 것은 찌그러짐과 눌림뿐입니다.
            {h}
          </p>
        )}
      </Help>
      {outside && <CheckField label="포트 바람 소리" help="listenChuff" checked={p.chuff} onChange={p.onChuff} />}
      <CheckField label="유닛 보호 (액티브 스피커 보호 DSP)" help="listenProtection" checked={p.protect} onChange={p.onProtect} />
      {dead.length > 0 && (
        <div className="ed-listen-death">
          {dead.map((r) => (
            <p key={r.id} className="ed-listen-warn" role="alert">
              {r.label} 코일 사망{sideText(r)} ({r.deathC?.toFixed(0)} °C) — 소리가 끊겼습니다.
              {(r.deathC ?? 0) >= NEAR_MELT_C ? ' 구리 녹는점 근처까지 버텼습니다 (실제라면 코일이 흘러내렸을 겁니다).' : ''}
            </p>
          ))}
          <EditorHelpTip topic="listenRepair">
            {(h) => (
              <span className="ed-tool">
                <button type="button" onClick={p.onRepair}>
                  수리 (새 유닛으로 교체)
                </button>
                {h.button}
                {h.panel}
              </span>
            )}
          </EditorHelpTip>
        </div>
      )}
      {p.events.length > 0 && <EventLog events={p.events} />}
      <Help topic="listenNonlinearAb">
        {(h) => (
          <p className="ed-hint">
            비선형은 1 (지금 설계) 에만 겁니다. 같은 설계를 2 에 고정해 두고 1 과 바꿔 들으면 찌그러짐만 들립니다.
            {p.selected !== 'current' ? ' 지금은 다른 소리를 듣는 중입니다 (엔진은 계속 돌아 코일 온도가 이어집니다).' : ''}
            {h}
          </p>
        )}
      </Help>
      {p.running && s && (
        <Help topic="listenEngineLoad">
          {(h) => (
            <p className="ed-hint">
              엔진 계산 {p.view.load !== null ? `실시간의 ${pct(p.view.load)}` : '—'}
              {hold && hold.samples > hold.idle ? ` · 샘플당 반복 ${hold.iterations.toFixed(1)}회` : ''} · 리미터{' '}
              {p.view.limiterDb < -0.1 ? `${p.view.limiterDb.toFixed(1)} dB 줄이는 중` : '쉼'}
              {h}
            </p>
          )}
        </Help>
      )}
      {p.running && ahead && (
        <Help topic="listenNonlinearAhead">
          {(h) => (
            <p className="ed-hint" role="status">
              미리 계산 모드: 소리를 {ahead.lead.toFixed(1)} 초 앞서 계산해 두고 들려줍니다
              {ahead.load !== null ? ` (계산 속도 실시간의 ${(1 / Math.max(ahead.load, 1e-3)).toFixed(1)} 배)` : ''}. 재생·탐색은{' '}
              {aheadLead(ahead.load).toFixed(2)} 초 늦게 시작하고, 음량·바람 소리 바꿈은 약 0.1 초 뒤에 들립니다.
              {h}
            </p>
          )}
        </Help>
      )}
      {p.running && ahead && ahead.underrun > 0.01 && (
        <p className="ed-listen-warn" role="alert">
          계산이 재생을 못 따라가 {ahead.underrun.toFixed(1)} 초 동안 소리가 비었습니다. 멈췄다 다시 재생하면 더 앞서 계산한 뒤
          시작합니다.
        </p>
      )}
      {quality && hold && (
        <p className="ed-listen-warn" role="alert">
          엔진이 너무 바빠 소리 일부 ({pct(hold.degraded)}) 를 대충 풀었습니다. 소리가 조금 거칠 수 있습니다. 음량을 낮추면
          나아집니다.
        </p>
      )}
      {heavy && (
        <p className="ed-listen-warn" role="alert">
          엔진 계산이 실시간의 {pct(p.view.load ?? 0)} 입니다. 소리가 끊기면 다른 프로그램을 닫거나 모노 톤으로 들어 보세요.
        </p>
      )}
    </>
  )
}

/** 죽은 채널 표시: 스테레오에서 한쪽만이면 " (왼쪽)" */
function sideText(r: CoilRow): string {
  const s = sideOf(r)
  return s === 'left' ? ' (왼쪽)' : s === 'right' ? ' (오른쪽)' : ''
}

function sideOf(r: CoilRow): CoilEvent['side'] {
  return r.deadSides.left && !r.deadSides.right ? 'left' : r.deadSides.right && !r.deadSides.left ? 'right' : 'both'
}

const SIDE_TEXT: Readonly<Record<CoilEvent['side'], string>> = { left: '왼쪽', right: '오른쪽', both: '양쪽' }

/** 보호 줄임 [dB] 과 까닭 (자기 열·자기 편심·다른 유닛 — 패시브는 상자 전체를 줄임) */
function protectText(f: NlMeterFrame, i: number): string {
  const g = f.protect[i] ?? 1
  if (!(g < 0.999)) return '줄임 없음'
  const own = Math.min(f.protectThermal[i] ?? 1, f.protectExcursion[i] ?? 1)
  const why = own > g + 1e-3 ? '다른 유닛' : (f.protectThermal[i] ?? 1) <= (f.protectExcursion[i] ?? 1) ? '열' : '편심'
  return `${g > 1e-4 ? (20 * Math.log10(g)).toFixed(1) : '−80'} dB (${why})`
}

/**
 * 코일 온도 막대: 0 °C (주위) ~ 사망 온도 × 1.1, 정격·사망 선. 숫자는 옆 칸에 (읽기 프로그램은 표 글자로).
 */
function CoilBar(p: { row: CoilRow }) {
  const r = p.row
  const top = 1.1 * r.failC
  const at = (c: number) => `${Math.max(0, Math.min(100, (100 * (c - AMBIENT_C)) / (top - AMBIENT_C)))}%`
  return (
    <span className={`ed-coil-bar st-${r.state}`} aria-hidden="true">
      <span className="ed-coil-fill" style={{ width: at(r.state === 'dead' ? (r.deathC ?? r.celsius) : r.celsius) }} />
      <span className="ed-coil-mark rated" style={{ left: at(r.ratedC) }} title={`정격 ${r.ratedC.toFixed(0)} °C`} />
      <span className="ed-coil-mark fail" style={{ left: at(r.failC) }} title={`사망 ${r.failC.toFixed(0)} °C`} />
    </span>
  )
}

const STATE_TEXT: Readonly<Record<CoilRow['state'], string>> = { ok: '✓ 정상', hot: '! 과열 — 타는 냄새', dead: '✕ 사망' }

/** 코일 온도 계기 (드라이버마다): 지금 °C (정격·사망 선 막대), 최대 기록, 출력 눌림 dB, 상태, (보호를 켰으면) 보호 줄임 */
function CoilMeters(p: { set: NonlinearSet; hold: NlMeterFrame | null; max: NlMeterFrame | null; protect: boolean }) {
  const now = coilRows(p.set, p.hold)
  const mx = coilRows(p.set, p.max)
  return (
    <div className="ed-table-wrap">
      <table className="ed-listen-meters">
        <caption className="ed-visually-hidden">코일 온도: 지금 값, 정격·사망 온도, 최대 기록, 출력 눌림, 상태{p.protect ? ', 보호 줄임' : ''}</caption>
        <thead>
          <tr>
            <th scope="col">코일</th>
            <th scope="col">지금</th>
            <th scope="col">정격 · 사망</th>
            <th scope="col">최대 기록</th>
            <th scope="col">출력 눌림</th>
            <th scope="col">
              <Help topic="listenCoilDeath">{(h) => <>상태{h}</>}</Help>
            </th>
            {p.protect && (
              <th scope="col">
                <Help topic="listenProtectionMeter">{(h) => <>보호{h}</>}</Help>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {now.map((r, i) => {
            const st = p.hold ? r.state : null
            const lv = st === 'dead' ? 'over' : st === 'hot' ? 'warn' : p.max && mx[i].state === 'hot' ? 'warn' : st ? 'ok' : null
            return (
              <tr key={r.id} className={lv ? `lv-${lv}` : undefined}>
                <th scope="row">
                  <Help topic="listenMeterCoil">{(h) => <>{r.label} 코일 온도{h}</>}</Help>
                </th>
                <td>
                  {p.hold ? `${r.celsius.toFixed(0)} °C (+${r.dT.toFixed(0)} K)` : '—'} <CoilBar row={r} />
                </td>
                <td>
                  {r.ratedC.toFixed(0)} · {r.failC.toFixed(0)} °C{r.failDefault ? ' (어림)' : ''}
                </td>
                <td>{p.max ? `${mx[i].celsius.toFixed(0)} °C` : '—'}</td>
                <td>{p.hold && st !== 'dead' ? `${r.db.toFixed(1)} dB` : '—'}</td>
                <td>
                  {st ? `${STATE_TEXT[st]}${st === 'dead' ? `${sideText(r)} ${r.deathC?.toFixed(0)} °C` : ''}` : '—'}
                  {st === 'hot' && r.celsius >= NEAR_MELT_C ? ' · 구리 녹는점 근처입니다' : ''}
                </td>
                {p.protect && <td>{p.hold ? protectText(p.hold, i) : '—'}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** 사건 기록 (최근 것이 위) */
function EventLog(p: { events: readonly CoilEvent[] }) {
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour12: false })
  return (
    <div className="ed-table-wrap">
      <table className="ed-listen-meters">
        <caption>
          <Help topic="listenEventLog">{(h) => <>사건 기록{h}</>}</Help>
        </caption>
        <thead>
          <tr>
            <th scope="col">시각</th>
            <th scope="col">재생 위치</th>
            <th scope="col">유닛</th>
            <th scope="col">온도</th>
            <th scope="col">원인</th>
          </tr>
        </thead>
        <tbody>
          {p.events.map((e) => (
            <tr key={e.seq} className={e.cause === 'thermal' ? 'lv-over' : undefined}>
              <td>{clock(e.at)}</td>
              <td>{e.position !== null ? formatTime(e.position) : '—'}</td>
              <td>
                {e.label} ({SIDE_TEXT[e.side]})
              </td>
              <td>{e.celsius.toFixed(0)} °C</td>
              <td>{e.cause === 'thermal' ? '코일 사망: 과열 (접착·절연 파괴)' : '수리: 새 유닛으로 교체'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
