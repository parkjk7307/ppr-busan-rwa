/**
 * pnpm check:deployed — 체인의 등록부 프로그램이 지금 target/deploy/registry.so(개발망은 결정적 빌드여야 함)와 같은지만 봄(2판 M2). 쓰지 않음.
 * 체인은 첫 블록 해시로 확인(localnet·devnet만). RPC 주소는 출력하지 않음.
 */
import { retryingRpc } from '@ppr/chain';
import { assertDeployedBuildMatches } from './lib/deployed-build';
import { getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { clusterOf } from './lib/setup';

const cluster = await clusterOf(RPC_URL);
await assertDeployedBuildMatches({ rpc: retryingRpc(getRpc(), RATE_LIMIT_RETRY) });
console.log(`체인 ${cluster}: 배포된 등록부 = target/deploy/registry.so`);
