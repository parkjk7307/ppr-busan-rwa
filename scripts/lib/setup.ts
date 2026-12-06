/**
 * setup:chain의 본체(2판, ADR-0006). 시험(tests/helpers.ts)과 scripts/setup-chain.ts가 같이 쓰는 단 하나의 준비.
 * init_config(관리 열쇠 = 업그레이드 권한자, 발급 권한·양식 주소를 적음) → init_credential(등록부 authority PDA가 권한자, 서명자 [attester])
 * → create_schema(2판 양식 하나). 이미 있는 것은 내용을 확인할 뿐 고치지 않는다.
 */
import { address, type Address, type Instruction, type KeyPairSigner, type Signature, type TransactionSigner } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, deriveCredentialPda, deriveSchemaPda, fetchCredential, fetchMaybeCredential, fetchMaybeSchema } from 'sas-lib';
import { SCHEMA_FIELD_NAMES_V2, SCHEMA_LAYOUT_V2, SCHEMA_NAME_V2 } from '@ppr/core';
import {
  REGISTRY_PROGRAM_ADDRESS,
  attesterPda,
  authorityPda,
  config2Pda,
  fetchMaybeConfigV2,
  getCreateSchemaInstruction as getRegistryCreateSchemaInstruction,
  getInitConfigInstruction,
  getInitCredentialInstruction,
  programDataPda,
} from '@ppr/registry-client';
import { redactText, redactUrl } from '../../apps/relay/src/config';
import { COMMITMENT, getRpc } from './env';
import { decodeFieldNames } from '../w0/verify';
import { ensureFunds } from '../w0/fund';

export type Cluster = 'localnet' | 'devnet';
/** 1판 주소표(아직 2판으로 옮기지 않은 스크립트·화면용, DECISIONS D-C1-3). 2판 setup:chain은 AddressesV2를 씀 */
export type Addresses = {
  cluster: Cluster;
  program: Address;
  attester: Address;
  credential: Address;
  schemas: [Address, Address, Address];
  config: Address;
  /** 중계 서버의 수수료 지갑 공개키(화면이 거래의 납부자로 넣음, D-51). 열쇠는 담지 않음 */
  feePayer: Address;
};

/** 2판 주소표(addresses.<cluster>.json). 공개 주소만, 칸 순서 고정 */
export type AddressesV2 = {
  cluster: Cluster;
  program: Address;
  /** SAS 발급 권한·양식의 권한자(등록부 PDA ["authority"]) */
  authority: Address;
  attester: Address;
  credential: Address;
  /** 새 원본 기록이 쓰는 양식(config2.schema) */
  schema: Address;
  config: Address;
  feePayer: Address;
};

/** 2판 발급 권한의 이름(SAS 주소의 재료). 1판은 ppr-registry-v1 */
export const CREDENTIAL_NAME = 'ppr-registry-v2';
export const SCHEMA_VERSION = 1;
export const ZERO_ADDRESS = address('11111111111111111111111111111111');
const SCHEMA_DESCRIPTION_V2 = 'ppr document record v2';

/** RPC 주소의 호스트가 내 컴퓨터(127.0.0.1·localhost)인지. 네트워크를 부르지 않음 */
export function isLocalRpc(rpcUrl: string): boolean {
  try {
    const host = new URL(rpcUrl).hostname;
    return host === '127.0.0.1' || host === 'localhost';
  } catch {
    return false;
  }
}

/** 개발망(devnet)의 첫 블록 해시. `solana genesis-hash -u devnet`로 확인한 값 */
export const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

/**
 * RPC 주소로 체인을 정함. 내 컴퓨터(127.0.0.1·localhost)는 묻지 않고 localnet.
 * 그 밖의 주소(개인 개발망 주소 포함)는 체인에 첫 블록 해시를 물어 개발망일 때만 devnet. 다른 체인(메인넷·테스트넷 등)은 오류.
 * 오류 글에는 주소의 경로·물음표 뒤(API 키)를 싣지 않음(redactUrl·redactText)
 */
