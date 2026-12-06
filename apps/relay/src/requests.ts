/**
 * 접촉 요청 API-06~08(7-1번 14.2절·8.3절, 5번 2.3절). P3 Task 9(W13-1).
 * - 연락 방법과 메모는 개인정보: 서버 표에만 두고 체인에 올리지 않음. 연락 방법은 승인한 보유자와 그 요청을 보낸 지갑만 읽고, 7일 뒤 지움(cleanup.ts).
 * - 서버 기록(log)에는 주소(경로 꼴), 상태 코드, 지갑, 걸린 시간만 남김. 본문·memo·contact·물음표 뒤 값은 남기지 않음(14.2절 끝).
 * - HTTP 상태는 P3-16. 글자 수는 코드 포인트로 셈(메모 0~500, 연락 방법 1~1,000).
 * - owner는 요청을 받을 때 체인의 자산 계정에서 읽은 holder. 등록부에 자산의 보유자를 바꾸는 명령이 없으므로 API-07·08은 표에 적힌 owner로 판단함.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { address, fetchEncodedAccount, type Address } from '@solana/kit';
import { CONTACT_MAX, MEMO_MAX, codePointLength } from '@ppr/core';
import { isRsa2048Spki } from '@ppr/crypto';
// 2판 자산 계정(AssetV2 ["asset2"], Task C3). 아래 코드는 그대로 두려고 1판 이름으로 받음
import { ASSET_V2_DISCRIMINATOR as ASSET_DISCRIMINATOR, ASSET_V2_SIZE as ASSET_SIZE, decodeAssetV2 as decodeAsset } from '@ppr/registry-client';
import { HttpError } from './auth';
import { requirePrincipal, requireRole } from './accounts';
import { SEVEN_DAYS_SEC, isTestMode, type Clock } from './clock';
import { redactText } from './config';
import type { Db } from './db';
import { Limiter } from './limiter';
import type { RelayRpc } from './relay';

// 글자 수 한도는 @ppr/core(P4-11). 이 파일을 가져오는 곳을 위해 다시 내보냄
export { CONTACT_MAX, MEMO_MAX };
/**
 * 1분 한도(D-94, D-95). API-06(체인을 읽음)은 접속지별, API-07·08(서버 표만 읽음)은 본인 확인한 지갑별로 같은 수를 셈.
 * e2e는 모든 요청이 127.0.0.1에서 오므로 목록 읽기를 접속지로 세면 시험 묶음이 끊김
 */
export const CONTACT_PER_IP_PER_MIN = 60;

/** 시험 모드(PPR_TEST=1)에서만 PPR_TEST_CONTACT_RATE_PER_MIN(양의 정수)으로 한도를 바꿈. 아니면 undefined(기본값) */
export function contactRatePerMinFromEnv(env: NodeJS.ProcessEnv): number | undefined {
  if (!isTestMode(env) || env.PPR_TEST_CONTACT_RATE_PER_MIN === undefined) return undefined;
  const raw = env.PPR_TEST_CONTACT_RATE_PER_MIN;
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new Error('PPR_TEST_CONTACT_RATE_PER_MIN은 1 이상의 정수여야 합니다.');
  return Number(raw);
}
const ED25519_SIG_BYTES = 64;

/** 이 파일이 내는 오류 code(화면 문구 짝은 apps/web lib/errors.ts의 API_CODES·RELAY_CODES, PF-2) */
export const CONTACT_CODES = [
  'UNAUTHORIZED', 'RATE_LIMITED', 'CHAIN_UNAVAILABLE', 'BAD_ADDRESS', 'BAD_REQUEST', 'NOT_FOUND',
  'TOO_LONG', 'BAD_KEY', 'DUPLICATE_PENDING', 'BAD_ROLE', 'NOT_HOLDER', 'ALREADY_DECIDED',
] as const;
type ContactCode = (typeof CONTACT_CODES)[number];

const fail = (status: number, code: ContactCode, message: string) => new HttpError(status, code, message);
const codePoints = codePointLength;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** base64 글자를 바이트로. 꼴이 틀리거나 비었으면 null */
function b64(v: unknown): Buffer | null {
  if (typeof v !== 'string' || v.length === 0 || !BASE64.test(v)) return null;
  return Buffer.from(v, 'base64');
}

