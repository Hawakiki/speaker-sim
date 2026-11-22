/**
 * 유닛 설계 창의 고르기 목록 (열거값 + 화면 이름). persist 검증도 같은 목록을 쓴다.
 * Record<Id, …> 로 적어서 scene/types 에 값이 늘면 타입 검사가 빠진 이름을 알려 준다.
 */
import type {
  CoilFormerId,
  CoilWireId,
  DriverDesign,
  DriverRole,
  MagnetMaterialId,
  SurroundMaterialId,
  SurroundProfileId,
} from '../../scene/types'

export type DesignShape = DriverDesign['diaphragm']['shape']

export const ROLE_LABEL: Readonly<Record<DriverRole, string>> = {
  woofer: '우퍼',
  midrange: '미드레인지',
  tweeter: '트위터',
  fullrange: '풀레인지',
  subwoofer: '서브우퍼',
}

export const SHAPE_LABEL: Readonly<Record<DesignShape, string>> = {
  cone: '콘 (깔때기)',
  dome: '돔 (반구)',
}

export const SURROUND_LABEL: Readonly<Record<SurroundMaterialId, string>> = {
  rubber: '고무',
  foam: '스펀지 (폼)',
  cloth: '천 (함침)',
  integral: '진동판과 한 몸',
}

export const SURROUND_PROFILE_LABEL: Readonly<Record<SurroundProfileId, string>> = {
  halfRoll: '반원 (앞으로 볼록)',
  invertedRoll: '거꾸로 반원 (안으로 오목)',
  multiRoll: '여러 주름',
  flat: '납작한 띠',
}

export const WIRE_LABEL: Readonly<Record<CoilWireId, string>> = {
  copper: '구리',
  ccaw: '구리 입힌 알루미늄 (CCAW)',
  aluminum: '알루미늄',
}

export const FORMER_LABEL: Readonly<Record<CoilFormerId, string>> = {
  paper: '종이',
  kapton: '캡톤 (폴리이미드)',
  glassFiber: '유리섬유',
  aluminum: '알루미늄',
}

export const MAGNET_LABEL: Readonly<Record<MagnetMaterialId, string>> = {
  ferrite: '페라이트',
  neodymium: '네오디뮴',
  alnico: '알니코',
}

const keys = <T extends string>(r: Readonly<Record<T, string>>) => Object.keys(r) as T[]

export const ROLE_IDS = keys(ROLE_LABEL)
export const SHAPE_IDS = keys(SHAPE_LABEL)
export const SURROUND_IDS = keys(SURROUND_LABEL)
export const SURROUND_PROFILE_IDS = keys(SURROUND_PROFILE_LABEL)
export const WIRE_IDS = keys(WIRE_LABEL)
export const FORMER_IDS = keys(FORMER_LABEL)
export const MAGNET_IDS = keys(MAGNET_LABEL)

/** 고르기 칸 options */
export const optionsOf = <T extends string>(r: Readonly<Record<T, string>>) => keys(r).map((value) => ({ value, label: r[value] }))
