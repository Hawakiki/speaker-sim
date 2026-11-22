/**
 * 듣기 창의 "움직임" 구역: 움직임 보기 켜기·배율, 상태, 사인 톤 발생기.
 *   지금 듣는 경로 (지금 설계 / 고정한 설계) 의 장면으로 움직임 필터를 만들어 듣기 그래프 계기 입력 (× k_v) 에 잇고,
 *   워크릿 묶음을 움직임 저장소 (store.ts) 로 보낸다. 3D 뷰가 저장소를 읽어 그린다. 평탄 기준은 움직임 없음.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SpeakerScene } from '../../scene/types'
import { Help } from './Help'
import type { ListenAudio } from '../listen/audioHolder'
import type { IrSet } from '../listen/compute'
import type { PathId } from '../listen/levels'
import { CheckField, SelectField } from '../panels/fields'
import {
  getMotionSettings,
  MOTION_SCALES,
  motionAutoScale,
  motionWorkMs,
  pushMotionBatch,
  setMotionSettings,
  setMotionSource,
  subscribeMotion,
  xmaxScale,
  type MotionScale,
  type MotionSource,
} from './store'
import { heardTime } from './clock'
import { ToneGenerator } from './ToneGenerator'
import type { MotionElement } from './transfer'
import { useMotionFilters } from './useMotionFilters'

interface Props {
  readonly audio: ListenAudio | null
  readonly scene: SpeakerScene
  readonly current: IrSet | null
  readonly snapshot: IrSet | null
  readonly selected: PathId
  /** 지금 경로의 앰프 배율 [V/FS] */
  readonly kv: number
  readonly musicPlaying: boolean
  /** 톤을 켜기 전에 음악을 멈춤 */
  readonly onToneStart: () => void
  /**
   * 비선형 엔진이 돌 때 (지금 설계를 듣는 중): 요소 목록 (움직임 필터와 같은 순서·부호) — 선형 움직임 필터 대신
   * 엔진의 실제 변위 (벽에 막혀 멈춤) 를 워크릿에서 받는다. null = 선형 필터.
   */
  readonly nonlinear?: { readonly elements: readonly MotionElement[] } | null
}

const SCALE_LABEL = (s: MotionScale) =>
  s === 'xmax' ? 'Xmax 기준 (기본)' : s === 'auto' ? '자동 (작은 움직임도 크게)' : `×${s}${s === 1 ? ' (실제)' : ''}`
const SCALE_OPTIONS = MOTION_SCALES.map((s) => ({ value: String(s), label: SCALE_LABEL(s) }))

