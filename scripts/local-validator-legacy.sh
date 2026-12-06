#!/usr/bin/env bash
# 옛 시험용 체인(비교용): 증명 규격(SAS) 프로그램을 devnet에서 복제해 띄움. SAS 주소는 이 파일과 c1.ts의 비교값 말고는 sas-lib 상수를 씀.
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
cd "$(dirname "$0")/.."
exec solana-test-validator --reset --ledger test-ledger \
  --clone-upgradeable-program 22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG \
  --url devnet
