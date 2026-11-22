/**
 * 3D 스피커 에디터 (주소에 ?editor). 상태 = SpeakerScene 히스토리 + 선택.
 * 끌기·숫자 입력·키보드 모두 ops.ts 의 순수 연산을 거쳐 히스토리에 1건씩 기록한다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EXAMPLE_SCENES, TEMPLATE_SCENES, TWO_WAY_SEALED } from '../scene/examples'
import { innerSize } from '../scene/geometry'
import type { SpeakerScene, Vec3 } from '../scene/types'
import './editor.css'
import { EditorHelpTip } from './help/EditorHelpTip'
import { commit, createHistory, redo, undo, type History } from './history'
import { addFromLibrary, addTargetFor, DRAG_MIME, dropFromLibrary, LIBRARY, type AddResult, type LibraryItem } from './library'
import { FACE_LABEL, SNAP, type Selection } from './model'
import { validSelection } from './selection'
import {
  deleteConnector,
  deleteDivider,
  deleteEnclosure,
  duplicateConnector,
  duplicateEnclosure,
  moveConnector,
  moveEnclosure,
  uniqueId,
  updateDivider,
} from './ops'
import { createDraftStore } from './draft'
import { followListener, type ListenTarget } from './listenOps'
import { deleteGrille, moveGrille } from './grille/ops'
import { deleteConnectorWithCleanup, deletePlan, type DeletePlan } from './orphanXover'
import { DeleteDriverDialog } from './panels/DeleteDriverDialog'
import { CrossoverPanel } from './panels/CrossoverPanel'
import { InfoBar } from './panels/InfoBar'
import { Inspector } from './panels/Inspector'
import { LibraryPanel } from './panels/LibraryPanel'
import { ObjectList } from './panels/ObjectList'
import { DrivePanel, ListeningPanel } from './panels/SetupPanels'
import { exportScene, importSceneJson, loadAutosave, saveAutosave } from './persist'
import type { PickHit } from './pick'
import { useLatest } from './useLatest'
import type { FreqBand, SpaceMode } from './response/compute'
import { CrossoverCharts } from './response/CrossoverCharts'
import { ResponseDetail, ResponsePanel } from './response/ResponsePanel'
import { createResponseStore } from './response/responseStore'
import { FloatingWindow } from './panels/FloatingWindow'
import { DirectivityWindow } from './directivity/DirectivityWindow'
import { DistortionWindow } from './distortion/DistortionWindow'
import { ListenWindow } from './listen/ListenWindow'
import { presetRect, type Rect } from './panels/windowRect'
import { EditorViewport, type CameraViewName } from './viewport/EditorViewport'
import { RoomDetail } from './room/RoomDetail'
import { RoomPanel } from './room/RoomPanel'
import { DESIGN_PRESETS, type DesignPresetId } from '../design'
import type { DriverModel } from '../scene/types'
import { addDesignedDriver, freshModelId, replaceDriverModel } from './design/designOps'
import { DesignWindow, type DesignWindowInit } from './design/DesignWindow'
import { ROLE_LABEL } from './design/options'
import { deleteUserUnit, loadUserUnits, renameUserUnit, saveUserUnits, upsertUserUnit, userUnitModel, type UserUnit } from './design/userUnits'
import { USER_UNIT_DRAG_PREFIX } from './panels/LibraryPanel'
import type { CompanyState, ProductRelease } from '../game'
import { browserStore, findRelease, foundCompany, readCompany, recordRelease, writeCompany } from './game/companyOps'
import { CompanyWindow } from './game/CompanyWindow'
import { ReleaseWindow } from './game/ReleaseWindow'
import { ReviewView } from './game/ReviewView'
import './game/game.css'

type Status = { readonly text: string; readonly error: boolean } | null

interface DetailWindow {
  readonly id: number
  readonly kind: 'response' | 'crossover' | 'directivity' | 'room' | 'listen' | 'distortion' | 'design' | 'release' | 'company' | 'review'
  readonly opener: HTMLElement | null
  readonly z: number
  readonly rect: Rect
  /** 유닛 설계 창의 처음 값 */
  readonly design?: DesignWindowInit
  /** 리뷰 창: 출시 기록 id */
  readonly releaseId?: string
}

/** 하나만 여는 창 (이미 있으면 앞으로) */
const SINGLE_WINDOWS: readonly DetailWindow['kind'][] = ['listen', 'release', 'company']

const WINDOW_TITLE: Readonly<Record<DetailWindow['kind'], string>> = {
  response: '응답 자세히',
  crossover: '크로스오버 자세히',
  directivity: '지향성 (스피노라마)',
  room: '방 자세히',
  listen: '듣기',
  distortion: '왜곡 (큰 신호)',
  design: '유닛 설계',
  release: '출시',
  company: '회사',
  review: '리뷰',
}

