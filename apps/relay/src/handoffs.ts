/**
 * 전달함 API-04·05·11(7-1번 14.2절, 5번 2.3절, P4 Task 8, W7-2).
 * - 서버가 받는 것은 잠긴 증빙 묶음(암호문, `PPR1` ‖ 초기값 12 ‖ AES-256-GCM 결과)과 감싼 열쇠(256바이트)뿐이고, 둘 다 열지 않는 바이트로만 다룸.
 *   모양만 봄: 앞 4바이트 `PPR1`, 32바이트 이상(머리 4 + 초기값 12 + GCM 꼬리 16), 감싼 열쇠 256바이트.
 * - 파일은 `<dir>/<요청 번호>`(P4-17). 이름은 서버가 정함(번호는 `^[1-9]\d{0,15}$`를 거친 정수). 임시 파일(0600)에 쓴 뒤 이름 바꾸기.
 * - API-04 차례(P4-18): ① 표의 지갑이 owner ② approved ③ enc_pubkey 있음 + content-length 한도 + 감싼 열쇠 모양을 본문을 읽기 전(onRequest)에 봄.
 *   ④ 크기는 경로의 본문 한도(HANDOFF_MAX_BYTES, 넘으면 413 TOO_LARGE)로 흘려 받는 동안 셈 ⑤ `PPR1`.
 * - 올릴 수 있는 사람은 요청의 owner, 받을 수 있는 사람은 requester뿐. 지우는 곳(받음, 7일)은 파일 삭제 → 표 NULL → wal_checkpoint(TRUNCATE).
 * - 서버 기록에는 방식, 경로 꼴(:id), 상태 코드, 지갑, 걸린 시간만. 본문·감싼 열쇠·연락 방법은 남기지 않음(14.2절 끝).
 * - 세 주소와 바이트 본문 파서는 플러그인 범위 하나 안에만 둠(서버의 다른 주소는 바이트 본문을 받지 않음, 리뷰 1회차).
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HANDOFF_MAX_BYTES } from '@ppr/core';
import { BLOB_MAGIC, BLOB_OVERHEAD, WRAPPED_KEY_SIZE } from '@ppr/crypto';
import { HttpError, shareAuth } from './auth';
import { requirePrincipal, shareAccounts } from './accounts';
import { SEVEN_DAYS_SEC, type Clock } from './clock';
import { redactText } from './config';
import type { Db } from './db';
import { Limiter } from './limiter';

/** 지갑별 1분 한도의 기본값(buildServer가 시험용 값을 주지 않으면 이 값, 최종 검토 m-4). requests.ts CONTACT_PER_IP_PER_MIN과 같은 수(brief). requests.ts를 가져오지 않으려고(필수·권장 파일 나눔, 14절) 값을 둠 */
export const HANDOFF_PER_WALLET_PER_MIN = 60;

/** 이 파일이 내는 오류 code(화면 문구 짝은 apps/web lib/errors.ts의 API_CODES·HANDOFF_API_CODES·RELAY_CODES). HTTP 상태는 P4-18 */
export const HANDOFF_CODES = [
  'UNAUTHORIZED', 'BAD_REQUEST', 'NOT_FOUND', 'NOT_HOLDER', 'NOT_APPROVED', 'NO_ENC_KEY', 'TOO_LARGE', 'BAD_BLOB', 'NOT_ALLOWED', 'EMPTY', 'RATE_LIMITED',
] as const;
type HandoffCode = (typeof HANDOFF_CODES)[number];
const fail = (status: number, code: HandoffCode, message: string) => new HttpError(status, code, message);

export const WRAPPED_KEY_HEADER = 'x-wrapped-key';
/**
 * 서버 전체의 요청 시간 한도(Fastify requestTimeout, 리뷰 1회차). 느리게 흘려보내는 올리기가 연결을 끝없이 붙잡지 못하게 함.
 * 20MiB를 초당 약 175KB로도 다 보낼 수 있는 길이
 */
export const REQUEST_TIMEOUT_MS = 120_000;
/** 올리기가 쓰는 임시 파일 이름 꼴(`.<번호>.<16진수 16자>.tmp`). 남은 것은 켤 때·지우기 때 치움 */
const TMP_NAME = /^\.[1-9]\d{0,15}\.[0-9a-f]{16}\.tmp$/;
const ROUTE = '/api/handoffs/:id';
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAGIC = Buffer.from(BLOB_MAGIC, 'ascii');

