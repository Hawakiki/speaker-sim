import { createContext, useContext } from 'react'
import type { Finding, Grade, RealismInput, RealismTarget, RuleKind, Severity } from '../realism/types'
import { boxFill, cableSpec, portGeometry, prParams, type DesignParams, type Evaluation } from './design'
import type { HelpKey } from './help/helpText'

/*
 * 폼 화면 ↔ 현실성 모듈 연결: DesignParams(사람 단위) → RealismInput(SI), 결과 → 입력칸(topic).
 * 폼은 장착 방향·박스 치수를 모르므로 넘기지 않는다 (처짐은 info, 포트 맞춤은 추정 치수).
 */

/** 폼 값 + 계산 결과 → 현실성 입력. evaluation 이 없으면 (입력 오류) 응답 판정만 빠진다 */
export function realismInputFromDesign(p: DesignParams, evaluation: Evaluation | null): RealismInput {
  const enclosed = p.box !== 'ib'
  const pr = p.box === 'pr' ? prParams(p) : null
  const response = evaluation
    ? {
        freqs: evaluation.response.freqs,
        excursionPeak: evaluation.response.excursionPeak,
        prExcursionPeak: evaluation.prExcursionPeak ?? undefined,
        portVelocityPeak: evaluation.portVelocityPeak ?? undefined,
      }
    : undefined
  return {
    driver: {
      Re: p.Re,
      Le: p.LeMH * 1e-3,
      Fs: p.Fs,
      Qms: p.Qms,
      Qes: p.Qes,
      Vas: p.VasL * 1e-3,
      Sd: p.SdCm2 * 1e-4,
      Xmax: p.XmaxMm * 1e-3,
    },
    box: enclosed ? { Vb: p.VbL * 1e-3 } : undefined,
    port: p.box === 'vented' ? portGeometry(p) : undefined,
    pr: pr
      ? {
          Sd: pr.Sd,
          Mmd: pr.Mmd,
          Cms: pr.Cms,
          Qms: p.prQms,
          addedMass: pr.addedMass ?? 0,
          Xmax: p.prXmaxMm * 1e-3,
          count: p.prCount,
        }
      : undefined,
    fill: enclosed ? boxFill(p) : undefined,
    cable: cableSpec(p),
    amp: { dampingFactor: p.dampingFactor },
    Vg: p.Vg,
    response,
  }
}

/** 현실성 입력 필드 → 폼 입력칸 설명 키 (topic). 폼에 없는 필드는 null */
export function targetTopic(t: RealismTarget, p: Pick<DesignParams, 'portShape'>): HelpKey | null {
  switch (t) {
    case 'driver.Re':
      return 'Re'
    case 'driver.Le':
      return 'Le'
    case 'driver.Fs':
      return 'Fs'
    case 'driver.Qms':
      return 'Qms'
    case 'driver.Qes':
      return 'Qes'
    case 'driver.Vas':
      return 'Vas'
    case 'driver.Sd':
      return 'Sd'
    case 'driver.Xmax':
      return 'Xmax'
    case 'box.Vb':
      return 'Vb'
    case 'port.diameter':
      return p.portShape === 'round' ? 'portDiameter' : 'portWidth'
    case 'port.length':
      return 'portLength'
    case 'port.count':
      return 'portCount'
    case 'pr.Sd':
      return 'prSd'
    case 'pr.Mmd':
      return 'prMmd'
    case 'pr.Cms':
      return 'prCms'
    case 'pr.Qms':
      return 'prQms'
    case 'pr.addedMass':
      return 'prAddedMass'
    case 'pr.Xmax':
      return 'prXmax'
    case 'pr.count':
      return 'prCount'
    case 'fill.material':
      return 'fillMaterial'
    case 'fill.density':
      return 'fillDensity'
    case 'fill.fraction':
      return 'fillFraction'
    case 'cable.material':
      return 'cableMaterial'
    case 'cable.purity':
      return 'cablePurity'
    case 'cable.cryo':
      return 'cableCryo'
    case 'cable.area':
      return 'cableArea'
    case 'cable.length':
      return 'cableLength'
    case 'cable.spacing':
      return 'cableSpacing'
    case 'amp.dampingFactor':
      return 'dampingFactor'
    case 'amp.Vg':
      return 'Vg'
    case 'driver.frameDiameter':
    case 'pr.frameDiameter':
      return null
  }
}

/** 규칙 종류 → 설명창 키 */
export const RULE_HELP: Readonly<Record<RuleKind, HelpKey>> = {
  driverMass: 'realismDriverMass',
  driverFs: 'realismDriverFs',
  driverQms: 'realismDriverQms',
  driverQes: 'realismDriverQes',
  driverEfficiency: 'realismDriverEfficiency',
  xmaxRatio: 'realismXmax',
  driverCoil: 'realismDriverCoil',
  frameFit: 'realismFrameFit',
  sag: 'realismSag',
  excursion: 'realismExcursion',
  prCms: 'realismPrCms',
  prQms: 'realismPrQms',
  prMass: 'realismPrMass',
  prVolume: 'realismPrVolume',
  prDisplacement: 'realismPrDisplacement',
  portFit: 'realismPortFit',
  portPipe: 'realismPortPipe',
  portVelocity: 'realismPortVelocity',
  fillDensity: 'realismFillDensity',
  cableSize: 'realismCableSize',
  cableExotic: 'realismCableExotic',
  ampDamping: 'realismAmpDamping',
}

export const SEVERITY_LABEL: Readonly<Record<Severity, string>> = {
  info: '알림',
  minor: '흔치 않음',
  major: '비현실적',
  impossible: '불가능',
}

/** 상태 팔레트 단계 (색은 항상 아이콘·라벨과 함께) */
export type Status = 'neutral' | 'good' | 'warning' | 'serious' | 'critical'

export const SEVERITY_STATUS: Readonly<Record<Severity, Status>> = {
  info: 'neutral',
  minor: 'warning',
  major: 'serious',
  impossible: 'critical',
}

export const GRADE_STATUS: Readonly<Record<Grade, Status>> = {
  현실적: 'good',
  '조금 의심': 'warning',
  비현실적: 'serious',
  불가능: 'critical',
}

/** 입력칸 topic → 그 칸을 대표 입력으로 가진 발견들 */
export const RealismContext = createContext<ReadonlyMap<HelpKey, readonly Finding[]>>(new Map())

export function useRealismFindings(topic: HelpKey): readonly Finding[] {
  return useContext(RealismContext).get(topic) ?? []
}

/** 입력칸으로 이동 (스크롤 + 포커스). 칸이 없으면 false */
export function focusRealismField(topic: HelpKey): boolean {
  const el = document.querySelector<HTMLElement>(`[data-realism-field="${topic}"]`)
  if (!el) return false
  el.scrollIntoView({ block: 'center' })
  el.focus({ preventScroll: true })
  return true
}
