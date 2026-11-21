import type { DesignParams, DriverFields } from './design'

/** 프리셋 값을 직접 고쳤을 때의 드라이버 이름 */
export const CUSTOM_DRIVER = '사용자 드라이버'

/** 가상의 드라이버들 (실존 제품 아님). */
export const DRIVER_PRESETS: readonly DriverFields[] = [
  { driverName: 'PB-165 우퍼 6.5"', Re: 5.6, LeMH: 0.45, Fs: 38, Qms: 3.8, Qes: 0.42, VasL: 22, SdCm2: 132, XmaxMm: 5 },
  { driverName: 'PB-200 우퍼 8"', Re: 5.8, LeMH: 0.8, Fs: 30, Qms: 4.5, Qes: 0.38, VasL: 55, SdCm2: 220, XmaxMm: 7 },
  { driverName: 'SB-1000 서브 10"', Re: 3.4, LeMH: 1.6, Fs: 24, Qms: 5.2, Qes: 0.45, VasL: 60, SdCm2: 330, XmaxMm: 12 },
  { driverName: 'FR-100 풀레인지 4"', Re: 6.4, LeMH: 0.08, Fs: 80, Qms: 2.8, Qes: 0.6, VasL: 3.5, SdCm2: 52, XmaxMm: 2.5 },
]

export const DEFAULT_DESIGN: DesignParams = {
  ...DRIVER_PRESETS[0],
  box: 'sealed',
  VbL: 12,
  Vg: 2.83,
  Rg: 0,
}
