/** 시험 도우미: 이메일 계정(증권사·보유자·운영자)을 만들어 승인함. 2판 S3 */
import type { FastifyInstance } from 'fastify';
import { generateKeyPair, getAddressFromPublicKey, signBytes, type Address } from '@solana/kit';

export const KYC = { company: '모의 회사', bizNo: '123-45-67890', contact: '김담당', title: '팀장' };

export type TestAccount = { token: string; id: string; email: string; signer?: Address; sign?: (m: Uint8Array) => Promise<string> };

export const call = (app: FastifyInstance, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token?: string | null, payload?: unknown, ip = '10.1.1.1') =>
  app.inject({ method, url, payload: payload as object | undefined, headers: token ? { authorization: `Bearer ${token}` } : {}, remoteAddress: ip });

export async function login(app: FastifyInstance, email: string): Promise<{ token: string; id: string }> {
  const c = (await call(app, 'POST', '/api/login/code', null, { email })).json();
  const v = (await call(app, 'POST', '/api/login/verify', null, { email, code: c.mockCode })).json();
  return { token: v.token, id: v.account.id };
}

/** 운영자 계정(운영자 이메일의 모의 코드는 응답에 오지 않으므로 표를 바로 넣음, 최종 검토 Minor 1). 운영자 로그인 길은 accounts.test가 봄 */
export async function operator(app: FastifyInstance, email = 'ops@ppr.example'): Promise<TestAccount> {
  const id = `operator-${email}`;
  return { token: seedAccount(app, { id, role: 'operator', email }), id, email };
}

export async function enrollFirm(app: FastifyInstance, op: TestAccount, email: string, company = '모의 증권사'): Promise<TestAccount> {
  const a = await login(app, email);
  await call(app, 'POST', '/api/kyc', a.token, { role: 'firm', ...KYC, company });
  await call(app, 'POST', `/api/admin/kyc/${a.id}/approve`, op.token, {});
  return { ...a, email };
}

/** 보유자: 열쇠를 만들어 묶고 승인. signer는 그 열쇠의 주소(자산의 보유자로 씀), sign은 그 열쇠로 서명 */
export async function enrollHolder(app: FastifyInstance, op: TestAccount, email: string, company = '모의 보유사'): Promise<TestAccount> {
  const a = await login(app, email);
  await call(app, 'POST', '/api/kyc', a.token, { role: 'holder', ...KYC, company });
  const kp = await generateKeyPair();
  const signer = await getAddressFromPublicKey(kp.publicKey);
  const sign = async (m: Uint8Array) => Buffer.from(await signBytes(kp.privateKey, m)).toString('base64');
  await call(app, 'POST', '/api/keys', a.token, { pubkey: signer, proof: await sign(new TextEncoder().encode('ppr:key:v1:' + a.id)) });
  await call(app, 'POST', `/api/admin/kyc/${a.id}/approve`, op.token, {});
  return { ...a, email, signer, sign };
}

/**
 * 시험 지름길(최종 검토 I-1 뒤): 승인된 계정과 세션 표를 서버의 DB에 바로 넣고 표를 돌려줌. 로그인 길 자체는 accounts.test가 봄.
 * 접촉 요청·전달함은 이제 계정 표만 받으므로(지갑 표 길 없앰), 옛 시험의 지갑 주소를 계정 번호(증권사)나 서명 열쇠(보유자)로 그대로 씀.
 * 운영자도 이 길로 만듦(시연 모드는 운영자 이메일의 모의 코드를 주지 않음, 최종 검토 Minor 1)
 */
export function seedAccount(
  app: FastifyInstance,
  p: { id: string; role: 'firm' | 'holder' | 'operator'; signer?: string | null; company?: string | null; kyc?: 'pending' | 'approved'; email?: string },
): string {
  const { db, clock } = (app as unknown as { authCtx: { db: { prepare(s: string): { run(...a: unknown[]): unknown } }; clock: { now(): number } } }).authCtx;
  db.prepare('INSERT OR IGNORE INTO accounts(id, email, role, kyc, company, signer, created_at) VALUES(?,?,?,?,?,?,?)')
    .run(p.id, p.email ?? `${p.id.toLowerCase()}@seed.example`, p.role, p.kyc ?? 'approved', p.company ?? null, p.signer ?? null, clock.now());
  const token = `seed-${p.id}-${Math.random().toString(36).slice(2)}`;
  db.prepare('INSERT INTO sessions(token, account_id, expires_at) VALUES(?,?,?)').run(token, p.id, clock.now() + 8 * 60 * 60);
  return token;
}
