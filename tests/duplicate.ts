/**
 * 같은 식별값 자산(중복, TC-JDG-11 체인 부분, P4 W9-3, 2판 Task C3): 서로 다른 등록된 보유자가 같은 식별값으로 등록하면 둘 다 막히지 않고,
 * 판정기가 서로를 중복으로 보인다(주소와 상대 자산 계정의 registeredAt). 중복은 보유자가 IssuerV2를 가진 자산만(5.4절).
 * 새 열쇠만 쓴다(record.ts가 holder-2를 해지한 채 끝남, D-29). contact.ts 뒤에 돈다.
 */
import { describe, it, expect } from 'vitest';
import { idHash } from '@ppr/core';
import { fetchAssetV2 } from '@ppr/registry-client';
import { loadAndJudge, type JudgeRpcV2 } from '@ppr/judge';
import { COMMITMENT, ctx, newAssetV2, newHolderV2 } from './helpers';

const cfg = { commitment: COMMITMENT };

describe('중복(TC-JDG-11 체인)', () => {
  it('TC-JDG-11(체인): 두 보유자가 같은 새 식별값(MOCK-DUP-<시각>)으로 등록하면 두 자산의 duplicates가 서로의 주소와 registeredAt', async () => {
    const c = await ctx();
    const hash = idHash(1, `MOCK-DUP-${Date.now()}`);
    const h1 = await newHolderV2(c, '중복 시험 보유자 1');
    const h2 = await newHolderV2(c, '중복 시험 보유자 2');
    const { asset: a1 } = await newAssetV2(c, h1, { hash });
    const { asset: a2 } = await newAssetV2(c, h2, { hash });
    expect(a1).not.toBe(a2);
    const reg1 = Number((await fetchAssetV2(c.rpc, a1, cfg)).data.registeredAt);
    const reg2 = Number((await fetchAssetV2(c.rpc, a2, cfg)).data.registeredAt);
    const judge = (asset: typeof a1) => loadAndJudge(c.rpc as unknown as JudgeRpcV2, asset);
    expect((await judge(a1)).duplicates).toEqual([{ asset: a2, registeredAt: reg2 }]);
    expect((await judge(a2)).duplicates).toEqual([{ asset: a1, registeredAt: reg1 }]);
  });
});