function initialUnits(): { units: readonly UserUnit[]; warnings: readonly string[] } {
  try {
    return loadUserUnits(window.localStorage)
  } catch {
    return { units: [], warnings: [] }
  }
}

/** 공간 모드 기억 (장면 데이터가 아닌 계산 옵션) */
const SPACE_KEY = 'speaker-sim:editor:space:v1'

function initialSpace(): SpaceMode {
  try {
    const v = window.localStorage.getItem(SPACE_KEY)
    return v === 'freeSpaceDiffraction' || v === 'room' ? v : 'halfSpace'
  } catch {
    return 'halfSpace'
  }
}

/** 그래프 주파수 범위 기억 (계산 옵션) */
const BAND_KEY = 'speaker-sim:editor:band:v1'

function initialBand(): FreqBand {
  try {
    return window.localStorage.getItem(BAND_KEY) === 'ultrasonic' ? 'ultrasonic' : 'audible'
  } catch {
    return 'audible'
  }
}

type Tab = 'selection' | 'listening' | 'drive' | 'crossover' | 'room'
const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'selection', label: '선택' },
  { id: 'listening', label: '청취·공간' },
  { id: 'drive', label: '앰프' },
  { id: 'crossover', label: '크로스오버' },
  { id: 'room', label: '방' },
]

const CAMERA_VIEWS: readonly { readonly name: CameraViewName; readonly label: string }[] = [
  { name: 'iso', label: '비스듬히' },
  { name: 'front', label: '앞' },
  { name: 'below', label: '아래' },
]

function initialScene(): SpeakerScene {
  try {
    return loadAutosave(window.localStorage) ?? TWO_WAY_SEALED
  } catch {
    return TWO_WAY_SEALED
  }
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))

