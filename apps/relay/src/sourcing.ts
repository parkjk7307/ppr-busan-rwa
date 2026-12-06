/**
 * 내 소싱(2판 S3, 설계서 6.2~6.4): 저장·제외(서로 배타)·메모·알림 켜기·마지막 방문·앱 안 알림. 증권사 계정만(requireRole 'firm').
 * - 모든 읽기는 요청한 계정의 줄만. 제외와 메모는 본인만 보고, 보유자·다른 증권사·익명에게 가는 응답(자산 목록·상세·알림 등)에는 넣지 않음.
 * - 새 문서: 보유자의 올리기가 확정된 뒤 recordUploaded(asset, docType, at)를 부름(API-01 뒤, M1에서 이어 붙임). 그 줄이 "마지막 방문 뒤 새 문서 수"와
 *   "마지막 올린 시각"의 바탕이고, 알림 켠(watch) 증권사에게 알림 줄을 만듦. 제외한 자산은 알림을 만들지 않음.
 * - 알림은 앱 안에서만(이메일 없음). 서버 기록에는 메모·제외 내용을 남기지 않음.
 */
import type { FastifyInstance } from 'fastify';
import { address } from '@solana/kit';
import { MEMO_MAX, codePointLength } from '@ppr/core';
import type { Db } from './db';
import type { Clock } from './clock';
import { HttpError } from './auth';
import { requireRole } from './accounts';

export type SourcingRow = {
  asset: string; newDocs: number; lastUploadAt: number | null; watching: boolean;
  /** 새 문서를 세는 기준 시각(마지막 방문 → 저장 → 연락 → 0) */
  since: number;
  contact?: 'sent' | 'accepted' | 'bundle'; memo?: string;
  /** 지난 업체 줄만: 제외한 시각 */
  excludedAt?: number;
};

const bad = (code: string, msg: string) => new HttpError(400, code, msg);

