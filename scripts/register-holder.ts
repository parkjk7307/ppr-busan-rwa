/**
 * pnpm holder:register -- <지갑 주소> <이름>   (P3-21, 사람의 Phantom 확인용 도움 스크립트)
 * - 시험용 체인(localnet, RPC_URL이 127.0.0.1·localhost)에서만 돈다. 아니면 열쇠도 읽지 않고 멈춘다.
 * - 관리 열쇠(keys/admin.json)로 그 지갑을 보유자로 등록하고(register_issuer, 납부자는 fee-payer), 중계 서버(RELAY_URL,
 *   기본 http://127.0.0.1:8787)에 이름을 넣는다(seed --push-names와 같은 pushNames).
 * - 2판(Task C3, ADR-0007): 이름 지문 = issuerNameHash(소금, 이름). 소금은 32바이트 무작위로 새로 만들고 중계 서버에 이름과 함께 넣는다(POST /api/issuers {pubkey, name, salt}).
 * - 같은 지갑이 같은 이름으로 이미 등록돼 있으면(중계 서버에 있는 그 지갑의 소금으로 맞춰 봄) 거래 없이 이름만 다시 넣는다.
 *   다른 이름, 소금을 모름(중계 서버에 없음), 해지된 지갑이면 멈춘다(등록부는 다시 등록하지 못함).
 * - 중계 서버 주소(RELAY_URL)도 내 컴퓨터(127.0.0.1·localhost)여야 한다. 남은 개발망 주소에 관리 열쇠로 로그인 서명을 하지 않게, 열쇠를 읽기 전에 멈춘다.
 * - 열쇠 바이트는 출력하지 않는다. 출력은 주소·거래 번호·결과뿐.
 */
import { pathToFileURL } from 'node:url';
import { getBase58Encoder, isAddress, type Address, type Instruction, type KeyPairSigner, type TransactionSigner } from '@solana/kit';
import { retryingRpc } from '@ppr/chain';
import { randomBytes } from 'node:crypto';
import { fromHex, issuerNameHash, toHex, verifyIssuerName } from '@ppr/core';
import { config2Pda, fetchMaybeIssuerV2, getRegisterIssuerInstruction, issuer2Pda } from '@ppr/registry-client';
import { COMMITMENT, RATE_LIMIT_RETRY, RPC_URL, getRpc } from './lib/env';
import { loadFeePayer, loadSigner } from './lib/keys';
import { adminToken, pushNames, pushNamesProblem, type PushResult } from './lib/push-names';
import { sendIx } from './lib/send';
import { loadAddresses } from './lib/seed-files';
import { isLocalRpc } from './lib/setup';
import { redactUrl } from '../apps/relay/src/config';

const NAME_MAX = 50;
const DEFAULT_RELAY_URL = 'http://127.0.0.1:8787';

export type HolderRegisterDeps = {
  loadAdmin(): Promise<KeyPairSigner>;
  loadFeePayer(): Promise<KeyPairSigner>;
  loadAddresses(): { program: Address };
  readIssuer(signer: Address, program: Address): Promise<{ nameHash: Uint8Array; revokedAt: bigint } | null>;
  /** 중계 서버(GET /api/issuers, 관리 열쇠 지갑 표로 읽음 — 2판 M0부터 로그인 필요)에 있는 그 지갑의 소금. 없거나 서버에 닿지 않으면 null */
  readSalt(relayUrl: string | undefined, signer: Address, admin: KeyPairSigner): Promise<Uint8Array | null>;
  randomSalt(): Uint8Array;
  send(ixs: Instruction[], signers: TransactionSigner[], feePayer: KeyPairSigner): Promise<string>;
  pushNames(args: { relayUrl: string | undefined; admin: KeyPairSigner; issuers: Record<string, { name: string; salt: string }> }): Promise<PushResult>;
  log(msg: string): void;
};

/**
 * 중계 서버 주소가 내 컴퓨터(127.0.0.1·localhost)인가. 남은 개발망 RELAY_URL에 관리 열쇠로 로그인 서명을 하지 않게 함.
 * 주소가 없으면 이름 넣기를 건너뛰므로 통과
 */
export function assertLocalRelay(relayUrl: string | undefined): void {
  if (relayUrl === undefined) return;
  let host: string;
  try {
    host = new URL(relayUrl).hostname;
  } catch {
    throw new Error(`중계 서버 주소를 읽을 수 없음: ${redactUrl(relayUrl)}`);
  }
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`이 스크립트는 내 컴퓨터의 중계 서버(127.0.0.1·localhost)에만 이름을 넣는다: ${redactUrl(relayUrl)}. RELAY_URL을 지우거나 http://127.0.0.1:8787로 둘 것`);
  }
}

const USAGE = '사용: pnpm holder:register -- <지갑 주소> <이름>';

