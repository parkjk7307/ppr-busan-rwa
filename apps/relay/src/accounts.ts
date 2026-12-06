/**
 * 이메일 계정(ADR-0005, 설계서 6.1): 회사 이메일 + 6자리 코드 로그인, 모의 KYC, 역할, 브라우저 서명 열쇠 묶기, 운영자 승인.
 * - 세션은 계정 기준(sessions 표). 지갑 서명 로그인(auth.ts)은 그대로 두고 운영자의 관리 지갑·옛 API가 씀.
 * - 회사 정보는 이 서버의 accounts 표에만 둠. 체인에는 올리지 않음(보유자는 소금 친 이름 지문만).
 * - 서버는 누구의 서명도 대신하지 않음: 열쇠는 공개키만 받고, 소유 증명(proof)은 그 열쇠의 서명으로 확인함.
 */
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { address, getPublicKeyFromAddress, verifySignature, type SignatureBytes } from '@solana/kit';
import { issuerNameHash, toHex } from '@ppr/core';
import type { Db } from './db';
import type { Clock } from './clock';
import { isTestMode } from './clock';
import { HttpError, requireWallet } from './auth';
import { Limiter } from './limiter';
import type { MailSender } from './mail';
import { MockMailSender } from './mail';

export const CODE_TTL_SEC = 10 * 60;
export const CODE_MAX_WRONG = 5;
export const SESSION_TTL_SEC = 8 * 60 * 60;
export const LOGIN_PER_IP_PER_MIN = 20;
export const LOGIN_GLOBAL_PER_MIN = 600;
export const CODE_PER_EMAIL_PER_MIN = 5;
/** 이메일마다 코드를 받는 수의 시간·하루 상한(최종 검토 Minor 2). 코드마다 틀림 5번이라 하루에 맞혀 볼 수 있는 수 ≤ 30 × 5 = 150(약 0.015%) */
export const CODE_PER_EMAIL_PER_HOUR = 10;
export const CODE_PER_EMAIL_PER_DAY = 30;
export const KEY_PROOF_PREFIX = 'ppr:key:v1:';
export const COMPANY_MAX = 50;
const FIELD_MAX = 30;

export type Role = 'firm' | 'holder' | 'operator';
export type Account = { id: string; email: string; role: Role | null; kyc: 'none' | 'pending' | 'approved'; company: string | null; signer: string | null };

type Row = {
  id: string; email: string; role: Role | null; kyc: Account['kyc']; company: string | null; biz_no: string | null;
  contact: string | null; title: string | null; signer: string | null; new_signer: string | null; created_at: number;
};

const toAccount = (r: Row): Account => ({ id: r.id, email: r.email, role: r.role, kyc: r.kyc, company: r.company, signer: r.signer });

/** 시험 모드에서만 PPR_TEST_LOGIN_RATE_PER_MIN(양의 정수)으로 접속지별 로그인 한도를 바꿈(D-232와 같은 꼴). 아니면 undefined */
export function loginRatePerMinFromEnv(env: NodeJS.ProcessEnv): number | undefined {
  if (!isTestMode(env) || env.PPR_TEST_LOGIN_RATE_PER_MIN === undefined) return undefined;
  const raw = env.PPR_TEST_LOGIN_RATE_PER_MIN;
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new Error('PPR_TEST_LOGIN_RATE_PER_MIN은 1 이상의 정수여야 합니다.');
  return Number(raw);
}

/** 시험 모드에서만 PPR_TEST_LOGIN_CODE(6자리 숫자)로 로그인 코드를 고정함(e2e). 아니면 undefined */
export function fixedLoginCodeFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  if (!isTestMode(env) || env.PPR_TEST_LOGIN_CODE === undefined) return undefined;
  if (!/^\d{6}$/.test(env.PPR_TEST_LOGIN_CODE)) throw new Error('PPR_TEST_LOGIN_CODE는 숫자 6자리여야 합니다.');
  return env.PPR_TEST_LOGIN_CODE;
}

