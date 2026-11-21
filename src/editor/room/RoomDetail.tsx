/**
 * '방 자세히' 창: 실내 vs 무향 응답, 계산 정보, 룸 모드 표, 옥타브 RT60 막대, 첫 반사 표.
 * 결과는 응답 패널이 만든 공유 결과 (responseStore) 의 reply.room 을 읽기만 한다.
 */
import { useMemo, useState, type ReactNode } from 'react'
import type { RoomResponse } from '../../room/response'
import { formatHz } from '../../ui/format'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { EditorChart, type EdBand, type EdMarker, type EdSeries } from '../response/EditorChart'
import { useSharedResponse, type ResponseStore } from '../response/responseStore'
import { OTHER_COLOR, TOTAL_COLOR } from '../response/series'
import type { SpaceMode } from '../response/compute'
import { ROOM_FACE_LABEL } from './presets'

const ANECHOIC_COLOR = 'var(--text-secondary)'
const KIND_LABEL = { axial: '축', tangential: '접선', oblique: '사선' } as const

export function RoomDetail(p: { store: ResponseStore; hasRoom: boolean; space: SpaceMode; onSpace: (s: SpaceMode) => void }) {
  const shared = useSharedResponse(p.store)
  const room = shared?.reply?.room ?? null
  if (!p.hasRoom) return <p className="ed-muted">장면에 방이 없습니다. 오른쪽 "방" 탭에서 방을 넣어 주세요.</p>
  if (p.space !== 'room')
    return (
      <div className="ed-room-note">
        <p className="ed-hint">공간이 "방" 일 때만 실내 응답을 계산합니다.</p>
        <button type="button" onClick={() => p.onSpace('room')}>
          공간을 "방" 으로
        </button>
      </div>
    )
  if (!room) return <p className="ed-muted">계산 중…</p>
  return (
    <div className={shared?.stale ? 'ed-room-detail stale' : 'ed-room-detail'}>
      <RoomChart room={room} />
      <CalcInfo room={room} />
      <div className="ed-room-grid">
        <ModeTable room={room} />
        <div>
          <Rt60Bars room={room} />
          <ReflectionTable room={room} />
        </div>
      </div>
    </div>
  )
}

function RoomChart({ room }: { room: RoomResponse }) {
  const [hover, setHover] = useState<number | null>(null)
  const firstMode = room.modes[0]?.freq ?? NaN
  const d = useMemo(() => {
    let top = -Infinity
    for (const a of [room.splDb, room.anechoicSplDb]) for (const v of a) if (Number.isFinite(v) && v > top) top = v
    top = Math.ceil((top + 3) / 5) * 5
    const series: EdSeries[] = [
      { key: 'room', label: '실내', color: TOTAL_COLOR, values: room.splDb, tone: 'strong', endLabel: true },
      { key: 'anechoic', label: '무향', color: ANECHOIC_COLOR, values: room.anechoicSplDb, tone: 'normal', endLabel: true },
      { key: 'diffuse', label: '늦은 잔향', color: OTHER_COLOR, values: room.diffuseSplDb, tone: 'normal', dashed: true, endLabel: true },
    ]
    const bands: EdBand[] = [{ key: 'xf', from: room.transition.fromHz, to: room.transition.toHz, color: OTHER_COLOR }]
    const markers: EdMarker[] = [
      { f: room.schroederHz, label: `슈뢰더 ${room.schroederHz.toFixed(0)} Hz`, kind: 'design' },
      ...(Number.isFinite(firstMode) ? [{ f: firstMode, label: `첫 모드 ${firstMode.toFixed(0)} Hz`, kind: 'cross' as const }] : []),
    ]
    return { series, bands, markers, domain: [top - 50, top] as const }
  }, [room, firstMode])
  const h = hover !== null && hover < room.freqs.length ? hover : null
  const val = (a: Float64Array) => (h !== null && Number.isFinite(a[h]) ? `${a[h].toFixed(1)} dB` : '—')
  return (
    <EditorHelpTip topic="roomChart">
      {(help) => (
        <section className="ed-room-chart">
          <EditorChart
            title="실내 vs 무향 SPL · 청취 위치"
            unit="dB"
            freqs={room.freqs}
            series={d.series}
            domain={d.domain}
            hoverIndex={h}
            onHover={setHover}
            height={260}
            help={help}
            bands={d.bands}
            markers={d.markers}
            legend="static"
          />
          <p className="ed-readouts-inline" aria-live="polite">
            <strong>{h !== null ? `${formatHz(room.freqs[h])} Hz` : '주파수 —'}</strong> · 실내 {val(room.splDb)} · 무향{' '}
            {val(room.anechoicSplDb)} · 늦은 잔향 {val(room.diffuseSplDb)}
          </p>
          <ul className="ed-room-terms">
            <Term topic="roomPressure">
              첫 모드 {Number.isFinite(firstMode) ? `${firstMode.toFixed(0)} Hz` : '—'} 아래는 압력 챔버 영역
            </Term>
            <Term topic="roomSbir">저음의 좁은 패임은 벽 근처 간섭 (첫 반사 표의 패임 주파수)</Term>
            <Term topic="roomSchroeder">
              회색 띠 {room.transition.fromHz.toFixed(0)}–{room.transition.toHz.toFixed(0)} Hz 에서 모드 합과 반사·잔향 계산을 잇습니다
            </Term>
          </ul>
        </section>
      )}
    </EditorHelpTip>
  )
}

