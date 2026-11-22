/**
 * 객체 목록 (캔버스 밖): 스크린리더·키보드로 상자·칸막이·챔버·부품·그릴을 고른다.
 */
import { GRILLE_MATERIALS } from '../../scene/grille'
import type { Connector, SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import type { Selection } from '../model'
import { volumeText } from './text'

export interface ObjectListProps {
  readonly scene: SpeakerScene
  readonly selection: Selection
  readonly onSelect: (sel: Selection) => void
}

const same = (a: Selection, b: Selection) =>
  !!a && !!b && a.kind === b.kind && a.id === b.id && (a.kind !== 'divider' || (b.kind === 'divider' && a.enclosureId === b.enclosureId))

const KIND = { driver: ['◉', '드라이버'], port: ['○', '포트'], pr: ['◎', 'PR'], horn: ['◁', '혼 통로'] } as const

/** 부품 종류 글자 (혼을 단 드라이버는 "드라이버 · 혼", 접은 혼 통로는 "· 접힘") */
function objectDetail(c: Connector): string {
  if (c.kind === 'driver' && c.horn) return `${KIND.driver[1]} · 혼`
  if (c.kind === 'horn' && c.spec.folded) return `${KIND.horn[1]} · 접힘`
  return KIND[c.kind][1]
}

export function ObjectList(p: ObjectListProps) {
  const item = (key: string, sel: Selection, icon: string, label: string, detail: string, depth: number) => (
    <li key={key} className={depth ? 'ed-obj-child' : undefined}>
      <button type="button" className="ed-obj" aria-current={same(sel, p.selection) ? 'true' : undefined} onClick={() => p.onSelect(sel)}>
        <span aria-hidden="true" className="ed-obj-icon">
          {icon}
        </span>
        {label}
        <span className="ed-obj-detail"> {detail}</span>
      </button>
    </li>
  )
  return (
    <section className="ed-panel ed-objects" aria-labelledby="ed-objects-title">
      <EditorHelpTip topic="objectList">
        {(h) => (
          <>
            <h2 id="ed-objects-title">
              객체 목록 {h.button}
            </h2>
            {h.panel}
          </>
        )}
      </EditorHelpTip>
      {p.scene.enclosures.length === 0 && <p className="ed-muted">상자가 없습니다. 라이브러리에서 상자를 추가하세요.</p>}
      {p.scene.enclosures.map((e) => (
        <ul key={e.id} className="ed-tree" aria-label={`${e.name} 안의 객체`}>
          {item(e.id, { kind: 'enclosure', id: e.id }, '▣', e.name, `상자 ${e.size.map((x) => Math.round(x * 1000)).join('×')} mm`, 0)}
          {p.scene.chambers
            .filter((c) => c.enclosureId === e.id)
            .map((c) => item(c.id, { kind: 'chamber', id: c.id }, '≋', c.id, `공기 방 ${volumeText(p.scene, c.id)}`, 1))}
          {e.dividers.map((d) => item(d.id, { kind: 'divider', enclosureId: e.id, id: d.id }, '▤', d.id, `칸막이 ${d.axis} 축`, 1))}
          {p.scene.connectors
            .filter((c) => c.mount.enclosureId === e.id)
            .map((c) => item(c.id, { kind: 'connector', id: c.id }, KIND[c.kind][0], c.name, objectDetail(c), 1))}
          {(p.scene.grilles ?? [])
            .filter((g) => g.enclosureId === e.id)
            .map((g) =>
              item(g.id, { kind: 'grille', id: g.id }, '▦', g.name, `그릴 · ${GRILLE_MATERIALS[g.material.material].name}${g.attached ? '' : ' · 떼어 둠'}`, 1),
            )}
        </ul>
      ))}
    </section>
  )
}
