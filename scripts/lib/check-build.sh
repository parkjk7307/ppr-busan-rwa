#!/usr/bin/env bash
# 빌드 신선도 검사(test-chain.sh에서 옮김, P3 Task 2). test:chain과 e2e가 함께 부른다.
# 프로그램 소스가 빌드 결과(.so)나 IDL보다 새로우면 옛 빌드로 시험하게 되므로 먼저 멈춤(종료 코드 2).
set -euo pipefail
cd "$(dirname "$0")/../.."
for f in target/idl/registry.json target/deploy/registry.so; do
  if [ ! -f "$f" ]; then echo "$f 없음. pnpm build:program을 먼저 돌릴 것" >&2; exit 2; fi
  if [ -n "$(find programs/registry/src -type f -newer "$f" 2>/dev/null | head -1)" ]; then
    echo "$f가 programs/registry/src보다 오래됨(옛 빌드). pnpm build:program을 먼저 돌릴 것" >&2; exit 2
  fi
done
for f in target/idl/registry.json target/deploy/registry.so; do
  if [ "programs/registry/Cargo.toml" -nt "$f" ]; then
    echo "programs/registry/Cargo.toml이 $f보다 새로움(옛 빌드). pnpm build:program을 먼저 돌릴 것" >&2; exit 2
  fi
done
if [ -z "$(find packages/registry-client/src/generated -type f -newer target/idl/registry.json 2>/dev/null | head -1)" ] && [ -n "$(find packages/registry-client/src/generated -type f 2>/dev/null | head -1)" ]; then
  echo "packages/registry-client/src/generated가 target/idl/registry.json보다 오래됨(옛 클라이언트). pnpm build:program을 먼저 돌릴 것" >&2; exit 2
fi