/** 운영자 이메일 목록(PPR_OPERATOR_EMAILS, 쉼표로 나눔) */
export function operatorEmailsFromEnv(env: NodeJS.ProcessEnv): string[] {
  return (env.PPR_OPERATOR_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s.length > 0);
}

export interface AccountsDeps {
  db: Db;
  clock: Clock;
  mail?: MailSender;
  /** 시험 모드(PPR_TEST)나 시연 모드(PPR_DEMO)면 코드를 응답에 보임 */
  showMockCode: boolean;
  /** 시험 모드(PPR_TEST)일 때만 fixedCode를 씀 */
  testMode?: boolean;
  fixedCode?: string;
  operatorEmails?: string[];
  loginRatePerMin?: number;
  /** 체인 설정의 관리 열쇠 주소(관리 열쇠 지갑으로 운영자 세션, 최종 검토 Minor 1). 체인 접속이 없으면 없음(503) */
  adminWallet?: () => Promise<string>;
  /** 그 서명 열쇠가 체인에 등록된(해지 안 된) 보유자인가(운영자의 새 열쇠 등록 마무리, 최종 검토 I-4). 체인 접속이 없으면 없음(503) */
  issuerActive?: (signer: string) => Promise<boolean>;
}

const bad = (code: string, msg: string) => new HttpError(400, code, msg);
const unauthorized = (m = '로그인이 필요합니다.') => new HttpError(401, 'UNAUTHORIZED', m);
const forbidden = () => new HttpError(403, 'ROLE_FORBIDDEN', '이 기능을 쓸 수 있는 역할이 아니거나 아직 승인 전입니다.');

const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;
export const normalizeEmail = (v: unknown): string => {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (e.length > 254 || !EMAIL.test(e)) throw bad('BAD_EMAIL', '회사 이메일 형식이 맞지 않습니다.');
  return e;
};

const codePoints = (s: string) => [...s].length;
const sha = (s: string) => createHash('sha256').update(s).digest();

const lookups = new WeakMap<FastifyInstance, (req: FastifyRequest) => Account | null>();

/** 계정 표가 있으면 그 계정, 없거나 틀리면 null(401을 던지지 않음) */
export function optionalAccount(req: FastifyRequest): Account | null {
  const g = lookups.get(req.server);
  return g ? g(req) : null;
}

/** 로그인한 계정, 없으면 401 */
export function requireAccount(req: FastifyRequest): Account {
  const g = lookups.get(req.server);
  if (!g) throw new Error('registerAccounts가 먼저 불려야 합니다.');
  const a = g(req);
  if (!a) throw unauthorized();
  return a;
}

/** 플러그인 범위(child)의 요청에서도 parent에 등록한 계정 표 읽기를 씀(전달함 길). registerAccounts 뒤에 부름 */
export function shareAccounts(parent: FastifyInstance, child: FastifyInstance): void {
  const g = lookups.get(parent);
  if (!g) throw new Error('registerAccounts가 먼저 불려야 합니다.');
  lookups.set(child, g);
}

/**
 * 접촉 요청·전달함의 본인(2판 S3). 계정 표만 받음: 승인된 증권사는 계정 번호, 승인된 보유자는 묶인 서명 열쇠 주소(자산의 보유자 칸과 같은 값).
 * 그 밖의 계정(승인 전, 운영자, 열쇠 없는 보유자)은 403, 계정 표가 없으면(옛 지갑 표 포함) 401.
 * 옛 지갑 표 길은 없앰(최종 검토 I-1: 가입 검토 없는 아무 지갑이 증권사처럼 연락 요청을 보낼 수 있었음)
 */
export function requirePrincipal(req: FastifyRequest): string {
  const a = requireAccount(req);
  if (a.kyc === 'approved' && a.role === 'firm') return a.id;
  if (a.kyc === 'approved' && a.role === 'holder' && a.signer) return a.signer;
  throw forbidden();
}