/** RSA 2048비트 공개키(spki DER)인가(7-1번 14.2절 ③)는 @ppr/crypto의 검사를 씀(PF4-10). 이 파일을 가져오는 곳을 위해 다시 내보냄 */
export { isRsa2048Spki };

type Row = {
  id: number; asset: string; owner: string; requester: string; memo: string | null;
  enc_pubkey: Buffer | null; enc_pubkey_sig: Buffer | null; status: 'pending' | 'approved' | 'rejected';
  contact: string | null; created_at: number; decided_at: number | null;
  /** 요청자가 이메일 계정이면 그 계정의 서명 열쇠 주소와 회사 이름(옛 지갑 요청자면 null). 보유자에게만 보임 */
  req_signer: string | null; req_company: string | null;
  /** handoffs 표를 붙여 읽은 칸(전달함, W7). 줄이 없으면 둘 다 null */
  handoff_state: 'uploaded' | 'received' | 'expired' | null; handoff_uploaded_at: number | null;
};

/** API-07 한 줄(apps/web lib/api.ts ContactRequestRow와 같은 모양). holder에게만 열쇠·서명, viewer에게만 contact */
function toRow(r: Row, role: 'holder' | 'viewer') {
  const base = {
    id: r.id, asset: r.asset, requester: r.requester, memo: r.memo, status: r.status,
    createdAt: r.created_at, decidedAt: r.decided_at, hasEncKey: r.enc_pubkey !== null,
    // 전달함(API-04·05·11, W7): 올린 적이 없으면 null, 있으면 상태와 올린 시각·지워질 시각(올린 시각 + 7일). 표만 읽음(handoffs.ts를 가져오지 않음, 14절 파일 나눔)
    handoff: r.handoff_state === null || r.handoff_uploaded_at === null ? null
      : { state: r.handoff_state, uploadedAt: r.handoff_uploaded_at, expiresAt: r.handoff_uploaded_at + SEVEN_DAYS_SEC },
  };
  return role === 'holder'
    // 보유자의 브라우저가 암호화 공개키의 서명을 검사할 열쇠: 증권사 계정의 서명 열쇠(requesterSigner), 옛 지갑 요청이면 requester 자체
    ? {
      ...base, requesterSigner: r.req_signer, requesterCompany: r.req_company,
      encPubkey: r.enc_pubkey?.toString('base64') ?? null, encPubkeySig: r.enc_pubkey_sig?.toString('base64') ?? null,
    }
    : { ...base, contact: r.contact };
}

export type ContactDeps = {
  db: Db; rpc: RelayRpc | null; clock: Clock; program: Address;
  /** 서버 기록. 기본은 console.log */
  log?: (m: string) => void;
  /** 1분 한도(API-06은 접속지별, API-07·08은 지갑별). 없으면 CONTACT_PER_IP_PER_MIN(시험에서만 바꿈) */
  ratePerMin?: number;
};