function Term(p: { topic: 'roomPressure' | 'roomSbir' | 'roomSchroeder'; children: ReactNode }) {
  return (
    <EditorHelpTip topic={p.topic}>
      {(h) => (
        <li>
          <span>{p.children}</span> {h.button}
          {h.panel}
        </li>
      )}
    </EditorHelpTip>
  )
}

function CalcInfo({ room }: { room: RoomResponse }) {
  const t = room.timingMs
  return (
    <EditorHelpTip topic="roomCalc">
      {(h) => (
        <div className="ed-room-calc">
          <p className="ed-hint">
            모드 {room.modeCount.toLocaleString('ko-KR')}개 ({room.modeMaxFreq.toFixed(0)} Hz 까지) · 반사 {room.maxOrder}차까지 · 잇는 구간{' '}
            {room.transition.fromHz.toFixed(0)}–{room.transition.toHz.toFixed(0)} Hz, 두 방식 차이{' '}
            {Number.isFinite(room.transition.mismatchDb) ? `${room.transition.mismatchDb >= 0 ? '+' : '−'}${Math.abs(room.transition.mismatchDb).toFixed(1)} dB` : '—'}
            {room.transition.limited ? ' (모드 개수 상한 때문에 구간을 내림)' : ''} · 방 계산 {t.total.toFixed(0)} ms (모드 {t.modes.toFixed(0)}, 반사{' '}
            {t.images.toFixed(0)}, 파워 {t.power.toFixed(0)}) {h.button}
          </p>
          {h.panel}
        </div>
      )}
    </EditorHelpTip>
  )
}