/** 소개 쓰기(API-10)의 본인: 계정 표면 requirePrincipal, 아니면 옛 지갑 표의 지갑 주소(그 길은 체인의 보유자 칸과 서명자 정보를 다시 봄) */
export function requireIntroPrincipal(req: FastifyRequest): string {
  return optionalAccount(req) ? requirePrincipal(req) : requireWallet(req);
}

/** 승인된 계정이 이 역할 중 하나가 아니면 403 ROLE_FORBIDDEN(승인 전이면 역할이 있어도 403). 로그인 안 했으면 401 */
export function requireRole(req: FastifyRequest, ...roles: Role[]): Account {
  const a = requireAccount(req);
  if (a.kyc !== 'approved' || !a.role || !roles.includes(a.role)) throw forbidden();
  return a;
}

/**
 * 길 규칙: 계정 표를 가진 요청에만 적용(옛 지갑 표와 표 없는 요청은 그 길의 본인 확인이 답함). 접촉·저장·제외는 증권사, 대납은 보유자.
 * 경로는 맞춰진 경로 꼴(req.routeOptions.url)로 봄: 글자를 %로 바꿔 쓴 주소(/api/contact-request%73)도 같은 꼴로 걸림(최종 검토 I-1).
 * 이 훅은 겹친 막음이고, 각 길의 처리 함수도 역할을 다시 봄(접촉 요청은 requireRole('firm'))
 */
const FIRM_ONLY = /^\/api\/(contact|saved|exclusions|watch|visit|sourcing|notifications)(\/|$)/;
const HOLDER_ONLY = /^\/api\/relay(\/|$)/;
function rolesForPath(method: string, path: string): Role[] | null {
  if (FIRM_ONLY.test(path) || (method === 'POST' && path === '/api/contact-requests')) return ['firm'];
  if (HOLDER_ONLY.test(path)) return ['holder'];
  return null;
}

