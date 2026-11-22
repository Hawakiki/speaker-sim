/**
 * 설계 분석 실행기: 장면 JSON 파일을 읽어 src/tools/analyze/report.ts 보고서를 출력한다.
 * 평소 테스트에는 끼지 않는다 (vitest.analyze.config.ts 만 이 파일을 실행).
 *
 *   ANALYZE_FILE="경로.json" pnpm analyze
 *   여러 파일: ANALYZE_FILE="a.json|b.json"
 *   선택 (환경 변수):
 *     ANALYZE_SECTIONS=summary,cards,response,spin,dist,room  (기본 전부)
 *     ANALYZE_SPACE=free|half          (기본 free = 자유 공간 + 회절)
 *     ANALYZE_LISTENER=x,y,z           (청취점 덮어쓰기 [m])
 *     ANALYZE_VOLTAGE=2.83             (response 구동 전압 덮어쓰기 [V])
 *     ANALYZE_LEVELS=1,10,100          (dist 레벨 [W, 8 Ω])
 */
import { readFileSync } from 'node:fs'
import { it } from 'vitest'
import { importSceneJson } from '../src/editor/persist'
import { ALL_SECTIONS, analyzeScene, type ReportOptions, type Section } from '../src/tools/analyze/report'
import type { Vec3 } from '../src/scene/types'

const env = process.env
const nums = (v: string | undefined) => (v ? v.split(',').map((x) => Number(x.trim())) : undefined)

function options(): ReportOptions {
  const sections = env.ANALYZE_SECTIONS?.split(',').map((x) => x.trim()) as Section[] | undefined
  for (const s of sections ?? []) if (!ALL_SECTIONS.includes(s)) throw new Error(`모르는 구역: ${s} (가능: ${ALL_SECTIONS.join(', ')})`)
  const listener = nums(env.ANALYZE_LISTENER)
  if (listener && listener.length !== 3) throw new Error('ANALYZE_LISTENER 는 x,y,z')
  return {
    ...(sections ? { sections } : {}),
    ...(env.ANALYZE_SPACE === 'half' ? { space: 'half' as const } : {}),
    ...(listener ? { listener: listener as unknown as Vec3 } : {}),
    ...(env.ANALYZE_VOLTAGE ? { voltage: Number(env.ANALYZE_VOLTAGE) } : {}),
    ...(nums(env.ANALYZE_LEVELS) ? { levels: nums(env.ANALYZE_LEVELS) } : {}),
  }
}

it('분석', () => {
  const files = (env.ANALYZE_FILE ?? '').split('|').filter((x) => x.trim() !== '')
  if (files.length === 0) throw new Error('ANALYZE_FILE 에 장면 JSON 경로를 주세요')
  const opts = options()
  for (const file of files) {
    // 에디터 가져오기와 같은 검증 (이상한 파일이면 이유를 보여 줌)
    const parsed = importSceneJson(readFileSync(file.trim(), 'utf8'))
    if (!parsed.ok) throw new Error(`${file}: ${parsed.errors.join(' / ')}`)
    console.log(`\n# ${file.trim()}\n${analyzeScene(parsed.scene, opts)}`)
  }
}, 600_000)