function ModeTable({ room }: { room: RoomResponse }) {
  return (
    <EditorHelpTip topic="roomModes">
      {(h) => (
        <section aria-labelledby="ed-room-modes">
          <h3 id="ed-room-modes">
            룸 모드 (300 Hz 까지{room.modes.length >= 200 ? ' 앞쪽 200개' : ` ${room.modes.length}개`}) {h.button}
          </h3>
          {h.panel}
          <div className="ed-table-wrap ed-room-table" tabIndex={0} role="region" aria-label="룸 모드 표 (세로로 스크롤)">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">주파수 (Hz)</th>
                  <th scope="col">지수 (x, y, z)</th>
                  <th scope="col">종류</th>
                  <th scope="col">감쇠 T60 (s)</th>
                  <th scope="col">이 자리 결합 (0–1)</th>
                </tr>
              </thead>
              <tbody>
                {room.modes.map((m) => (
                  <tr key={m.n.join(',')}>
                    <th scope="row">{m.freq.toFixed(1)}</th>
                    <td>{m.n.join(', ')}</td>
                    <td>{KIND_LABEL[m.kind]}</td>
                    <td>{m.t60.toFixed(2)}</td>
                    <td>{m.coupling.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </EditorHelpTip>
  )
}

/** 옥타브 RT60 묶음 막대 (Eyring 진하게, Sabine 옅게). 값은 막대 위 <title> 과 아래 표 */
function Rt60Bars({ room }: { room: RoomResponse }) {
  const { bands, sabine, eyring } = room.rt60
  const W = 360
  const H = 150
  const M = { l: 34, r: 6, t: 8, b: 22 }
  const top = Math.max(0.5, Math.ceil(Math.max(...sabine, ...eyring) * 2) / 2)
  const gw = (W - M.l - M.r) / bands.length
  const bw = Math.max(4, gw / 2 - 3)
  const y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / top)
  const ticks = [0, top / 2, top]
  return (
    <EditorHelpTip topic="roomRt60">
      {(h) => (
        <section aria-labelledby="ed-room-rt">
          <h3 id="ed-room-rt">
            옥타브 잔향 시간 RT60 {h.button}
          </h3>
          {h.panel}
          <ul className="ed-room-legend" aria-label="범례">
            <li>
              <span className="ed-room-swatch" style={{ background: TOTAL_COLOR }} aria-hidden="true" /> Eyring
            </li>
            <li>
              <span className="ed-room-swatch" style={{ background: ANECHOIC_COLOR, opacity: 0.55 }} aria-hidden="true" /> Sabine
            </li>
          </ul>
          <svg viewBox={`0 0 ${W} ${H}`} className="ed-room-bars" role="img" aria-label="옥타브별 RT60 막대 (값은 아래 표)">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} className="ed-room-grid-line" />
                <text x={M.l - 4} y={y(t) + 3} textAnchor="end" className="ed-room-axis">
                  {t.toFixed(1)}
                </text>
              </g>
            ))}
            {bands.map((f, i) => {
              const x0 = M.l + i * gw + gw / 2 - bw - 1
              return (
                <g key={f}>
                  <rect x={x0} y={y(eyring[i])} width={bw} height={y(0) - y(eyring[i])} rx={2} style={{ fill: TOTAL_COLOR }}>
                    <title>{`${formatHz(f)} Hz Eyring ${eyring[i].toFixed(2)} s`}</title>
                  </rect>
                  <rect x={x0 + bw + 2} y={y(sabine[i])} width={bw} height={y(0) - y(sabine[i])} rx={2} style={{ fill: ANECHOIC_COLOR, opacity: 0.55 }}>
                    <title>{`${formatHz(f)} Hz Sabine ${sabine[i].toFixed(2)} s`}</title>
                  </rect>
                  <text x={M.l + i * gw + gw / 2} y={H - 6} textAnchor="middle" className="ed-room-axis">
                    {f >= 1000 ? `${f / 1000}k` : f}
                  </text>
                </g>
              )
            })}
          </svg>
          <div className="ed-table-wrap" tabIndex={0} role="region" aria-label="RT60 표 (가로로 스크롤)">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Hz</th>
                  {bands.map((f) => (
                    <th key={f} scope="col">
                      {formatHz(f)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Eyring (s)</th>
                  {eyring.map((v, i) => (
                    <td key={i}>{v.toFixed(2)}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Sabine (s)</th>
                  {sabine.map((v, i) => (
                    <td key={i}>{v.toFixed(2)}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </EditorHelpTip>
  )
}

function ReflectionTable({ room }: { room: RoomResponse }) {
  return (
    <EditorHelpTip topic="roomReflections">
      {(h) => (
        <section aria-labelledby="ed-room-refl">
          <h3 id="ed-room-refl">
            첫 반사 (면마다 한 번) {h.button}
          </h3>
          {h.panel}
          <div className="ed-table-wrap" tabIndex={0} role="region" aria-label="첫 반사 표">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">면</th>
                  <th scope="col">늦음 (ms)</th>
                  <th scope="col">직접음 대비 (dB)</th>
                  <th scope="col">첫 패임 (Hz)</th>
                </tr>
              </thead>
              <tbody>
                {room.reflections.map((r) => (
                  <tr key={r.face}>
                    <th scope="row">{ROOM_FACE_LABEL[r.face]}</th>
                    <td>{r.delayMs.toFixed(2)}</td>
                    <td>{Number.isFinite(r.levelDb) ? r.levelDb.toFixed(1) : '—'}</td>
                    <td>{Number.isFinite(r.firstNotchHz) ? r.firstNotchHz.toFixed(0) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </EditorHelpTip>
  )
}
