// 7-1번 탭 9.2절 lib/tx.ts: buildRecordTx, buildRegisterAssetTx, buildRegisterIssuerTx, buildRevokeIssuerTx, sendViaRelay.
// 명령 만들기는 @ppr/core(등록부)와 sas-lib(증명 규격)의 함수만 쓰고, 여기서는 거래로 묶기만 한다.
// - 기록 올리기·자산 등록: 수수료 납부자와 payer 자리를 중계 서버 공개키로 두고, 보유자만 서명한 미완성 거래를 base64로 서버에 보냄(5.3절).
// - 보유자 등록·해지: 관리 열쇠 지갑이 수수료까지 내고 직접 보냄. 중계 서버를 거치지 않음(13.1절 S-05).
// - 약속 변경(CH-05, W9-1): 보유자가 서명하고 수수료는 중계 서버가 냄(5.3절 끝 "약속 변경도 7~9번과 같은 방식"). 계정을 새로 만들지 않음.
import {
  appendTransactionMessageInstructions, compileTransaction, createNoopSigner, createTransactionMessage, getBase64Decoder,
  getSignatureFromTransaction, getTransactionDecoder, getTransactionEncoder, pipe, setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash, type Address, type Instruction, type Signature,
} from "@solana/kit";
import { fetchCredential, getChangeAuthorizedSignersInstruction, getCreateAttestationInstruction } from "sas-lib";
import {
  assetPda, changeCommitmentIx, encodeRecordData, issuerPda, registerAssetIx, registerIssuerIx, revokeIssuerIx, type ConfigAccount, type Item,
} from "@ppr/core";
import { PROGRAM_ID } from "./config";
import { addrBytes, bytesAddr, configPdaAddress, recordAddress, rpc } from "./chain";
import { api } from "./api";

/** 중계 서버의 수수료용 공개키. 서버가 알려 주는 주소가 5번 탭에 없어 빌드할 때의 환경 변수로 받는다 (보고서 참고) */
export const RELAY_FEE_PAYER = (process.env.NEXT_PUBLIC_RELAY_FEE_PAYER || "") as Address;

/** 메시지를 만들어 서명 자리가 빈 거래의 바이트로 바꿈. 지갑이 자기 자리만 채운다 */
async function compile(feePayer: Address, ixs: Instruction[]): Promise<Uint8Array> {
  const { value: bh } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  return Uint8Array.from(getTransactionEncoder().encode(compileTransaction(msg)));
}

function requireRelayPayer(): Address {
  if (!RELAY_FEE_PAYER) throw new Error("서버의 수수료 공개키(NEXT_PUBLIC_RELAY_FEE_PAYER)가 설정되지 않아 거래를 만들 수 없습니다. 화면을 빌드할 때 이 값을 넣으세요.");
  return RELAY_FEE_PAYER;
}

export interface RecordTxArgs {
  config: ConfigAccount;
  holder: Address;
  asset: Address;
  item: number;
  version: number;
  period: number;
  correction: number;
  docHash: Uint8Array;
  reason: number;
}

/** 7-1번 탭 5.3절의 1~7번. 만료는 0 (W0 6번에서 받아들여짐, constants.ts FAR_EXPIRY 참고) */
export async function buildRecordTx(a: RecordTxArgs): Promise<{ wire: Uint8Array; attestation: Address; nonce: Uint8Array; data: Uint8Array }> {
  const payer = requireRelayPayer();
  const { address: attestation, nonce } = await recordAddress(a.config, a.asset, a.item, a.version, a.period, a.correction, a.holder);
  const schema = a.config.schemas[a.item - 1];
  const data = encodeRecordData({ asset: addrBytes(a.asset), version: a.version, period: a.period, correction: a.correction, docHash: a.docHash, reason: a.reason });
  const ix = getCreateAttestationInstruction({
    payer: createNoopSigner(payer), authority: createNoopSigner(a.holder), credential: a.config.credential, schema, attestation,
    nonce: bytesAddr(nonce), data, expiry: 0,
  });
  return { wire: await compile(payer, [ix as Instruction]), attestation, nonce, data };
}

/** CH-04 자산 등록. 보유자가 서명하고 중계 서버가 계정 비용을 냄 */
export async function buildRegisterAssetTx(a: { holder: Address; assetType: number; idHash: Uint8Array; items: Item[] }): Promise<{ wire: Uint8Array; asset: Address }> {
  const payer = requireRelayPayer();
  const asset = await assetPda(PROGRAM_ID, a.holder, a.idHash);
  const ix = registerAssetIx({ programId: PROGRAM_ID, holder: a.holder, payer, asset, assetType: a.assetType, idHash: a.idHash, items: a.items });
  return { wire: await compile(payer, [ix]), asset };
}

