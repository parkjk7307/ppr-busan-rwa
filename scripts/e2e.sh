#!/usr/bin/env bash
# pnpm e2e: 화면 시험(7-3번 2절, P3-19). 사용: bash scripts/e2e.sh [--serve] [playwright 인자…]
#   순서: 시험용 체인(local-validator.sh) → 등록부 올라옴 확인 → setup:chain(2판 M1부터 1판 seed는 부르지 않음)
#         → 웹 next build(NEXT_PUBLIC_TEST_WALLET=1) → next start -p 3000 → playwright test
#   중계 서버는 Playwright(global-setup/teardown)가 켜고 끈다(장면 4에서 끄고 다시 켬).
#   --serve(pnpm e2e:serve): 시험은 돌리지 않고 중계 서버까지 띄워 둔 채 Ctrl-C를 기다림(사람 확인용, P3-29).
# 시작 검사: 8899·8787·3000 포트가 비어 있지 않으면 멈춤(종료 코드 2). 빌드 신선도는 scripts/lib/check-build.sh.
# 끝나면 이 스크립트가 띄운 것만 끈다(test-chain.sh와 같은 방식: 우리 local-validator.sh의 자식인 surfpool만).
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
cd "$(dirname "$0")/.."
# 같은 체인을 쓰는 다른 시험과 겹치지 않게 잠금을 얻은 뒤 같은 스크립트를 다시 실행한다(포트 검사보다 앞)
if [ -z "${PPR_CHAIN_LOCKED:-}" ]; then
  source scripts/lib/chain-lock.sh
  SELF="$PWD/scripts/$(basename "$0")"
  PPR_CHAIN_LOCKED=1 with_chain_lock bash "$SELF" "$@"
  exit $?
fi
ROOT="$PWD"

SERVE=0
if [ "${1:-}" = "--serve" ]; then SERVE=1; shift; fi

for port in 8899 8787 3000; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "$port 포트를 이미 누가 쓰고 있음. 끄고 다시 할 것(이 스크립트가 띄운 것만 끄기 위함)" >&2; exit 2
  fi
done
bash scripts/lib/check-build.sh

LOGDIR="${TMPDIR:-/tmp}"
CHAIN_LOG="$LOGDIR/ppr-e2e-chain.log"
WEB_LOG="$LOGDIR/ppr-e2e-web.log"
RELAY_LOG="$LOGDIR/ppr-e2e-relay-serve.log"
PIDFILE=".surfpool/e2e.$$.pid"
mkdir -p .surfpool
rm -f "$PIDFILE"
CHAIN_PID=""
WEB_PID=""
RELAY_PID=""
E2E_RELAY_DB=""
E2E_HANDOFF_DIR=""
# Playwright가 켠 중계 서버의 PID 파일 이름에 쓰는 실행 번호(apps/web/e2e/helpers/stack.ts). 시험이 서버를 남기고 끝나도 여기서 끔
export PPR_E2E_RUN_ID="e2e-$$"
PW_RELAY_PIDFILE="${TMPDIR:-/tmp}"
PW_RELAY_PIDFILE="${PW_RELAY_PIDFILE%/}/ppr-e2e-relay-$PPR_E2E_RUN_ID.pid"

stop_all() {
  local code=$?
  trap - EXIT INT TERM
  if [ -n "$RELAY_PID" ]; then kill -- "-$RELAY_PID" 2>/dev/null || kill "$RELAY_PID" 2>/dev/null || true; fi
  if [ -n "$E2E_RELAY_DB" ]; then rm -f "$E2E_RELAY_DB" "$E2E_RELAY_DB-wal" "$E2E_RELAY_DB-shm"; fi
  if [ -n "$E2E_HANDOFF_DIR" ]; then rm -rf "$E2E_HANDOFF_DIR"; fi
  # Playwright가 켠 중계 서버의 전달함 폴더(apps/web/e2e/helpers/stack.ts relayHandoffDir). 시험이 중간에 멈춰도 지움
  rm -rf "${PW_RELAY_PIDFILE%.pid}-handoffs"
  if [ -f "$PW_RELAY_PIDFILE" ]; then
    local rp
    rp=$(cat "$PW_RELAY_PIDFILE" 2>/dev/null || true)
    if [ -n "$rp" ]; then echo "[e2e] 시험이 남긴 중계 서버(PID $rp)를 끔" >&2; kill -- "-$rp" 2>/dev/null || kill "$rp" 2>/dev/null || true; fi
    rm -f "$PW_RELAY_PIDFILE"
    rm -f "${PW_RELAY_PIDFILE%.pid}.sqlite" "${PW_RELAY_PIDFILE%.pid}.sqlite-wal" "${PW_RELAY_PIDFILE%.pid}.sqlite-shm"
  fi
  if [ -n "$WEB_PID" ]; then kill "$WEB_PID" 2>/dev/null || true; fi
  if [ -n "$CHAIN_PID" ]; then
    local sp=""
    [ -f "$PIDFILE" ] && sp=$(cat "$PIDFILE" 2>/dev/null || true)
    kill "$CHAIN_PID" 2>/dev/null || true
    # PID 파일의 surfpool이 우리 local-validator.sh의 자식일 때만 직접 끔(PID 재사용·남의 surfpool 보호)
    if [ -n "$sp" ] && [ "$(ps -o ppid= -p "$sp" 2>/dev/null | tr -d ' ')" = "$CHAIN_PID" ]; then kill "$sp" 2>/dev/null || true; fi
    for _ in $(seq 1 20); do
      if ! kill -0 "$CHAIN_PID" 2>/dev/null && { [ -z "$sp" ] || ! kill -0 "$sp" 2>/dev/null; }; then break; fi
      sleep 0.5
    done
    rm -f "$PIDFILE"
  fi
  if [ -n "$WEB_PID" ]; then
    for _ in $(seq 1 20); do kill -0 "$WEB_PID" 2>/dev/null || break; sleep 0.5; done
  fi
  exit "$code"
}
trap stop_all EXIT
trap 'exit 130' INT TERM

