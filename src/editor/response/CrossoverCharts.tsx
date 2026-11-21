/**
 * 크로스오버 그래프: "어디서 나뉘고 어디서 끊기는지". 이중 축 없이 차트 두 개.
 *   음향: 대역 묶음 (같은 대역 카드, 예: 병렬 우퍼) 별 SPL (엔티티 색) + 합계 (굵게), 묶음이 맡는 대역은 옅은 배경 띠,
 *         실제 음향 교차 = 실선 + 라벨, 설계 차단이 다르면 점선, 패임/솟음 = 경고 아이콘+라벨, 경계 바깥 기울기 dB/oct
 *   전기 (큰 버전만): 카드별 단자 전압 / 입력 [dB] (묶음 안 카드 차이, 예: Zobel 유무가 보이게)
 * 아래 글 목록이 같은 내용을 글로 다시 말한다 (색만으로 구분하지 않음).
 */
import { useId, useMemo, useState } from 'react'
import { formatHz } from '../../ui/format'
import { StatusIcon } from '../../ui/RealismBadge'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { wayCards } from '../wayCards'
import { buriedText, crossoverView, crossText, type CrossoverView } from './crossoverView'
import { EditorChart, type EdMarker, type EdNote, type EdSeries } from './EditorChart'
import { TOTAL_COLOR } from './series'
import { useSharedResponse, type ResponseStore } from './responseStore'

const finiteMax = (arrs: readonly Float64Array[]) => {
  let m = -Infinity
  for (const a of arrs) for (const v of a) if (Number.isFinite(v) && v > m) m = v
  return m
}

const sign = (x: number) => (x >= 0 ? `+${x.toFixed(1)}` : `−${Math.abs(x).toFixed(1)}`)

function markersOf(v: CrossoverView): EdMarker[] {
  const out: EdMarker[] = []
  for (const c of v.crosses) {
    out.push({ f: c.f, kind: c.warning ? 'warn' : 'cross', label: c.warning ? `⚠ ${c.warning === 'dip' ? '패임' : '솟음'} ${sign(c.deviationDb)} dB` : `${formatHz(c.f)} 교차` })
    for (const d of c.designOff) out.push({ f: d, kind: 'design', label: `설계 ${formatHz(d)}` })
  }
  return out
}

function notesOf(v: CrossoverView, which: 'acoustic' | 'electric'): EdNote[] {
  return v.slopes.map((s) => {
    // 음향 라벨은 그룹 곡선, 전기 라벨은 그룹 첫 카드 곡선 위
    const arr = which === 'acoustic' ? v.groups.find((x) => x.key === s.groupKey)?.acousticDb : v.bands.find((x) => x.key === s.bandKey)?.electricDb
    let val = NaN
    if (arr) {
      let best = Infinity
      v.freqs.forEach((f, i) => {
        const d = Math.abs(Math.log(f / s.at))
        if (d < best) {
          best = d
          val = arr[i]
        }
      })
    }
    const slope = which === 'acoustic' ? s.acousticDbPerOct : s.electricDbPerOct
    return { key: `${which}${s.groupKey}${s.at}`, f: s.at, v: val, text: `${slope.toFixed(0).replace('-', '−')} dB/oct` }
  })
}

