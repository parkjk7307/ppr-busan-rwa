// 2판 판정 결과의 모양(타입만). 1판 types.ts는 레인 C3까지 그대로 둠.
export type DocRecordRow = { address: string; docType: number; seq: number; correction: number; docHash: string; reason: number; createdAt: number; schema: string };
export type DocSummary = { docType: number; uploads: number; lastAt: number | null; corrected: number };
export type TrustInfo = {
  credential: string; credentialAuthority: string; expectedAuthority: string;
  authorizedSigners: string[]; attester: string;
  upgradeAuthority: string | null; lastDeployAt: number | null;
  ok: boolean; // authority == expectedAuthority && signers == [attester]
};
export type JudgeResultV2 = {
  asset: string; holder: string; assetType: number; registeredAt: number; computedAt: number; slot: number;
  linkedFrom: { asset: string; oldHolderSigned: boolean } | null;
  duplicates: { asset: string; registeredAt: number }[]; // 등록된 보유자의 자산만(A2)
  docs: DocSummary[];
  required: { docType: number; has: boolean }[]; // requiredDocs(assetType) 기준
  records: (DocRecordRow & { flags: ('revokedSigner' | 'leakDispute' | 'afterUpgrade')[]; corrected: boolean })[];
  gaps: { docType: number; counter: number; found: number }[]; // 카운터보다 기록이 적음 = 지워진 흔적
  trust: TrustInfo;
  holderRevoked: { at: number; reason: number } | null;
  intro: string | null;
};

/** 판정기 2판의 입력(load가 체인에서 읽은 것, judge가 계산함). 주소는 base58 글자, 시각·숫자는 일반 숫자 */
export type JudgeInputV2 = {
  asset: { address: string; holder: string; assetType: number; idHash: string; registeredAt: number };
  /** 우리 발급 권한(config2.credential)이 만든 이 자산의 기록. signer = 기록 계정의 서명자 칸(attester여야 셈) */
  records: (DocRecordRow & { signer: string })[];
  /** 이 자산의 문서 카운터(문서 종류마다 다음 원본 순번) */
  counters: { docType: number; nextSeq: number }[];
  /** 보유자의 IssuerV2. 없으면 null */
  holderIssuer: { revokedAt: number; revokeReason: number } | null;
  /** 같은 식별값의 다른 AssetV2 가운데 보유자가 IssuerV2를 가진 것(A2, 5.4절) */
  duplicates: { asset: string; registeredAt: number }[];
  /** ["link", old] 가운데 new_asset == 이 자산인 것(B6) */
  linkedFrom: { asset: string; oldHolderSigned: boolean } | null;
  trust: TrustInfo;
  /** 체인 Clock의 unix_timestamp와 slot */
  now: number;
  slot: number;
};