export function MotionPanel(p: Props) {
  const settings = useSyncExternalStore(subscribeMotion, getMotionSettings)
  // 방 없이 (dry) = 같은 설계: 방은 드라이버 부하를 바꾸지 않아 (원거리 반사만) 진동판 변위는 지금 설계와 같다
  const want = p.selected === 'current' || p.selected === 'dry' ? p.current : p.selected === 'snapshot' ? p.snapshot : null
  const nl = p.nonlinear ?? null
  // 엔진이 움직임을 주면 선형 필터는 계산하지 않음
  const motion = useMotionFilters(p.scene, p.current, nl ? null : want, settings.enabled)
  const result = motion.result
  const audio = p.audio
  const [wired, setWired] = useState<boolean | null>(null)

  // 비선형: 워크릿 묶음을 그대로 (같은 묶음 형식·같은 앞 지연 시각 규약)
  useEffect(() => {
    if (!audio || !settings.enabled || !nl) return
    const ctx = audio.ctx
    const source: MotionSource = { elements: nl.elements, fs: ctx.sampleRate, heardTime: () => heardTime(ctx) }
    setMotionSource(source)
    audio.graph.setNonlinearMotion((b) => pushMotionBatch(source, b))
    return () => {
      audio.graph.setNonlinearMotion(null)
      setMotionSource(null)
    }
  }, [audio, settings.enabled, nl])

  useEffect(() => {
    if (nl) return
    if (!audio || !settings.enabled || !result) {
      setMotionSource(null)
      return
    }
    const ctx = audio.ctx
    const source: MotionSource = { elements: result.elements, fs: ctx.sampleRate, heardTime: () => heardTime(ctx) }
    setMotionSource(source)
    let alive = true
    void audio.graph.setMotion(result.irs, (b) => pushMotionBatch(source, b)).then((ok) => {
      if (alive) setWired(ok)
    })
    return () => {
      alive = false
      setMotionSource(null)
      void audio.graph.setMotion(null, null)
    }
  }, [audio, settings.enabled, result, nl])

  // 자동 배율·프레임 시간 표시 (2 Hz)
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!settings.enabled) return
    const t = window.setInterval(() => setTick((x) => x + 1), 500)
    return () => window.clearInterval(t)
  }, [settings.enabled])

  const auto = motionAutoScale()
  const status = !settings.enabled
    ? '움직임 보기를 껐습니다.'
    : p.selected === 'flat'
      ? '평탄 기준은 이상적 스피커라 움직임이 없습니다. 1 이나 2 를 고르세요.'
      : nl
        ? `${nl.elements.map((e) => e.label).join(' · ')} 움직임을 비선형 엔진의 실제 값으로 보여 줍니다 (벽에 막히면 멈춤).`
        : motion.error
        ? `움직임을 계산하지 못했습니다: ${motion.error}`
        : !result
          ? '움직임 계산 중…'
          : wired === false
            ? '움직임을 켤 수 없습니다 (이 브라우저가 오디오 워크릿을 지원하지 않음).'
            : `${result.elements.map((e) => e.label).join(' · ')} 움직임을 보여 줍니다 (${p.selected === 'snapshot' ? '고정한 설계' : '지금 설계'}).`
  // 자주 바뀌는 숫자는 낭독 영역 밖에
  const stats =
    settings.enabled && result && p.selected !== 'flat' && !nl
      ? `N = ${result.n} · 계산 ${result.ms.toFixed(0)} ms · 화면 ${motionWorkMs().toFixed(3)} ms/프레임` +
        (settings.scale === 'auto' && auto !== null ? ` · 자동 배율 ×${auto.toFixed(0)}` : '') +
        (settings.scale === 'xmax' ? ` · 배율 ×${(xmaxScale(result.elements) ?? 1).toFixed(1)}` : '')
      : null

  return (
    <>
      <section className="ed-listen-sec" aria-labelledby="ed-motion-h">
        <h3 id="ed-motion-h">움직임</h3>
        <CheckField
          label="3D 화면에서 진동판·포트 공기 움직이기"
          help="motionShow"
          checked={settings.enabled}
          onChange={(v) => setMotionSettings({ enabled: v })}
        />
        {settings.enabled && (
          <SelectField
            label="움직임 배율"
            help="motionScale"
            value={String(settings.scale)}
            options={SCALE_OPTIONS}
            onChange={(v) => setMotionSettings({ scale: v === 'auto' || v === 'xmax' ? v : (Number(v) as MotionScale) })}
          />
        )}
        <Help topic="motionStatus">
          {(h) => (
            <p className="ed-hint">
              <span role="status">{status}</span>
              {stats && <span className="ed-motion-stats"> {stats}</span>}
              {h}
            </p>
          )}
        </Help>
        {settings.enabled && (
          <Help topic="motionTrail">
            {(h) => (
              <p className="ed-hint">
                옅은 띠 = 화면 한 장 사이에 움직인 범위. 빨간 띠와 "Xmax %" 표시 = 한계를 넘은 진동판.
                {h}
              </p>
            )}
          </Help>
        )}
        <Help topic="motionWhyFb">
          {(h) => (
            <p className="ed-hint">
              관찰: 포트형·PR형에서 톤을 튜닝 주파수 근처에 두면 우퍼가 거의 멈춥니다. 그 아래에서는 우퍼와 포트가 반대로
              움직입니다.
              {h}
            </p>
          )}
        </Help>
      </section>
      <ToneGenerator audio={audio} kv={p.kv} musicPlaying={p.musicPlaying} onStart={p.onToneStart} />
    </>
  )
}