export function registerContactRequests(app: FastifyInstance, deps: ContactDeps): void {
  const { db, clock, program } = deps;
  const log = (m: string) => (deps.log ?? ((x: string) => console.log(x)))(redactText(m));
  const limit = deps.ratePerMin ?? CONTACT_PER_IP_PER_MIN;
  const perIp = new Limiter(clock, limit);
  const perWallet = new Limiter(clock, limit);
  const wallets = new WeakMap<FastifyRequest, string>();
  /** API-06: 보낸 때의 증권사 서명 열쇠(요청 줄에 적어 둠, 최종 검토 Minor 8) */
  const signers = new WeakMap<FastifyRequest, string | null>();
  const started = new WeakMap<FastifyRequest, number>();
  const rateLimited = () => new HttpError(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');

  // 본인: 증권사 계정 번호 / 보유자 계정의 서명 열쇠(계정 표만, 최종 검토 I-1)
  const authed = (req: FastifyRequest): string => {
    const w = requirePrincipal(req);
    wallets.set(req, w);
    return w;
  };
  /** API-06: 접속지별 시도 수를 표 검사보다 먼저 셈(실패한 요청도 셈). 넘으면 체인을 읽지 않고 429. 보내는 쪽은 승인된 증권사 계정만(처리 함수 안에서 다시 봄, I-1) */
  const beginByIp = (req: FastifyRequest): string => {
    started.set(req, performance.now());
    if (!perIp.allow(`ip:${req.ip}`)) throw rateLimited();
    const firm = requireRole(req, 'firm');
    wallets.set(req, firm.id);
    signers.set(req, firm.signer);
    return firm.id;
  };
  /** API-07·08: 본인 확인한 뒤 그 지갑으로 셈(표 없는 요청은 401, 한도를 쓰지 않음) */
  const beginByWallet = (req: FastifyRequest): string => {
    started.set(req, performance.now());
    const w = authed(req);
    if (!perWallet.allow(`wallet:${w}`)) throw rateLimited();
    return w;
  };

  // 요청 기록: 방식, 경로 꼴(:id, 물음표 뒤 없음), 상태 코드, 지갑, 걸린 시간만(14.2절)
  app.addHook('onResponse', async (req, reply) => {
    const t0 = started.get(req);
    if (t0 === undefined) return;
    const ms = Math.round(performance.now() - t0);
    log(`[contact] ${req.method} ${req.routeOptions.url} ${reply.statusCode} ${wallets.get(req) ?? '-'} ${ms}ms`);
  });

  /**
   * 체인의 자산 계정에서 보유자를 읽음. 없거나 등록부의 자산 계정이 아니면 NOT_FOUND(judge load와 같은 기준).
   * 읽기 자체가 실패하면(접속 끊김, 시간 초과, 429 다시 시도 끝) 503 CHAIN_UNAVAILABLE(500 INTERNAL이 아님, CR-1). 원인은 서버 기록에만
   */
  const readHolder = async (rpc: RelayRpc, asset: Address): Promise<Address> => {
    let acc: Awaited<ReturnType<typeof fetchEncodedAccount>>;
    try {
      acc = await fetchEncodedAccount(rpc, asset, { commitment: 'confirmed' });
    } catch (e) {
      log(`[contact] 자산 읽기 실패 ${asset}: ${(e as Error)?.message ?? String(e)}`);
      throw fail(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.');
    }
    if (!acc.exists || acc.programAddress !== program || acc.data.length !== ASSET_SIZE
      || !ASSET_DISCRIMINATOR.every((b, i) => acc.data[i] === b)) throw fail(404, 'NOT_FOUND', '그 주소의 자산을 찾지 못했습니다.');
    return decodeAsset(acc).data.holder;
  };

  // API-06 접촉 요청
  app.post('/api/contact-requests', async (req) => {
    const wallet = beginByIp(req);
    const body = (req.body ?? {}) as { asset?: unknown; memo?: unknown; encPubkey?: unknown; encPubkeySig?: unknown };
    let asset: Address;
    try { asset = address(body.asset as string); } catch { throw fail(400, 'BAD_ADDRESS', '자산 주소 형식이 맞지 않습니다.'); }
    if (body.memo !== undefined && body.memo !== null && typeof body.memo !== 'string') throw fail(400, 'BAD_REQUEST', '메모는 글이어야 합니다.');
    const memo = typeof body.memo === 'string' ? body.memo : null;
    if (!deps.rpc) throw fail(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.');
    // ① 체인에서 보유자
    const owner = await readHolder(deps.rpc, asset);
    // ② 메모 500자(코드 포인트)
    if (memo !== null && codePoints(memo) > MEMO_MAX) throw fail(400, 'TOO_LONG', `메모는 ${MEMO_MAX}자까지 적을 수 있습니다.`);
    // ③ 암호화 공개키: 있으면 서명도 있고(64바이트), RSA 2048 spki. 서명만 있는 것도 거부
    let encPubkey: Buffer | null = null;
    let encPubkeySig: Buffer | null = null;
    const hasKey = body.encPubkey !== undefined && body.encPubkey !== null;
    const hasSig = body.encPubkeySig !== undefined && body.encPubkeySig !== null;
    if (hasKey || hasSig) {
      encPubkey = b64(body.encPubkey);
      encPubkeySig = b64(body.encPubkeySig);
      if (!encPubkey || !encPubkeySig || encPubkeySig.length !== ED25519_SIG_BYTES || !(await isRsa2048Spki(encPubkey))) {
        throw fail(400, 'BAD_KEY', '암호화 공개키는 RSA 2048비트(spki, base64)이고 지갑 서명(64바이트, base64)이 함께 있어야 합니다.');
      }
    }
    // ④ 같은 자산·같은 지갑의 대기 요청 ⑤ 저장(동시에 두 번 와도 표의 고유 색인이 막음)
    const dup = () => fail(409, 'DUPLICATE_PENDING', '이 자산에 아직 답을 기다리는 요청이 있습니다.');
    if (db.prepare("SELECT 1 FROM contact_requests WHERE asset=? AND requester=? AND status='pending'").get(asset, wallet)) throw dup();
    try {
      const r = db.prepare(
        "INSERT INTO contact_requests(asset, owner, requester, memo, enc_pubkey, enc_pubkey_sig, status, contact, created_at, decided_at, requester_signer) VALUES(?,?,?,?,?,?,'pending',NULL,?,NULL,?)",
      ).run(asset, owner, wallet, memo, encPubkey, encPubkeySig, clock.now(), signers.get(req) ?? null);
      // 연락한 증권사는 그 자산의 새 문서 알림이 기본으로 켜짐(이미 꺼 둔 줄은 그대로, 설계서 6.4)
      db.prepare('INSERT OR IGNORE INTO watches(account, asset, on_) SELECT id, ?, 1 FROM accounts WHERE id=?').run(asset, wallet);
      return { id: Number(r.lastInsertRowid) };
    } catch (e) {
      if ((e as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') throw dup();
      throw e;
    }
  });

  // API-07 요청 목록(최신순)
  app.get('/api/contact-requests', async (req) => {
    const wallet = beginByWallet(req);
    const role = (req.query as { role?: unknown }).role;
    if (role !== 'holder' && role !== 'viewer') throw fail(400, 'BAD_ROLE', 'role은 holder 또는 viewer여야 합니다.');
    const col = role === 'holder' ? 'owner' : 'requester';
    const rows = db.prepare(
      `SELECT c.*, COALESCE(c.requester_signer, a.signer) AS req_signer, a.company AS req_company, h.state AS handoff_state, h.uploaded_at AS handoff_uploaded_at
       FROM contact_requests c LEFT JOIN handoffs h ON h.request_id = c.id LEFT JOIN accounts a ON a.id = c.requester
       WHERE c.${col}=? ORDER BY c.created_at DESC, c.id DESC`,
    ).all(wallet) as Row[];
    return rows.map((r) => toRow(r, role));
  });

  // API-08 승인과 거절
  app.post('/api/contact-requests/:id/decision', async (req) => {
    const wallet = beginByWallet(req);
    const rawId = (req.params as { id: string }).id;
    if (!/^[1-9]\d{0,15}$/.test(rawId)) throw fail(400, 'BAD_REQUEST', '요청 번호 형식이 맞지 않습니다.');
    const id = Number(rawId);
    const body = (req.body ?? {}) as { approve?: unknown; contact?: unknown };
    if (typeof body.approve !== 'boolean') throw fail(400, 'BAD_REQUEST', 'approve는 참 또는 거짓이어야 합니다.');
    const row = db.prepare('SELECT owner, status FROM contact_requests WHERE id=?').get(id) as { owner: string; status: string } | undefined;
    if (!row) throw fail(404, 'NOT_FOUND', '그 번호의 요청을 찾지 못했습니다.');
    // ① 표의 지갑이 owner인가 ② pending인가
    if (row.owner !== wallet) throw fail(403, 'NOT_HOLDER', '이 요청을 받은 보유자만 승인하거나 거절할 수 있습니다.');
    const decided = () => fail(409, 'ALREADY_DECIDED', '이미 승인하거나 거절한 요청입니다.');
    if (row.status !== 'pending') throw decided();
    // ③ 승인이면 연락 방법(1~1,000자, 받은 글자 그대로 저장), 거절이면 상태만
    let contact: string | null = null;
    if (body.approve) {
      if (typeof body.contact !== 'string' || body.contact.trim().length === 0) throw fail(400, 'BAD_REQUEST', '승인하려면 연락 방법을 적어야 합니다.');
      if (codePoints(body.contact) > CONTACT_MAX) throw fail(400, 'TOO_LONG', `연락 방법은 ${CONTACT_MAX}자까지 적을 수 있습니다.`);
      contact = body.contact;
    }
    const status = body.approve ? 'approved' : 'rejected';
    const r = db.prepare("UPDATE contact_requests SET status=?, contact=?, decided_at=? WHERE id=? AND owner=? AND status='pending'")
      .run(status, contact, clock.now(), id, wallet);
    if (r.changes !== 1) throw decided(); // 동시에 두 번 결정
    return { status };
  });
}