/** CH-05 약속 변경 (AST-02). 보유자가 서명하고 중계 서버가 수수료를 냄. 지금 판에 끝 시각을 적고 새 판을 덧붙임(체인이 함) */
export async function buildChangeCommitmentTx(a: { holder: Address; asset: Address; items: Item[] }): Promise<{ wire: Uint8Array }> {
  const payer = requireRelayPayer();
  const ix = changeCommitmentIx({ programId: PROGRAM_ID, holder: a.holder, asset: a.asset, items: a.items });
  return { wire: await compile(payer, [ix]) };
}

/** ISS-01: register_issuer(CH-01)와 서명자 목록 바꾸기(CH-07)를 한 거래로 (7-1번 탭 4.3절). 관리 열쇠가 수수료와 비용을 냄 */
export async function buildRegisterIssuerTx(a: { config: ConfigAccount; admin: Address; signer: Address; nameHash: Uint8Array }): Promise<{ wire: Uint8Array; issuer: Address }> {
  const cred = await fetchCredential(rpc, a.config.credential, { commitment: "confirmed" });
  const issuer = await issuerPda(PROGRAM_ID, a.signer);
  const admin = createNoopSigner(a.admin);
  const ixs: Instruction[] = [
    registerIssuerIx({ programId: PROGRAM_ID, admin: a.admin, payer: a.admin, config: await configPdaAddress(), issuer, signer: a.signer, nameHash: a.nameHash }),
    getChangeAuthorizedSignersInstruction({
      payer: admin, authority: admin, credential: a.config.credential,
      signers: [...cred.data.authorizedSigners.filter((s) => s !== a.signer), a.signer],
    }) as Instruction,
  ];
  return { wire: await compile(a.admin, ixs), issuer };
}

/** ISS-02: 서명자 목록 바꾸기(CH-07)와 revoke_issuer(CH-02)를 한 거래로 */
export async function buildRevokeIssuerTx(a: { config: ConfigAccount; admin: Address; signer: Address; reason: number }): Promise<{ wire: Uint8Array; issuer: Address }> {
  const cred = await fetchCredential(rpc, a.config.credential, { commitment: "confirmed" });
  const issuer = await issuerPda(PROGRAM_ID, a.signer);
  const admin = createNoopSigner(a.admin);
  const ixs: Instruction[] = [
    getChangeAuthorizedSignersInstruction({
      payer: admin, authority: admin, credential: a.config.credential,
      signers: cred.data.authorizedSigners.filter((s) => s !== a.signer),
    }) as Instruction,
    revokeIssuerIx({ programId: PROGRAM_ID, admin: a.admin, config: await configPdaAddress(), issuer, reason: a.reason }),
  ];
  return { wire: await compile(a.admin, ixs), issuer };
}

const b64 = getBase64Decoder(); // 바이트 → base64 글자

/** 지갑이 서명한 거래에 그 지갑의 서명이 들어 있는지 확인 (지갑이 서명 없이 돌려주는 경우를 막음) */
export function assertSignedBy(wire: Uint8Array, signer: Address) {
  const tx = getTransactionDecoder().decode(wire);
  if (!tx.signatures[signer]) throw new Error("지갑이 서명하지 않은 거래를 돌려주었습니다. 지갑에서 다시 서명하세요.");
}

/** API-01로 보냄. 서버가 수수료 서명을 더해 보내고 확정을 기다린 뒤 거래 번호를 돌려줌 */
export async function sendViaRelay(signedWire: Uint8Array): Promise<string> {
  const { signature } = await api.relay(b64.decode(signedWire));
  return signature;
}

/** 관리 열쇠가 직접 보냄 (S-05). 거래 번호는 첫 서명(수수료 납부자 = 관리 열쇠) */
export async function sendDirect(signedWire: Uint8Array): Promise<string> {
  const tx = getTransactionDecoder().decode(signedWire);
  const signature = getSignatureFromTransaction(tx);
  await rpc.sendTransaction(b64.decode(signedWire) as Parameters<typeof rpc.sendTransaction>[0], { encoding: "base64", preflightCommitment: "confirmed" }).send();
  return signature as Signature;
}
