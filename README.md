# speaker-sim

## 개발

```sh
pnpm install
pnpm dev        # 개발 서버
pnpm check      # lint + typecheck + test
pnpm build      # dist/ 정적 빌드
pnpm preview    # 빌드 결과 미리보기

# 설계 JSON 분석 보고서 (옵션은 tools/analyze.run.ts 머리 주석)
ANALYZE_FILE="설계.json" pnpm analyze
```

## 배포

`main` push 시 `.github/workflows/deploy.yml` 이 GitHub Pages 로 배포한다.
저장소 Settings → Pages → Source 를 **GitHub Actions** 로 설정.