export function CrossoverCharts(p: { store: ResponseStore; size: 'small' | 'large' }) {
  const shared = useSharedResponse(p.store)
  const [hover, setHover] = useState<number | null>(null)
  const listId = useId()
  const view = useMemo(() => {
    if (!shared?.reply) return null
    try {
      return crossoverView(shared.scene, shared.reply.response, wayCards(shared.scene), shared.slots)
    } catch {
      return null
    }
  }, [shared])
  if (!view) return <p className="ed-muted">응답을 계산하면 크로스오버 그래프가 나옵니다.</p>
  const large = p.size === 'large'
  const multi = view.groups.length > 1
  const acoustic: EdSeries[] = [
    ...view.groups.map((g): EdSeries => ({ key: g.key, label: g.label, color: g.color, values: g.acousticDb, endLabel: view.groups.length <= 4 })),
    { key: 'total', label: '합계', color: TOTAL_COLOR, values: view.totalDb, tone: 'strong', endLabel: true },
  ]
  const electric: EdSeries[] = view.bands.map((b) => ({ key: b.key, label: b.label, color: b.color, values: b.electricDb, endLabel: view.bands.length <= 4 }))
  const top = Math.ceil((finiteMax([view.totalDb]) + 3) / 5) * 5
  const eTop = Math.ceil((finiteMax(view.bands.map((b) => b.electricDb)) + 3) / 5) * 5
  const bands = view.groups.flatMap((g) => g.dominant.map(([from, to], i) => ({ key: `${g.key}${i}`, from, to, color: g.color })))
  const height = large ? 260 : 180
  const nameOf = (key: string) => view.groups.find((g) => g.key === key)?.label ?? key
  const buried = view.groups.filter((g) => view.buried.includes(g.key))
  return (
    <div className={shared?.stale ? 'ed-xo-charts stale' : 'ed-xo-charts'}>
      <EditorHelpTip topic="xoChartAcoustic">
        {(help) => (
          <EditorChart
            title="음향: 웨이별 소리와 합계"
            unit="dB"
            freqs={view.freqs}
            series={acoustic}
            domain={[top - 50, top]}
            hoverIndex={hover}
            onHover={setHover}
            height={height}
            help={help}
            bands={bands}
            markers={markersOf(view)}
            markerLabels={large}
            notes={large ? notesOf(view, 'acoustic') : []}
          />
        )}
      </EditorHelpTip>
      {large && (
        <EditorHelpTip topic="xoChartElectric">
          {(help) => (
            <EditorChart
              title="전기: 웨이 단자 전압 ÷ 입력"
              unit="dB"
              freqs={view.freqs}
              series={electric}
              domain={[eTop - 50, eTop]}
              hoverIndex={hover}
              onHover={setHover}
              height={height}
              help={help}
              markers={markersOf(view).filter((m) => m.kind !== 'warn')}
              notes={notesOf(view, 'electric')}
            />
          )}
        </EditorHelpTip>
      )}
      <EditorHelpTip topic="xoCrossList">
        {(help) => (
          <>
            <div className="ed-xo-list-head">
              <span id={listId}>교차점 요약</span>
              {help.button}
            </div>
            {help.panel}
          </>
        )}
      </EditorHelpTip>
      <ul className="ed-xo-list" aria-labelledby={listId}>
        {!multi && <li className="ed-muted">{view.bands.length > 1 ? '모든 웨이가 같은 대역을 맡아 교차점이 없습니다.' : '웨이가 하나라 교차점이 없습니다.'}</li>}
        {multi && view.crosses.length === 0 && <li className="ed-muted">이웃 웨이 곡선이 합계 가까이에서 만나는 곳을 찾지 못했습니다.</li>}
        {view.crosses.map((c) => (
          <li key={c.f}>
            <strong>
              {nameOf(c.lower)} ↔ {nameOf(c.upper)}
            </strong>
            : {crossText(c, formatHz)}
            {c.warning && (
              <span className="ed-xo-warn">
                <StatusIcon status="warning" /> {c.warning === 'dip' ? '합계가 패임' : '합계가 솟음'} {sign(c.deviationDb)} dB
              </span>
            )}
            {c.designOff.length > 0 && <span className="ed-muted"> · 설계 차단 {c.designOff.map((f) => `${formatHz(f)} Hz`).join(', ')} 와 다름</span>}
          </li>
        ))}
        {buried.map((g) => (
          <li key={`buried${g.key}`}>
            <span className="ed-xo-warn">
              <StatusIcon status="neutral" /> 안내
            </span>{' '}
            <strong>{g.label}</strong>: {buriedText(g)}
          </li>
        ))}
      </ul>
    </div>
  )
}
