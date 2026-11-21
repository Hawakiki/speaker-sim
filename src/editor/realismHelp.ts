import type { DiaphragmRuleKind, GrilleRuleKind, RuleKind } from '../realism/types'
import type { EditorHelpKey } from './help/editorHelpText'

/** 규칙 종류 → 에디터 설명 키 (폼 화면 설명과 같은 글) */
export const EDITOR_RULE_HELP: Readonly<Record<RuleKind | DiaphragmRuleKind | GrilleRuleKind, EditorHelpKey>> = {
  grilleBlocked: 'realismGrilleBlocked',
  grilleNoEffect: 'realismGrilleNoEffect',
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
  diaphragmMass: 'realismDiaphragmMass',
  diaphragmThickness: 'realismDiaphragmThickness',
  breakup: 'realismBreakup',
}
