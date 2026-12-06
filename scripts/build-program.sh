#!/usr/bin/env bash
# 등록부 프로그램 빌드와 클라이언트 만들기(P1 Task 1의 빌드 순서)
# 1) keys:init(없는 열쇠만 만듦) 2) 배포 열쇠를 anchor가 읽는 자리로 복사 3) anchor build 4) Codama로 클라이언트 만들기
# 5) --verifiable이면 solana-verify build(도커 결정적 빌드, sbpf v3)로 .so를 다시 만듦 — 개발망 배포본(DECISIONS D-C4-1). Docker가 켜져 있어야 함
# 6) 검증 빌드 기록: .so의 sha256·실행 파일 해시와 재현 명령을 산출물/검증-빌드.md에 씀(scripts/verify-build.ts)
set -euo pipefail
VERIFIABLE=0
if [ "${1:-}" = "--verifiable" ]; then VERIFIABLE=1; elif [ -n "${1:-}" ]; then echo "모르는 인자: $1 (쓸 수 있는 것: --verifiable)" >&2; exit 2; fi
# 개발망은 sbpf v0 실행 파일을 받지 않음(배포 때 "sbpf_version … not enabled", D-C4-1)
VERIFY_ARCH=v3
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
cd "$(dirname "$0")/.."
pnpm keys:init
mkdir -p target/deploy
install -m 600 keys/registry-program.json target/deploy/registry-keypair.json
anchor build
pnpm gen:client
if [ "$VERIFIABLE" = 1 ]; then
  docker info >/dev/null 2>&1 || { echo "Docker가 꺼져 있음. Docker Desktop을 켠 뒤 다시 할 것" >&2; exit 2; }
  solana-verify build --library-name registry --arch "$VERIFY_ARCH"
  pnpm --filter scripts verify:build --verifiable "$VERIFY_ARCH"
else
  pnpm --filter scripts verify:build
fi
