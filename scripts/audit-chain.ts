/**
 * pnpm audit:chain [--needle 글]…
 * 1) TC-N-01(7-1번 10절): 체인에 민감한 값이 없는지 계정을 모두 내려받아 검색.
 *    - 읽는 계정: 등록부 프로그램의 계정 전부 + 증명 규격(SAS) 계정 가운데 우리 발급 권한(credential) 칸을 가진 것 전부(양식, 기록) + 발급 권한 계정.
 *    - 찾는 글: 시연 자료(seed.<cluster>.json, 없으면 seedPlan·seedPlanV2)의 보유자·회사 이름·이메일·자산 이름·식별값·다듬은 식별값, 시험용 원본 deposit.csv의 금액 칸, --needle로 더한 글.
 * 2) 투명성 단언(설계서 5.6절, Task C3): 체인 설정(config2)의 발급 권한이 주소표와 같고, 그 권한자 == 등록부 authority PDA,
 *    서명자 목록 == [attester PDA]. 업그레이드 권한자와 마지막 배포 시각을 출력(판정기 readTrust와 같은 읽기).
 * - 끝 값: 0 = 찾은 것 없음·단언 통과, 1 = 찾음 또는 단언 실패, 2 = 검사를 하지 못함(접속·읽기 오류, 계정을 하나도 읽지 못함 등).
 * 접속 주소는 redactUrl을 거쳐서만 출력함.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getBase64Encoder, type Address } from '@solana/kit';
import { SAS_PROGRAM_ADDRESS } from '@ppr/core';
import { readTrust, type JudgeRpcV2 } from '@ppr/judge';
import { CONFIG_V2_DISCRIMINATOR, config2Pda, getConfigV2Decoder } from '@ppr/registry-client';
import { retryingRpc } from '@ppr/chain';
import { redactText, redactUrl } from '../apps/relay/src/config';
import { auditNeedles, auditNeedlesV2, depositAmountOf, findNeedles, needlesFromArgs, sasCredentialFilters } from './lib/audit';
import { COMMITMENT, getRpc, RATE_LIMIT_RETRY, RPC_URL } from './lib/env';
import { loadAddresses, readSeed } from './lib/seed-files';
import { seedPlan } from './lib/seed-plan';
import { seedPlanV2 } from './lib/seed-plan-v2';
import { clusterOf } from './lib/setup';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEPOSIT_CSV = join(ROOT, 'apps', 'web', 'e2e', 'fixtures', 'deposit.csv');

type Wire = { pubkey: Address; account: { data: readonly [string, string] } };
const bytesOf = (d: readonly [string, string]) => new Uint8Array(getBase64Encoder().encode(d[0]));
const toAccount = (w: Wire) => ({ address: w.pubkey as string, data: bytesOf(w.account.data) });

export type AuditChainDeps = {
  rpc: JudgeRpcV2;
  program: Address;
  /** 주소표(addresses.<cluster>.json)의 발급 권한 */
  credential: Address;
  needles: string[];
  log: (msg: string) => void;
};

/** 투명성 단언. 어긋난 곳의 설명 목록(비면 통과) */
async function trustProblems(d: AuditChainDeps): Promise<string[]> {
  const base = { commitment: COMMITMENT, encoding: 'base64' as const };
  const cfg = (await d.rpc.getAccountInfo(await config2Pda(d.program), base).send()).value;
  const cfgBytes = cfg ? bytesOf(cfg.data) : null;
  if (!cfg || cfg.owner !== d.program || !cfgBytes || !CONFIG_V2_DISCRIMINATOR.every((b, i) => cfgBytes[i] === b)) {
    return ['등록부 설정(config2)을 읽지 못함'];
  }
  const config = getConfigV2Decoder().decode(cfgBytes);
  const problems: string[] = [];
  if (config.credential !== d.credential) problems.push(`주소표의 발급 권한 ${d.credential}이 체인 설정(config2)의 ${config.credential}과 다름`);
  const t = await readTrust(d.rpc, { program: d.program, credential: config.credential });
  d.log(`발급 권한 ${t.credential}`);
  d.log(`  발급 권한의 권한자 ${t.credentialAuthority || '(읽지 못함)'} / 기대 ${t.expectedAuthority}(등록부 authority PDA)`);
  d.log(`  서명자 목록 [${t.authorizedSigners.join(', ')}] / 기대 [${t.attester}](attester PDA)`);
  d.log(`  업그레이드 권한자 ${t.upgradeAuthority ?? '(없음: 고정됨)'}, 마지막 배포 시각 ${t.lastDeployAt === null ? '(모름)' : new Date(t.lastDeployAt * 1000).toISOString()}`);
  if (t.credentialAuthority !== t.expectedAuthority) problems.push(`발급 권한의 권한자가 등록부 authority PDA가 아님(${t.credentialAuthority || '읽지 못함'})`);
  if (t.authorizedSigners.length !== 1 || t.authorizedSigners[0] !== t.attester) problems.push(`발급 권한의 서명자 목록이 [attester]가 아님(${t.authorizedSigners.length}개)`);
  return problems;
}