export type HandoffState = 'uploaded' | 'received' | 'expired';
/** API-07 한 줄의 handoff(apps/web lib/api.ts HandoffInfo와 같은 모양) */
export type HandoffInfo = { state: HandoffState; uploadedAt: number; expiresAt: number };

/** handoffs 표의 한 줄을 API-07 모양으로. 줄이 없으면 null */
export function handoffInfo(row: { state: string; uploaded_at: number } | undefined | null): HandoffInfo | null {
  if (!row) return null;
  return { state: row.state as HandoffState, uploadedAt: row.uploaded_at, expiresAt: row.uploaded_at + SEVEN_DAYS_SEC };
}

/** 요청 번호 → 파일 자리. 번호는 parseId를 거친 양의 정수만 */
export const handoffPath = (dir: string, id: number): string => join(dir, String(id));

/** 파일을 지움. 이미 없으면 그대로 둠(지우기가 멈추지 않게). 그 밖의 오류는 던짐 */
function removeFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

/**
 * 받았거나 기한이 지난 전달함 하나를 비움: 파일 삭제 → path·wrapped_key NULL, state 바꿈. 표를 바꿨으면 true.
 * WAL 정리는 부르는 쪽이 한 번(여러 건을 지울 때 한 번만)
 */
function clearOne(db: Db, dir: string, id: number, from: 'uploaded', to: 'received' | 'expired'): boolean {
  removeFile(handoffPath(dir, id));
  const r = db.prepare('UPDATE handoffs SET path = NULL, wrapped_key = NULL, state = ? WHERE request_id = ? AND state = ?').run(to, id, from);
  return r.changes === 1;
}

/** 지운 줄의 옛 바이트(감싼 열쇠)를 -wal에 남기지 않음. DB 파일의 빈 자리는 secure_delete=ON이 0으로 덮음(D-95) */
const checkpoint = (db: Db) => db.pragma('wal_checkpoint(TRUNCATE)');

/** 전달함 파일 이름 꼴(요청 번호). handoffPath가 만드는 이름 */
const BOX_NAME = /^[1-9]\d{0,15}$/;

/**
 * 표에 uploaded 줄이 없는 번호 이름의 파일을 치움(최종 검토 m-5). 이름 바꾸기와 첫 표 쓰기 사이에 꺼지면 줄 없는 파일이 남고,
 * 받았거나 기한이 지난 줄의 파일도 남을 수 있음. 감싼 열쇠가 없어 아무도 열 수 없지만 7일을 넘겨 남지 않게 함.
 * 올리기의 이름 바꾸기·표 쓰기는 한 동기 차례라 돌고 있는 올리기의 파일을 지우는 일은 없음. 하나를 지우지 못해도 멈추지 않음(다음 차례에 다시)
 */
export function sweepOrphanFiles(db: Db, dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const live = db.prepare("SELECT 1 FROM handoffs WHERE request_id = ? AND state = 'uploaded'");
  for (const name of names) {
    if (!BOX_NAME.test(name)) continue;
    if (live.get(Number(name)) !== undefined) continue;
    try { rmSync(join(dir, name), { force: true }); } catch { /* 다음 차례에 다시 */ }
  }
}

/**
 * 꺼지기 전에 남은 임시 파일(서버가 만든 이름 꼴만)을 치움. 올리기의 쓰기·이름 바꾸기는 한 동기 차례라 돌고 있는 올리기의 임시 파일을 지우는 일은 없음.
 * 폴더가 없거나 하나를 지우지 못해도 멈추지 않음(다음 차례에 다시)
 */
export function sweepTempFiles(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!TMP_NAME.test(name)) continue;
    try { rmSync(join(dir, name), { force: true }); } catch { /* 다음 차례에 다시 */ }
  }
}

/** 7일 지우기의 결과. 지우지 못한 것이 있을 때만 handoffsFailed(다음 차례에 다시 지움) */
export type HandoffCleanupResult = { handoffsExpired: number; handoffsFailed?: number };

/**
 * 7일 지난 전달함 지우기(7-1번 14.2절 cleanup ①, PF4-2). state가 uploaded이고 uploaded_at + 604800 <= now인 것:
 * 파일을 지우고 path·wrapped_key를 NULL로, state를 expired로. 요청의 상태는 그대로.
 * 먼저 남은 임시 파일과 표에 uploaded 줄이 없는 번호 이름의 파일을 치움(최종 검토 m-5).
 * 한 건이 실패해도 나머지를 계속함(리뷰 1회차 Important 1). 파일을 지우지 못한 줄은 감싼 열쇠만 NULL로 하고(그 암호문은 아무도 풀 수 없음)
 * state는 uploaded로 두어 다음 차례에 다시 파일을 지움. 표를 바꾼 것이 하나라도 있으면 끝에(오류가 나도) 체크포인트
 */