echo "[e2e] 시험용 체인을 띄움(로그: $CHAIN_LOG)"
PPR_SURFPOOL_PIDFILE="$PIDFILE" bash scripts/local-validator.sh > "$CHAIN_LOG" 2>&1 &
CHAIN_PID=$!
PROGRAM=$(solana address -k keys/registry-program.json)
READY=0
for _ in $(seq 1 90); do
  if ! kill -0 "$CHAIN_PID" 2>/dev/null; then echo "시험용 체인 스크립트가 먼저 끝남. 로그: $CHAIN_LOG" >&2; exit 1; fi
  if curl -s -m 2 localhost:8899 -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["'"$PROGRAM"'",{"encoding":"base64","dataSlice":{"offset":0,"length":0}}]}' | grep -q '"executable":true'; then READY=1; break; fi
  sleep 2
done
[ "$READY" = 1 ] || { echo "등록부 프로그램이 올라오지 않음. 로그: $CHAIN_LOG" >&2; exit 1; }

echo "[e2e] setup:chain"
pnpm setup:chain
# 2판 M1: 1판 seed는 2판 체인에서 돌지 않아 부르지 않음(seed의 2판 옮기기는 M2, D-M1-9). 2판 시험은 화면으로 자료를 만듦

echo "[e2e] 웹 빌드(NEXT_PUBLIC_TEST_WALLET=1)"
(cd apps/web && NEXT_PUBLIC_TEST_WALLET=1 ADDRESSES_FILE="${ADDRESSES_FILE:-$ROOT/addresses.localnet.json}" node_modules/.bin/next build)
echo "[e2e] 웹 시작(http://localhost:3000, 로그: $WEB_LOG)"
(cd apps/web && exec node_modules/.bin/next start -p 3000) > "$WEB_LOG" 2>&1 &
WEB_PID=$!
READY=0
for _ in $(seq 1 60); do
  if ! kill -0 "$WEB_PID" 2>/dev/null; then echo "웹이 먼저 끝남. 로그: $WEB_LOG" >&2; exit 1; fi
  if [ "$(curl -s -o /dev/null -w '%{http_code}' -m 2 http://localhost:3000/ || true)" = 200 ]; then READY=1; break; fi
  sleep 1
done
[ "$READY" = 1 ] || { echo "웹이 60초 안에 200을 주지 않음. 로그: $WEB_LOG" >&2; exit 1; }

if [ "$SERVE" = 1 ]; then
  echo "[e2e] 중계 서버를 띄움(로그: $RELAY_LOG)"
  E2E_RELAY_DB="$LOGDIR/ppr-e2e-relay-serve-$$.sqlite"
  E2E_HANDOFF_DIR="$LOGDIR/ppr-e2e-relay-serve-$$-handoffs"
  # 새 프로세스 묶음으로 띄워 pnpm → tsx → node를 한 번에 끔
  set -m
  PPR_TEST=1 PPR_TEST_CHALLENGE_RATE_PER_MIN=200 PPR_TEST_LOGIN_CODE=246810 PPR_OPERATOR_EMAILS=operator@e2e.test RELAY_DB="$E2E_RELAY_DB" HANDOFF_DIR="$E2E_HANDOFF_DIR" SITE_ORIGIN=http://localhost:3000 pnpm relay:dev > "$RELAY_LOG" 2>&1 &
  RELAY_PID=$!
  set +m
  READY=0
  for _ in $(seq 1 60); do
    if ! kill -0 "$RELAY_PID" 2>/dev/null; then echo "중계 서버가 먼저 끝남. 로그: $RELAY_LOG" >&2; exit 1; fi
    if [ "$(curl -s -o /dev/null -w '%{http_code}' -m 2 http://127.0.0.1:8787/api/asset-meta || true)" = 200 ]; then READY=1; break; fi
    sleep 1
  done
  [ "$READY" = 1 ] || { echo "중계 서버가 60초 안에 200을 주지 않음. 로그: $RELAY_LOG" >&2; exit 1; }
  echo "[e2e] 띄워 둠: 체인 http://127.0.0.1:8899, 중계 서버 http://127.0.0.1:8787, 화면 http://localhost:3000. 끝내려면 Ctrl-C"
  wait "$WEB_PID"
else
  echo "[e2e] playwright test $*"
  (cd apps/web && node_modules/.bin/playwright test "$@")
fi