/** 검사 본체. 끝 값(0·1·2)을 돌려줌(process.exit은 부르는 쪽) */
export async function runAuditChain(d: AuditChainDeps): Promise<number> {
  const base = { encoding: 'base64' as const, commitment: COMMITMENT };
  const registry = ((await d.rpc.getProgramAccounts(d.program, base).send()) as unknown as Wire[]).map(toAccount);
  const [schemaFilters, attestationFilters] = sasCredentialFilters(d.credential);
  const sasRead = async (filters: unknown[]) =>
    ((await d.rpc.getProgramAccounts(SAS_PROGRAM_ADDRESS as Address, { ...base, filters }).send()) as unknown as Wire[]).map(toAccount);
  const schemas = await sasRead(schemaFilters!);
  const attestations = await sasRead(attestationFilters!);
  const cred = (await d.rpc.getAccountInfo(d.credential, base).send()).value;
  const sas = [...schemas, ...attestations];
  if (cred) sas.push({ address: d.credential, data: bytesOf(cred.data) });

  const seen = new Set<string>();
  const accounts = [...registry, ...sas].filter((a) => (seen.has(a.address) ? false : (seen.add(a.address), true)));
  d.log(`읽은 계정 ${accounts.length}건: 등록부 ${registry.length}건, 증명 규격(우리 발급 권한) ${sas.length}건(양식 ${schemas.length}, 기록 ${attestations.length}, 발급 권한 ${cred ? 1 : 0})`);
  if (accounts.length === 0) {
    d.log('읽은 계정이 없음: 주소표(addresses)나 접속 주소를 확인할 것');
    return 2;
  }
  const hits = findNeedles(accounts, d.needles);
  for (const h of hits) d.log(`  찾음: 계정 ${h.account} 자리 ${h.offset} 글 ${JSON.stringify(h.needle)}`);
  d.log(`찾은 것 ${hits.length}건`);

  const problems = await trustProblems(d);
  for (const p of problems) d.log(`  투명성 단언 실패: ${p}`);
  d.log(`투명성 단언 ${problems.length === 0 ? '통과' : `실패 ${problems.length}건`}`);
  return hits.length > 0 || problems.length > 0 ? 1 : 0;
}

async function main() {
  const extra = needlesFromArgs(process.argv.slice(2));
  const cluster = await clusterOf(RPC_URL);
  const addresses = loadAddresses(cluster) as { program: Address; credential: Address };
  const seed = readSeed(cluster);
  // seed 파일이 없거나 비어도 계획의 이름·식별값은 늘 찾음
  const plan = seedPlan().holders;
  // 1판 모양(issuers)과 2판 모양(holders·assets의 회사 이름·이메일·자산 이름, 2판 M3 D-M3-5)을 함께 찾음
  const v1Assets = (seed.assets as { rawId?: string }[]).filter((x): x is { rawId: string } => typeof x.rawId === 'string');
  const needles = [...new Set([
    ...auditNeedles(
      { issuers: { ...(seed.issuers ?? {}), ...Object.fromEntries(plan.map((h) => [h.key, h.name])) }, assets: [...v1Assets, ...plan.flatMap((h) => h.assets)] },
      [depositAmountOf(readFileSync(DEPOSIT_CSV, 'utf8')), ...extra],
    ),
    ...auditNeedlesV2(seed as unknown as Parameters<typeof auditNeedlesV2>[0], seedPlanV2()),
  ])];
  console.log(`접속: ${redactUrl(RPC_URL)} (${cluster})`);
  console.log(`찾을 글 ${needles.length}개: 보유자·회사 이름, 이메일, 자산 이름, 식별값(그대로·다듬은 것), deposit.csv 금액 칸, 더한 글 ${extra.length}개`);
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY) as unknown as JudgeRpcV2;
  const code = await runAuditChain({ rpc, program: addresses.program, credential: addresses.credential, needles, log: (m) => console.log(m) });
  process.exit(code);
}

// 다른 곳(시험)에서 가져올 때는 돌지 않음
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`검사를 하지 못함: ${e instanceof Error ? redactText(e.message) : String(e)}`);
    process.exit(2);
  });
}
