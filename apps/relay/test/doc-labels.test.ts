/**
 * 직접 입력 문서의 번호와 이름(2판 M1, 설계서 9-1절 4, 6.4절 doc_labels).
 * - POST /api/doc-labels { asset, name } → { docType }: 자산마다 0x8000부터 하나씩. 같은 자산에 같은 이름이면 같은 번호(다시 눌러도 번호를 버리지 않음)
 * - 이름을 바꿔도 번호는 그대로, 바꾼 이력은 남음. 체인에는 번호만 올라가고 이름은 이 서버에만 있음
 * - 그 자산의 보유자(승인된 보유자 계정의 열쇠)만 씀. 체인 읽기는 시험에서 가짜(assetHolderOf)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getAddressDecoder } from '@solana/kit';
import { CUSTOM_DOC_TYPE_MIN } from '@ppr/core';
import { buildServer } from '../src/server';
import { openDb } from '../src/db';
import { call, enrollFirm, enrollHolder, operator, type TestAccount } from './accounts-helper';

const addr = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const A1 = addr(51);
const A2 = addr(52);
let t = 1_796_187_785;
const clock = { now: () => t };
let app: FastifyInstance;
let holder: TestAccount, other: TestAccount, firm: TestAccount;
const owners = new Map<string, string>();

beforeEach(async () => {
  t = 1_796_187_785;
  owners.clear();
  app = buildServer({
    db: openDb(':memory:'), rpc: null, feePayer: null, addresses: null, clock, siteOrigin: 'https://ppr.example', operatorEmails: ['ops@ppr.example'],
    testMode: true, assetHolderOf: async (a) => owners.get(a) ?? null,
  });
  const op = await operator(app);
  holder = await enrollHolder(app, op, 'h@holder.example');
  other = await enrollHolder(app, op, 'o@holder.example', '다른 보유사');
  firm = await enrollFirm(app, op, 'f@firm.example');
  owners.set(A1, holder.signer!);
  owners.set(A2, holder.signer!);
});

const post = (a: TestAccount | null, body: unknown) => call(app, 'POST', '/api/doc-labels', a?.token ?? null, body);

describe('doc-labels', () => {
  it('자산별 0x8000부터', async () => {
    const r1 = await post(holder, { asset: A1, name: '수출 신고서' });
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toEqual({ docType: CUSTOM_DOC_TYPE_MIN });
    expect((await post(holder, { asset: A1, name: '세관 확인서' })).json()).toEqual({ docType: CUSTOM_DOC_TYPE_MIN + 1 });
    // 다른 자산은 다시 0x8000부터
    expect((await post(holder, { asset: A2, name: '세관 확인서' })).json()).toEqual({ docType: CUSTOM_DOC_TYPE_MIN });
    // 같은 자산에 같은 이름이면 같은 번호(새 번호를 쓰지 않음)
    expect((await post(holder, { asset: A1, name: ' 수출 신고서 ' })).json()).toEqual({ docType: CUSTOM_DOC_TYPE_MIN });
    const list = (await call(app, 'GET', `/api/doc-labels/${A1}`)).json();
    expect(list.labels).toEqual([
      { docType: CUSTOM_DOC_TYPE_MIN, name: '수출 신고서' },
      { docType: CUSTOM_DOC_TYPE_MIN + 1, name: '세관 확인서' },
    ]);
  });

  it('이름 바꿔도 번호 그대로, 이력 남음', async () => {
    const { docType } = (await post(holder, { asset: A1, name: '수출 신고서' })).json();
    t += 60;
    const r = await call(app, 'PUT', `/api/doc-labels/${A1}/${docType}`, holder.token, { name: '수출 신고 필증' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ docType, name: '수출 신고 필증' });
    const list = (await call(app, 'GET', `/api/doc-labels/${A1}`)).json();
    expect(list.labels).toEqual([{ docType, name: '수출 신고 필증' }]);
    const hist = (await call(app, 'GET', `/api/doc-labels/${A1}/${docType}/history`)).json();
    expect(hist).toEqual([{ name: '수출 신고서', at: t - 60 }, { name: '수출 신고 필증', at: t }]);
    // 새 이름으로 다시 받으면 같은 번호, 옛 이름은 새 번호(옛 이름이 다른 문서를 가리키지 않음)
    expect((await post(holder, { asset: A1, name: '수출 신고 필증' })).json()).toEqual({ docType });
    expect((await post(holder, { asset: A1, name: '수출 신고서' })).json()).toEqual({ docType: docType + 1 });
  });

  it('보유자만: 로그인 안 함 401, 증권사 403, 남의 자산 403 NOT_HOLDER, 없는 자산 404', async () => {
    expect((await post(null, { asset: A1, name: 'x' })).statusCode).toBe(401);
    expect((await post(firm, { asset: A1, name: 'x' })).statusCode).toBe(403);
    const r = await post(other, { asset: A1, name: 'x' });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('NOT_HOLDER');
    expect((await post(holder, { asset: addr(99), name: 'x' })).statusCode).toBe(404);
    expect((await call(app, 'PUT', `/api/doc-labels/${A1}/${CUSTOM_DOC_TYPE_MIN}`, other.token, { name: 'y' })).statusCode).toBe(403);
  });

  it('이름은 1~50자, 주소 모양이 아니면 400', async () => {
    expect((await post(holder, { asset: A1, name: '  ' })).json().code).toBe('BAD_NAME');
    expect((await post(holder, { asset: A1, name: '가'.repeat(51) })).json().code).toBe('BAD_NAME');
    expect((await post(holder, { asset: 'not-an-address!', name: 'x' })).json().code).toBe('BAD_ADDRESS');
    expect((await call(app, 'PUT', `/api/doc-labels/${A1}/7`, holder.token, { name: 'y' })).statusCode).toBe(400);
  });
});