export async function clusterOf(rpcUrl: string, deps: { getGenesisHash?: (url: string) => Promise<string> } = {}): Promise<Cluster> {
  try {
    new URL(rpcUrl);
  } catch {
    throw new Error('알 수 없는 RPC 주소(읽을 수 없음)');
  }
  if (isLocalRpc(rpcUrl)) return 'localnet';
  const shown = redactUrl(rpcUrl);
  const ask = deps.getGenesisHash ?? ((url: string) => getRpc(url).getGenesisHash().send());
  let hash: string;
  try {
    hash = await ask(rpcUrl);
  } catch (e) {
    throw new Error(redactText(`RPC(${shown})에 첫 블록 해시를 물을 수 없어 체인을 알 수 없음: ${(e as Error)?.message ?? String(e)}`));
  }
  if (hash === DEVNET_GENESIS_HASH) return 'devnet';
  throw new Error(`개발망(devnet)도 시험용 체인(localnet)도 아닌 체인의 RPC(${shown}). 첫 블록 해시 ${hash}`);
}

/** 시험용 체인(localnet)이 아니면 바로 멈춤. 개발망에 시험을 돌려 SOL을 쓰는 일을 막음 */
export function assertLocalnet(rpcUrl: string): void {
  if (!isLocalRpc(rpcUrl)) throw new Error(`체인 시험은 시험용 체인(localnet)에서만 돈다: ${redactUrl(rpcUrl)}. pnpm test:chain으로 돌릴 것`);
}

/** 이미 있는 발급 권한의 권한자가 등록부 authority PDA이고 서명자 목록이 정확히 [attester]인지. 아니면 오류 */
export function assertCredentialSigners(
  cred: { authority: Address; authorizedSigners: readonly Address[] },
  authority: Address,
  attester: Address,
): void {
  if (cred.authority !== authority) throw new Error(`이미 있는 발급 권한의 권한자가 등록부 authority PDA(${authority})가 아님: ${cred.authority}. 체인을 새로 시작할 것`);
  if (cred.authorizedSigners.length !== 1 || cred.authorizedSigners[0] !== attester) {
    throw new Error(`이미 있는 발급 권한의 서명자 목록이 [attester(${attester})]가 아님: [${cred.authorizedSigners.join(',')}]. 체인을 새로 시작할 것`);
  }
}

/** 이미 있는 양식이 2판 layout·fieldNames이고 멈추지 않았는지. 아니면 오류 */
export function assertSchemaMatches(
  name: string,
  schema: Address,
  data: { layout: ArrayLike<number>; fieldNames: Parameters<typeof decodeFieldNames>[0]; isPaused: boolean },
): void {
  const bad: string[] = [];
  if (Array.from(data.layout).join(',') !== SCHEMA_LAYOUT_V2.join(',')) bad.push(`layout [${Array.from(data.layout)}]`);
  let names: string[] = [];
  try {
    names = decodeFieldNames(data.fieldNames);
  } catch (e) {
    bad.push((e as Error).message);
  }
  if (names.join(',') !== SCHEMA_FIELD_NAMES_V2.join(',')) bad.push(`fieldNames [${names}]`);
  if (data.isPaused) bad.push('멈춤(isPaused)');
  if (bad.length) throw new Error(`이미 있는 양식 ${name}(${schema})이 기대와 다름: ${bad.join(', ')}. 체인을 새로 시작할 것`);
}

/** 이미 있는 설정(config2)이 기대한 admin·credential·schema인지. 아니면 오류 */
export function assertConfigMatches(
  actual: { admin: Address; credential: Address; schema: Address },
  expected: { admin: Address; credential: Address; schema: Address },
): void {
  const bad: string[] = [];
  if (actual.admin !== expected.admin) bad.push(`admin ${actual.admin} != ${expected.admin}`);
  if (actual.credential !== expected.credential) bad.push(`credential ${actual.credential} != ${expected.credential}`);
  if (actual.schema !== expected.schema) bad.push(`schema ${actual.schema} != ${expected.schema}`);
  if (bad.length) throw new Error(`이미 있는 설정이 기대와 다름: ${bad.join('; ')}. 체인을 새로 시작할 것`);
}

export type SetupCtx = {
  rpc: ReturnType<typeof getRpc>;
  admin: KeyPairSigner;
  feePayer: KeyPairSigner;
  /** 납부자 주소만 가진 서명자(sendPartiallySigned용) */
  payerNoop: TransactionSigner;
  sendIx: (ixs: Instruction[], signers?: TransactionSigner[]) => Promise<Signature>;
  sendPartiallySigned: (ixs: Instruction[], authority: KeyPairSigner) => Promise<Signature>;
};

