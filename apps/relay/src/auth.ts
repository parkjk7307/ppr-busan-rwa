import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { address, getPublicKeyFromAddress, verifySignature, type Address, type SignatureBytes } from '@solana/kit';
import type { Db } from './db';
import type { Clock } from './clock';
import { Limiter } from './limiter';
import { isTestMode } from './clock';

export const CHALLENGE_TTL_SEC = 5 * 60;
export const TOKEN_TTL_SEC = 10 * 60;
export const MAX_PENDING_PER_WALLET = 5;
export const MAX_PENDING_TOTAL = 10_000;
export const CHALLENGE_PER_IP_PER_MIN = 20;
export const CHALLENGE_GLOBAL_PER_MIN = 600;
export const NONCE_PREFIX = 'ppr:login:v1:';

/**
 * 시험 모드(PPR_TEST=1, 시험용 체인에서만 켜짐 — assertTestModeLocal)에서만 PPR_TEST_CHALLENGE_RATE_PER_MIN(양의 정수)으로 접속지별 로그인 한도를 바꿈.
 * 아니면 undefined(CHALLENGE_PER_IP_PER_MIN 그대로). e2e 전체가 한 접속지(127.0.0.1)에서 화면 로그인을 많이 해 20에 닿기 때문(D Task 9, D-229 이어서).
 * PPR_TEST_CONTACT_RATE_PER_MIN(D-95)과 같은 꼴
 */
