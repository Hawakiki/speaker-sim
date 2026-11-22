import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  // 상대 경로 → GitHub Pages(/<repo>/) 와 로컬 모두에서 동작
  base: './',
  plugins: [react()],
  test: {
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
    // 물리 계산 테스트가 많아 다른 워크트리·워커가 CPU 를 같이 쓰면 기본 5 s 를 넘긴다 (단독 실행은 통과)
    testTimeout: 30_000,
  },
})
