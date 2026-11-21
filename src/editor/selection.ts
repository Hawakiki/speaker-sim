import type { SpeakerScene } from '../scene/types'
import type { Selection } from './model'

/** 선택이 가리키는 객체가 아직 있으면 그대로, 없으면 null */
export function validSelection(scene: SpeakerScene, sel: Selection): Selection {
  if (!sel) return null
  switch (sel.kind) {
    case 'enclosure':
      return scene.enclosures.some((e) => e.id === sel.id) ? sel : null
    case 'divider':
      return scene.enclosures.some((e) => e.id === sel.enclosureId && e.dividers.some((d) => d.id === sel.id)) ? sel : null
    case 'connector':
      return scene.connectors.some((c) => c.id === sel.id) ? sel : null
    case 'chamber':
      return scene.chambers.some((c) => c.id === sel.id) ? sel : null
    case 'grille':
      return (scene.grilles ?? []).some((g) => g.id === sel.id) ? sel : null
  }
}
