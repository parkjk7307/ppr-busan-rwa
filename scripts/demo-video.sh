#!/usr/bin/env bash
# pnpm demo:video: 시연 영상 녹화(사용자 결정 2026-12-03, DECISIONS.md D-109, W11 일부).
# 사용: bash scripts/demo-video.sh [출력 폴더]                (녹화 + 정리)
#       bash scripts/demo-video.sh --collect-only <출력 폴더> (이미 찍은 apps/web/test-results로 정리만 다시)
#   녹화: `pnpm e2e`와 같은 방식(scripts/e2e.sh)으로 체인·자료·웹·중계 서버를 띄우고 PPR_E2E_VIDEO=1로 demo.spec.ts만 돌림.
#   정리: scripts/demo-video.ts가 영상을 `<순서>-장면<N>-<장면 이름>[-<창 이름>].webm`으로 옮기고 README.md를 씀.
#         ffmpeg가 있으면 길이·모의 띠 확인, 프레임 PNG, 시연-전체.mp4까지.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
REPORT="$ROOT/apps/web/test-results/demo-video.json"

COLLECT_ONLY=0
if [ "${1:-}" = "--collect-only" ]; then COLLECT_ONLY=1; shift; [ -n "${1:-}" ] || { echo "사용: pnpm demo:video --collect-only <출력 폴더>" >&2; exit 2; }; fi
OUT="${1:-산출물/시연-영상/녹화-$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)}"
case "$OUT" in /*) ;; *) OUT="$ROOT/$OUT" ;; esac

if [ "$COLLECT_ONLY" = 0 ]; then
  rm -f "$REPORT"
  echo "[demo:video] 녹화 모드로 시연 대본 시험을 돌림(PPR_E2E_VIDEO=1)"
  PPR_E2E_VIDEO=1 bash scripts/e2e.sh
fi
echo "[demo:video] 정리: $OUT"
pnpm --filter scripts exec tsx demo-video.ts "$OUT" "$REPORT"