export default function Editor() {
  const [hist, setHist] = useState<History>(() => createHistory(initialScene()))
  const scene = hist.present
  const [rawSel, setSelection] = useState<Selection>(null)
  const selection = validSelection(scene, rawSel)
  const [section, setSection] = useState(false)
  const [mode, setMode] = useState<'translate' | 'rotate'>('translate')
  // 내 유닛 (브라우저 저장소). 건너뛴 항목이 있으면 처음 상태 줄에 알림
  const [unitsLoad] = useState(initialUnits)
  const [status, setStatus] = useState<Status>(() => (unitsLoad.warnings.length > 0 ? { text: unitsLoad.warnings.join(' '), error: true } : null))
  const [fitToken, setFitToken] = useState(0)
  const [fitAllToken, setFitAllToken] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const [draftStore] = useState(createDraftStore)
  const [respStore] = useState(createResponseStore)
  // 떠 있는 '자세히' 창들 (연 버튼으로 포커스 복귀)
  const [windows, setWindows] = useState<readonly DetailWindow[]>([])
  const winSeq = useRef(0)
  const openWindow = (kind: DetailWindow['kind'], opener: HTMLElement, design?: DesignWindowInit, releaseId?: string) => {
    // 듣기 창은 하나만 (오디오 문맥·재생 상태가 창에 있음), 출시·회사 창도 하나만 → 이미 있으면 앞으로
    const open = SINGLE_WINDOWS.includes(kind) ? windows.find((w) => w.kind === kind) : releaseId ? windows.find((w) => w.releaseId === releaseId) : undefined
    if (open) return raiseWindow(open.id)
    const id = ++winSeq.current
    const { vw, vh } = { vw: window.innerWidth, vh: window.innerHeight }
    const big = kind === 'design' || kind === 'release'
    const base = presetRect(big ? 'max' : kind === 'response' || kind === 'room' || kind === 'listen' || kind === 'review' ? 'right' : 'center', vw, vh)
    const off = (windows.length % 4) * 28
    const next: DetailWindow = {
      id,
      kind,
      opener,
      z: id,
      rect: big ? { x: base.x + off, y: base.y + off, w: base.w - off, h: base.h - off } : { ...base, x: base.x - off, y: base.y + off },
      design,
      releaseId,
    }
    // 창은 최대 4개: 오래된 것부터 닫되 듣기 창 (재생)·출시 창 (편집 중 스펙표) 은 남긴다
    setWindows((ws) => {
      const all = [...ws, next]
      while (all.length > 4) all.splice(all.findIndex((w) => w.kind !== 'listen' && w.kind !== 'release'), 1)
      return all
    })
  }
  const closeWindow = (id: number) => {
    const w = windows.find((x) => x.id === id)
    setWindows((ws) => ws.filter((x) => x.id !== id))
    if (w?.opener?.isConnected) w.opener.focus()
  }
  const raiseWindow = (id: number) =>
    setWindows((ws) => {
      const top = Math.max(0, ...ws.map((x) => x.z))
      return ws.map((x) => (x.id === id && x.z !== top ? { ...x, z: top + 1 } : x))
    })
  const [space, setSpaceState] = useState<SpaceMode>(initialSpace)
  const [band, setBandState] = useState<FreqBand>(initialBand)
  const setBand = (v: FreqBand) => {
    setBandState(v)
    try {
      window.localStorage.setItem(BAND_KEY, v)
    } catch {
      // 저장소 없음
    }
  }
  const [tab, setTab] = useState<Tab>('selection')
  // 3D 방 보기 (보기 설정, 장면 데이터 아님)
  const [showRoom, setShowRoom] = useState(true)
  // 청취점 맞춤 기준·따라가기 (장면 데이터가 아닌 편집 설정)
  const [listenTarget, setListenTarget] = useState<ListenTarget>({ kind: 'auto' })
  const [follow, setFollow] = useState(false)
  /** 따라가기가 켜져 있으면 편집 결과에 청취점 맞춤을 묶는다 (히스토리 1건) */
  const withFollow = useCallback(
    (before: SpeakerScene, after: SpeakerScene) => (follow && after !== before ? followListener(before, after, listenTarget) : after),
    [follow, listenTarget],
  )
  const [cameraView, setCameraView] = useState<{ name: CameraViewName; token: number }>({ name: 'iso', token: 0 })
  const setSpace = (v: SpaceMode) => {
    setSpaceState(v)
    try {
      window.localStorage.setItem(SPACE_KEY, v)
    } catch {
      // 저장소 없음
    }
  }

  /** 연산 적용 → 히스토리 1건. 실패하면 상태 줄에 알리고 다시 던짐 */
  const apply = useCallback(
    (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => {
      let next: SpeakerScene
      try {
        next = withFollow(hist.present, fn(hist.present))
      } catch (e) {
        setStatus({ text: (e as Error).message, error: true })
        throw e
      }
      if (next === hist.present) return
      setHist((h) => commit(h, next, mergeKey ?? null))
      setStatus({ text: label, error: false })
    },
    [hist.present, withFollow],
  )

  const followRef = useLatest(withFollow)
  const commitScene = useCallback(
    (next: SpeakerScene, label: string) => {
      setHist((h) => commit(h, followRef.current(h.present, next)))
      setStatus({ text: label, error: false })
    },
    [followRef],
  )

  // 무언가를 고르면 선택 탭으로 (인스펙터가 보이게)
  const select = useCallback((sel: Selection) => {
    setSelection(sel)
    if (sel) setTab('selection')
  }, [])

  // 자동 저장 (0.4 s 디바운스)
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        saveAutosave(window.localStorage, scene)
      } catch {
        // 저장소 없음
      }
    }, 400)
    return () => window.clearTimeout(t)
  }, [scene])

  const loadScene = (s: SpeakerScene, label: string) => {
    setHist((h) => commit(h, s))
    setSelection(null)
    setStatus({ text: label, error: false })
    setFitAllToken((k) => k + 1)
  }

  const doUndo = () => {
    if (hist.past.length === 0) return setStatus({ text: '되돌릴 것이 없습니다', error: false })
    setHist(undo)
    setStatus({ text: '되돌렸습니다', error: false })
  }
  const doRedo = () => {
    if (hist.future.length === 0) return setStatus({ text: '다시 할 것이 없습니다', error: false })
    setHist(redo)
    setStatus({ text: '다시 했습니다', error: false })
  }

  const runAdd = (f: () => AddResult) => {
    try {
      const r = f()
      setHist((h) => commit(h, r.scene))
      setSelection(r.selection)
      setStatus({ text: r.message, error: false })
    } catch (e) {
      setStatus({ text: (e as Error).message, error: true })
    }
  }
  const onAdd = (item: LibraryItem) => runAdd(() => addFromLibrary(scene, item, selection))
  const onDropItem = (itemId: string, hit: PickHit | null, floor: Vec3 | null) => {
    if (itemId.startsWith(USER_UNIT_DRAG_PREFIX)) {
      const u = userUnits.find((x) => x.id === itemId.slice(USER_UNIT_DRAG_PREFIX.length))
      if (u)
        runAdd(() => {
          if (!hit) throw new Error('상자 면 위에 놓아 주세요')
          return addDesignedDriver(scene, userUnitModel(u), hit.target, hit.uv)
        })
      return
    }
    const item = LIBRARY.find((i) => i.id === itemId)
    if (item) runAdd(() => dropFromLibrary(scene, item, hit, floor))
  }

  // ---- 유닛 설계 · 내 유닛 ----
  const [userUnits, setUserUnitsState] = useState<readonly UserUnit[]>(unitsLoad.units)
  const setUserUnits = (next: readonly UserUnit[]) => {
    setUserUnitsState(next)
    let ok = false
    try {
      ok = saveUserUnits(window.localStorage, next)
    } catch {
      ok = false
    }
    if (!ok) setStatus({ text: '브라우저 저장소에 내 유닛을 저장하지 못했습니다', error: true })
  }
  const openDesign = (init: DesignWindowInit, opener: HTMLElement) => openWindow('design', opener, init)
  const newDesign = (preset: DesignPresetId, opener: HTMLElement) => {
    const taken = [...userUnits.map((u) => u.id), ...windows.flatMap((w) => (w.design ? [w.design.modelId] : []))]
    const modelId = freshModelId(scene, `my-${preset}`, taken)
    const n = /-(\d+)$/.exec(modelId)?.[1]
    openDesign({ design: DESIGN_PRESETS[preset], name: `내 ${ROLE_LABEL[preset]}${n ? ` ${n}` : ''}`, modelId }, opener)
  }
  const openModelDesign = (modelId: string, opener: HTMLElement) => {
    const m = scene.driverModels.find((x) => x.id === modelId)
    if (m?.design) openDesign({ design: m.design, name: m.name, modelId }, opener)
  }
  /** 설계 창 → 장면에 추가 (실패하면 Error 를 창이 보여 줌). 실제로 쓴 모델 id 를 돌려줌 */
  const addDesigned = (model: DriverModel): string => {
    const target = addTargetFor(scene, selection)
    if (!target) throw new Error('부품을 붙일 상자가 없습니다. 먼저 상자를 추가하세요')
    const r = addDesignedDriver(scene, model, target)
    setHist((h) => commit(h, r.scene))
    setSelection(r.selection)
    setStatus({ text: r.message, error: false })
    return r.modelId
  }
  const replaceDesigned = (model: DriverModel) => apply((s) => replaceDriverModel(s, model), `${model.name}: 장면의 같은 유닛을 모두 바꿨습니다`)
  const saveUnit = (u: { readonly id: string; readonly name: string; readonly design: UserUnit['design'] }) =>
    setUserUnits(upsertUserUnit(userUnits, { ...u, savedAt: Date.now() }))
  const addUnit = (u: UserUnit) =>
    runAdd(() => {
      const target = addTargetFor(scene, selection)
      if (!target) throw new Error('부품을 붙일 상자가 없습니다. 먼저 상자를 추가하세요')
      return addDesignedDriver(scene, userUnitModel(u), target)
    })

  // ---- 게임: 회사 · 출시 ----
  const [companyStore] = useState(browserStore)
  const [company, setCompanyState] = useState<CompanyState | null>(() => readCompany(companyStore))
  const setCompany = (next: CompanyState) => {
    setCompanyState(next)
    if (!writeCompany(companyStore, next)) setStatus({ text: '브라우저 저장소에 회사 기록을 저장하지 못했습니다', error: true })
  }
  const onFoundCompany = (name: string) => {
    const c = foundCompany(name)
    setCompany(c)
    setStatus({ text: `회사 "${c.name}" 을(를) 세웠습니다`, error: false })
  }
  const onReleased = (x: Omit<Parameters<typeof recordRelease>[1], 'now'>): ProductRelease => {
    if (!company) throw new Error('먼저 회사를 세우세요')
    const r = recordRelease(company, { ...x, now: new Date() })
    setCompany(r.company)
    setStatus({ text: `"${x.draft.name}" 을(를) 출시했습니다 — 별 ${r.release.report.review.stars}개`, error: false })
    return r.release
  }
  const loadReleaseScene = (r: ProductRelease) => {
    // 저장소에서 온 스냅숏이라 구조를 다시 검사 (형상 문제는 허용 — 그때 설계 그대로)
    const p = importSceneJson(exportScene(r.scene), false)
    if (!p.ok) return setStatus({ text: `설계를 불러오지 못했습니다: ${p.errors[0]}`, error: true })
    loadScene(p.scene, `"${r.draft.name}" 출시 당시 설계를 불러왔습니다. 되돌리기로 이전 장면을 찾을 수 있습니다`)
  }

  const safely = (f: () => void) => {
    try {
      f()
    } catch {
      // apply 가 상태 줄에 알림
    }
  }

  // 드라이버 삭제 확인 (전용 크로스오버 소자·채널이 있을 때만)
  const [pendingDelete, setPendingDelete] = useState<DeletePlan | null>(null)
  /** 연결체 삭제 요청: 정리할 소자가 있으면 확인창, 없으면 바로 */
  const requestDeleteConnector = (id: string) => {
    const c = scene.connectors.find((x) => x.id === id)
    const plan = deletePlan(scene, id)
    if (plan) return setPendingDelete(plan)
    safely(() => {
      apply((s) => deleteConnector(s, id), '부품을 지웠습니다')
      setSelection(c ? { kind: 'enclosure', id: c.mount.enclosureId } : null)
    })
  }
  const confirmDelete = (plan: DeletePlan, cleanup: Parameters<typeof deleteConnectorWithCleanup>[2]) => {
    const c = scene.connectors.find((x) => x.id === plan.connectorId)
    setPendingDelete(null)
    const n = (cleanup?.partIds?.length ?? 0) + (cleanup?.channelIds?.length ?? 0)
    safely(() => {
      apply(
        (s) => deleteConnectorWithCleanup(s, plan.connectorId, cleanup),
        n > 0 ? `${plan.name} 와(과) 전용 크로스오버 ${n}개를 지웠습니다` : `${plan.name} 을(를) 지웠습니다. 남은 소자는 문제 목록에서 확인하세요`,
      )
      setSelection(c ? { kind: 'enclosure', id: c.mount.enclosureId } : null)
    })
  }

  const deleteSelected = () => {
    const sel = selection
    if (!sel) return
    safely(() => {
      if (sel.kind === 'connector') {
        requestDeleteConnector(sel.id)
      } else if (sel.kind === 'enclosure') {
        apply((s) => deleteEnclosure(s, sel.id), '상자를 지웠습니다')
        setSelection(null)
      } else if (sel.kind === 'divider') {
        apply((s) => deleteDivider(s, sel.enclosureId, sel.id), '칸막이를 지웠습니다. 두 공기 방이 합쳐졌습니다')
        setSelection({ kind: 'enclosure', id: sel.enclosureId })
      } else if (sel.kind === 'grille') {
        const g = scene.grilles?.find((x) => x.id === sel.id)
        apply((s) => deleteGrille(s, sel.id), '그릴을 지웠습니다')
        setSelection(g ? { kind: 'enclosure', id: g.enclosureId, face: g.face } : null)
      } else setStatus({ text: '공기 방은 직접 지울 수 없습니다. 칸막이를 지우면 합쳐집니다', error: true })
    })
  }

  const duplicateSelected = () => {
    const sel = selection
    if (!sel) return
    safely(() => {
      if (sel.kind === 'connector') {
        const nid = uniqueId(scene, sel.id)
        apply((s) => duplicateConnector(s, sel.id, nid), '부품을 복제했습니다')
        setSelection({ kind: 'connector', id: nid })
      } else if (sel.kind === 'enclosure') {
        const nid = uniqueId(scene, sel.id)
        apply((s) => duplicateEnclosure(s, sel.id, nid), '상자를 복제했습니다')
        setSelection({ kind: 'enclosure', id: nid })
      } else setStatus({ text: '상자나 부품만 복제할 수 있습니다', error: true })
    })
  }

  /** 방향키 이동 (격자 SNAP, Shift ×10) */
  const nudge = (dx: number, dy: number, dz: number, big: boolean) => {
    const sel = selection
    if (!sel) return
    const k = (big ? 10 : 1) * SNAP
    safely(() => {
      if (sel.kind === 'connector') {
        const c = scene.connectors.find((x) => x.id === sel.id)
        if (!c) return
        apply(
          (s) => moveConnector(s, c.id, [c.mount.uv[0] + dx * k, c.mount.uv[1] + dy * k], SNAP),
          `${c.name}: u ${Math.round((c.mount.uv[0] + dx * k) * 1000)} mm, v ${Math.round((c.mount.uv[1] + dy * k) * 1000)} mm`,
          `nudge:${c.id}`,
        )
      } else if (sel.kind === 'enclosure') {
        const e = scene.enclosures.find((x) => x.id === sel.id)
        if (!e) return
        // ↑ = 화면 안쪽(−z), PageUp = 위(+y)
        const p: Vec3 = [e.position[0] + dx * k, e.position[1] + dz * k, e.position[2] - dy * k]
        apply(
          (s) => moveEnclosure(s, e.id, p, SNAP),
          `${e.name}: x ${Math.round(p[0] * 1000)}, y ${Math.round(p[1] * 1000)}, z ${Math.round(p[2] * 1000)} mm`,
          `nudge:${e.id}`,
        )
      } else if (sel.kind === 'divider') {
        const e = scene.enclosures.find((x) => x.id === sel.enclosureId)
        const d = e?.dividers.find((x) => x.id === sel.id)
        if (!e || !d) return
        const L = innerSize(e)[d.axis === 'x' ? 0 : d.axis === 'y' ? 1 : 2]
        const delta = (dx + dy + dz) * k
        apply(
          (s) => updateDivider(s, e.id, d.id, { at: (d.at * L + delta) / L }),
          `칸막이 위치 ${Math.round((d.at * L + delta) * 1000)} mm`,
          `nudge:${d.id}`,
        )
      } else if (sel.kind === 'grille') {
        const g = scene.grilles?.find((x) => x.id === sel.id)
        if (!g) return
        const c: [number, number] = [g.center[0] + dx * k, g.center[1] + dy * k]
        apply((s) => moveGrille(s, g.id, c, SNAP), `${g.name}: u ${Math.round(c[0] * 1000)} mm, v ${Math.round(c[1] * 1000)} mm`, `nudge:${g.id}`)
      }
    })
  }

  // ---- 키보드 단축키 ----
  const onKey = (e: KeyboardEvent) => {
    // 확인창이 떠 있으면 에디터 단축키 끔 (창 안 Delete·Esc 가 장면에 닿지 않게)
    if (e.defaultPrevented || isTyping(e.target) || pendingDelete) return
    const mod = e.ctrlKey || e.metaKey
    const key = e.key
    if (mod && (key === 'z' || key === 'Z')) {
      e.preventDefault()
      if (e.shiftKey) doRedo()
      else doUndo()
    } else if (mod && (key === 'y' || key === 'Y')) {
      e.preventDefault()
      doRedo()
    } else if (mod && (key === 'd' || key === 'D')) {
      e.preventDefault()
      duplicateSelected()
    } else if (mod) {
      return
    } else if (key === 'Delete' || key === 'Backspace') {
      if (!selection) return
      e.preventDefault()
      deleteSelected()
    } else if (key === 'Escape') {
      if (selection) setSelection(null)
    } else if (key === 'f' || key === 'F') {
      if (selection) setFitToken((t) => t + 1)
      else setFitAllToken((t) => t + 1)
    } else if (key.startsWith('Arrow') || key === 'PageUp' || key === 'PageDown') {
      if (!selection || (e.target instanceof HTMLElement && e.target.closest('[role="listbox"],[role="radiogroup"]'))) return
      e.preventDefault()
      const dir = {
        ArrowLeft: [-1, 0, 0],
        ArrowRight: [1, 0, 0],
        ArrowUp: [0, 1, 0],
        ArrowDown: [0, -1, 0],
        PageUp: [0, 0, 1],
        PageDown: [0, 0, -1],
      }[key]
      if (dir) nudge(dir[0], dir[1], dir[2], e.shiftKey)
    }
  }
  const keyRef = useLatest(onKey)
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [keyRef])

  // ---- 내보내기/가져오기 ----
  const doExport = () => {
    const blob = new Blob([exportScene(scene)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${scene.name.replace(/[\\/:*?"<>|]+/g, '_') || 'speaker'}.json`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setStatus({ text: 'JSON 파일로 내보냈습니다', error: false })
  }
  const [importErrors, setImportErrors] = useState<string[] | null>(null)
  const doImport = async (file: File) => {
    const text = await file.text()
    const r = importSceneJson(text)
    if (!r.ok) {
      setImportErrors(r.errors)
      setStatus({ text: `가져오지 못했습니다: ${r.errors[0]}${r.errors.length > 1 ? ` 외 ${r.errors.length - 1}건` : ''}`, error: true })
      return
    }
    setImportErrors(null)
    loadScene(r.scene, `"${r.scene.name}" 을(를) 가져왔습니다${r.warnings?.length ? ` (경고 ${r.warnings.length}건: ${r.warnings[0]})` : ''}`)
  }

  const target = addTargetFor(scene, selection)
  const targetText = useMemo(() => {
    if (!target) return '상자 없음'
    const e = scene.enclosures.find((x) => x.id === target.enclosureId)
    return `${e?.name ?? target.enclosureId} · ${target.kind === 'face' ? FACE_LABEL[target.face] : `칸막이 ${target.dividerId}`}`
  }, [scene, target])

  return (
    <div className="editor">
      <header className="ed-toolbar">
        <h1>Speaker Sim 에디터</h1>
        <a className="ed-link" href="./">
          계산기로
        </a>
        <EditorHelpTip topic="examples">
          {(h) => (
            <span className="ed-tool">
              <label htmlFor="ed-example">예제</label>
              <select
                id="ed-example"
                value=""
                onChange={(e) => {
                  const s = EXAMPLE_SCENES[Number(e.target.value)]
                  if (s) loadScene(s, `예제 "${s.name}" 을(를) 불러왔습니다`)
                }}
              >
                <option value="">불러오기…</option>
                {[
                  { label: '기본 예제', template: false },
                  { label: '직접 튜닝한 작품', template: true },
                ].map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {EXAMPLE_SCENES.map((s, i) =>
                      TEMPLATE_SCENES.includes(s) === g.template ? (
                        <option key={s.name} value={i}>
                          {s.name}
                        </option>
                      ) : null,
                    )}
                  </optgroup>
                ))}
              </select>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="history">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={doUndo} disabled={hist.past.length === 0} aria-keyshortcuts="Control+Z">
                되돌리기
              </button>
              <button type="button" onClick={doRedo} disabled={hist.future.length === 0} aria-keyshortcuts="Control+Shift+Z Control+Y">
                다시하기
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="sectionView">
          {(h) => (
            <span className="ed-tool">
              <button type="button" aria-pressed={section} onClick={() => setSection((v) => !v)}>
                단면 보기
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="gizmoMode">
          {(h) => (
            <span className="ed-tool" role="group" aria-label="끌기 도구">
              <button type="button" aria-pressed={mode === 'translate'} onClick={() => setMode('translate')}>
                이동
              </button>
              <button type="button" aria-pressed={mode === 'rotate'} onClick={() => setMode('rotate')}>
                회전
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="fileExport">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={doExport}>
                내보내기
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="fileImport">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={() => fileRef.current?.click()}>
                가져오기
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void doImport(f)
                }}
              />
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="designOpen">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={(e) => newDesign('woofer', e.currentTarget)}>
                유닛 설계
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="releaseOpen">
          {(h) => (
            <span className="ed-tool">
              <button type="button" className="gm-toolbar-release" onClick={(e) => openWindow('release', e.currentTarget)}>
                출시
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="companyOpen">
          {(h) => (
            <span className="ed-tool">
              <button type="button" onClick={(e) => openWindow('company', e.currentTarget)}>
                회사
              </button>
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <EditorHelpTip topic="cameraView">
          {(h) => (
            <span className="ed-tool" role="group" aria-label="카메라">
              {CAMERA_VIEWS.map((v) => (
                <button
                  key={v.name}
                  type="button"
                  onClick={() => setCameraView((c) => ({ name: v.name, token: c.token + 1 }))}
                >
                  {v.label}
                </button>
              ))}
              {h.button}
              {h.panel}
            </span>
          )}
        </EditorHelpTip>
        <p className={status?.error ? 'ed-status ed-status-error' : 'ed-status'} role="status" aria-live="polite">
          {status?.text ?? ''}
        </p>
      </header>

      <aside className="ed-left">
        <LibraryPanel
          targetText={targetText}
          onAdd={onAdd}
          userUnits={userUnits}
          onNewDesign={newDesign}
          onOpenUnit={(u, el) => openDesign({ design: u.design, name: u.name, modelId: u.id }, el)}
          onAddUnit={addUnit}
          onRenameUnit={(id, name) => {
            setUserUnits(renameUserUnit(userUnits, id, name))
            setStatus({ text: '내 유닛 이름을 바꿨습니다', error: false })
          }}
          onDeleteUnit={(id) => {
            setUserUnits(deleteUserUnit(userUnits, id))
            setStatus({ text: '내 유닛에서 지웠습니다. 장면에 넣은 드라이버는 그대로입니다', error: false })
          }}
        />
        <ObjectList scene={scene} selection={selection} onSelect={select} />
      </aside>

      <main className="ed-main">
        <EditorViewport
          scene={scene}
          selection={selection}
          section={section}
          mode={mode}
          fitToken={fitToken}
          fitAllToken={fitAllToken}
          onSelect={select}
          onCommit={commitScene}
          onDropItem={onDropItem}
          dragMime={DRAG_MIME}
          onDraft={(s) => draftStore.set(s ? withFollow(scene, s) : s)}
          cameraView={cameraView}
          showRoom={showRoom}
        />
        <p className="ed-keys" id="ed-keys">
          <kbd>←→↑↓</kbd> 선택 이동 (5 mm, <kbd>Shift</kbd> 50 mm) · <kbd>PageUp/Down</kbd> 상자 높이 · <kbd>F</kbd> 맞춤 ·{' '}
          <kbd>Delete</kbd> 삭제 · <kbd>Ctrl+D</kbd> 복제 · <kbd>Ctrl+Z</kbd> 되돌리기 · <kbd>Esc</kbd> 선택 해제
        </p>
      </main>

      <aside className="ed-right">
        <div className="ed-tabs" role="tablist" aria-label="오른쪽 패널">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              id={`ed-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="ed-tabpanel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => {
                const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
                if (!k) return
                e.preventDefault()
                const next = TABS[(i + k + TABS.length) % TABS.length]
                setTab(next.id)
                document.getElementById(`ed-tab-${next.id}`)?.focus()
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id="ed-tabpanel" role="tabpanel" aria-labelledby={`ed-tab-${tab}`}>
          {tab === 'selection' && (
            <Inspector
              scene={scene}
              selection={selection}
              apply={apply}
              onSelect={select}
              onDeleteConnector={requestDeleteConnector}
              onOpenDesign={openModelDesign}
            />
          )}
          {tab === 'listening' && (
            <section className="ed-panel">
              <h2>청취 · 공간</h2>
              <ListeningPanel
                scene={scene}
                apply={apply}
                space={space}
                onSpace={setSpace}
                target={listenTarget}
                onTarget={setListenTarget}
                follow={follow}
                onFollow={setFollow}
              />
            </section>
          )}
          {tab === 'drive' && (
            <section className="ed-panel">
              <h2>앰프 · 케이블</h2>
              <DrivePanel scene={scene} apply={apply} />
            </section>
          )}
          {tab === 'crossover' && (
            <section className="ed-panel">
              <h2>크로스오버</h2>
              <CrossoverPanel scene={scene} apply={apply} store={respStore} onOpenDetail={(el) => openWindow('crossover', el)} />
            </section>
          )}
          {tab === 'room' && (
            <section className="ed-panel">
              <h2>방</h2>
              <RoomPanel
                scene={scene}
                apply={apply}
                space={space}
                onSpace={setSpace}
                showRoom={showRoom}
                onShowRoom={setShowRoom}
                onOpenDetail={(el) => openWindow('room', el)}
                onViewRoom={() => setCameraView((c) => ({ name: 'room', token: c.token + 1 }))}
              />
            </section>
          )}
        </div>
        {importErrors && (
          <section className="ed-panel ed-import-errors" aria-labelledby="ed-import-title">
            <h2 id="ed-import-title">가져오기 실패 이유</h2>
            <ul>
              {importErrors.slice(0, 20).map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
            <button type="button" onClick={() => setImportErrors(null)}>
              닫기
            </button>
          </section>
        )}
      </aside>

      <aside className="ed-resp">
        <ResponsePanel
          scene={scene}
          draft={draftStore}
          space={space}
          band={band}
          onBand={setBand}
          store={respStore}
          onOpenDetail={(el) => openWindow('response', el)}
          onOpenDirectivity={(el) => openWindow('directivity', el)}
          onOpenDistortion={(el) => openWindow('distortion', el)}
          onOpenListen={(el) => openWindow('listen', el)}
        />
      </aside>

      <footer className="ed-bottom">
        <InfoBar scene={scene} onSelect={select} store={respStore} apply={apply} />
      </footer>

      {pendingDelete && (
        <DeleteDriverDialog
          plan={pendingDelete}
          onConfirm={(cleanup) => confirmDelete(pendingDelete, cleanup)}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {windows.map((w) => {
        const rel = w.releaseId ? findRelease(company, w.releaseId) : undefined
        const sub = w.design?.name ?? rel?.draft.name
        return (
        <FloatingWindow
          key={w.id}
          title={sub ? `${WINDOW_TITLE[w.kind]} · ${sub}` : WINDOW_TITLE[w.kind]}
          initial={w.rect}
          z={100 + w.z}
          onClose={() => closeWindow(w.id)}
          onRaise={() => raiseWindow(w.id)}
        >
          {w.kind === 'release' ? (
            <ReleaseWindow scene={scene} company={company} onFound={onFoundCompany} onReleased={onReleased} />
          ) : w.kind === 'company' ? (
            <CompanyWindow
              company={company}
              onFound={onFoundCompany}
              onOpenReview={(id, el) => openWindow('review', el, undefined, id)}
              onLoadScene={loadReleaseScene}
            />
          ) : w.kind === 'review' ? (
            rel ? <ReviewView release={rel} companyName={company?.name} /> : <p className="ed-hint">이 출시 기록을 찾을 수 없습니다.</p>
          ) : w.kind === 'design' && w.design ? (
            <DesignWindow
              init={w.design}
              scene={scene}
              targetText={targetText}
              onAdd={addDesigned}
              onReplace={replaceDesigned}
              onSave={saveUnit}
            />
          ) : w.kind === 'response' ? (
            <ResponseDetail store={respStore} band={band} onBand={setBand} />
          ) : w.kind === 'room' ? (
            <RoomDetail store={respStore} hasRoom={scene.room !== undefined} space={space} onSpace={setSpace} />
          ) : w.kind === 'directivity' ? (
            <DirectivityWindow scene={scene} draft={draftStore} />
          ) : w.kind === 'distortion' ? (
            <DistortionWindow scene={scene} space={space} />
          ) : w.kind === 'listen' ? (
            <ListenWindow scene={scene} space={space} />
          ) : (
            <CrossoverCharts store={respStore} size="large" />
          )}
        </FloatingWindow>
        )
      })}
    </div>
  )
}
