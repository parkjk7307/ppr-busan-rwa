#!/usr/bin/env bash
# 체인(8899 등 포트)을 쓰는 스크립트끼리 한 번에 하나만 돌도록 하는 잠금. macOS에는 flock이 없어 mkdir로 잠근다.
# 사용: source scripts/lib/chain-lock.sh; with_chain_lock <명령...>
# 잠금 폴더: $PPR_CHAIN_LOCK(기본 /tmp/ppr-chain.lock). 5초 간격으로 다시 시도, 최대 60분. 끝나면(EXIT) 지움.
with_chain_lock() {
  local lock="${PPR_CHAIN_LOCK:-/tmp/ppr-chain.lock}" waited=0 max=3600
  until mkdir "$lock" 2>/dev/null; do
    if [ "$waited" -ge "$max" ]; then echo "체인 잠금을 60분 동안 얻지 못함: $lock (다른 시험이 아직 돌고 있음)" >&2; return 3; fi
    if [ "$waited" -gt 0 ] && [ $((waited % 60)) -eq 0 ]; then echo "다른 체인 시험이 끝나기를 기다리는 중(${waited}초 지남): $lock" >&2; fi
    sleep 5; waited=$((waited + 5))
  done
  trap "rmdir '$lock' 2>/dev/null || true" EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  "$@"
}
