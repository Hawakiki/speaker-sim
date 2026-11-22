/**
 * 사인 톤 발생기 (듣기 창 안): OscillatorNode → 이득 → 듣기 그래프 입력. 음원 파일 없이 같은 IR 경로·계기·움직임을 탄다.
 *   크기·스윕 식은 tone.ts. 스윕이 끝나면 멈춘다.
 *   튜닝 주파수에 자동으로 맞추는 버튼은 두지 않는다 (찾기는 사용자 몫).
 */
import { useEffect, useRef, useState } from 'react'
import { rampParam } from '../listen/graph'
import type { ListenAudio } from '../listen/audioHolder'
import { NumberField } from '../panels/fields'
import { HZ, VOLT } from '../panels/units'
import { useLatest } from '../useLatest'
import { Help } from './Help'
import { SWEEP, sweepFrequency, TONE_RANGE, TONE_VOLT_RANGE, toneAmplitude } from './tone'

const FADE_S = 0.02

interface Props {
  readonly audio: ListenAudio | null
  /** 지금 경로의 앰프 배율 [V/FS] (0 = 모름) */
  readonly kv: number
  /** 음악이 재생 중인지 (재생되면 톤을 멈춤) */
  readonly musicPlaying: boolean
  /** 톤을 켜기 전에 음악을 멈춤 */
  readonly onStart: () => void
}

interface Live {
  readonly osc: OscillatorNode
  readonly gain: GainNode
}

const logOf = (f: number) => Math.log10(f)

export function ToneGenerator(p: Props) {
  const [on, setOn] = useState(false)
  const [freq, setFreq] = useState(40)
  const [volts, setVolts] = useState(2.83)
  const [sweepAt, setSweepAt] = useState<number | null>(null)
  const [shownFreq, setShownFreq] = useState<number | null>(null)
  const live = useRef<Live | null>(null)
  const amp = toneAmplitude(volts, p.kv)
  const audio = p.audio

  const stop = () => {
    const l = live.current
    live.current = null
    setOn(false)
    setSweepAt(null)
    setShownFreq(null)
    if (!l || !audio) return
    const now = audio.ctx.currentTime
    rampParam(l.gain.gain, 0, now, FADE_S)
    l.osc.stop(now + FADE_S + 0.01)
    window.setTimeout(() => {
      l.osc.disconnect()
      l.gain.disconnect()
    }, (FADE_S + 0.1) * 1000)
  }
  const stopRef = useLatest(stop)

  const start = (sweep: boolean) => {
    if (!audio) return
    if (live.current) stop()
    p.onStart()
    void audio.ctx.resume()
    const ctx = audio.ctx
    const now = ctx.currentTime
    const at = now + 0.015
    // 그래프 입력: 재생기가 멈출 때 0 으로 내려 둔다 → 음악 꼬리가 끝난 뒤 1 로
    const g = audio.graph.input.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(0, at)
    g.linearRampToValueAtTime(1, at + 0.005)
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    const f0 = sweep ? SWEEP.from : freq
    osc.frequency.setValueAtTime(f0, at)
    if (sweep) osc.frequency.exponentialRampToValueAtTime(SWEEP.to, at + SWEEP.seconds)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(amp.fs, at + FADE_S)
    osc.connect(gain)
    gain.connect(audio.graph.input)
    osc.start(at)
    live.current = { osc, gain }
    setOn(true)
    setSweepAt(sweep ? at : null)
  }

  // 주파수·크기 바뀜 → 부드럽게 따라감 (스윕 중엔 주파수는 그대로)
  useEffect(() => {
    const l = live.current
    if (!l || !audio || sweepAt !== null) return
    l.osc.frequency.setTargetAtTime(freq, audio.ctx.currentTime, 0.02)
  }, [freq, audio, sweepAt])
  useEffect(() => {
    const l = live.current
    if (!l || !audio) return
    l.gain.gain.setTargetAtTime(amp.fs, audio.ctx.currentTime, 0.02)
  }, [amp.fs, audio])

  // 음악이 재생되면 멈춤 · 창이 닫히면 멈춤
  useEffect(() => {
    if (p.musicPlaying && live.current) stopRef.current()
  }, [p.musicPlaying, stopRef])
  useEffect(() => () => stopRef.current(), [stopRef])

  // 스윕: 지금 주파수 표시 (4 Hz) + 끝나면 멈춤
  useEffect(() => {
    if (sweepAt === null || !audio) return
    const t = window.setInterval(() => {
      const el = audio.ctx.currentTime - sweepAt
      if (el >= SWEEP.seconds) stopRef.current()
      else setShownFreq(sweepFrequency(el))
    }, 250)
    return () => window.clearInterval(t)
  }, [sweepAt, audio, stopRef])

  return (
    <section className="ed-listen-sec" aria-labelledby="ed-tone-h">
      <h3 id="ed-tone-h">사인 톤</h3>
      <div className="ed-listen-row">
        <Help topic="toneGen">
          {(h) => (
            <span className="ed-tool">
              <button type="button" disabled={!audio} onClick={() => (on ? stop() : start(false))}>
                {on ? '톤 끄기' : '톤 켜기'}
              </button>
              {h}
            </span>
          )}
        </Help>
        <Help topic="toneSweep">
          {(h) => (
            <span className="ed-tool">
              <button type="button" aria-pressed={sweepAt !== null} disabled={!audio} onClick={() => start(true)}>
                느린 스윕 {SWEEP.from}→{SWEEP.to} Hz
              </button>
              {h}
            </span>
          )}
        </Help>
      </div>
      <div className="ed-tone-freq">
        <input
          type="range"
          className="ed-tone-slider"
          min={logOf(TONE_RANGE[0])}
          max={logOf(TONE_RANGE[1])}
          step={0.001}
          value={logOf(freq)}
          aria-label="톤 주파수 (로그 눈금)"
          aria-valuetext={`${freq.toFixed(1)} 헤르츠`}
          disabled={sweepAt !== null}
          onChange={(e) => setFreq(Math.round(10 ** Number(e.target.value) * 10) / 10)}
        />
        <NumberField
          label="톤 주파수"
          help="toneFreq"
          value={freq}
          unit={HZ}
          min={TONE_RANGE[0]}
          max={TONE_RANGE[1]}
          step={0.1}
          digits={1}
          disabled={sweepAt !== null}
          onCommit={setFreq}
        />
      </div>
      <NumberField
        label="톤 크기 (앰프 전압 RMS)"
        help="toneLevel"
        value={volts}
        unit={VOLT}
        min={TONE_VOLT_RANGE[0]}
        max={TONE_VOLT_RANGE[1]}
        step={0.1}
        digits={2}
        onCommit={setVolts}
      />
      <p className="ed-hint" role="status">
        {sweepAt !== null && shownFreq !== null ? `스윕 중: 지금 ${shownFreq.toFixed(0)} Hz. ` : ''}
        {amp.volts === null
          ? '평탄 기준에서는 앰프 전압을 정할 수 없어 고정 크기로 냅니다.'
          : amp.clipped
            ? `디지털 한계 때문에 ${amp.volts.toFixed(2)} V 로 줄여 냅니다. 가상 청취 음량을 올리면 더 크게 낼 수 있습니다.`
            : `앰프 ${amp.volts.toFixed(2)} V RMS (디지털 ${(20 * Math.log10(amp.fs / Math.SQRT2)).toFixed(1)} dBFS RMS).`}
      </p>
    </section>
  )
}