export type ChainSetup = Omit<AddressesV2, 'cluster' | 'feePayer'>;

/** addresses.<cluster>.json에 쓸 값(공개 주소만, 칸 순서 고정) */
export function toAddresses(cluster: Cluster, r: ChainSetup, feePayer: Address): AddressesV2 {
  return { cluster, program: r.program, authority: r.authority, attester: r.attester, credential: r.credential, schema: r.schema, config: r.config, feePayer };
}

/** 몇 번을 불러도 같은 결과. 없는 것만 만들고, 있는 것은 확인만 함(고치지 않음) */
export async function setupChain(c: SetupCtx): Promise<ChainSetup> {
  const cfg = { commitment: COMMITMENT };
  const authority = await authorityPda();
  const attester = await attesterPda();
  const config = await config2Pda();
  const [credential] = await deriveCredentialPda({ authority, name: CREDENTIAL_NAME });
  const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME_V2, version: SCHEMA_VERSION });

  // 1) init_config: 관리 열쇠(업그레이드 권한자)가 발급 권한·양식 주소를 적음. ProgramData를 함께 넘김
  if (!(await fetchMaybeConfigV2(c.rpc, config, cfg)).exists) {
    const ix = getInitConfigInstruction({ admin: c.admin, payer: c.feePayer, config, programData: await programDataPda(), credential, schema });
    await c.sendIx([ix], [c.admin]);
  }
  const after = await fetchMaybeConfigV2(c.rpc, config, cfg);
  if (!after.exists) throw new Error('init_config 뒤에도 설정 계정이 없음');
  assertConfigMatches(after.data, { admin: c.admin.address, credential, schema });

  // 2) init_credential: 권한자 = 등록부 authority PDA, 서명자 = [attester PDA]
  if (!(await fetchMaybeCredential(c.rpc, credential, cfg)).exists) {
    const ix = getInitCredentialInstruction({
      admin: c.admin, payer: c.feePayer, config, authority, attester, credential, sasProgram: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS, name: CREDENTIAL_NAME,
    });
    await c.sendIx([ix], [c.admin]);
  }
  assertCredentialSigners((await fetchCredential(c.rpc, credential, cfg)).data, authority, attester);

  // 3) create_schema: 2판 양식 하나(자료 80바이트)
  const existing = await fetchMaybeSchema(c.rpc, schema, cfg);
  if (existing.exists) {
    assertSchemaMatches(SCHEMA_NAME_V2, schema, existing.data);
  } else {
    const ix = getRegistryCreateSchemaInstruction({
      admin: c.admin,
      payer: c.feePayer,
      config,
      authority,
      credential,
      schema,
      sasProgram: SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS,
      name: SCHEMA_NAME_V2,
      description: SCHEMA_DESCRIPTION_V2,
      layout: Uint8Array.from(SCHEMA_LAYOUT_V2),
      fieldNames: SCHEMA_FIELD_NAMES_V2,
    });
    await c.sendIx([ix], [c.admin]);
    const made = await fetchMaybeSchema(c.rpc, schema, cfg);
    if (!made.exists) throw new Error('create_schema 뒤에도 양식 계정이 없음');
    assertSchemaMatches(SCHEMA_NAME_V2, schema, made.data);
  }

  return { program: REGISTRY_PROGRAM_ADDRESS, authority, attester, credential, schema, config };
}

const SOL = 1_000_000_000n;
/**
 * 체인별 SOL 준비. localnet: 10 SOL 미만이면 airdrop. devnet: 절대 airdrop하지 않고
 * 최소(admin 1 SOL, fee-payer 0.5 SOL) 미만일 때만 주소와 faucet 안내가 든 FundsError
 */
export async function ensureClusterFunds(ctx: Parameters<typeof ensureFunds>[0], cluster: Cluster): Promise<void> {
  if (cluster === 'devnet') await ensureFunds(ctx, { admin: SOL, feePayer: SOL / 2n }, { airdrop: false });
  else await ensureFunds(ctx, { admin: 10n * SOL, feePayer: 10n * SOL });
}
