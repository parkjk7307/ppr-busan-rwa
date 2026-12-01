// 서명자 목록 바꾸기(CH-07)와 기록 올리기(CH-06) 명령의 인자를 한곳(core)에서 만드는지 (CLAUDE.md 7절, 7-1번 탭 4.3·5.3·5.4절).
// core는 sas-lib에 의존하지 않으므로, sas-lib의 명령 함수 대신 받은 인자를 그대로 적어 두는 가짜 함수를 넘겨 본다.
import { describe, expect, it } from "vitest";
import { createNoopSigner, getAddressEncoder, type Address, type Instruction } from "@solana/kit";
import {
  RECORD_EXPIRY, encodeRecordData, instructionDisc, issuerPda, nameHash, recordAttestationArgs, recordNonce,
  registerHolderIxs, revokeHolderIxs, toHex, type SasBuilders,
} from "../src/index";

const PROGRAM = "6fHNcHdSQZsAw5Fd4vqLt1YpukxSSy7GCoCj4djEaNku" as Address;
const ADMIN = "2CNjhV8m7qvsVrEVKb217QTokK4jdLaGBJGrx8aCareP" as Address;
const CONFIG = "EBqv54HKMawDAooyqS4uktgTJUNiGBLjr4aZBj7BeV41" as Address;
const CREDENTIAL = "KUjsHqUK6hyCezggFsbdtGEKukUQGJVf1xKgVFuPre6" as Address;
const SCHEMAS = ["ABQw1iewhuwHQhGdiv7zJwor4nDd8uHqSfutAr6s2jUV", "9gjqft8ssjvx8RW5RSBKMkdNjQ6KkXkURm7YgrFJWDDx", "5XtjJPnUrjxYvTUuZvtsaoDSMVdCpyftRJJT71uiBH6h"] as Address[];
const A = "C4NB5JPd45ZPCJiyCjmZaNEw7FQyJDteMm1gw9CAc4ek" as Address;
const B = "BK4RxrCCjqSJELUpk7WZp1Z27MYQYyqst21QJr5m3hRS" as Address;
const C = "9rhJjRz8GkpZoXim2HAdY2mjT9Eomtn1RbNj6F2Zyyqi" as Address;
const SAS = "22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG" as Address;

/** 받은 인자를 data 대신 들고 있는 가짜 명령 */
const fakeSas: SasBuilders = {
  getChangeAuthorizedSignersInstruction: (input) => ({ programAddress: SAS, changeSigners: input }) as unknown as Instruction,
};
const argsOf = (ix: Instruction) => (ix as unknown as { changeSigners: { payer: { address: Address }; authority: { address: Address }; credential: Address; signers: Address[] } }).changeSigners;
const discOf = (ix: Instruction) => toHex(Uint8Array.from(ix.data ?? []).slice(0, 8));

describe("보유자 등록·해지의 명령 묶기 (7-1번 탭 4.3절, 5.4절)", () => {
  const admin = createNoopSigner(ADMIN);
  const ctx = { programId: PROGRAM, admin, payer: admin, config: CONFIG, credential: CREDENTIAL, sas: fakeSas };

  it("등록: register_issuer(CH-01) 다음 서명자 목록 바꾸기(CH-07). 새 목록은 지금 목록에 등록할 공개키를 끝에 더한 전체 (이미 있으면 한 번만)", async () => {
    const ixs = await registerHolderIxs({ ...ctx, currentSigners: [A, C] }, B, nameHash("모의 선사 B"));
    expect(ixs).toHaveLength(2);
    expect(ixs[0].programAddress).toBe(PROGRAM);
    expect(discOf(ixs[0])).toBe(toHex(instructionDisc("register_issuer")));
    expect(ixs[0].accounts?.[3].address).toBe(await issuerPda(PROGRAM, B));
    const a = argsOf(ixs[1]);
    expect(a.signers).toEqual([A, C, B]);
    expect(a.credential).toBe(CREDENTIAL);
    expect(a.payer.address).toBe(ADMIN);
    expect(a.authority.address).toBe(ADMIN);
    expect(argsOf((await registerHolderIxs({ ...ctx, currentSigners: [B, A] }, B, nameHash("x")))[1]).signers).toEqual([A, B]);
  });

  it("해지: 서명자 목록 바꾸기(CH-07) 다음 revoke_issuer(CH-02). 새 목록은 지금 목록에서 그 공개키만 뺀 전체", async () => {
    const ixs = await revokeHolderIxs({ ...ctx, currentSigners: [A, B, C] }, B, 3);
    expect(ixs).toHaveLength(2);
    expect(argsOf(ixs[0]).signers).toEqual([A, C]);
    expect(ixs[1].programAddress).toBe(PROGRAM);
    expect(discOf(ixs[1])).toBe(toHex(instructionDisc("revoke_issuer")));
    expect(Array.from(ixs[1].data ?? []).slice(8)).toEqual([3]);
    expect(ixs[1].accounts?.[2].address).toBe(await issuerPda(PROGRAM, B));
  });
});

describe("기록 올리기 명령의 인자 (7-1번 탭 5.3절 1·2·4·6번)", () => {
  it("nonce = recordNonce(...), schema = schemas[item − 1], 자료 = encodeRecordData(...), 만료 = RECORD_EXPIRY", () => {
    const doc = new Uint8Array(32).fill(5);
    const r = recordAttestationArgs({ credential: CREDENTIAL, schemas: SCHEMAS, asset: A, item: 2, version: 1, period: 7, correction: 1, signer: B, docHash: doc, reason: 2 });
    const ab = (x: Address) => Uint8Array.from(getAddressEncoder().encode(x));
    expect(toHex(r.nonce)).toBe(toHex(recordNonce(ab(A), 2, 1, 7, 1, ab(B))));
    expect(toHex(Uint8Array.from(getAddressEncoder().encode(r.nonceAddress)))).toBe(toHex(r.nonce));
    expect(r.credential).toBe(CREDENTIAL);
    expect(r.schema).toBe(SCHEMAS[1]);
    expect(toHex(r.data)).toBe(toHex(encodeRecordData({ asset: ab(A), version: 1, period: 7, correction: 1, docHash: doc, reason: 2 })));
    expect(r.expiry).toBe(RECORD_EXPIRY);
    expect(() => recordAttestationArgs({ credential: CREDENTIAL, schemas: SCHEMAS, asset: A, item: 4, version: 0, period: 0, correction: 0, signer: B, docHash: doc, reason: 0 })).toThrow();
  });
});
