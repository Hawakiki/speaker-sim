/**
 * 설계한 유닛 ↔ 장면 (순수 함수). 장면의 driverModels 에 모델 사본을 넣고 드라이버를 붙이거나,
 * 같은 모델 id 를 쓰는 드라이버 전부의 모델을 한 번에 바꾼다 (히스토리 1건은 부르는 쪽이 commit).
 */
import { DRIVER_LIBRARY } from '../../scene/examples'
import { mountFrame } from '../../scene/geometry'
import type { DriverModel, SpeakerScene } from '../../scene/types'
import type { AddResult } from '../library'
import { SNAP, type MountTarget } from '../model'
import { addConnector, allIds, clampUv, footprintOf, nameWithNumber, resolveSides, uniqueId } from '../ops'

const same = (a: DriverModel, b: DriverModel) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** 장면·라이브러리·내 유닛과 겹치지 않는 모델 id (base 가 비어 있으면 그대로) */
export function freshModelId(scene: SpeakerScene, base: string, taken: Iterable<string> = []): string {
  const used = new Set<string>([...scene.driverModels.map((m) => m.id), ...DRIVER_LIBRARY.map((m) => m.id), ...taken])
  if (!used.has(base)) return base
  const stem = base.replace(/-\d+$/, '')
  for (let k = 2; ; k++) if (!used.has(`${stem}-${k}`)) return `${stem}-${k}`
}

/** 그 모델을 쓰는 드라이버 수 */
export function modelUsers(scene: SpeakerScene, modelId: string): number {
  return scene.connectors.filter((c) => c.kind === 'driver' && c.modelId === modelId).length
}

/**
 * 설계 유닛을 장면에 넣고 드라이버 하나를 붙인다.
 * 같은 id 의 다른 모델이 이미 장면에 있으면 (예: 설계를 고친 뒤 다시 추가) 새 id 로 넣어 기존 드라이버는 그대로 둔다.
 */
export function addDesignedDriver(
  scene: SpeakerScene,
  model: DriverModel,
  target: MountTarget,
  uv: readonly [number, number] = [0, 0],
): AddResult & { readonly modelId: string } {
  if (DRIVER_LIBRARY.some((m) => m.id === model.id)) throw new Error(`${model.id} 는 기본 라이브러리 모델 id 입니다`)
  const existing = scene.driverModels.find((m) => m.id === model.id)
  const m = existing && !same(existing, model) ? { ...model, id: freshModelId(scene, model.id) } : model
  const withModel = existing && m === model ? scene : { ...scene, driverModels: [...scene.driverModels, m] }
  const id = uniqueId(allIds(withModel), 'driver')
  const next = addConnector(withModel, { id, name: nameWithNumber(withModel, m.name), template: { kind: 'driver', modelId: m.id }, target, uv, step: SNAP })
  return { scene: next, selection: { kind: 'connector', id }, message: `${m.name} 을(를) 추가했습니다`, modelId: m.id }
}

/**
 * 장면의 같은 id 모델을 새 모델로 바꾼다 → 그 모델을 쓰는 드라이버 전부가 바뀜.
 * 프레임이 커져 면 밖으로 나가면 면 안으로 당기고 양면을 다시 정한다 (updateConnector 와 같은 규칙).
 */
export function replaceDriverModel(scene: SpeakerScene, model: DriverModel): SpeakerScene {
  const i = scene.driverModels.findIndex((m) => m.id === model.id)
  if (i < 0) throw new Error(`장면에 ${model.id} 모델이 없습니다`)
  if (same(scene.driverModels[i], model)) return scene
  let next: SpeakerScene = { ...scene, driverModels: scene.driverModels.map((m, k) => (k === i ? model : m)) }
  const connectors = next.connectors.map((c) => {
    if (c.kind !== 'driver' || c.modelId !== model.id) return c
    const uv = clampUv(mountFrame(next, c), footprintOf(next, c), c.mount.uv)
    if (uv[0] === c.mount.uv[0] && uv[1] === c.mount.uv[1]) return c
    const mount = { ...c.mount, uv }
    return { ...c, mount, ...resolveSides(next, mount) }
  })
  next = { ...next, connectors }
  return next
}
