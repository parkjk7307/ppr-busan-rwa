// 중계 서버 단위 시험의 공통 준비.
// 체인 대신 가짜 읽기(fakeReader)와 가짜 보내기(fakeSender)를 넣어 서버를 띄운다. 체인과 함께 도는 시험은 tests/record.ts, tests/duplicate.ts.
// 가짜 읽기는 판정 결과를 직접 만들지 않고, 손으로 만든 판정기 입력에 실제 judgeAsset을 돌린다(API-02·03이 판정기 결과를 그대로 주는지 보기 위해).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address, generateKeyPairSigner, getBase64Decoder, signBytes, type Address, type KeyPairSigner, type Transaction } from "@solana/kit";
import { judgeAsset, type JudgeInput } from "@ppr/judge";
import { DEPLOYED_REGISTRY_PROGRAM_ID, toHex } from "@ppr/core";
import { buildServer, type RelayServer } from "../src/server";
import type { AssetReader } from "../src/assets";
import type { Sender } from "../src/relay";

export const REGISTRY = address(DEPLOYED_REGISTRY_PROGRAM_ID);

/** 손으로 만든 판정기 입력을 체인처럼 돌려주는 가짜 읽기 */
export function fakeReader(admin: Address, inputs: JudgeInput[] = []): AssetReader & { inputs: Map<string, JudgeInput>; judgeCalls: number } {
  const inputs_ = new Map(inputs.map((i) => [i.asset.address, i]));
  const r = {
    inputs: inputs_,
    judgeCalls: 0,
    async holderOf(asset: string) { return inputs_.get(asset)?.asset.holder ?? null; },
    async judge(asset: string) {
      const input = inputs_.get(asset);
      if (!input) return null;
      r.judgeCalls++;
      return { result: judgeAsset(input), holder: input.asset.holder };
    },
    async find(f: { type?: number; idHash?: Uint8Array }) {
      return [...inputs_.values()]
        .filter((i) => (f.type === undefined || i.asset.assetType === f.type) && (!f.idHash || toHex(i.asset.idHash) === toHex(f.idHash)))
        .map((i) => i.asset.address)
        .sort();
    },
    async admin() { return admin; },
  };
  return r;
}

/** 서버가 체인에 보내려 한 거래를 모아 두는 가짜 보내기 */
export function fakeSender(): Sender & { sent: Transaction[] } {
  const sent: Transaction[] = [];
  return {
    sent,
    async send(tx: Transaction) {
      sent.push(tx);
      return "fakeSig" + sent.length;
    },
  };
}

export interface TestApp {
  app: RelayServer;
  dir: string;
  feePayer: KeyPairSigner;
  admin: KeyPairSigner;
  reader: ReturnType<typeof fakeReader>;
  sender: ReturnType<typeof fakeSender>;
}

export async function makeApp(inputs: JudgeInput[] = []): Promise<TestApp> {
  const dir = mkdtempSync(join(tmpdir(), "ppr-relay-"));
  const feePayer = await generateKeyPairSigner();
  const admin = await generateKeyPairSigner();
  const reader = fakeReader(admin.address, inputs);
  const sender = fakeSender();
  const app = await buildServer({ dataDir: dir, feePayer, registry: REGISTRY, reader, sender, cleanupTimer: false, logToStdout: false });
  return { app, dir, feePayer, admin, reader, sender };
}

const b64 = getBase64Decoder(); // 바이트 → base64 글자

/** 8.2절: challenge → 지갑 서명 → verify → 표 */
export async function login(app: RelayServer, who: KeyPairSigner): Promise<string> {
  const ch = await app.inject({ method: "POST", url: "/api/auth/challenge", payload: { wallet: who.address } });
  if (ch.statusCode !== 200) throw new Error(`challenge ${ch.statusCode} ${ch.body}`);
  const message = ch.json().message as string;
  const sig = await signBytes(who.keyPair.privateKey, new TextEncoder().encode(message));
  const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { wallet: who.address, signature: b64.decode(sig) } });
  if (v.statusCode !== 200) throw new Error(`verify ${v.statusCode} ${v.body}`);
  return v.json().token as string;
}

export const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

/** 시험용 시계를 offset초만큼 앞으로 (7-1번 탭 14.2절 PPR_TEST_NOW_OFFSET_SEC) */
export function setClockOffset(sec: number) {
  process.env.PPR_TEST_NOW_OFFSET_SEC = String(sec);
}

/** 판정기 입력 하나 (가동 60초, 판 하나, 기록 없음) */
export function assetInput(asset: string, holder: string, opts: { idHash?: Uint8Array; assetType?: number; now?: number } = {}): JudgeInput {
  const T = 1_764_547_200;
  return {
    asset: {
      address: asset, holder, assetType: opts.assetType ?? 1, idHash: opts.idHash ?? new Uint8Array(32).fill(7), registeredAt: T,
      versions: [{ startsAt: T, endsAt: 0, items: [{ code: 1, periodSec: 60 }] }],
    },
    records: [], issuers: new Map(), duplicates: [], history: [], now: opts.now ?? T + 630, slot: 1234,
  };
}
