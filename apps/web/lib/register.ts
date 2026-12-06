/**
 * 내 자산의 자산 등록(2판 M1, 2판 register_asset)과 SCR-07 보유자 등록 관리·가입 검토 승인의 계산과 보내기(4번 탭 SCR-04·SCR-07, P3 Task 7).
 * - 약속(주기·항목)은 2판에서 없어짐(ADR-0006). 자산 등록은 종류와 식별값 지문만.
 * - 식별값 지문은 브라우저가 @ppr/core idHash로 계산하고 지문만 거래에 넣는다. 실제 식별값은 어디로도 보내지 않는다.
 * - 자산 등록은 보유자 거래(중계 서버가 수수료·저장 비용을 냄). 누를 때마다 거래를 새로 만든다(PF-14, buildAndSendViaRelay).
 * - 보유자 등록·해지는 관리 열쇠 지갑이 직접 보낸다(P3-07, sendDirect). 등록 뒤 이름은 API-09로 넣고, 실패해도 등록은 된 것.
 */
import { getBase58Encoder, isAddress, type Address } from '@solana/kit';
import { fromHex, idHash, issuerNameHash, normalizeId, toHex, verifyIssuerName } from '@ppr/core';
import { ASSET_V2_DISCRIMINATOR, ASSET_V2_SIZE, asset2Pda } from '@ppr/registry-client';
import { LoginCancelledError, type RelayClient } from './api';
import { COPY } from './copy';
import { readIssuerV2, readRaw, type ReadRpc } from './chain';
import type { WebAddresses } from './config';
import {
  buildAndSendViaRelay,
  buildRegisterAssetTxV2,
  buildRegisterIssuerV2Tx,
  buildRevokeIssuerV2Tx,
  sendDirect,
  type OnStage,
  type TxCtx,
} from './tx';
import type { WalletPort } from './wallet';

/** 식별값 지문(소문자 16진수 64자). 표기 정리 뒤 비면 null(아직 입력 없음) */
export function idHashHexOf(assetType: number, rawId: string): string | null {
  if (normalizeId(rawId) === '') return null;
  return toHex(idHash(assetType, rawId));
}

/** 이름 길이 한도(중계 서버 API-09 NAME_MAX와 같음) */
export const NAME_MAX = 50;

const isWalletAddress = (s: string): s is Address => isAddress(s) && getBase58Encoder().encode(s).length === 32;

/** SCR-07 등록 입력. 주소 형식이 틀리면 badPubkey, 이름이 비었거나 50자를 넘으면 badName */
export function parseHolderInput(signer: string, name: string): { signer: Address; name: string } | { error: 'badPubkey' | 'badName' } {
  const s = signer.trim();
  if (!isWalletAddress(s)) return { error: 'badPubkey' };
  const n = name.trim();
  if (n.length < 1 || [...n].length > NAME_MAX) return { error: 'badName' };
  return { signer: s, name: n };
}

/** 같은 보유자가 같은 식별값(지문)으로 이미 등록한 2판 자산(["asset2", holder, id_hash])이 있으면 그 주소(서명 전에 막음). 없으면 null */
export async function findExistingAsset(rpc: ReadRpc, a: WebAddresses, holder: Address, hash: Uint8Array): Promise<Address | null> {
  const at = await asset2Pda(holder, hash, a.program);
  const raw = await readRaw(rpc, at);
  const ok = !!raw && raw.owner === a.program && raw.bytes.length === ASSET_V2_SIZE && ASSET_V2_DISCRIMINATOR.every((b, i) => raw.bytes[i] === b);
  return ok ? at : null;
}

/**
 * 내 자산의 자산 등록 단추(2판 M1): 지문을 계산해 2판 register_asset 거래를 새로 만들고(새 블록해시) 보유자가 서명해 중계 서버로 보냄.
 * 식별값은 브라우저 밖으로 나가지 않음(지문 32바이트만 거래에). 다시 부르면 새 거래(PF-14). 같은 식별값이면 자산 주소도 같아 두 번 만들어지지 않음
 */
