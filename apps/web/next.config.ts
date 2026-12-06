/**
 * 웹 빌드 설정(P3-04, P3-05, 계획의 공통 규칙 "환경").
 * - ADDRESSES_FILE(기본: 저장소 루트의 addresses.localnet.json)을 빌드 때 읽어 NEXT_PUBLIC_ADDRESSES_JSON으로 넣는다.
 *   주소표가 없거나 feePayer가 없으면 빌드를 멈춘다(parseAddresses가 던짐). 개발망 주소표인데 NEXT_PUBLIC_RPC_URL이 없어도 멈춘다(CR-5).
 * - 형 검사는 빌드에서 끄고 `pnpm typecheck`(tsc 7)로 한다(P3-05).
 * - 작업 공간 패키지(@ppr/*)는 TypeScript 소스 그대로라 transpilePackages로 함께 빌드한다.
 * - 화면은 서버 기능(route handler, server action, 서버에서 읽기)을 쓰지 않는다(P3-04).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { parseAddresses, resolveRpcUrl } from './lib/addresses';

// next build·dev·start는 apps/web에서 돈다(scripts/e2e.sh, pnpm --filter @ppr/web)
const REPO_ROOT = resolve(process.cwd(), '..', '..');
const addressesFile = resolve(REPO_ROOT, process.env.ADDRESSES_FILE || 'addresses.localnet.json');
const addresses = parseAddresses(JSON.parse(readFileSync(addressesFile, 'utf8')));
// 개발망 주소표인데 NEXT_PUBLIC_RPC_URL이 없으면 빌드를 멈춤(내 컴퓨터 주소로 조용히 떨어지지 않게, CR-5)
resolveRpcUrl(addresses.cluster, process.env.NEXT_PUBLIC_RPC_URL);

const nextConfig: NextConfig = {
  transpilePackages: ['@ppr/core', '@ppr/judge', '@ppr/registry-client', '@ppr/chain', '@ppr/crypto'],
  env: { NEXT_PUBLIC_ADDRESSES_JSON: JSON.stringify(addresses) },
  typescript: { ignoreBuildErrors: true },
  turbopack: { root: REPO_ROOT },
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
