/**
 * 직접 입력 문서의 번호와 이름(2판 M1, 설계서 9-1절 4, 6.4절 doc_labels).
 * - POST /api/doc-labels { asset, name } → { docType }: 자산마다 0x8000(CUSTOM_DOC_TYPE_MIN)부터 하나씩 늘림.
 *   같은 자산에 지금 같은 이름이 있으면 그 번호를 돌려줌(다시 눌러도 번호를 버리지 않음). 체인에는 번호만 올라감.
 * - PUT /api/doc-labels/:asset/:docType { name }: 이름만 바꿈(번호 그대로). 바꾼 이력은 doc_label_history에 더함(지우지 않음).
 * - GET /api/doc-labels/:asset: 그 자산의 이름표와 기록마다의 기간 표시(record_periods). 누구나(자산 상세에서 문서 이름으로 보임).
 * - GET /api/doc-labels/:asset/:docType/history: 이름 이력(처음 이름부터).
 * - 쓰기는 그 자산의 보유자만: 승인된 보유자 계정의 열쇠(signer) == 체인 자산 계정의 holder. 체인 읽기는 assetHolderOf(시험에서 바꿈).
 * 서버 기록에 이름을 남기지 않음.
 */
import type { FastifyInstance } from 'fastify';
import { address } from '@solana/kit';
import { CUSTOM_DOC_TYPE_MIN, codePointLength } from '@ppr/core';
import { HttpError } from './auth';
import { requireRole } from './accounts';
import type { Clock } from './clock';
import type { Db } from './db';

/** 문서 이름 글자 수(코드 포인트). 화면 BAD_NAME 글과 같은 50자 */
export const DOC_LABEL_MAX = 50;
const CUSTOM_DOC_TYPE_MAX = 0xffff;

export type DocLabelDeps = {
  db: Db;
  clock: Clock;
  /** 체인 자산 계정의 보유자. 등록부의 자산이 아니면 null. null 함수면 체인을 읽을 수 없음(503) */
  assetHolderOf: ((asset: string) => Promise<string | null>) | null;
};

const fail = (status: number, code: string, message: string) => new HttpError(status, code, message);

function parseAsset(v: unknown): string {
  try { return address(String(v ?? '')); } catch { throw fail(400, 'BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
}
function parseName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (name === '' || codePointLength(name) > DOC_LABEL_MAX) throw fail(400, 'BAD_NAME', `문서 이름은 1자 이상 ${DOC_LABEL_MAX}자 이하여야 합니다.`);
  return name;
}
function parseDocType(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < CUSTOM_DOC_TYPE_MIN || n > CUSTOM_DOC_TYPE_MAX) throw fail(400, 'BAD_REQUEST', '직접 입력 문서 번호가 아닙니다.');
  return n;
}

export function docLabels(db: Db, asset: string): { docType: number; name: string }[] {
  return db.prepare('SELECT doc_type AS docType, name FROM doc_labels WHERE asset=? ORDER BY doc_type').all(asset) as { docType: number; name: string }[];
}

export function recordPeriods(db: Db, asset: string): Record<string, string> {
  const rows = db.prepare('SELECT record, period FROM record_periods WHERE asset=? ORDER BY record').all(asset) as { record: string; period: string }[];
  return Object.fromEntries(rows.map((r) => [r.record, r.period]));
}

export function registerDocLabels(app: FastifyInstance, deps: DocLabelDeps): void {
  const { db, clock } = deps;

  /** 승인된 보유자 계정이고 그 열쇠가 이 자산의 보유자인가 */
  const requireOwner = async (req: Parameters<typeof requireRole>[0], asset: string) => {
    const a = requireRole(req, 'holder');
    if (!a.signer) throw fail(403, 'NOT_HOLDER', '이 자산의 보유자만 할 수 있습니다.');
    if (!deps.assetHolderOf) throw fail(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다.');
    let holder: string | null;
    try { holder = await deps.assetHolderOf(asset); } catch { throw fail(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다.'); }
    if (holder === null) throw fail(404, 'NOT_FOUND', '그 주소의 자산을 찾지 못했습니다.');
    if (holder !== a.signer) throw fail(403, 'NOT_HOLDER', '이 자산의 보유자만 할 수 있습니다.');
  };

  app.post('/api/doc-labels', async (req) => {
    const body = (req.body ?? {}) as { asset?: unknown; name?: unknown };
    const asset = parseAsset(body.asset);
    const name = parseName(body.name);
    await requireOwner(req, asset);
    return db.transaction(() => {
      const same = db.prepare('SELECT doc_type AS docType FROM doc_labels WHERE asset=? AND name=?').get(asset, name) as { docType: number } | undefined;
      if (same) return { docType: same.docType };
      const top = db.prepare('SELECT MAX(doc_type) AS m FROM doc_labels WHERE asset=?').get(asset) as { m: number | null };
      const docType = top.m === null ? CUSTOM_DOC_TYPE_MIN : top.m + 1;
      if (docType > CUSTOM_DOC_TYPE_MAX) throw fail(409, 'BAD_REQUEST', '이 자산에는 더 만들 수 있는 문서 번호가 없습니다.');
      const at = clock.now();
      db.prepare('INSERT INTO doc_labels(asset, doc_type, name, at) VALUES(?,?,?,?)').run(asset, docType, name, at);
      db.prepare('INSERT INTO doc_label_history(asset, doc_type, name, at) VALUES(?,?,?,?)').run(asset, docType, name, at);
      return { docType };
    })();
  });

  app.put('/api/doc-labels/:asset/:docType', async (req) => {
    const p = req.params as { asset: string; docType: string };
    const asset = parseAsset(p.asset);
    const docType = parseDocType(p.docType);
    const name = parseName((req.body as { name?: unknown } | null)?.name);
    await requireOwner(req, asset);
    const row = db.prepare('SELECT name FROM doc_labels WHERE asset=? AND doc_type=?').get(asset, docType) as { name: string } | undefined;
    if (!row) throw fail(404, 'NOT_FOUND', '그 문서 번호를 찾지 못했습니다.');
    if (row.name !== name) {
      const at = clock.now();
      db.transaction(() => {
        db.prepare('UPDATE doc_labels SET name=?, at=? WHERE asset=? AND doc_type=?').run(name, at, asset, docType);
        db.prepare('INSERT INTO doc_label_history(asset, doc_type, name, at) VALUES(?,?,?,?)').run(asset, docType, name, at);
      })();
    }
    return { docType, name };
  });

  app.get('/api/doc-labels/:asset', async (req) => {
    const asset = parseAsset((req.params as { asset: string }).asset);
    return { labels: docLabels(db, asset), periods: recordPeriods(db, asset) };
  });

  app.get('/api/doc-labels/:asset/:docType/history', async (req) => {
    const p = req.params as { asset: string; docType: string };
    const asset = parseAsset(p.asset);
    const docType = parseDocType(p.docType);
    return db.prepare('SELECT name, at FROM doc_label_history WHERE asset=? AND doc_type=? ORDER BY id').all(asset, docType);
  });
}
