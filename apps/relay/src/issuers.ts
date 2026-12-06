/**
 * API-09 보유자 이름(7-1번 8.3절) + 이름 소금(ADR-0007, 설계서 5.7절). 이름과 소금은 체인에 올리지 않고(체인에는 sha256(소금 ‖ 이름)만) 서버 표에 둔다.
 * - 넣기는 관리 열쇠의 표만. 체인 IssuerV2의 name_hash == sha256(salt ‖ name)일 때만 받는다(@ppr/core verifyIssuerName).
 * - 읽기는 {pubkey, name, salt}(소금은 16진수 64자, 옛 줄은 null). 화면이 직접 해시해 체인 값과 맞춰 본다.
 * - 읽을 수 있는 사람(설계서 5.7절 "자격 있는 사람", 2판 M0 판정, D-M0-2): 승인된 증권사·운영자 계정은 모든 줄, 승인된 보유자 계정은
 *   자기 줄(묶인 서명 열쇠 주소)만, 관리 열쇠 지갑 표는 모든 줄(SCR-07 보유자 관리·holder:register). 로그인 안 함 401, 그 밖 403.
 * - 소금의 원본은 이 표 하나: 보유자 승인(accounts.ts) 때 줄을 만들고, 체인 등록 뒤 넣기(POST)는 같은 값을 체인과 맞춰 봄.
 * 소금을 지우는 운영자 기능은 만들지 않는다(정책만, 5.7절).
 */
import type { FastifyInstance } from 'fastify';
import { address, type Address } from '@solana/kit';
import { fromHex, toHex, verifyIssuerName } from '@ppr/core';
import { fetchMaybeIssuerV2, issuer2Pda } from '@ppr/registry-client';
import { HttpError, optionalWallet, requireWallet } from './auth';
import { optionalAccount } from './accounts';
import type { ChainConfig } from './chain-config';
import type { Db } from './db';
import type { RelayRpc } from './relay';

export const NAME_MAX = 50;
const HEX64 = /^[0-9a-f]{64}$/;

export function registerIssuers(app: FastifyInstance, deps: { db: Db; rpc: RelayRpc | null; chainConfig: (() => Promise<ChainConfig>) | null }) {
  const { db } = deps;
  type IssuerRow = { pubkey: string; name: string; salt: Buffer | null };
  const out = (rows: IssuerRow[]) => rows.map((r) => ({ pubkey: r.pubkey, name: r.name, salt: r.salt ? toHex(new Uint8Array(r.salt)) : null }));
  const all = () => db.prepare('SELECT pubkey, name, salt FROM issuers ORDER BY pubkey').all() as IssuerRow[];
  const forbidden = () => new HttpError(403, 'ROLE_FORBIDDEN', '이 기능을 쓸 수 있는 역할이 아니거나 아직 승인 전입니다.');

  app.get('/api/issuers', async (req) => {
    const acc = optionalAccount(req);
    if (acc) {
      if (acc.kyc !== 'approved') throw forbidden();
      if (acc.role === 'firm' || acc.role === 'operator') return out(all());
      if (acc.role === 'holder' && acc.signer) {
        return out(db.prepare('SELECT pubkey, name, salt FROM issuers WHERE pubkey=?').all(acc.signer) as IssuerRow[]);
      }
      throw forbidden();
    }
    const wallet = optionalWallet(req);
    if (wallet === null) throw new HttpError(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
    if (!deps.chainConfig || wallet !== (await deps.chainConfig()).admin) throw forbidden();
    return out(all());
  });

  app.post('/api/issuers', async (req) => {
    const wallet = requireWallet(req);
    if (!deps.rpc || !deps.chainConfig) throw new HttpError(503, 'CHAIN_UNAVAILABLE', '지금 기록 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.');
    const cc = await deps.chainConfig();
    if (wallet !== cc.admin) throw new HttpError(403, 'NOT_ADMIN', '관리 열쇠로 본인 확인한 경우에만 이름을 넣을 수 있습니다.');
    const body = (req.body ?? {}) as { pubkey?: unknown; name?: unknown; salt?: unknown };
    let pubkey: Address;
    try { pubkey = address(body.pubkey as string); } catch { throw new HttpError(400, 'BAD_REQUEST', '보유자 주소 형식이 맞지 않습니다.'); }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 1 || [...name].length > NAME_MAX) throw new HttpError(400, 'BAD_NAME', `이름은 1자 이상 ${NAME_MAX}자 이하여야 합니다.`);
    if (typeof body.salt !== 'string' || !HEX64.test(body.salt)) throw new HttpError(400, 'BAD_REQUEST', '소금은 소문자 16진수 64자여야 합니다.');
    const salt = fromHex(body.salt);
    const issuer = await fetchMaybeIssuerV2(deps.rpc, await issuer2Pda(pubkey, cc.program), { commitment: 'confirmed' });
    if (!issuer.exists) throw new HttpError(404, 'ISSUER_NOT_FOUND', '등록된 보유자가 아닙니다.');
    if (!verifyIssuerName(name, salt, new Uint8Array(issuer.data.nameHash))) {
      throw new HttpError(400, 'NAME_MISMATCH', '이 이름이 등록할 때 적은 이름과 다릅니다.');
    }
    db.prepare('INSERT INTO issuers(pubkey, name, salt) VALUES(?,?,?) ON CONFLICT(pubkey) DO UPDATE SET name=excluded.name, salt=excluded.salt')
      .run(pubkey, name, Buffer.from(salt));
    return { pubkey, name, salt: toHex(salt) };
  });
}
