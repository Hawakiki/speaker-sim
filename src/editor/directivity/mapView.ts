/**
 * 지향성 지도 보기 (순수): 색 칸 (3 dB 간격 순차 램프), −6 dB 빔폭 선, 옥타브 빔폭 표.
 * 색 칸 0 = 축상과 같거나 큰 쪽 (−3 dB 이상), 칸 10 = −30 dB 보다 작음. 색은 editor.css --ed-seq-0…10 (한 색상 밝기 순서).
 */
import { MAP_ANGLES } from '../../scene/spinorama'

export const MAP_STEP_DB = 3
export const MAP_BINS = 11
/** 빔폭 기준 [dB] (축상 대비) */
export const BEAM_DB = -6

/** 축상 대비 dB → 색 칸 0…10 (값이 없으면 마지막 칸) */
export function mapBin(db: number): number {
  if (!Number.isFinite(db)) return MAP_BINS - 1
  if (db >= -MAP_STEP_DB) return 0
  return Math.min(MAP_BINS - 1, Math.floor(-db / MAP_STEP_DB))
}

/** 칸 범례 글 ("−3 dB 이상", "−6…−3", …, "−30 미만") */
export function binLabel(i: number): string {
  if (i === 0) return `−${MAP_STEP_DB} 이상`
  if (i === MAP_BINS - 1) return `−${MAP_STEP_DB * (MAP_BINS - 1)} 미만`
  return `−${MAP_STEP_DB * (i + 1)}…−${MAP_STEP_DB * i}`
}

/**
 * −6 dB 빔폭 경계 [°]: 주파수마다 0° 에서 +·− 쪽으로 나가며 처음 BEAM_DB 아래로 내려가는 각 (두 칸 사이 선형 보간).
 * 끝 (±180°) 까지 안 내려가면 null (그 쪽은 −6 dB 안).
 */
export function beamEdges(rows: readonly Float64Array[], angles: readonly number[] = MAP_ANGLES, level = BEAM_DB) {
  const zero = angles.indexOf(0)
  if (zero < 0) throw new Error('0° 줄이 없음')
  const nf = rows[zero].length
  const plus: (number | null)[] = []
  const minus: (number | null)[] = []
  const walk = (i: number, dir: 1 | -1): number | null => {
    for (let j = zero; j + dir >= 0 && j + dir < angles.length; j += dir) {
      const a = rows[j][i]
      const b = rows[j + dir][i]
      if (b < level) {
        const t = a > b ? (a - level) / (a - b) : 0
        return angles[j] + t * (angles[j + dir] - angles[j])
      }
    }
    return null
  }
  for (let i = 0; i < nf; i++) {
    plus.push(walk(i, 1))
    minus.push(walk(i, -1))
  }
  return { plus, minus }
}

/** 전체 빔폭 [°] (두 경계 차, 한쪽이라도 null 이면 null = 360° 넘게 넓음) */
export function beamWidth(plus: number | null, minus: number | null): number | null {
  return plus === null || minus === null ? null : plus - minus
}

/** 옥타브 중심 [Hz] (빔폭 표 줄) */
export const OCTAVES = [125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

/** 가장 가까운 (로그) 주파수 인덱스 */
export function nearestIndex(freqs: Float64Array, f: number): number {
  let best = 0
  for (let i = 1; i < freqs.length; i++) if (Math.abs(Math.log(freqs[i] / f)) < Math.abs(Math.log(freqs[best] / f))) best = i
  return best
}
