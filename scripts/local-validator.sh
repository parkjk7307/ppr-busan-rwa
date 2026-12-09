#!/usr/bin/env bash
# 시험용 체인(surfpool): 개발망에 닿지 않는 --offline으로 띄우고, 증명 규격(SAS) 프로그램만 chain/sas-snapshot.json으로 미리 올림(pnpm snapshot:sas로 만듦).
# 개발망에 배포한 우리 계정(config 등)이 섞이지 않게 하기 위함(DECISIONS.md D-26). 등록부 프로그램은 체인이 뜬 뒤 target/deploy의 것을
# `solana program deploy`로 올림(offline에서는 runbook 배포가 실패해 --no-deploy로 띄움. 먼저 pnpm build:program).
# 띄운 surfpool의 PID는 PPR_SURFPOOL_PIDFILE(기본 .surfpool/surfpool.pid)에 적음: test-chain.sh가 자기가 띄운 것만 끄는 데 씀.
# HEALTH_WAIT_SEC(기본 60, PPR_SURFPOOL_HEALTH_SEC)초 안에 getHealth가 ok가 아니면(또는 surfpool이 먼저 끝나면) 체인을 끄고 0이 아닌 값으로 끝냄.
# 옛 방식(solana-test-validator)은 scripts/local-validator-legacy.sh(pnpm chain:local:legacy).
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
cd "$(dirname "$0")/.."
ADMIN=$(solana address -k keys/admin.json)
PAYER=$(solana address -k keys/fee-payer.json)
PIDFILE="${PPR_SURFPOOL_PIDFILE:-.surfpool/surfpool.pid}"
HEALTH_WAIT_SEC="${PPR_SURFPOOL_HEALTH_SEC:-60}"
mkdir -p "$(dirname "$PIDFILE")"
surfpool start --offline --snapshot chain/sas-snapshot.json --strict-snapshot --ci --no-studio --no-deploy \
  --airdrop "$ADMIN" --airdrop "$PAYER" &
PID=$!
echo "$PID" > "$PIDFILE"
cleanup() {
  kill "$PID" 2>/dev/null || true
  # 이 스크립트가 적은 PID일 때만 지움(다른 실행의 PID 파일은 건드리지 않음)
  if [ "$(cat "$PIDFILE" 2>/dev/null)" = "$PID" ]; then rm -f "$PIDFILE"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
READY=0
for _ in $(seq 1 "$HEALTH_WAIT_SEC"); do
  if ! kill -0 "$PID" 2>/dev/null; then echo "surfpool이 준비되기 전에 끝남(위 로그를 볼 것)" >&2; exit 1; fi
  if curl -s -m 2 localhost:8899 -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | grep -q ok; then READY=1; break; fi
  sleep 1
done
if [ "$READY" != 1 ]; then echo "surfpool이 ${HEALTH_WAIT_SEC}초 안에 준비되지 않음(getHealth가 ok가 아님). 체인을 끄고 멈춤" >&2; exit 1; fi
solana program deploy target/deploy/registry.so --program-id keys/registry-program.json -u localhost -k keys/admin.json
echo "등록부 프로그램을 올림. 체인 실행 중"
wait "$PID"
