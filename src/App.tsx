import { useMemo, useState } from 'react'
import type { DesignParams } from './ui/design'
import { tryEvaluate } from './ui/design'
import { ParamPanel } from './ui/ParamPanel'
import { DEFAULT_DESIGN } from './ui/presets'
import { ResponsePanel } from './ui/ResponsePanel'
import { Viewport } from './ui/Viewport'

function boxLabel(p: DesignParams): string {
  switch (p.box) {
    case 'sealed':
      return `밀폐형 ${p.VbL} L`
    case 'vented':
      return `벤트형 ${p.VbL} L`
    case 'pr':
      return `패시브 라디에이터 ${p.VbL} L`
    case 'ib':
      return '무한 배플'
  }
}

export default function App() {
  const [params, setParams] = useState(DEFAULT_DESIGN)
  const result = useMemo(() => tryEvaluate(params), [params])

  // 잘못된 입력 중에는 마지막 유효 결과를 흐리게 유지 (화면이 튀지 않게)
  const [lastGood, setLastGood] = useState(result.evaluation)
  if (result.evaluation && result.evaluation !== lastGood) setLastGood(result.evaluation)

  return (
    <div className="app">
      <header className="topbar">
        <h1>Speaker Sim</h1>
        <span className="subtitle">
          {params.driverName} · {boxLabel(params)}
        </span>
      </header>
      <ParamPanel params={params} onChange={setParams} evaluation={result.evaluation} />
      <Viewport {...params} />
      <ResponsePanel
        evaluation={result.evaluation ?? lastGood}
        error={result.error}
        Vg={params.Vg}
        XmaxMm={params.XmaxMm}
        prXmaxMm={params.prXmaxMm}
      />
    </div>
  )
}