export function challengeRatePerMinFromEnv(env: NodeJS.ProcessEnv): number | undefined {
  if (!isTestMode(env) || env.PPR_TEST_CHALLENGE_RATE_PER_MIN === undefined) return undefined;
  const raw = env.PPR_TEST_CHALLENGE_RATE_PER_MIN;
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new Error('PPR_TEST_CHALLENGE_RATE_PER_MIN은 1 이상의 정수여야 합니다.');
  return Number(raw);
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const b64url = (b: Buffer) => b.toString('base64url');

// 한국 시각(UTC+9) "2026-12-02 14:03:05"
export function formatKst(unixSec: number): string {
  return new Date((unixSec + 9 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

// Phantom 창에 그대로 보이는 글. 쉬운 한국어(화면-용어집.md). 마지막 줄이 무작위 문구.
export function loginMessage(siteOrigin: string, unixSec: number, nonce: string): string {
  return [
    'RWA장터 플랫폼에 로그인합니다.',
    `사이트: ${siteOrigin}`,
    '이 서명은 본인 확인용이며 돈이 나가지 않습니다.',
    `발급 시각: ${formatKst(unixSec)} (한국 시각)`,
    `${NONCE_PREFIX}${nonce}`,
  ].join('\n');
}

function parseWallet(v: unknown): Address {
  if (typeof v !== 'string') throw new HttpError(400, 'BAD_REQUEST', '지갑 주소가 필요합니다.');
  try { return address(v); } catch { throw new HttpError(400, 'BAD_REQUEST', '지갑 주소 형식이 맞지 않습니다.'); }
}

const unauthorized = (m: string) => new HttpError(401, 'UNAUTHORIZED', m);

const guards = new WeakMap<FastifyInstance, (req: FastifyRequest) => Address>();

export function registerAuth(app: FastifyInstance, deps: { db: Db; clock: Clock; siteOrigin: string; challengeRatePerMin?: number }) {
  const { db, clock, siteOrigin } = deps;
  // 접속지별 한도. 시험에서만 바꿈(challengeRatePerMinFromEnv). 서버 전체 한도는 늘 CHALLENGE_GLOBAL_PER_MIN
  const perIp = new Limiter(clock, deps.challengeRatePerMin ?? CHALLENGE_PER_IP_PER_MIN);
  const global = new Limiter(clock, CHALLENGE_GLOBAL_PER_MIN);
  const purge = (now: number) => {
    db.prepare('DELETE FROM auth_challenges WHERE expires_at <= ?').run(now);
    db.prepare('DELETE FROM auth_tokens WHERE expires_at <= ?').run(now);
  };

  app.post('/api/auth/challenge', async (req) => {
    // 두 한도를 먼저 모두 보고, 둘 다 통과할 때만 둘 다에 셈(한쪽에서 거절된 요청이 다른 쪽 한도를 쓰지 않게, P2 코드 리뷰 8)
    const ipKey = `ip:${req.ip}`;
    if (!perIp.wouldAllow(ipKey) || !global.wouldAllow('all'))
      throw new HttpError(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');
    perIp.record(ipKey);
    global.record('all');
    const wallet = parseWallet((req.body as { wallet?: unknown } | null)?.wallet);
    const now = clock.now();
    purge(now);
    const total = (db.prepare('SELECT count(*) c FROM auth_challenges').get() as { c: number }).c;
    if (total >= MAX_PENDING_TOTAL) throw new HttpError(429, 'RATE_LIMITED', '지금은 새로 받을 수 없습니다. 잠시 뒤에 다시 시도해 주세요.');
    const nonce = b64url(randomBytes(24));
    const message = loginMessage(siteOrigin, now, nonce);
    db.prepare('INSERT INTO auth_challenges(wallet, nonce, message, expires_at) VALUES(?,?,?,?)').run(wallet, nonce, message, now + CHALLENGE_TTL_SEC);
    // 지갑마다 대기 문구는 5개까지. 오래된 것부터 버림(남이 다시 받아도 먼저 받은 글이 바로 죽지 않음)
    db.prepare(
      `DELETE FROM auth_challenges WHERE wallet=? AND nonce NOT IN
       (SELECT nonce FROM auth_challenges WHERE wallet=? ORDER BY expires_at DESC, rowid DESC LIMIT ?)`,
    ).run(wallet, wallet, MAX_PENDING_PER_WALLET);
    return { message };
  });

  app.post('/api/auth/verify', async (req) => {
    const body = (req.body ?? {}) as { wallet?: unknown; signature?: unknown };
    const wallet = parseWallet(body.wallet);
    const now = clock.now();
    purge(now);
    const rows = db.prepare('SELECT nonce, message FROM auth_challenges WHERE wallet=?').all(wallet) as { nonce: string; message: string }[];
    if (rows.length === 0) throw unauthorized('먼저 서명할 글을 받아야 합니다. 시간이 지났거나 이미 쓴 글일 수 있습니다.');
    if (typeof body.signature !== 'string') throw unauthorized('서명이 필요합니다.');
    const sig = Buffer.from(body.signature, 'base64');
    let used: { nonce: string; message: string } | null = null;
    if (sig.length === 64) {
      const key = await getPublicKeyFromAddress(wallet);
      for (const r of rows) {
        if (await verifySignature(key, new Uint8Array(sig) as SignatureBytes, new TextEncoder().encode(r.message))) { used = r; break; }
      }
    }
    if (!used) throw unauthorized('서명이 맞지 않습니다.'); // 실패해도 문구는 만료까지 둠
    // 한 번 쓰면 지움. 지운 개수로 동시 두 번 쓰기를 막음
    const del = db.prepare('DELETE FROM auth_challenges WHERE wallet=? AND nonce=?').run(wallet, used.nonce);
    if (del.changes !== 1) throw unauthorized('이미 쓴 글입니다.');
    const token = b64url(randomBytes(32));
    db.prepare('INSERT INTO auth_tokens(token, wallet, expires_at) VALUES(?,?,?)').run(token, wallet, now + TOKEN_TTL_SEC);
    return { token };
  });

  guards.set(app, (req) => {
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? /^Bearer (\S+)$/.exec(h) : null;
    if (!m) throw unauthorized('본인 확인이 필요합니다.');
    const row = db.prepare('SELECT wallet, expires_at FROM auth_tokens WHERE token=?').get(m[1]) as
      | { wallet: string; expires_at: number } | undefined;
    if (!row || row.expires_at <= clock.now()) throw unauthorized('본인 확인이 필요합니다. 다시 로그인해 주세요.');
    return row.wallet as Address;
  });
}

/** 플러그인 범위(child)의 요청에서도 parent에 등록한 본인 확인을 씀(requireWallet은 req.server로 찾음). registerAuth 뒤에 부름 */
export function shareAuth(parent: FastifyInstance, child: FastifyInstance): void {
  const g = guards.get(parent);
  if (!g) throw new Error('registerAuth가 먼저 불려야 합니다.');
  guards.set(child, g);
}

// Authorization: Bearer <표>에서 지갑 주소를 꺼냄. 없거나 만료면 401. (req.server = registerAuth한 서버)
export function requireWallet(req: FastifyRequest): Address {
  const g = guards.get(req.server);
  if (!g) throw new Error('registerAuth가 먼저 불려야 합니다.');
  return g(req);
}

/**
 * 선택 로그인(P4 PF4-9): 표가 있고 올바르면 지갑 주소, 없거나 틀리거나 만료면 null. 401을 던지지 않음(API-03).
 * 서버가 닿지 못하는 등 표 읽기 밖의 오류는 그대로 던짐
 */
export function optionalWallet(req: FastifyRequest): Address | null {
  try {
    return requireWallet(req);
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) return null;
    throw e;
  }
}
