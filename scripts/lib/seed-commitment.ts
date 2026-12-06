/**
 * pnpm seed --change-commitment (P4-07, D-100 길 ①의 준비). 시험용 체인에서 확인하고,
 * 개발망은 사람이 정할 때까지 --i-confirm-devnet 없이는 아무것도 보내지 않음.
 * changeCommitmentRun의 순서(Task 4 리뷰): ① 대상마다 읽기만 함(보유자·자산·판 수) 하고 바뀔 내용을 모두 보임 → ② 4판인 대상이 있으면 멈춤(6008) →
 * ③ 체인 문(changeCommitmentGate)을 한 번 지남(바뀔 것이 없어도, 보유자 등록이나 자산 등록이 모자라도) → ④ 바뀔 것만 보유자 열쇠로 change_commitment를 보냄.
 * 등록(register_issuer·register_asset), 이름 넣기, 기록 올리기는 이 명령이 하지 않음
 */
import type { Address, Instruction, KeyPairSigner } from '@solana/kit';
import { MAX_VERSIONS } from '@ppr/core';
import { fetchMaybeAsset, fetchMaybeIssuer, getChangeCommitmentInstruction } from '@ppr/registry-client/v1';
import { COMMITMENT } from './env';
import { MAX_VERSIONS_REFUSAL, changeCommitmentGate, changeCommitmentPreview, commitmentChange, currentItems, issuerState, type PlanItem } from './seed-plan';

type Rpc = Parameters<typeof fetchMaybeAsset>[0];
export type CommitmentCtx = {
  cluster: string;
  rpc: Rpc;
  /** 납부자(수수료 열쇠)가 서명하고 보냄. holder는 signers로 */
  sendIx: (ixs: Instruction[], signers: KeyPairSigner[]) => Promise<unknown>;
};
export type CommitmentTarget = { label: string; holder: KeyPairSigner; asset: Address; issuer?: Address; planned: PlanItem[] };

export async function changeCommitmentRun(
  c: CommitmentCtx,
  p: { targets: CommitmentTarget[]; confirmDevnet: boolean; log?: (m: string) => void; beforeSend?: () => Promise<void> },
): Promise<{ changed: number }> {
  const log = p.log ?? console.log;
  const cfg = { commitment: COMMITMENT };
  const todo: { t: CommitmentTarget; items: { code: number; periodSec: number }[]; versionCount: number }[] = [];
  const full: string[] = [];
  // ① 읽기만 함
  for (const t of p.targets) {
    if (t.issuer) {
      const st = issuerState(await fetchMaybeIssuer(c.rpc, t.issuer, cfg));
      if (st !== 'active') {
        log(`  ${t.label}: 보유자가 ${st === 'none' ? '등록되지 않음' : '해지됨'}: 이 명령은 등록하지 않으므로 건너뜀`);
        continue;
      }
    }
    const acc = await fetchMaybeAsset(c.rpc, t.asset, cfg);
    if (!acc.exists) {
      log(`  ${t.label}: 자산이 아직 등록되지 않음: 이 명령은 등록하지 않으므로 건너뜀`);
      continue;
    }
    const items = commitmentChange(acc.data, t.planned);
    if (items === null) {
      log(`  ${t.label}: 지금 약속이 계획과 같아 보내지 않음`);
      continue;
    }
    log(changeCommitmentPreview({ cluster: c.cluster, asset: t.asset, versionCount: acc.data.versionCount, current: currentItems(acc.data), planned: items }));
    if (acc.data.versionCount >= MAX_VERSIONS) full.push(`${t.label}: ${MAX_VERSIONS_REFUSAL}`);
    todo.push({ t, items, versionCount: acc.data.versionCount });
  }
  // ② 4판인 대상이 있으면 아무것도 보내지 않고 멈춤
  if (full.length > 0) throw new Error(full.join('\n'));
  // ③ 문은 한 번, 바뀔 것이 없어도 지남
  const gate = changeCommitmentGate({ cluster: c.cluster, confirmDevnet: p.confirmDevnet });
  if (gate === 'refuse') throw new Error(`이 체인(${c.cluster})에서는 약속 변경을 하지 않음. 아무것도 보내지 않음`);
  if (gate === 'needConfirm') {
    throw new Error(`사람이 정해야 함(D-100): 위 내용은 개발망(${c.cluster})에 올라가면 되돌릴 수 없음. 정해졌다면 --i-confirm-devnet을 더해 다시 돌릴 것. 아무것도 보내지 않음`);
  }
  if (todo.length === 0) {
    log('바꿀 약속이 없어 아무것도 보내지 않음');
    return { changed: 0 };
  }
  // ④ 바뀔 것만 보냄
  await p.beforeSend?.();
  for (const { t, items, versionCount } of todo) {
    await c.sendIx([getChangeCommitmentInstruction({ holder: t.holder, asset: t.asset, items })], [t.holder]);
    log(`  ${t.label}: 약속 변경을 보냄(판 ${versionCount} → 판 ${versionCount + 1})`);
  }
  return { changed: todo.length };
}

export type CommitmentStepResult = 'unchanged' | 'changed';

/** 자산 하나(보유자 계정 확인 없이)에 changeCommitmentRun을 부름 */
export async function changeCommitmentStep(
  c: CommitmentCtx, p: { holder: KeyPairSigner; asset: Address; planned: PlanItem[]; confirmDevnet: boolean; log?: (m: string) => void },
): Promise<CommitmentStepResult> {
  const acc = await fetchMaybeAsset(c.rpc, p.asset, { commitment: COMMITMENT });
  if (!acc.exists) throw new Error(`자산 ${p.asset}이 없어 약속을 바꿀 수 없음`);
  const r = await changeCommitmentRun(c, { targets: [{ label: `자산 ${p.asset}`, holder: p.holder, asset: p.asset, planned: p.planned }], confirmDevnet: p.confirmDevnet, log: p.log });
  return r.changed > 0 ? 'changed' : 'unchanged';
}