export function runHandoffCleanup(db: Db, now: number, dir: string): HandoffCleanupResult {
  sweepTempFiles(dir);
  sweepOrphanFiles(db, dir);
  const ids = db.prepare("SELECT request_id AS id FROM handoffs WHERE state = 'uploaded' AND uploaded_at + ? <= ?")
    .all(SEVEN_DAYS_SEC, now) as { id: number }[];
  let n = 0;
  let failed = 0;
  let changed = false;
  try {
    for (const { id } of ids) {
      try {
        removeFile(handoffPath(dir, id));
      } catch {
        failed++;
        try {
          const r = db.prepare("UPDATE handoffs SET wrapped_key = NULL WHERE request_id = ? AND state = 'uploaded' AND wrapped_key IS NOT NULL").run(id);
          if (r.changes > 0) changed = true;
        } catch { /* 다음 차례에 다시 */ }
        continue;
      }
      try {
        const r = db.prepare("UPDATE handoffs SET path = NULL, wrapped_key = NULL, state = 'expired' WHERE request_id = ? AND state = 'uploaded'").run(id);
        if (r.changes === 1) { n++; changed = true; }
      } catch {
        failed++;
      }
    }
  } finally {
    if (changed) checkpoint(db);
  }
  return failed > 0 ? { handoffsExpired: n, handoffsFailed: failed } : { handoffsExpired: n };
}

export type HandoffDeps = {
  db: Db; clock: Clock;
  /** 전달함 폴더(HANDOFF_DIR, P4-17) */
  dir: string;
  /** 서버 기록. 기본은 console.log. 본문·감싼 열쇠는 남기지 않음 */
  log?: (m: string) => void;
  /** 지갑별 1분 한도(세 주소가 같이 셈). 없으면 HANDOFF_PER_WALLET_PER_MIN(시험에서만 바꿈) */
  ratePerMin?: number;
};

type ReqRow = { owner: string; requester: string; status: string; has_key: number };
type BoxRow = { path: string | null; wrapped_key: Buffer | null; state: string; uploaded_at: number };

/** 요청 번호(경로 칸). 1 이상의 정수 글자만. 아니면 400 BAD_REQUEST(경로로 쓰지 않음) */
function parseId(req: FastifyRequest): number {
  const raw = (req.params as { id?: unknown }).id;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,15}$/.test(raw)) throw fail(400, 'BAD_REQUEST', '요청 번호 형식이 맞지 않습니다.');
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) throw fail(400, 'BAD_REQUEST', '요청 번호 형식이 맞지 않습니다.');
  return id;
}

/** 감싼 열쇠 머리글(base64) → 256바이트. 없거나 꼴이 틀리면 null */
function wrappedKeyOf(req: FastifyRequest): Buffer | null {
  const v = req.headers[WRAPPED_KEY_HEADER];
  if (typeof v !== 'string' || v.length === 0 || !BASE64.test(v)) return null;
  const b = Buffer.from(v, 'base64');
  return b.length === WRAPPED_KEY_SIZE ? b : null;
}

const tooLarge = () => fail(413, 'TOO_LARGE', `전달함에는 ${HANDOFF_MAX_BYTES}바이트까지 올릴 수 있습니다.`);
const badBlob = (why: string) => fail(400, 'BAD_BLOB', why);

