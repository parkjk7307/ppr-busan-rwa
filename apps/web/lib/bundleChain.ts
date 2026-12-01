// SCR-09 묶음 대조의 체인 읽기 부분 (7-1번 탭 15.3절 ①⑤). SCR-08이 전달함에서 받은 묶음을 대조할 때도 같은 함수를 쓴다(14.4절 ④).
// ① 자산 주소로 judge의 load를 불러 그 자산의 기록 전체를 체인에서 직접 읽음. 서버를 쓰지 않음.
// ⑤ 정정된 기록과 정정 기록은 각각 한 줄로 보이고 상태 표시(4번 탭 3.2절)를 붙임.
import type { Address } from "@solana/kit";
import type { ParsedBundle } from "@ppr/core";
import { judgeAsset, loadJudgeInput, signerFlags, type Flag, type Rule } from "@ppr/judge";
import { attestationFromNonce, getConfig, rpc } from "./chain";
import { PROGRAM_ID } from "./config";
import { compareBundle, type BundleCompare } from "./bundleVerify";

export type RecordStatus = { kind: "valid" } | { kind: "corrected" } | { kind: "out"; rule: Rule };

export interface BundleCheck {
  compare: BundleCompare;
  /** 기록 주소 → 상태 (유효, 정정됨, 규칙 밖) */
  status: Map<string, RecordStatus>;
  /** 기록 주소 → 덧붙는 표시 (해지된 보유자, 유출 분쟁) */
  flags: Map<string, Flag[]>;
  /** 읽은 블록의 시각 */
  now: number;
  slot: number;
}

export async function checkBundleOnChain(asset: Address, parsed: ParsedBundle): Promise<BundleCheck> {
  const config = await getConfig();
  // 닫힌 기록 찾기는 하지 않음 (대조할 기록은 지금 체인에 있는 기록이다)
  const input = await loadJudgeInput(rpc, { programId: PROGRAM_ID, asset, config, closed: false });
  const judged = judgeAsset(input);
  const outRule = new Map(judged.outOfRuleRecords.map((r) => [r.record, r.rule]));
  const status = new Map<string, RecordStatus>();
  const flags = new Map<string, Flag[]>();
  for (const r of input.records) {
    const later = input.records.some((x) => x.signer === r.signer && x.item === r.item && x.version === r.version && x.period === r.period && x.correction > r.correction);
    const rule = outRule.get(r.address);
    status.set(r.address, rule ? { kind: "out", rule } : later || r.correction > 0 ? { kind: "corrected" } : { kind: "valid" });
    flags.set(r.address, signerFlags(input.issuers.get(r.signer), input.now));
  }
  const compare = await compareBundle(asset, input.records, parsed, (m) => attestationFromNonce(config, m.item, m.nonce));
  return { compare, status, flags, now: input.now, slot: input.slot };
}
