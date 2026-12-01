// 7-1번 탭 8.1절 데이터베이스. 표와 칸은 8.1절 그대로 (contact_requests는 필수, handoffs·asset_intros는 권장 기능에서만 씀, 14.1절).
// 원본과 증빙 묶음은 서버에 두지 않는다. 전달함의 암호문 파일만 data/handoffs/<요청 번호>에 둔다.
import Database from "better-sqlite3";

export type Db = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS issuers (
  pubkey TEXT PRIMARY KEY, name TEXT NOT NULL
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
  wallet TEXT PRIMARY KEY, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL
);
`;

/** 데이터베이스 파일을 열고 표를 만든다(이미 있으면 그대로) */
export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  // 지운 값(연락 방법, 감싼 열쇠)이 빈 페이지에 남지 않게 (TC-ENC-05·06, 5번 탭 3.6절 "서버가 통째로 유출됐을 때").
  // 같은 까닭으로 WAL(지운 값의 옛 페이지가 따로 남음)은 쓰지 않고 기본 저널을 씀
  db.pragma("secure_delete = ON");
  db.exec(SCHEMA);
  return db;
}