/** 인자: pnpm이 넘기는 `--`는 건너뜀. 주소는 32바이트 base58, 이름은 앞뒤 공백을 빼고 1~50자 */
export function parseHolderArgs(argv: string[]): { signer: Address; name: string } {
  const args = argv.filter((x) => x !== '--');
  const [signer, ...rest] = args;
  if (!signer || !isAddress(signer) || getBase58Encoder().encode(signer).length !== 32) throw new Error(`지갑 주소 형식이 틀림: ${signer ?? '(없음)'}. ${USAGE}`);
  const name = rest.join(' ').trim();
  if (name.length < 1 || [...name].length > NAME_MAX) throw new Error(`이름은 1자 이상 ${NAME_MAX}자 이하여야 함. ${USAGE}`);
  return { signer, name };
}

export async function registerHolder(
  opts: { argv: string[]; rpcUrl: string; relayUrl: string | undefined }, deps: HolderRegisterDeps,
): Promise<{ signer: Address; signature: string | null; names: PushResult }> {
  // 체인부터 확인: 개발망·메인넷에서 관리 열쇠를 쓰지 않게, 열쇠를 읽기 전에 멈춤
  // 네트워크를 부르지 않고 주소의 호스트만 봄(localnet이 아니면 개발망이어도 멈춤)
  if (!isLocalRpc(opts.rpcUrl)) throw new Error(`이 스크립트는 시험용 체인(localnet)에서만 돈다: ${redactUrl(opts.rpcUrl)}`);
  assertLocalRelay(opts.relayUrl);
  const { signer, name } = parseHolderArgs(opts.argv);

  const addresses = deps.loadAddresses();
  const admin = await deps.loadAdmin();
  const existing = await deps.readIssuer(signer, addresses.program);
  let signature: string | null = null;
  let salt: Uint8Array;
  if (existing) {
    if (existing.revokedAt !== 0n) throw new Error(`이미 해지된 보유자라 다시 등록할 수 없음: ${signer}`);
    const known = await deps.readSalt(opts.relayUrl, signer, admin);
    if (!known) throw new Error(`이미 등록된 지갑인데 중계 서버에 그 소금이 없어 이름을 맞춰 볼 수 없음: ${signer}. 등록할 때의 중계 서버 DB가 있어야 함`);
    if (!verifyIssuerName(name, known, existing.nameHash)) throw new Error(`이미 다른 이름으로 등록된 지갑: ${signer}. 등록할 때의 이름을 그대로 넣을 것`);
    salt = known;
    deps.log(`이미 보유자로 등록됨(${signer}). 거래 없이 이름만 넣음`);
  } else {
    salt = deps.randomSalt();
    const feePayer = await deps.loadFeePayer();
    const ix = getRegisterIssuerInstruction(
      {
        admin, payer: feePayer, config: await config2Pda(addresses.program), issuer: await issuer2Pda(signer, addresses.program), signer,
        nameHash: issuerNameHash(salt, name),
      },
      { programAddress: addresses.program },
    );
    signature = await deps.send([ix], [admin], feePayer);
    deps.log(`보유자 등록함: ${signer} (거래 ${signature})`);
  }
  const names = await deps.pushNames({ relayUrl: opts.relayUrl, admin, issuers: { [signer]: { name, salt: toHex(salt) } } });
  return { signer, signature, names };
}

function defaultDeps(): HolderRegisterDeps {
  const rpc = retryingRpc(getRpc(), RATE_LIMIT_RETRY);
  return {
    loadAdmin: () => loadSigner('admin'),
    loadFeePayer: () => loadFeePayer(),
    loadAddresses: () => loadAddresses('localnet') as { program: Address },
    async readIssuer(signer, program) {
      const acc = await fetchMaybeIssuerV2(rpc, await issuer2Pda(signer, program), { commitment: COMMITMENT });
      return acc.exists ? { nameHash: new Uint8Array(acc.data.nameHash), revokedAt: acc.data.revokedAt } : null;
    },
    async readSalt(relayUrl, signer, admin) {
      if (!relayUrl) return null;
      try {
        const got = await adminToken({ relayUrl, admin });
        if ('skipped' in got) return null;
        const res = await fetch(`${relayUrl.replace(/\/+$/, '')}/api/issuers`, { headers: { authorization: `Bearer ${got.token}` } });
        if (!res.ok) return null;
        const row = ((await res.json()) as { pubkey: string; salt: string | null }[]).find((r) => r.pubkey === signer);
        return row?.salt ? fromHex(row.salt) : null;
      } catch {
        return null;
      }
    },
    randomSalt: () => new Uint8Array(randomBytes(32)),
    send: (ixs, signers, feePayer) => sendIx({ rpc, feePayer } as Parameters<typeof sendIx>[0], ixs, signers),
    pushNames: (args) => pushNames(args),
    log: (msg) => console.log(msg),
  };
}

async function main() {
  const relayUrl = process.env.RELAY_URL ?? DEFAULT_RELAY_URL;
  const r = await registerHolder({ argv: process.argv.slice(2), rpcUrl: RPC_URL, relayUrl }, defaultDeps());
  const problem = pushNamesProblem(r.names);
  if (problem) {
    console.error(`${problem}. 체인 등록은 끝났음. 중계 서버(${redactUrl(relayUrl)})를 켠 뒤 같은 명령을 다시 돌리면 이름만 넣음`);
    process.exitCode = 1;
    return;
  }
  console.log(`이름을 넣음: ${r.signer}. 화면에서 이 지갑으로 연결하면 보유자 메뉴가 보임`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
