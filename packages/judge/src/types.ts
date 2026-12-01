// 7-1번 탭 2.1절 types.ts: 판정기의 입력과 출력의 형식.
// 입력은 7-1번 탭 6.1절, 출력은 5번 탭 3.4절(판정 결과)을 따른다.
// 주소는 base58 글자로 다룬다. 판정기는 체인을 읽지 않는 순수한 계산이라 @solana/kit의 형식에 기대지 않는다.
import type { Commitment, IssuerAccount } from "@ppr/core";

/** base58 주소 글자 */
export type Addr = string;

/** 7-1번 탭 6.1절 asset */
export interface JudgeAsset {
  address: Addr;
  holder: Addr;
  assetType: number;
  idHash: Uint8Array;
  registeredAt: number;
  versions: Commitment[]; // 약속 판. 0판부터 차례로
}

/** 7-1번 탭 6.1절 RecordRow. 기록 계정 한 개 */
export interface RecordRow {
  address: Addr;
  signer: Addr;
  schema: Addr;
  /** 기록이 올라간 시각(블록 시각). 지금 있는 계정을 만든 거래의 블록 시각 (load.ts 참고) */
  createdAt: number;
  /** schema가 config.schemas의 몇 번째인지로 정함(1부터). 설정에 없는 양식이면 0 */
  item: number;
  version: number;
  period: number;
  correction: number;
  docHash: Uint8Array;
  reason: number;
}

/** 서명자 정보 가운데 판정기가 쓰는 칸 (5번 탭 1.2절 서명자 정보) */
export type IssuerInfo = Pick<IssuerAccount, "revokedAt" | "revokeReason">;

/** JDG-04: 같은 식별값 해시를 가진 자산 */
export interface DuplicateRow {
  asset: Addr;
  registeredAt: number;
}

/**
 * 기록 주소 하나에서 일어난 일 (7-1번 탭 6.5절, DECISIONS.md D-11).
 * create: 증명 규격의 기록 만들기 명령이 성공함. close: 기록 닫기 명령이 성공함.
 */
export interface RecordEvent {
  kind: "create" | "close";
  at: number; // 그 거래의 블록 시각
  signature: string;
}

/**
 * 기록 주소 하나의 거래 이력과, 그 주소가 어느 주기 자리인지(recordNonce의 재료).
 * 지금 있는 기록의 주소와, 유효한 기록이 없는 끝난 주기마다 계산한 주소(closedProbes)를 담는다.
 */
export interface RecordHistory {
  address: Addr;
  signer: Addr;
  item: number;
  version: number;
  period: number;
  correction: number;
  events: RecordEvent[];
}

/** 7-1번 탭 6.1절 JudgeInput. history는 6.5절(D-11로 필수)을 위해 더한 칸 */
export interface JudgeInput {
  asset: JudgeAsset;
  records: RecordRow[]; // 그 자산 주소를 담은 기록 전부
  issuers: Map<Addr, IssuerInfo>; // 기록에 나온 서명자들의 서명자 정보
  duplicates: DuplicateRow[];
  history: RecordHistory[];
  now: number; // 현재 시각. 읽은 블록의 시각 (0번 탭 ⑫)
  slot: number;
}

/** 5번 탭 3.4절 flags. unknownValue는 요약값을 뺀 결정으로 없음 (점검 보고서 B-5) */
export type Flag = "revokedSigner" | "leakDispute" | "closed";
/** 출력에서 표시를 늘어놓는 순서 (5번 탭 3.4절의 표 순서) */
export const FLAG_ORDER: readonly Flag[] = ["revokedSigner", "leakDispute", "closed"];

/** 어긴 규칙 번호 (1번 탭 5.1절) */
export type Rule = "RULE-03" | "RULE-04";

export interface ItemSummary {
  item: number;
  periodSec: number;
  due: number;
  records: number;
  lastRecordAt: number | null;
}

export interface PeriodRow {
  item: number;
  version: number;
  index: number;
  endsAt: number;
  record: Addr | null;
  createdAt: number | null;
  signer: Addr | null;
  hasDoc: boolean;
  corrected: boolean;
  flags: Flag[];
}

/** 5번 탭 3.4절 outOfRuleRecords 한 줄. 줄의 모양은 문서에 없어 정함 (점검 보고서 A-14) */
export interface OutOfRuleRow {
  record: Addr;
  item: number;
  version: number;
  index: number;
  signer: Addr;
  createdAt: number;
  rule: Rule;
}

/** 5번 탭 3.4절 판정 결과. 열쇠의 순서도 이 순서로 고정 */
export interface JudgeResult {
  asset: Addr;
  assetType: number;
  registeredAt: number;
  computedAt: number;
  slot: number;
  duplicates: DuplicateRow[];
  items: ItemSummary[];
  outOfRule: number;
  outOfRuleRecords: OutOfRuleRow[];
  periods: PeriodRow[];
}
