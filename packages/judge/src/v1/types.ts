/** 판정기 입력·출력 형식. 주소는 base58 글자, 시각과 숫자는 일반 숫자(결과를 같은 글자로 내보내기 위함). */
export type Item = { code: number; periodSec: number };
/** 약속 한 판. endsAt 0은 지금 판. items에는 쓰는 자리(code 1~8)만 담는다. */
export type Commitment = { startsAt: number; endsAt: number; items: Item[] };

export type AssetInfo = {
  address: string;
  holder: string;
  assetType: number;
  idHash: string;
  registeredAt: number;
  versionCount: number;
  versions: Commitment[];
};

export type RecordRow = {
  address: string;
  /** 기록 계정의 서명자 칸. ADR-0001 이후 등록부 PDA(attester) */
  signer: string;
  /** schema가 config.schemas의 몇 번째인지로 정한 항목 코드(index + 1) */
  item: number;
  /** 기록 시각 계정(ADR-0003)의 시각. 시각 계정이 없으면 null */
  createdAt: number | null;
  version: number;
  period: number;
  correction: number;
  docHash: string;
  reason: number;
};

export type HolderIssuer = { revokedAt: number; revokeReason: number };

export type JudgeInput = {
  asset: AssetInfo;
  records: RecordRow[];
  /** asset.holder의 서명자 정보. 없으면 null */
  holderIssuer: HolderIssuer | null;
  /** 등록부 attester PDA 주소(ADR-0001) */
  attester: string;
  duplicates: { asset: string; registeredAt: number }[];
  /** 체인 Clock의 unix_timestamp */
  now: number;
  /** 체인 Clock의 slot */
  slot: number;
};

export type Flag = 'revokedSigner' | 'leakDispute';
export type Rule = 'RULE-03' | 'RULE-04';
export type Validity = { valid: true; flags: Flag[] } | { valid: false; rule: Rule };

export type ItemSummary = { item: number; periodSec: number; due: number; records: number; lastRecordAt: number | null };
export type PeriodRow = {
  item: number; version: number; index: number; endsAt: number;
  record: string | null; createdAt: number | null; signer: string | null;
  hasDoc: boolean; corrected: boolean; flags: Flag[];
};
export type JudgeResult = {
  asset: string; assetType: number; registeredAt: number; computedAt: number; slot: number;
  duplicates: { asset: string; registeredAt: number }[];
  items: ItemSummary[];
  outOfRule: number;
  outOfRuleRecords: { record: string; rule: Rule }[];
  periods: PeriodRow[];
  /** 보유자가 공개한 소개. 판정기는 늘 null이고 중계 서버가 답할 때 합친다(P4-09). 다시 계산은 비교 전에 null로 둔다 */
  intro: string | null;
};