export async function submitRegisterAsset(
  ctx: TxCtx, client: Pick<RelayClient, 'relay'>, wallet: WalletPort, p: { assetType: number; rawId: string }, onStage: OnStage,
): Promise<{ signature: string; asset: Address }> {
  const hash = idHash(p.assetType, p.rawId);
  const { signature, built } = await buildAndSendViaRelay(client, wallet, () => buildRegisterAssetTxV2(ctx, {
    holder: wallet.address, assetType: p.assetType, idHash: hash,
  }), onStage);
  return { signature, asset: built.asset };
}

/** 이미 Issuer 계정이 있어 새로 등록할 수 없음(다른 이름으로 등록됐거나 해지됨). 등록부는 같은 지갑을 다시 등록하지 못함 */
export class IssuerExistsError extends Error {
  constructor(public readonly signer: Address) {
    super(`이미 Issuer 계정이 있음: ${signer}`);
    this.name = 'IssuerExistsError';
  }
}

type DirectRpc = Parameters<typeof sendDirect>[0] & TxCtx['rpc'] & ReadRpc;

const SALT_HEX = /^[0-9a-f]{64}$/;

/**
 * 가입 검토 승인 뒤 보유자 등록(2판 M0 판정, ADR-0007): 2판 register_issuer를 관리 열쇠 지갑이 서명해 체인에 직접 보내고(P3-07),
 * 확정되면 API-09에 {pubkey, name, salt}를 넣음(서버가 체인 지문과 맞춰 봄). 소금·이름은 서버의 승인 응답(issuers.salt 하나)에서 옴.
 * 같은 소금·이름으로 이미 등록돼 있으면 거래 없이 이름만 다시 넣음(signature null). 다른 지문이거나 해지됐으면 IssuerExistsError.
 * 소금이 16진수 64자가 아니면 거래를 만들지 않고 RangeError
 */
export async function submitRegisterIssuerV2(
  ctx: { rpc: DirectRpc; addresses: WebAddresses }, client: RelayClient, wallet: WalletPort, p: { signer: Address; name: string; salt: string }, onStage: OnStage,
): Promise<{ signature: string | null; nameSaved: boolean; nameError?: unknown }> {
  if (!SALT_HEX.test(p.salt)) throw new RangeError('소금이 소문자 16진수 64자가 아님');
  const salt = fromHex(p.salt);
  const existing = await readIssuerV2(ctx.rpc, ctx.addresses, p.signer);
  let signature: string | null = null;
  if (existing) {
    if (existing.revokedAt !== 0n || !verifyIssuerName(p.name, salt, existing.nameHash)) throw new IssuerExistsError(p.signer);
  } else {
    const built = await buildRegisterIssuerV2Tx(ctx, { admin: wallet.address, signer: p.signer, nameHash: issuerNameHash(salt, p.name) });
    ({ signature } = await sendDirect(ctx.rpc, wallet, built, onStage));
  }
  try {
    await client.putIssuerName(p.signer, p.name, p.salt);
    return { signature, nameSaved: true };
  } catch (e) {
    return { signature, nameSaved: false, nameError: e };
  }
}

/** 이름 저장이 실패했을 때 보일 글: 로그인 서명을 닫았으면 그 이유를, 그 밖은 서버 문제 글을 보임(P3 사람 확인 24번) */
export function nameSaveErrorText(e: unknown): string {
  return e instanceof LoginCancelledError ? COPY.scr07.nameSaveCancelled : COPY.scr07.nameSaveFailed;
}

/** SCR-07 해지(2판 M2): 2판 revoke_issuer 하나를 관리 열쇠 지갑이 직접 보냄. 누를 때마다 새로 만듦 */
export async function submitRevokeIssuerV2(
  ctx: { rpc: DirectRpc; addresses: WebAddresses }, wallet: WalletPort, p: { signer: Address; reason: 1 | 2 | 3 }, onStage: OnStage,
): Promise<{ signature: string }> {
  const built = await buildRevokeIssuerV2Tx(ctx, { admin: wallet.address, signer: p.signer, reason: p.reason });
  return sendDirect(ctx.rpc, wallet, built, onStage);
}
