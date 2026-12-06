#!/usr/bin/env bash
# pnpm test:chain: 오프라인 surfpool(chain/sas-snapshot.json)을 직접 띄우고 `PPR_TEST_CHAIN=1 anchor test --skip-local-validator`로 시험을 돌림.
# Anchor 1.2.2의 [surfpool] 설정으로는 --offline/--snapshot을 넘길 수 없어서(DECISIONS.md D-26) 체인은 여기서 띄운다.
# 끝나면 이 스크립트가 띄운 체인만 끈다: local-validator.sh와 그것이 PID 파일에 적은 surfpool(부모가 우리 local-validator.sh인 것만).
# 다른 곳에서 띄운 surfpool은 건드리지 않는다.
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
if curl -s -m 2 localhost:8899 >/dev/null 2>&1; then echo "8899 포트에 이미 체인이 있음. 끄고 다시 할 것(빈 체인이어야 함)" >&2; exit 2; fi
# 빌드 신선도(프로그램 소스·IDL·생성된 클라이언트)는 scripts/lib/check-build.sh가 봄. 옛 빌드면 종료 코드 2로 멈춤
bash scripts/lib/check-build.sh
LOG="${TMPDIR:-/tmp}/ppr-test-chain.log"
PIDFILE=".surfpool/test-chain.$$.pid"
mkdir -p .surfpool
rm -f "$PIDFILE"
PPR_SURFPOOL_PIDFILE="$PIDFILE" bash scripts/local-validator.sh > "$LOG" 2>&1 &
PID=$!
stop_chain() {
  local sp=""
  [ -f "$PIDFILE" ] && sp=$(cat "$PIDFILE" 2>/dev/null || true)
  kill "$PID" 2>/dev/null || true
  # PID 파일의 surfpool이 우리 local-validator.sh의 자식일 때만 직접 끔(PID 재사용·남의 surfpool 보호)
  if [ -n "$sp" ] && [ "$(ps -o ppid= -p "$sp" 2>/dev/null | tr -d ' ')" = "$PID" ]; then kill "$sp" 2>/dev/null || true; fi
  for _ in $(seq 1 20); do
    if ! kill -0 "$PID" 2>/dev/null && { [ -z "$sp" ] || ! kill -0 "$sp" 2>/dev/null; }; then break; fi
    sleep 0.5
  done
  rm -f "$PIDFILE"
}
trap stop_chain EXIT
PROGRAM=C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF
for _ in $(seq 1 90); do
  if ! kill -0 "$PID" 2>/dev/null; then echo "시험용 체인 스크립트가 먼저 끝남. 로그: $LOG" >&2; exit 1; fi
  if curl -s -m 2 localhost:8899 -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["'$PROGRAM'",{"encoding":"base64","dataSlice":{"offset":0,"length":0}}]}' | grep -q '"executable":true'; then READY=1; break; fi
  sleep 2
done
[ "${READY:-0}" = 1 ] || { echo "등록부 프로그램이 올라오지 않음. 로그: $LOG" >&2; exit 1; }
PPR_TEST_CHAIN=1 anchor test --skip-local-validator --skip-deploy --skip-build