export function registerAccounts(app: FastifyInstance, deps: AccountsDeps) {
  const { db, clock } = deps;
  const mail = deps.mail ?? new MockMailSender();
  const operators = new Set((deps.operatorEmails ?? []).map((e) => e.toLowerCase()));
  const perIp = new Limiter(clock, deps.loginRatePerMin ?? LOGIN_PER_IP_PER_MIN);
  const perIpVerify = new Limiter(clock, deps.loginRatePerMin ?? LOGIN_PER_IP_PER_MIN);
  const global = new Limiter(clock, LOGIN_GLOBAL_PER_MIN);
  const perEmail = new Limiter(clock, CODE_PER_EMAIL_PER_MIN);
  const perEmailHour = new Limiter(clock, CODE_PER_EMAIL_PER_HOUR, 60 * 60);
  const perEmailDay = new Limiter(clock, CODE_PER_EMAIL_PER_DAY, 24 * 60 * 60);
  const limited = () => new HttpError(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');

  const byId = (id: string) => db.prepare('SELECT * FROM accounts WHERE id=?').get(id) as Row | undefined;
  const rowOf = (req: FastifyRequest): Row | null => {
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? /^Bearer (\S+)$/.exec(h) : null;
    if (!m) return null;
    return (db.prepare(
      'SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token=? AND s.expires_at > ?',
    ).get(m[1], clock.now()) as Row | undefined) ?? null;
  };
  lookups.set(app, (req) => { const r = rowOf(req); return r ? toAccount(r) : null; });
  const mustRow = (req: FastifyRequest): Row => { const r = rowOf(req); if (!r) throw unauthorized(); return r; };
  const mustOperator = (req: FastifyRequest): Row => {
    const r = mustRow(req);
    if (r.role !== 'operator' || r.kyc !== 'approved') throw forbidden();
    return r;
  };

  // 역할 길 규칙. 계정 표일 때만 걸림
  app.addHook('onRequest', async (req) => {
    const need = rolesForPath(req.method, req.routeOptions?.url ?? req.url.split('?')[0]!);
    if (!need) return;
    const r = rowOf(req);
    if (!r) return;
    if (r.kyc !== 'approved' || !r.role || !need.includes(r.role)) throw forbidden();
  });

  app.post('/api/login/code', async (req) => {
    const ipKey = `ip:${req.ip}`;
    if (!perIp.wouldAllow(ipKey) || !global.wouldAllow('all')) throw limited();
    perIp.record(ipKey);
    global.record('all');
    const email = normalizeEmail((req.body as { email?: unknown } | null)?.email);
    const ek = `email:${email}`;
    if (!perEmail.wouldAllow(ek) || !perEmailHour.wouldAllow(ek) || !perEmailDay.wouldAllow(ek)) throw limited();
    perEmail.record(ek);
    perEmailHour.record(ek);
    perEmailDay.record(ek);
    const code = deps.testMode === true && deps.fixedCode ? deps.fixedCode : String(randomInt(0, 1_000_000)).padStart(6, '0');
    db.prepare(
      'INSERT INTO login_codes(email, code_hash, expires_at, attempts) VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0',
    ).run(email, sha(`${email}:${code}`).toString('hex'), clock.now() + CODE_TTL_SEC);
    const sent = await mail.send(email, code);
    // 운영자 이메일의 코드는 모드와 상관없이 응답에 싣지 않음(시연 서버를 밖에 열면 아무나 운영자가 되므로, 최종 검토 Minor 1).
    // 시연의 운영자는 관리 열쇠 지갑으로 들어가고(POST /api/login/admin-wallet), 시험은 고정 코드(PPR_TEST_LOGIN_CODE)로 들어감
    if (operators.has(email)) return { sent: true };
    return deps.showMockCode && sent.mockCode !== undefined ? { sent: true, mockCode: sent.mockCode } : { sent: true };
  });

  const unavailable = () => new HttpError(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.');
  /** 계정 하나에 새 세션 표(8시간) */
  const newSession = (accountId: string, now: number): string => {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions(token, account_id, expires_at) VALUES(?,?,?)').run(token, accountId, now + SESSION_TTL_SEC);
    return token;
  };
  /** 운영자 이메일의 계정(없으면 만들고, 있으면 운영자·승인으로 맞춤) */
  const operatorAccount = (email: string, now: number): Row => {
    const acc = db.prepare('SELECT * FROM accounts WHERE email=?').get(email) as Row | undefined;
    if (!acc) {
      db.prepare("INSERT INTO accounts(id, email, role, kyc, created_at) VALUES(?,?,'operator','approved',?)").run(randomUUID(), email, now);
    } else if (acc.role !== 'operator' || acc.kyc !== 'approved') {
      db.prepare("UPDATE accounts SET role='operator', kyc='approved' WHERE id=?").run(acc.id);
    }
    return db.prepare('SELECT * FROM accounts WHERE email=?').get(email) as Row;
  };

  // 관리 열쇠 지갑으로 운영자 세션(시연 모드의 운영자 로그인, 최종 검토 Minor 1): 지갑 표(/api/auth/verify)의 지갑이 체인 설정의 관리 열쇠일 때만.
  // 운영자 계정은 운영자 이메일 목록의 첫 이메일
  app.post('/api/login/admin-wallet', async (req) => {
    if (!perIpVerify.allow(`ip:${req.ip}`)) throw limited();
    const wallet = requireWallet(req);
    if (!deps.adminWallet) throw unavailable();
    let admin: string;
    try { admin = await deps.adminWallet(); } catch { throw unavailable(); }
    if (wallet !== admin) throw new HttpError(403, 'NOT_ADMIN', '관리 열쇠로 본인 확인한 경우에만 운영자로 들어갈 수 있습니다.');
    const email = [...operators][0];
    if (!email) throw forbidden();
    const now = clock.now();
    const acc = operatorAccount(email, now);
    return { token: newSession(acc.id, now), account: toAccount(acc) };
  });

  // 로그아웃: 이 표의 세션을 지움(최종 검토 Minor 3). 표가 없거나 이미 없어도 200
  app.post('/api/logout', async (req) => {
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? /^Bearer (\S+)$/.exec(h) : null;
    if (m) db.prepare('DELETE FROM sessions WHERE token=?').run(m[1]);
    return { ok: true };
  });

  app.post('/api/login/verify', async (req) => {
    const ipKey = `ip:${req.ip}`;
    if (!perIpVerify.allow(ipKey)) throw limited();
    const body = (req.body ?? {}) as { email?: unknown; code?: unknown };
    const email = normalizeEmail(body.email);
    const now = clock.now();
    const row = db.prepare('SELECT code_hash, expires_at, attempts FROM login_codes WHERE email=?').get(email) as
      | { code_hash: string; expires_at: number; attempts: number } | undefined;
    if (!row || row.expires_at <= now) {
      if (row) db.prepare('DELETE FROM login_codes WHERE email=?').run(email);
      throw new HttpError(401, 'CODE_EXPIRED', '코드가 만료됐거나 없습니다. 새 코드를 받아 주세요.');
    }
    const given = typeof body.code === 'string' ? body.code.trim() : '';
    const ok = /^\d{6}$/.test(given) && timingSafeEqual(sha(`${email}:${given}`), Buffer.from(row.code_hash, 'hex'));
    if (!ok) {
      const attempts = row.attempts + 1;
      if (attempts >= CODE_MAX_WRONG) db.prepare('DELETE FROM login_codes WHERE email=?').run(email);
      else db.prepare('UPDATE login_codes SET attempts=? WHERE email=?').run(attempts, email);
      throw new HttpError(401, 'BAD_CODE', '코드가 맞지 않습니다.');
    }
    db.prepare('DELETE FROM login_codes WHERE email=?').run(email); // 한 번 쓰면 끝
    let acc: Row;
    if (operators.has(email)) {
      acc = operatorAccount(email, now);
    } else {
      if (!db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email)) {
        db.prepare("INSERT INTO accounts(id, email, role, kyc, created_at) VALUES(?,?,NULL,'none',?)").run(randomUUID(), email, now);
      }
      acc = db.prepare('SELECT * FROM accounts WHERE email=?').get(email) as Row;
    }
    return { token: newSession(acc.id, now), account: toAccount(acc) };
  });

  app.get('/api/me', async (req) => toAccount(mustRow(req)));

  app.post('/api/kyc', async (req) => {
    const acc = mustRow(req);
    if (acc.role === 'operator') throw new HttpError(409, 'IS_OPERATOR', '운영자 계정은 가입 검토를 낼 수 없습니다.');
    if (acc.kyc === 'approved') throw new HttpError(409, 'ALREADY_APPROVED', '이미 승인된 계정입니다.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const company = text(b.company), contact = text(b.contact), title = text(b.title);
    const bizNo = typeof b.bizNo === 'string' ? b.bizNo.replace(/[\s-]/g, '') : '';
    if ((b.role !== 'firm' && b.role !== 'holder') || !company || codePoints(company) > COMPANY_MAX || !contact || codePoints(contact) > FIELD_MAX
      || !title || codePoints(title) > FIELD_MAX || !/^\d{10}$/.test(bizNo)) {
      throw bad('BAD_KYC', '역할, 회사명, 사업자등록번호(숫자 10자리), 담당자 이름, 직함을 모두 바르게 적어 주세요.');
    }
    // 검토 중일 때만 여기 옴(승인 뒤에는 409). 이름 소금은 승인 때 issuers 표에 만듦
    db.prepare("UPDATE accounts SET role=?, kyc='pending', company=?, biz_no=?, contact=?, title=? WHERE id=?")
      .run(b.role, company, bizNo, contact, title, acc.id);
    return toAccount(byId(acc.id)!);
  });

  app.post('/api/keys', async (req) => {
    const acc = mustRow(req);
    if (acc.role === 'operator') throw new HttpError(409, 'IS_OPERATOR', '운영자 계정은 서명 열쇠를 묶지 않습니다.');
    const b = (req.body ?? {}) as { pubkey?: unknown; proof?: unknown; replace?: unknown };
    let pubkey;
    try { pubkey = address(b.pubkey as string); } catch { throw bad('BAD_KEY', '열쇠 주소 형식이 맞지 않습니다.'); }
    const sig = typeof b.proof === 'string' ? Buffer.from(b.proof, 'base64') : Buffer.alloc(0);
    let proven = false;
    if (sig.length === 64) {
      proven = await verifySignature(await getPublicKeyFromAddress(pubkey), new Uint8Array(sig) as SignatureBytes, new TextEncoder().encode(KEY_PROOF_PREFIX + acc.id));
    }
    if (!proven) throw bad('BAD_KEY_PROOF', '그 열쇠로 한 서명이 맞지 않습니다.');
    const registered = acc.kyc === 'approved' && acc.role === 'holder' && acc.signer !== null;
    if (registered && acc.signer !== pubkey) {
      // 등록된 보유자 열쇠는 바꾸지 않음. 새 열쇠는 요청만 남김(자산 잇기는 운영자와 체인 쪽, 설계서 5.5)
      if (b.replace !== true) throw new HttpError(409, 'KEY_LOCKED', '이미 등록된 열쇠가 있어 바꿀 수 없습니다. 새 열쇠로 이어 가려면 요청을 남겨 주세요.');
      db.prepare('UPDATE accounts SET new_signer=? WHERE id=?').run(pubkey, acc.id);
    } else {
      db.prepare('UPDATE accounts SET signer=?, new_signer=NULL WHERE id=?').run(pubkey, acc.id);
    }
    return toAccount(byId(acc.id)!);
  });

  // 이름 소금의 원본은 issuers 표 하나(2판 M0 판정): 계정은 서명 열쇠 주소(signer)로 issuers 줄을 가리킴
  const issuerOf = (signer: string) =>
    db.prepare('SELECT name, salt FROM issuers WHERE pubkey=?').get(signer) as { name: string; salt: Buffer | null } | undefined;
  const registrationOf = (r: Row) => {
    if (r.role !== 'holder' || r.kyc !== 'approved' || !r.signer) return undefined;
    const i = issuerOf(r.signer);
    if (!i?.salt) return undefined;
    const salt = new Uint8Array(i.salt);
    return { signer: r.signer, nameHash: toHex(issuerNameHash(salt, i.name)), salt: toHex(salt) };
  };

  app.get('/api/admin/kyc', async (req) => {
    mustOperator(req);
    const rows = db.prepare(
      "SELECT * FROM accounts WHERE role IN ('firm','holder') AND kyc IN ('pending','approved') ORDER BY (kyc='pending') DESC, created_at DESC, id",
    ).all() as Row[];
    return rows.map((r) => ({
      ...toAccount(r), bizNo: r.biz_no, contact: r.contact, title: r.title, newSigner: r.new_signer, createdAt: r.created_at,
      ...(registrationOf(r) ? { registration: registrationOf(r) } : {}),
    }));
  });

  /** 새 열쇠 요청이 있는 승인된 보유자 줄. 아니면 404·409 */
  const newKeyRow = (id: string): Row & { new_signer: string } => {
    const r = byId(id);
    if (!r || (r.role !== 'firm' && r.role !== 'holder')) throw new HttpError(404, 'NOT_FOUND', '그 가입 검토를 찾지 못했습니다.');
    if (r.role !== 'holder' || r.kyc !== 'approved' || !r.signer || !r.new_signer) {
      throw new HttpError(409, 'NO_NEW_KEY', '이 계정에는 처리할 새 열쇠 요청이 없습니다.');
    }
    return r as Row & { new_signer: string };
  };

  /** 새 열쇠의 issuers 줄(이전 열쇠와 같은 이름·같은 소금). 이미 있으면 그대로 */
  const ensureNewIssuer = (r: Row & { new_signer: string }) => {
    const have = issuerOf(r.new_signer);
    if (have?.salt) return have;
    const old = issuerOf(r.signer!);
    if (!old?.salt) throw new HttpError(409, 'NOT_REGISTERED', '이전 열쇠의 등록 정보(이름 소금)가 없어 같은 이름으로 등록할 수 없습니다.');
    db.prepare('INSERT INTO issuers(pubkey, name, salt) VALUES(?,?,?) ON CONFLICT(pubkey) DO UPDATE SET name=excluded.name, salt=excluded.salt')
      .run(r.new_signer, old.name, old.salt);
    return issuerOf(r.new_signer)!;
  };

  // 운영자의 "새 열쇠 등록"(최종 검토 I-4, 설계서 6.1·5.5): 열쇠를 잃은 보유자가 남긴 새 열쇠를 같은 이름·같은 소금으로 등록할 값을 줌.
  // 화면이 관리 열쇠 지갑으로 2판 register_issuer(새 열쇠, 같은 이름 지문)를 보낸 뒤 /done으로 계정의 서명 열쇠를 바꿈.
  // 옛 자산과 새 자산을 잇는 일(link_asset, 두 기기 공동 서명)은 만들지 않음(못 만든 것)
  app.post('/api/admin/kyc/:id/new-key', async (req) => {
    mustOperator(req);
    const r = newKeyRow((req.params as { id: string }).id);
    const i = ensureNewIssuer(r);
    const salt = new Uint8Array(i.salt!);
    return { registration: { signer: r.new_signer, nameHash: toHex(issuerNameHash(salt, i.name)), salt: toHex(salt) } };
  });

  app.post('/api/admin/kyc/:id/new-key/done', async (req) => {
    mustOperator(req);
    const r = newKeyRow((req.params as { id: string }).id);
    if (!deps.issuerActive) throw unavailable();
    let active: boolean;
    try { active = await deps.issuerActive(r.new_signer); } catch { throw unavailable(); }
    if (!active) throw new HttpError(409, 'NOT_ON_CHAIN', '새 열쇠가 아직 공개 장부에 보유자로 등록되지 않았습니다.');
    ensureNewIssuer(r);
    db.prepare('UPDATE accounts SET signer=new_signer, new_signer=NULL WHERE id=? AND new_signer=?').run(r.id, r.new_signer);
    const after = byId(r.id)!;
    const registration = registrationOf(after);
    return { account: toAccount(after), ...(registration ? { registration } : {}) };
  });

  app.post('/api/admin/kyc/:id/approve', async (req) => {
    mustOperator(req);
    const id = (req.params as { id: string }).id;
    const r = byId(id);
    if (!r || (r.role !== 'firm' && r.role !== 'holder')) throw new HttpError(404, 'NOT_FOUND', '그 가입 검토를 찾지 못했습니다.');
    if (r.kyc === 'none') throw new HttpError(409, 'NOT_SUBMITTED', '아직 가입 검토를 내지 않았습니다.');
    if (r.role === 'holder' && !r.signer) throw new HttpError(409, 'KEY_MISSING', '이 보유자가 아직 서명 열쇠를 만들지 않아 등록할 수 없습니다.');
    db.prepare("UPDATE accounts SET kyc='approved' WHERE id=?").run(id);
    // 보유자: 그 열쇠의 issuers 줄(이름 = 회사명, 소금 32바이트)을 만듦. 이미 있으면(다시 승인) 그대로 둠: 체인에 올린 지문이 바뀌지 않게
    if (r.role === 'holder' && r.signer && !issuerOf(r.signer)?.salt) {
      db.prepare('INSERT INTO issuers(pubkey, name, salt) VALUES(?,?,?) ON CONFLICT(pubkey) DO UPDATE SET name=excluded.name, salt=excluded.salt')
        .run(r.signer, (r.company ?? '').trim(), randomBytes(32));
    }
    const after = byId(id)!;
    const registration = registrationOf(after);
    return { account: toAccount(after), ...(registration ? { registration } : {}) };
  });
}
