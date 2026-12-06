import type { Address } from '@solana/kit';
import { attesterPda, config2Pda, fetchConfigV2 } from '@ppr/registry-client';
import type { RelayRpc } from './relay';

/** 2판 설정(ConfigV2): 관리 열쇠, 발급 권한, 새 원본의 양식(ADR-0006) */
export type ChainConfig = { admin: Address; credential: Address; schema: Address; attester: Address; program: Address };

/** 체인의 설정 계정(["config2"])을 한 번 읽어 둠. 읽기에 실패하면 저장하지 않고 다음에 다시 읽음 */
export function chainConfigReader(rpc: RelayRpc, program: Address): () => Promise<ChainConfig> {
  let cached: Promise<ChainConfig> | null = null;
  return () => {
    if (!cached) {
      cached = (async () => {
        const acct = (await fetchConfigV2(rpc, await config2Pda(program), { commitment: 'confirmed' })).data;
        return { admin: acct.admin, credential: acct.credential, schema: acct.schema, attester: await attesterPda(program), program };
      })();
      cached.catch(() => { cached = null; });
    }
    return cached;
  };
}
