/**
 * 등록부 프로그램 2판의 주소 계산(ADR-0006, 설계서 9-1절 2의 새 재료). 재료 글자는 programs/registry/src/state.rs의 *_SEED와 같아야 한다(체인 통합 시험이 확인).
 * @ppr/core가 kit에 기대지 않게 여기에 둔다(판정 P1-R1).
 */
import {
  getAddressEncoder,
  getProgramDerivedAddress,
  type Address,
  type ReadonlyUint8Array,
} from '@solana/kit';
import { REGISTRY_PROGRAM_ADDRESS } from './generated';

const utf8 = (s: string) => new TextEncoder().encode(s);
const addr = (a: Address) => getAddressEncoder().encode(a);

async function pda(seeds: (Uint8Array | ReadonlyUint8Array)[], programAddress: Address): Promise<Address> {
  const [address] = await getProgramDerivedAddress({ programAddress, seeds });
  return address;
}

/** ["config2"] */
export function config2Pda(programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('config2')], programAddress);
}

/** ["issuer2", signer] */
export function issuer2Pda(signer: Address, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('issuer2'), addr(signer)], programAddress);
}

/** ["asset2", holder, id_hash]. idHash는 32바이트(@ppr/core idHash) */
export function asset2Pda(holder: Address, idHash: Uint8Array, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  if (idHash.length !== 32) throw new Error(`id_hash는 32바이트여야 함: ${idHash.length}`);
  return pda([utf8('asset2'), addr(holder), idHash], programAddress);
}

/** ["doc", asset, doc_type u16 LE]: 문서 카운터(다음 순번) */
export function docCounterPda(asset: Address, docType: number, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  if (!Number.isInteger(docType) || docType < 0 || docType > 0xffff) throw new RangeError(`docType: 0..65535 범위의 정수여야 함: ${docType}`);
  return pda([utf8('doc'), addr(asset), Uint8Array.of(docType & 0xff, docType >> 8)], programAddress);
}

/** ["authority"]: SAS 발급 권한·양식의 권한자(ADR-0006) */
export function authorityPda(programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('authority')], programAddress);
}

/** ["link", old_asset]: 자산 잇기(Task C2) */
export function linkPda(oldAsset: Address, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('link'), addr(oldAsset)], programAddress);
}

/** 업그레이드 가능 로더(BPFLoaderUpgradeable). 배포한 프로그램의 ProgramData 계정 주소의 재료 프로그램 */
export const BPF_LOADER_UPGRADEABLE_ADDRESS = 'BPFLoaderUpgradeab1e11111111111111111111111' as Address<'BPFLoaderUpgradeab1e11111111111111111111111'>;

/** 프로그램의 ProgramData 계정: 로더 아래 [program]. init_config가 업그레이드 권한자를 확인하려고 받음 */
export function programDataPda(programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([addr(programAddress)], BPF_LOADER_UPGRADEABLE_ADDRESS);
}

/** ["attester"]: SAS 발급 권한의 유일한 서명자(ADR-0001) */
export function attesterPda(programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('attester')], programAddress);
}

/** 계정 크기(구분값 8 포함, state.rs 시험이 고정). 보증금 계산과 걸러 읽기의 dataSize */
export const CONFIG_V2_SIZE = 136;
export const ISSUER_V2_SIZE = 154;
export const ASSET_V2_SIZE = 81;
export const DOC_COUNTER_SIZE = 78;
/** 문서 카운터에서 asset 칸(구분값 바로 뒤)과 doc_type 칸이 시작하는 바이트. 걸러 읽기의 memcmp offset */
export const DOC_COUNTER_ASSET_OFFSET = 8;
export const DOC_COUNTER_DOC_TYPE_OFFSET = 40;
/** 자산 잇기 계정 ["link", old_asset](state.rs 시험이 고정). AssetV2와 같은 81바이트라 걸러 읽을 때는 구분값도 볼 것 */
export const ASSET_LINK_SIZE = 81;
/** 잇기 계정에서 old_asset(구분값 바로 뒤)과 new_asset이 시작하는 바이트. 새 자산 쪽에서 "어디서 이어졌나"를 걸러 읽는 memcmp offset */
export const ASSET_LINK_OLD_ASSET_OFFSET = 8;
export const ASSET_LINK_NEW_ASSET_OFFSET = 40;