function assetParam(req: { params: unknown }): string {
  const a = (req.params as { asset?: string }).asset ?? '';
  try { return address(a); } catch { throw bad('BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
}

/**
 * 보유자의 올리기가 확정됐을 때 부름(API-01 확정 뒤). 줄을 남기고 그 자산의 알림을 켠 증권사(제외하지 않은)에게 알림 줄을 만듦.
 * at은 기록 시각(유닉스 초). 같은 줄을 두 번 부르면 두 번 적힘(부르는 쪽이 확정 한 번에 한 번만 부름)
 */
export function recordUploaded(db: Db, asset: string, docType: number, at: number): void {
  db.transaction(() => {
    db.prepare('INSERT INTO doc_uploads(asset, doc_type, at) VALUES(?,?,?)').run(asset, docType, at);
    db.prepare(
      `INSERT INTO notifications(account, asset, doc_type, at, read)
       SELECT w.account, w.asset, ?, ?, 0 FROM watches w
       WHERE w.asset = ? AND w.on_ = 1
         AND NOT EXISTS (SELECT 1 FROM exclusions e WHERE e.account = w.account AND e.asset = w.asset)`,
    ).run(docType, at, asset);
  })();
}

export function registerSourcing(app: FastifyInstance, deps: { db: Db; clock: Clock; testMode?: boolean }): void {
  const { db, clock } = deps;

  // 저장하면 그 자산의 새 문서 알림이 기본으로 켜짐(이미 꺼 둔 줄은 그대로)
  const ensureWatch = (account: string, asset: string) =>
    db.prepare('INSERT OR IGNORE INTO watches(account, asset, on_) VALUES(?,?,1)').run(account, asset);

  app.get('/api/saved/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const asset = assetParam(req);
    return { saved: !!db.prepare('SELECT 1 FROM saved_assets WHERE account=? AND asset=?').get(a.id, asset) };
  });

  // 저장: 제외에서 빠지고 저장함에 들어감(서로 배타)
  app.put('/api/saved/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const asset = assetParam(req);
    db.transaction(() => {
      db.prepare('DELETE FROM exclusions WHERE account=? AND asset=?').run(a.id, asset);
      db.prepare('INSERT OR IGNORE INTO saved_assets(account, asset, at) VALUES(?,?,?)').run(a.id, asset, clock.now());
      ensureWatch(a.id, asset);
    })();
    return { saved: true };
  });

  app.delete('/api/saved/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    db.prepare('DELETE FROM saved_assets WHERE account=? AND asset=?').run(a.id, assetParam(req));
    return { saved: false };
  });

  app.get('/api/exclusions/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const row = db.prepare('SELECT memo FROM exclusions WHERE account=? AND asset=?').get(a.id, assetParam(req)) as { memo: string | null } | undefined;
    return { excluded: !!row, memo: row?.memo ?? null };
  });

  // 제외(+ 나만 보는 메모): 저장함에서 빠짐. 이미 제외했으면 메모만 고치고 제외한 때는 그대로
  app.put('/api/exclusions/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const asset = assetParam(req);
    const body = (req.body ?? {}) as { memo?: unknown };
    if (body.memo !== undefined && body.memo !== null && typeof body.memo !== 'string') throw bad('BAD_REQUEST', '메모는 글이어야 합니다.');
    const memo = typeof body.memo === 'string' && body.memo.length > 0 ? body.memo : null;
    if (memo !== null && codePointLength(memo) > MEMO_MAX) throw bad('TOO_LONG', `메모는 ${MEMO_MAX}자까지 적을 수 있습니다.`);
    db.transaction(() => {
      db.prepare('DELETE FROM saved_assets WHERE account=? AND asset=?').run(a.id, asset);
      db.prepare('INSERT INTO exclusions(account, asset, memo, at) VALUES(?,?,?,?) ON CONFLICT(account, asset) DO UPDATE SET memo=excluded.memo')
        .run(a.id, asset, memo, clock.now());
    })();
    return { excluded: true, memo };
  });

  // 다시 보기: 제외를 풀고 저장함으로 돌아감
  app.delete('/api/exclusions/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const asset = assetParam(req);
    db.transaction(() => {
      db.prepare('DELETE FROM exclusions WHERE account=? AND asset=?').run(a.id, asset);
      db.prepare('INSERT OR IGNORE INTO saved_assets(account, asset, at) VALUES(?,?,?)').run(a.id, asset, clock.now());
      ensureWatch(a.id, asset);
    })();
    return { excluded: false };
  });

  app.put('/api/watch/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const asset = assetParam(req);
    const on = (req.body as { on?: unknown } | null)?.on;
    if (typeof on !== 'boolean') throw bad('BAD_REQUEST', 'on은 참 또는 거짓이어야 합니다.');
    db.prepare('INSERT INTO watches(account, asset, on_) VALUES(?,?,?) ON CONFLICT(account, asset) DO UPDATE SET on_=excluded.on_').run(a.id, asset, on ? 1 : 0);
    return { on };
  });

  // 마지막 방문 시각(이 시각 뒤에 올라온 문서가 "새 문서")
  app.post('/api/visit/:asset', async (req) => {
    const a = requireRole(req, 'firm');
    const asset = assetParam(req);
    const at = clock.now();
    db.prepare('INSERT INTO visits(account, asset, at) VALUES(?,?,?) ON CONFLICT(account, asset) DO UPDATE SET at=excluded.at').run(a.id, asset, at);
    return { at };
  });

  type Contact = { asset: string; status: string; created_at: number; hstate: string | null };
  app.get('/api/sourcing', async (req) => {
    const a = requireRole(req, 'firm');
    const saved = db.prepare('SELECT asset, at FROM saved_assets WHERE account=? ORDER BY at DESC, asset').all(a.id) as { asset: string; at: number }[];
    const past = db.prepare('SELECT asset, memo, at FROM exclusions WHERE account=? ORDER BY at DESC, asset').all(a.id) as { asset: string; memo: string | null; at: number }[];
    // 자산마다 가장 나중에 보낸 요청. 거절된 것은 연락 중이 아님
    const contacts = db.prepare(
      `SELECT c.asset, c.status, c.created_at, h.state AS hstate
       FROM contact_requests c LEFT JOIN handoffs h ON h.request_id = c.id
       WHERE c.requester=? AND c.id = (SELECT max(id) FROM contact_requests WHERE requester=c.requester AND asset=c.asset)
       ORDER BY c.created_at DESC, c.id DESC`,
    ).all(a.id) as Contact[];
    const excluded = new Set(past.map((p) => p.asset));
    const watch = new Map((db.prepare('SELECT asset, on_ FROM watches WHERE account=?').all(a.id) as { asset: string; on_: number }[]).map((w) => [w.asset, w.on_ === 1]));
    const visit = new Map((db.prepare('SELECT asset, at FROM visits WHERE account=?').all(a.id) as { asset: string; at: number }[]).map((v) => [v.asset, v.at]));
    const savedAt = new Map(saved.map((s) => [s.asset, s.at]));
    const contactAt = new Map(contacts.map((c) => [c.asset, c.created_at]));
    const newDocs = db.prepare('SELECT count(*) AS n FROM doc_uploads WHERE asset=? AND at>?');
    const last = db.prepare('SELECT max(at) AS at FROM doc_uploads WHERE asset=?');
    const base = (asset: string) => visit.get(asset) ?? savedAt.get(asset) ?? contactAt.get(asset) ?? 0;
    const row = (asset: string, extra: Partial<SourcingRow> = {}): SourcingRow => ({
      asset,
      newDocs: (newDocs.get(asset, base(asset)) as { n: number }).n,
      lastUploadAt: (last.get(asset) as { at: number | null }).at,
      watching: watch.get(asset) ?? false,
      // 새 문서를 세는 기준 시각. 화면은 이 시각 뒤의 공개 장부 원본 기록으로 다시 셈(최종 검토 Minor 7: 이 표는 중계 서버를 거친 올림만 앎)
      since: base(asset),
      ...extra,
    });
    return {
      saved: saved.map((s) => row(s.asset)),
      contacting: contacts.filter((c) => c.status !== 'rejected' && !excluded.has(c.asset)).map((c) =>
        row(c.asset, { contact: c.status === 'pending' ? 'sent' : c.hstate === 'uploaded' || c.hstate === 'received' ? 'bundle' : 'accepted' })),
      past: past.map((p) => row(p.asset, { ...(p.memo !== null ? { memo: p.memo } : {}), excludedAt: p.at })),
    };
  });

  app.get('/api/notifications', async (req) => {
    const a = requireRole(req, 'firm');
    const rows = db.prepare('SELECT asset, doc_type, at, read FROM notifications WHERE account=? ORDER BY at DESC, id DESC LIMIT 100').all(a.id) as
      { asset: string; doc_type: number; at: number; read: number }[];
    return { items: rows.map((r) => ({ asset: r.asset, docType: r.doc_type, at: r.at, read: r.read === 1 })) };
  });

  app.post('/api/notifications/read', async (req) => {
    const a = requireRole(req, 'firm');
    db.prepare('UPDATE notifications SET read=1 WHERE account=?').run(a.id);
    return { read: true };
  });

  // 시험용(PPR_TEST=1일 때만): 보유자의 올리기 성공을 흉내 내 알림을 만듦(화면 사진·e2e). 올리기 길(M1)이 recordUploaded를 부르기 전까지 이 길이 대신함
  if (deps.testMode === true) {
    app.post('/api/test/uploaded', async (req) => {
      const b = (req.body ?? {}) as { asset?: unknown; docType?: unknown; at?: unknown };
      let asset: string;
      try { asset = address(b.asset as string); } catch { throw bad('BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
      if (!Number.isInteger(b.docType) || (b.docType as number) < 0) throw bad('BAD_REQUEST', 'docType은 0 이상의 정수여야 합니다.');
      const at = Number.isInteger(b.at) ? (b.at as number) : clock.now();
      recordUploaded(db, asset, b.docType as number, at);
      return { at };
    });
  }
}
