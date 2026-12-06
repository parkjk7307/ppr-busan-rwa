/**
 * 등록부 프로그램의 주소 계산(7-1번 4.1절의 "주소의 재료", ADR-0001의 attester, init_config가 받는 ProgramData).
 * 7-1번 2.1절은 packages/core/src/addresses.ts에 두지만, @ppr/core가 kit에 기대지 않게 여기에 둔다(판정 P1-R1).
 * 재료 글자는 programs/registry/src/state.rs의 *_SEED와 같아야 한다(체인 통합 시험이 확인).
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

/** ["config"] */
export function configPda(programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('config')], programAddress);
}

/** ["issuer", signer] */
export function issuerPda(signer: Address, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('issuer'), addr(signer)], programAddress);
}

/** ["asset", holder, id_hash]. idHash는 32바이트(@ppr/core idHash) */
export function assetPda(holder: Address, idHash: Uint8Array, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  if (idHash.length !== 32) throw new Error(`id_hash는 32바이트여야 함: ${idHash.length}`);
  return pda([utf8('asset'), addr(holder), idHash], programAddress);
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

/** ["record_time", attestation]: 기록 시각 계정(ADR-0003). create_record가 기록과 같은 거래에서 만든다 */
export function recordTimePda(attestation: Address, programAddress: Address = REGISTRY_PROGRAM_ADDRESS): Promise<Address> {
  return pda([utf8('record_time'), addr(attestation)], programAddress);
}

/** 자산 계정의 크기(구분값 8 포함, state.rs 시험이 226으로 고정). 보증금 계산용 */
export const ASSET_SIZE = 226;

/** 기록 시각 계정의 크기(구분값 8 포함). 걸러 읽기의 dataSize */
export const RECORD_TIME_SIZE = 87;
/** 기록 시각 계정에서 asset 칸이 시작하는 바이트(구분값 바로 뒤). 걸러 읽기의 memcmp offset */
export const RECORD_TIME_ASSET_OFFSET = 8;
