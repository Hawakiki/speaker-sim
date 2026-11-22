import type { DesignParams, DriverFields, PrFields } from './design'

/** 프리셋 값을 직접 고쳤을 때의 드라이버 이름 */
export const CUSTOM_DRIVER = '사용자 드라이버'

/** 가상의 드라이버들 (실존 제품 아님). */
export const DRIVER_PRESETS: readonly DriverFields[] = [
  { driverName: 'PB-165 우퍼 6.5"', Re: 5.6, LeMH: 0.45, Fs: 38, Qms: 3.8, Qes: 0.42, VasL: 22, SdCm2: 132, XmaxMm: 5 },
  { driverName: 'PB-200 우퍼 8"', Re: 5.8, LeMH: 0.8, Fs: 30, Qms: 4.5, Qes: 0.38, VasL: 55, SdCm2: 220, XmaxMm: 7 },
  { driverName: 'SB-1000 서브 10"', Re: 3.4, LeMH: 1.6, Fs: 24, Qms: 5.2, Qes: 0.45, VasL: 60, SdCm2: 330, XmaxMm: 12 },
  { driverName: 'FR-100 풀레인지 4"', Re: 6.4, LeMH: 0.08, Fs: 80, Qms: 2.8, Qes: 0.6, VasL: 3.5, SdCm2: 52, XmaxMm: 2.5 },
]

/** 가상의 패시브 라디에이터들 (실존 제품 아님). 이름은 화면 표시용 */
export const PR_PRESETS: readonly (PrFields & { readonly name: string })[] = [
  { name: 'PR-165 6.5"', prSdCm2: 132, prMmdG: 80, prCmsMmPerN: 0.25, prQms: 5, prAddedMassG: 0, prXmaxMm: 10 },
  { name: 'PR-200 8"', prSdCm2: 220, prMmdG: 120, prCmsMmPerN: 0.3, prQms: 6, prAddedMassG: 0, prXmaxMm: 14 },
  { name: 'PR-250 10"', prSdCm2: 330, prMmdG: 200, prCmsMmPerN: 0.35, prQms: 7, prAddedMassG: 0, prXmaxMm: 18 },
]

const { name: _prName, ...DEFAULT_PR } = PR_PRESETS[1]

export const DEFAULT_DESIGN: DesignParams = {
  ...DRIVER_PRESETS[0],
  box: 'sealed',
  VbL: 12,

  portShape: 'round',
  portDiameterMm: 50,
  portWidthMm: 120,
  portHeightMm: 25,
  portCount: 1,
  portLengthCm: 20,
  portInnerEnd: 'free',
  QL: 7,

  ...DEFAULT_PR,
  prCount: 1,

  fill: 'none',
  fillDensity: 10,
  fillPercent: 50,

  Vg: 2.83,
  dampingFactor: 100,
  cableMaterial: 'copper',
  cablePurity: 'standard',
  cableCryo: false,
  cableAreaMm2: 2.5,
  cableLengthM: 3,
  cableStranding: 'stranded',
  cableStrands: 50,
  cableSpacingMm: 6,
}
