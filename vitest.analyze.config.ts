import { defineConfig } from 'vitest/config'

// 설계 분석 실행기 전용 (pnpm analyze) — 평소 테스트 (vite.config.ts 의 src/**/*.test.ts) 와 분리
export default defineConfig({
  test: {
    include: ['tools/**/*.run.ts'],
    silent: false,
    reporters: ['dot'],
  },
})
