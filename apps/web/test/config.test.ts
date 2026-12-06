import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAddresses, loadWebConfig, resolveRpcUrl, WEB_CONFIG } from '../lib/config';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (name: string) => JSON.parse(readFileSync(join(repoRoot, name), 'utf8')) as Record<string, unknown>;
const localnet = read('addresses.localnet.json');
const without = (o: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

describe('주소표 읽기(parseAddresses)', () => {
  it('addresses.localnet.json(2판 모양)을 읽으면 납부자는 파일의 값 그대로이고 양식 하나·권한자를 읽는다(PF-11, 2판 M0)', () => {
    const a = parseAddresses(localnet);
    expect(a.feePayer).toBe(localnet.feePayer);
    expect(a.schema).toBe(localnet.schema);
    expect(a.authority).toBe(localnet.authority);
    expect(a.cluster).toBe('localnet');
    // 1판 화면(M1·M2가 옮김)이 아직 쓰는 schemas 칸은 2판 양식 하나를 세 칸에 채운 것(D-M0-5)
    expect(a.schemas).toEqual([localnet.schema, localnet.schema, localnet.schema]);
  });

  it('addresses.devnet.json(C4가 쓴 2판 모양)도 읽는다', () => {
    const devnet = read('addresses.devnet.json');
    const a = parseAddresses(devnet);
    expect(a.cluster).toBe('devnet');
    expect(a.schema).toBe(devnet.schema);
    expect(a.authority).toBe(devnet.authority);
  });

  it('1판 모양(schemas 셋, schema·authority 없음)은 받지 않는다', () => {
    const v1 = { ...without(without(localnet, 'schema'), 'authority'), schemas: [localnet.schema, localnet.schema, localnet.schema] };
    expect(() => parseAddresses(v1)).toThrow(/authority|schema/);
  });

  it('feePayer가 없으면 던진다', () => {
    expect(() => parseAddresses(without(localnet, 'feePayer'))).toThrow(/feePayer/);
  });

  it('다른 칸이 빠지거나 모양이 틀려도 던진다', () => {
    for (const key of ['cluster', 'program', 'authority', 'attester', 'credential', 'schema', 'config']) {
      expect(() => parseAddresses(without(localnet, key)), key).toThrow(new RegExp(key));
    }
    expect(() => parseAddresses({ ...localnet, schema: 'not-an-address!' })).toThrow(/schema/);
    expect(() => parseAddresses({ ...localnet, cluster: 'mainnet' })).toThrow(/cluster/);
    expect(() => parseAddresses({ ...localnet, feePayer: 'not-an-address!' })).toThrow(/feePayer/);
    expect(() => parseAddresses(null)).toThrow();
    expect(() => parseAddresses('{}')).toThrow();
  });
});

describe('웹 설정(loadWebConfig, WEB_CONFIG)', () => {
  const json = JSON.stringify(localnet);

  it('주소를 주지 않으면 시험용 체인과 내 컴퓨터의 중계 서버가 기본값이다', () => {
    const c = loadWebConfig({ addressesJson: json });
    expect(c.rpcUrl).toBe('http://127.0.0.1:8899');
    expect(c.relayUrl).toBe('http://127.0.0.1:8787');
    expect(c.addresses.feePayer).toBe(localnet.feePayer);
    expect(c.testWallet).toBe(false);
  });

  it('주소표가 없으면 던진다(빌드가 넣어야 함)', () => {
    expect(() => loadWebConfig({})).toThrow(/NEXT_PUBLIC_ADDRESSES_JSON/);
    expect(() => loadWebConfig({ addressesJson: '' })).toThrow(/NEXT_PUBLIC_ADDRESSES_JSON/);
  });

  it('시험용 지갑은 NEXT_PUBLIC_TEST_WALLET=1이고 주소표가 localnet일 때만 켜진다(P3-02)', () => {
    expect(loadWebConfig({ addressesJson: json, testWallet: '1' }).testWallet).toBe(true);
    expect(loadWebConfig({ addressesJson: json, testWallet: 'true' }).testWallet).toBe(false);
    // 개발망 주소표(cluster만 바꿔 씀)
    // (개발망 빌드는 NEXT_PUBLIC_RPC_URL이 있어야 하므로 값을 넣음, CR-5)
    expect(loadWebConfig({ addressesJson: JSON.stringify({ ...localnet, cluster: 'devnet' }), rpcUrl: 'https://rpc.example', testWallet: '1' }).testWallet).toBe(false);
  });

  it('주소를 주면 그 값을 쓴다', () => {
    const c = loadWebConfig({ addressesJson: json, rpcUrl: 'http://rpc.example:1', relayUrl: 'http://relay.example:2' });
    expect(c.rpcUrl).toBe('http://rpc.example:1');
    expect(c.relayUrl).toBe('http://relay.example:2');
  });

  it('개발망 주소표인데 NEXT_PUBLIC_RPC_URL이 없으면 내 컴퓨터 주소로 조용히 떨어지지 않고 멈춘다(CR-5). 접속점 주소는 넣어 두지 않음', () => {
    const devnet = JSON.stringify({ ...localnet, cluster: 'devnet' });
    expect(() => loadWebConfig({ addressesJson: devnet })).toThrow(/NEXT_PUBLIC_RPC_URL/);
    expect(() => loadWebConfig({ addressesJson: devnet, rpcUrl: '' })).toThrow(/NEXT_PUBLIC_RPC_URL/);
    expect(() => resolveRpcUrl('devnet', undefined)).toThrow(/NEXT_PUBLIC_RPC_URL/);
    // 값을 주면 그 값
    expect(loadWebConfig({ addressesJson: devnet, rpcUrl: 'https://rpc.example' }).rpcUrl).toBe('https://rpc.example');
    // 시험용 체인은 기본값 그대로
    expect(resolveRpcUrl('localnet', undefined)).toBe('http://127.0.0.1:8899');
    // 빌드 설정(next.config.ts)도 같은 검사를 부름
    const nextConfig = readFileSync(join(repoRoot, 'apps', 'web', 'next.config.ts'), 'utf8');
    expect(nextConfig).toMatch(/resolveRpcUrl\(addresses\.cluster, process\.env\.NEXT_PUBLIC_RPC_URL\)/);
    // 개발망 접속점 주소를 코드에 넣어 두지 않음
    for (const f of ['lib/config.ts', 'lib/addresses.ts', 'next.config.ts']) {
      expect(readFileSync(join(repoRoot, 'apps', 'web', f), 'utf8'), f).not.toMatch(/devnet\.solana\.com|helius|quicknode|alchemy/i);
    }
  });

  it('WEB_CONFIG는 빌드가 넣은 주소표(시험에서는 vitest 설정이 넣은 localnet)를 쓴다', () => {
    expect(WEB_CONFIG.addresses.feePayer).toBe(localnet.feePayer);
    expect(WEB_CONFIG.addresses.config).toBe(localnet.config);
  });
});
