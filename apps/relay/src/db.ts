import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = Database.Database;

// 7-1번 8.1절의 표. auth_challenges에 message 칸, auth_tokens 표는 Task 4에서 더함(DECISIONS 참고).
const SCHEMA = `
-- salt: 이름 소금 32바이트(ADR-0007). 체인의 name_hash = sha256(salt ‖ name)
CREATE TABLE IF NOT EXISTS issuers (
  pubkey TEXT PRIMARY KEY, name TEXT NOT NULL, salt BLOB
);
CREATE TABLE IF NOT EXISTS contact_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset TEXT NOT NULL,
  owner TEXT NOT NULL,
  requester TEXT NOT NULL,
  memo TEXT,
  enc_pubkey BLOB,
  enc_pubkey_sig BLOB,
  status TEXT NOT NULL,
  contact TEXT,
  created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS contact_one_pending
  ON contact_requests(asset, requester) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS handoffs (
  request_id INTEGER PRIMARY KEY REFERENCES contact_requests(id),
  path TEXT,
  wrapped_key BLOB,
  size INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL,
  state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asset_intros (
  asset TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  intro TEXT NOT NULL,
  is_public INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_challenges (
  wallet TEXT NOT NULL, nonce TEXT NOT NULL, message TEXT NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY (wallet, nonce)
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  token TEXT PRIMARY KEY, wallet TEXT NOT NULL, expires_at INTEGER NOT NULL
);
-- 2판(ADR-0005): 이메일 계정. 회사 정보(biz_no·contact·title)는 이 표에만 두고 체인에 올리지 않음.
-- 이름 소금은 issuers.salt 하나뿐(2판 M0): 보유자 계정은 signer로 issuers 줄을 가리킴. 옛 파일의 accounts.salt 칸은 읽지 않음
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  role TEXT,
  kyc TEXT NOT NULL DEFAULT 'none',
  company TEXT, biz_no TEXT, contact TEXT, title TEXT,
  signer TEXT,
  new_signer TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_codes (
  email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
-- 2판 S3: 내 소싱(증권사 계정 기준). 제외·메모는 본인 줄만 읽힘(어떤 응답에도 다른 계정의 줄을 넣지 않음)
CREATE TABLE IF NOT EXISTS saved_assets (
  account TEXT NOT NULL, asset TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account, asset)
);
CREATE TABLE IF NOT EXISTS exclusions (
  account TEXT NOT NULL, asset TEXT NOT NULL, memo TEXT, at INTEGER NOT NULL, PRIMARY KEY (account, asset)
);
CREATE TABLE IF NOT EXISTS watches (
  account TEXT NOT NULL, asset TEXT NOT NULL, on_ INTEGER NOT NULL, PRIMARY KEY (account, asset)
);
CREATE TABLE IF NOT EXISTS visits (
  account TEXT NOT NULL, asset TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account, asset)
);
-- 보유자의 올리기가 확정된 뒤 중계 서버가 적은 줄(recordUploaded). 새 문서 수와 마지막 올린 시각의 바탕
CREATE TABLE IF NOT EXISTS doc_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, asset TEXT NOT NULL, doc_type INTEGER NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS doc_uploads_asset ON doc_uploads(asset, at);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, asset TEXT NOT NULL, doc_type INTEGER NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS notifications_account ON notifications(account, at);
-- 2판 M1(B3): 보유자별 보증금 한도. 한국 날짜 하루 한 줄, 한 달은 month로 더함. 서버를 다시 시작해도 남음
CREATE TABLE IF NOT EXISTS holder_limits (
  holder TEXT NOT NULL, day TEXT NOT NULL, month TEXT NOT NULL, lamports INTEGER NOT NULL, PRIMARY KEY (holder, day)
);
CREATE INDEX IF NOT EXISTS holder_limits_month ON holder_limits(holder, month);
-- 2판 M1: 직접 입력 문서의 이름(체인에는 번호 0x8000~만). 이름을 바꾸면 이력에 줄을 더함(지우지 않음)
CREATE TABLE IF NOT EXISTS doc_labels (
  asset TEXT NOT NULL, doc_type INTEGER NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (asset, doc_type)
);
CREATE TABLE IF NOT EXISTS doc_label_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, asset TEXT NOT NULL, doc_type INTEGER NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL
);
-- 2판 M1: 보유자가 올릴 때 고른 "어느 기간 문서인가요"(YYYY 또는 YYYY-MM). 체인에 없는 값, 확정된 기록 주소마다
CREATE TABLE IF NOT EXISTS record_periods (
  record TEXT PRIMARY KEY, asset TEXT NOT NULL, period TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires_at INTEGER NOT NULL
);
`;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  // 지우거나 고친 줄의 옛 글자(연락 방법 등 개인정보)를 파일의 빈 자리·빈 쪽에 남기지 않고 0으로 덮음(D-95)
  db.pragma('secure_delete = ON');
  db.exec(SCHEMA);
  addIntroMetaColumns(db);
  addIssuerSaltColumn(db);
  addRequesterSignerColumn(db);
  return db;
}

/** 접촉 요청에 보낸 때의 증권사 서명 열쇠(requester_signer)를 더함(최종 검토 Minor 8). 옛 줄은 NULL(지금 계정의 열쇠로 읽음) */
function addRequesterSignerColumn(db: Db): void {
  const have = (db.prepare('PRAGMA table_info(contact_requests)').all() as { name: string }[]).some((c) => c.name === 'requester_signer');
  if (!have) db.exec('ALTER TABLE contact_requests ADD COLUMN requester_signer TEXT');
}

/** 옛 파일의 issuers 표(소금 칸 없음)에 salt BLOB을 더함(Task C3). CREATE TABLE IF NOT EXISTS는 있는 표에 칸을 더하지 않으므로 */
function addIssuerSaltColumn(db: Db): void {
  const have = (db.prepare('PRAGMA table_info(issuers)').all() as { name: string }[]).some((c) => c.name === 'salt');
  if (!have) db.exec('ALTER TABLE issuers ADD COLUMN salt BLOB');
}

/**
 * 2판 S2: 자산 소개 표에 화면의 자산 소개 칸(AssetMeta)을 더함. 체인에는 올리지 않음.
 * name(자산 이름), region(시·도), category(자산 종류 번호, @ppr/core ASSET_CATEGORY), how_it_earns("어떻게 돈이 되나요", 고객사가 쓴 말).
 * CREATE TABLE IF NOT EXISTS는 옛 파일의 표에 칸을 더하지 않으므로 없는 칸만 ALTER로 더함
 */
function addIntroMetaColumns(db: Db): void {
  const have = new Set((db.prepare('PRAGMA table_info(asset_intros)').all() as { name: string }[]).map((c) => c.name));
  for (const [col, type] of [['name', 'TEXT'], ['region', 'TEXT'], ['category', 'INTEGER'], ['how_it_earns', 'TEXT']] as const) {
    if (!have.has(col)) db.exec(`ALTER TABLE asset_intros ADD COLUMN ${col} ${type}`);
  }
}