export function registerHandoffs(app: FastifyInstance, deps: HandoffDeps): void {
  const { db, clock, dir } = deps;
  const log = (m: string) => (deps.log ?? ((x: string) => console.log(x)))(redactText(m));
  const perWallet = new Limiter(clock, deps.ratePerMin ?? HANDOFF_PER_WALLET_PER_MIN);
  const wallets = new WeakMap<FastifyRequest, string>();
  const started = new WeakMap<FastifyRequest, number>();
  const uploads = new WeakMap<FastifyRequest, { id: number; wrappedKey: Buffer }>();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // 이미 있던 폴더도 주인만 읽고 쓰게(리뷰 1회차). 켤 때 남은 임시 파일을 치움
  chmodSync(dir, 0o700);
  sweepTempFiles(dir);
  sweepOrphanFiles(db, dir);

  /** 본인 확인한 뒤 그 지갑으로 셈(표 없는 요청은 401, 한도를 쓰지 않음). requests.ts beginByWallet과 같은 모양 */
  const begin = (req: FastifyRequest): string => {
    started.set(req, performance.now());
    const w = requirePrincipal(req); // 증권사 계정 번호 / 보유자 계정의 서명 열쇠(계정 표만, 최종 검토 I-1)
    wallets.set(req, w);
    if (!perWallet.allow(`wallet:${w}`)) throw fail(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');
    return w;
  };
  const requestRow = (id: number): ReqRow => {
    const r = db.prepare('SELECT owner, requester, status, enc_pubkey IS NOT NULL AS has_key FROM contact_requests WHERE id=?').get(id) as ReqRow | undefined;
    if (!r) throw fail(404, 'NOT_FOUND', '그 번호의 요청을 찾지 못했습니다.');
    return r;
  };
  const boxRow = (id: number) => db.prepare('SELECT path, wrapped_key, state, uploaded_at FROM handoffs WHERE request_id=?').get(id) as BoxRow | undefined;
  const emptyBox = () => fail(404, 'EMPTY', '전달함이 비어 있습니다.');
  /** API-05·11 ① 요청자인가 ② uploaded인가. 지우기가 돌기 전이라도 올린 지 7일이 지났으면 지운 것과 같이 EMPTY(expiresAt이 정확하게) */
  const requesterBox = (req: FastifyRequest): { id: number; box: BoxRow } => {
    const wallet = begin(req);
    const id = parseId(req);
    const r = requestRow(id);
    if (r.requester !== wallet) throw fail(403, 'NOT_ALLOWED', '이 요청을 보낸 지갑만 전달함에서 받을 수 있습니다.');
    const box = boxRow(id);
    if (!box || box.state !== 'uploaded' || box.path === null || box.wrapped_key === null
      || box.uploaded_at + SEVEN_DAYS_SEC <= clock.now()) throw emptyBox();
    return { id, box };
  };

  // 세 주소는 플러그인 범위 하나 안에(바이트 본문 파서가 서버 전체에 걸리지 않게). 본인 확인은 부모의 것을 같이 씀
  app.register(async (scope) => {
    shareAuth(app, scope);
    shareAccounts(app, scope);
    // 요청 기록: 방식, 경로 꼴(:id, 물음표 뒤 없음), 상태 코드, 지갑, 걸린 시간만(14.2절)
    scope.addHook('onResponse', async (req, reply) => {
      const t0 = started.get(req);
      if (t0 === undefined) return;
      log(`[handoff] ${req.method} ${req.routeOptions.url} ${reply.statusCode} ${wallets.get(req) ?? '-'} ${Math.round(performance.now() - t0)}ms`);
    });

    // 전달함 본문(application/octet-stream)은 그 바이트 그대로 받음. 한도는 경로의 bodyLimit(흘려 받는 동안 셈, content-length가 크면 읽기 전에 413)
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (req, body, done) => {
      // 이 범위에서도 올리기 주소에만 바이트 본문을 줌
      if (req.routeOptions.url !== ROUTE || req.method !== 'PUT') {
        done(Object.assign(fail(415, 'BAD_REQUEST', '이 주소는 바이트 본문을 받지 않습니다.'), { statusCode: 415 }), undefined);
        return;
      }
      done(null, body);
    });

    // API-04 전달함에 올리기
    scope.put(ROUTE, {
      bodyLimit: HANDOFF_MAX_BYTES,
      // ①~③과 크기 머리글·감싼 열쇠 모양을 본문을 읽기 전에 봄(P4-18). 여기서 던지면 본문을 받지 않고 답함
      onRequest: async (req) => {
        const wallet = begin(req);
        const id = parseId(req);
        const r = requestRow(id);
        if (r.owner !== wallet) throw fail(403, 'NOT_HOLDER', '이 요청을 받은 보유자만 전달함에 올릴 수 있습니다.');
        if (r.status !== 'approved') throw fail(409, 'NOT_APPROVED', '승인한 요청에만 전달함에 올릴 수 있습니다.');
        if (r.has_key !== 1) throw fail(409, 'NO_ENC_KEY', '이 요청에는 받는 사람의 암호화 공개키가 없습니다.');
        const type = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
        if (type !== 'application/octet-stream') throw fail(415, 'BAD_REQUEST', '본문은 application/octet-stream이어야 합니다.');
        const len = req.headers['content-length'];
        if (typeof len === 'string' && Number(len) > HANDOFF_MAX_BYTES) throw tooLarge();
        const wrappedKey = wrappedKeyOf(req);
        if (!wrappedKey) throw badBlob(`감싼 열쇠(${WRAPPED_KEY_HEADER})는 base64로 ${WRAPPED_KEY_SIZE}바이트여야 합니다.`);
        uploads.set(req, { id, wrappedKey });
      },
      // 본문 한도를 넘은 것(Fastify FST_ERR_CTP_BODY_TOO_LARGE)은 TOO_LARGE 모양으로. 그 밖은 서버 전체의 오류 처리로 넘김
      errorHandler: (err: Error & { statusCode?: number; code?: string }, _req: FastifyRequest, reply: FastifyReply) => {
        if (err.statusCode === 413 || err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
          const e = tooLarge();
          return reply.status(e.status).send({ code: e.code, message: e.message });
        }
        throw err;
      },
    }, async (req) => {
      const up = uploads.get(req);
      if (!up) throw new Error('전달함 올리기의 앞 검사가 돌지 않음');
      const blob = req.body;
      // ④ 한도(본문 한도와 같은 값, 다시 봄) ⑤ 모양: PPR1 머리, 머리 4 + 초기값 12 + GCM 꼬리 16 이상
      if (!Buffer.isBuffer(blob)) throw badBlob('잠긴 증빙 묶음이 없습니다.');
      if (blob.length > HANDOFF_MAX_BYTES) throw tooLarge();
      if (blob.length < BLOB_OVERHEAD || !blob.subarray(0, MAGIC.length).equals(MAGIC)) throw badBlob(`잠긴 증빙 묶음은 ${BLOB_MAGIC}로 시작하고 ${BLOB_OVERHEAD}바이트 이상이어야 합니다.`);
      // ⑥⑦ 임시 파일(0600)에 쓰고 이름을 바꿔 앞의 것을 바꿈. 표도 같은 차례 안에서(이름 바꾸기와 표 쓰기 사이에 다른 요청이 끼지 않음)
      const path = handoffPath(dir, up.id);
      const tmp = join(dir, `.${up.id}.${randomBytes(8).toString('hex')}.tmp`);
      try {
        writeFileSync(tmp, blob, { mode: 0o600, flag: 'wx' });
        renameSync(tmp, path);
      } catch (e) {
        rmSync(tmp, { force: true });
        throw e;
      }
      const now = clock.now();
      // 앞에 올린 것의 감싼 열쇠가 있었으면 바꾼 뒤 체크포인트(옛 감싼 열쇠를 -wal에 남기지 않음, 최종 검토 m-6)
      const replaced = (db.prepare('SELECT wrapped_key IS NOT NULL AS has FROM handoffs WHERE request_id=?').get(up.id) as { has: number } | undefined)?.has === 1;
      try {
        db.prepare(
          "INSERT INTO handoffs(request_id, path, wrapped_key, size, uploaded_at, state) VALUES(?,?,?,?,?,'uploaded') "
          + "ON CONFLICT(request_id) DO UPDATE SET path=excluded.path, wrapped_key=excluded.wrapped_key, size=excluded.size, uploaded_at=excluded.uploaded_at, state='uploaded'",
        ).run(up.id, path, up.wrappedKey, blob.length, now);
      } catch (e) {
        // 표를 쓰지 못하면 이름 바꾼 파일도 남기지 않음(리뷰 1회차). 다시 올리면 됨
        rmSync(path, { force: true });
        throw e;
      }
      if (replaced) checkpoint(db);
      return { uploadedAt: now, expiresAt: now + SEVEN_DAYS_SEC };
    });

    // API-05 전달함에서 받기. 지우지 않음(받았음은 API-11)
    scope.get(ROUTE, async (req, reply) => {
      const { id, box } = requesterBox(req);
      let bytes: Buffer;
      try {
        // 표를 읽은 바로 그 차례에 파일을 읽음(그사이 다시 올리거나 지우는 요청이 끼지 않음)
        bytes = readFileSync(handoffPath(dir, id));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw emptyBox();
        throw e;
      }
      return reply
        .header('content-type', 'application/octet-stream')
        .header('cache-control', 'no-store')
        .header(WRAPPED_KEY_HEADER, Buffer.from(box.wrapped_key!).toString('base64'))
        .send(bytes);
    });

    // API-11 받았음: 파일을 지우고 path·wrapped_key를 NULL로, state를 received로
    scope.post(`${ROUTE}/received`, async (req) => {
      const { id } = requesterBox(req);
      if (!clearOne(db, dir, id, 'uploaded', 'received')) throw emptyBox();
      checkpoint(db);
      return { state: 'received' as const };
    });
  });
}
