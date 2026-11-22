/**
 * "내 유닛" 저장소 (브라우저 localStorage, 저장소는 주입 — 테스트는 가짜 저장소).
 * 설계 입력만 저장하고 모델 (T/S 등) 은 열 때 designDriver 로 다시 계산한다 → 물리 계산이 좋아지면 저장한 유닛도 따라감.
 * 형식: { version: 1, units: [{ id, name, design, savedAt }] }. 깨진 항목·읽을 수 없는 설계 버전은 건너뛰고 경고.
 */
import { designDriver } from '../../design'
import type { DriverDesign, DriverModel } from '../../scene/types'
import type { KeyValueStore } from '../persist'
import { parseDriverDesign } from './designPersist'

export const USER_UNITS_KEY = 'speaker-sim:editor:user-units:v1'
export const USER_UNITS_VERSION = 1
/** 저장 최대 개수 */
export const MAX_USER_UNITS = 100
/** 이름 최대 길이 */
export const MAX_UNIT_NAME = 80

export interface UserUnit {
  /** 모델 id (장면에 넣을 때 그대로 씀) */
  readonly id: string
  readonly name: string
  readonly design: DriverDesign
  /** 저장 시각 [ms, Date.now] */
  readonly savedAt: number
}

export interface UserUnitsLoad {
  readonly units: readonly UserUnit[]
  /** 건너뛴 항목 이유 (한국어) */
  readonly warnings: readonly string[]
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 이름 정리: 앞뒤 공백 제거, 최대 길이, 비면 null */
export function cleanUnitName(name: string): string | null {
  const t = name.trim().slice(0, MAX_UNIT_NAME)
  return t.length > 0 ? t : null
}

/** 저장 문자열 → 유닛 목록 (순수) */
export function parseUserUnits(text: string | null): UserUnitsLoad {
  if (!text) return { units: [], warnings: [] }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return { units: [], warnings: ['내 유닛 저장 내용이 깨져 읽지 못했습니다'] }
  }
  if (!isObj(v) || !Array.isArray(v.units)) return { units: [], warnings: ['내 유닛 저장 형식이 맞지 않습니다'] }
  if (v.version !== USER_UNITS_VERSION) return { units: [], warnings: [`내 유닛 저장 형식 버전 ${String(v.version)} 은 읽을 수 없습니다`] }
  const units: UserUnit[] = []
  const warnings: string[] = []
  const ids = new Set<string>()
  v.units.slice(0, MAX_USER_UNITS).forEach((u, i) => {
    const where = `내 유닛 ${i + 1}번`
    if (!isObj(u) || typeof u.id !== 'string' || u.id.length === 0 || u.id.length > 200 || typeof u.name !== 'string') {
      warnings.push(`${where}: 모양이 맞지 않아 건너뛰었습니다`)
      return
    }
    if (ids.has(u.id)) {
      warnings.push(`${where}: id ${u.id} 가 겹쳐 건너뛰었습니다`)
      return
    }
    const r = parseDriverDesign(u.design, `${where} 설계`)
    if (!r.ok) {
      warnings.push(`${r.error}. 이 유닛은 건너뛰었습니다`)
      return
    }
    const name = cleanUnitName(u.name) ?? u.id
    const savedAt = typeof u.savedAt === 'number' && Number.isFinite(u.savedAt) ? u.savedAt : 0
    ids.add(u.id)
    units.push({ id: u.id, name, design: r.design, savedAt })
  })
  return { units, warnings }
}

/** 유닛 목록 → 저장 문자열 (순수) */
export function serializeUserUnits(units: readonly UserUnit[]): string {
  return JSON.stringify({ version: USER_UNITS_VERSION, units })
}

export function loadUserUnits(store: KeyValueStore): UserUnitsLoad {
  let text: string | null
  try {
    text = store.getItem(USER_UNITS_KEY)
  } catch {
    return { units: [], warnings: [] }
  }
  return parseUserUnits(text)
}

/** 저장 (용량 초과·사생활 모드면 false) */
export function saveUserUnits(store: KeyValueStore, units: readonly UserUnit[]): boolean {
  try {
    store.setItem(USER_UNITS_KEY, serializeUserUnits(units))
    return true
  } catch {
    return false
  }
}

/** 같은 id 면 덮어쓰고 (자리 유지), 없으면 끝에 더함. 개수 상한을 넘으면 Error */
export function upsertUserUnit(units: readonly UserUnit[], unit: UserUnit): UserUnit[] {
  const name = cleanUnitName(unit.name)
  if (!name) throw new Error('유닛 이름을 적어 주세요')
  const u = { ...unit, name }
  const i = units.findIndex((x) => x.id === u.id)
  if (i >= 0) return units.map((x, k) => (k === i ? u : x))
  if (units.length >= MAX_USER_UNITS) throw new Error(`내 유닛은 ${MAX_USER_UNITS}개까지 저장합니다. 안 쓰는 것을 지워 주세요`)
  return [...units, u]
}

export function renameUserUnit(units: readonly UserUnit[], id: string, name: string): UserUnit[] {
  const n = cleanUnitName(name)
  if (!n) throw new Error('유닛 이름을 적어 주세요')
  if (!units.some((x) => x.id === id)) throw new Error(`내 유닛 ${id} 가 없습니다`)
  return units.map((x) => (x.id === id ? { ...x, name: n } : x))
}

export function deleteUserUnit(units: readonly UserUnit[], id: string): UserUnit[] {
  return units.filter((x) => x.id !== id)
}

/** 유닛 → 장면에 넣을 모델 (지금 물리 계산으로) */
export function userUnitModel(u: UserUnit): DriverModel {
  return designDriver(u.design, { id: u.id, name: u.name }).model
}
