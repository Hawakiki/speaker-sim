import { useMemo, useState } from 'react'
import { tryEvaluate } from './ui/design'
import { ParamPanel } from './ui/ParamPanel'
import { DEFAULT_DESIGN } from './ui/presets'
import { ResponsePanel } from './ui/ResponsePanel'
import { Viewport } from './ui/Viewport'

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
          {params.driverName} · {params.box === 'sealed' ? `밀폐형 ${params.VbL} L` : '무한 배플'}
        </span>
      </header>
      <ParamPanel params={params} onChange={setParams} evaluation={result.evaluation} />
      <Viewport box={params.box} VbL={params.VbL} SdCm2={params.SdCm2} />
      <ResponsePanel
        evaluation={result.evaluation ?? lastGood}
        error={result.error}
        Vg={params.Vg}
        XmaxMm={params.XmaxMm}
      />
    </div>
  )
}
