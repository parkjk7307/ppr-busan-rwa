/**
 * pnpm snapshot:sas — 개발망의 증명 규격(SAS) 프로그램 계정과 그 ProgramData 계정만 읽어 chain/sas-snapshot.json(surfpool 스냅샷 형식)으로 씀.
 * 시험용 체인은 이것만 미리 올린 채 --offline으로 떠서 개발망의 우리 계정(config 등)을 가져오지 않는다(DECISIONS.md D-26).
 * 공개 프로그램 바이트뿐. SAS가 개발망에서 업그레이드되면 다시 만들 것.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { address, getAddressDecoder } from '@solana/kit';
import { SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS } from 'sas-lib';
import { getRpc } from './lib/env';
import { retryingRpc } from '@ppr/chain';

const DEVNET = 'https://api.devnet.solana.com';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const rpc = retryingRpc(getRpc(DEVNET));
  const get = async (a: string) => {
    const r = await rpc.getAccountInfo(address(a), { encoding: 'base64', commitment: 'finalized' }).send();
    if (!r.value) throw new Error(`개발망에 ${a} 계정이 없음`);
    return { slot: r.context.slot, v: r.value };
  };
  const prog = await get(SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS);
  const progBytes = Buffer.from(prog.v.data[0], 'base64');
  // 업그레이드 가능 프로그램 계정: 구분값 4바이트(2) ‖ ProgramData 주소 32바이트
  const programData = getAddressDecoder().decode(progBytes.subarray(4, 36));
  const pd = await get(programData);
  const entry = (x: Awaited<ReturnType<typeof get>>['v']) => ({
    lamports: Number(x.lamports), owner: x.owner, executable: x.executable, rentEpoch: 0, data: x.data[0], parsedData: null,
  });
  const snap = { [SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS]: entry(prog.v), [programData]: entry(pd.v) };
  mkdirSync(join(ROOT, 'chain'), { recursive: true });
  writeFileSync(join(ROOT, 'chain', 'sas-snapshot.json'), JSON.stringify(snap, null, 2) + '\n');
  console.log(`저장: chain/sas-snapshot.json (프로그램 ${SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS}, ProgramData ${programData}, 슬롯 ${Math.max(Number(prog.slot), Number(pd.slot))}, ProgramData ${Buffer.from(pd.v.data[0], 'base64').length}바이트)`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
