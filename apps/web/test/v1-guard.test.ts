/**
 * 최종 검토 Minor 10: 1판 거래 만들기(소금 없는 이름 지문 등)가 화면 길로 다시 들어오지 않게 막음.
 * 1판 함수는 tx.ts 안에 @deprecated로 남아 있고 거래 검사 시험(tx.test)만 씀. 화면(app, components)과 다른 lib 파일은 부르지 않음.
 * 중계 서버의 1판 거래 검사(@ppr/relay/v1/inspect)도 화면 코드는 가져오지 않음.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const V1 = /\b(buildRecordTx|buildRegisterIssuerTx|buildRevokeIssuerTx|submitRegisterIssuer|submitRevokeIssuer|readConfigAccount)\b|@ppr\/relay\/v1/;

describe('1판 거래 만들기를 화면 코드가 쓰지 않음(최종 검토 Minor 10)', () => {
  it('app·components·lib(tx.ts 뺌)에 1판 함수 이름이 없다', () => {
    const hits = ['app', 'components', 'lib'].flatMap((d) => files(join(webRoot, d)))
      .filter((f) => relative(webRoot, f) !== join('lib', 'tx.ts'))
      .flatMap((f) => readFileSync(f, 'utf8').split('\n').map((line, i) => ({ f: relative(webRoot, f), i: i + 1, line })))
      .filter((x) => V1.test(x.line))
      .map((x) => `${x.f}:${x.i} ${x.line.trim().slice(0, 80)}`);
    expect(hits).toEqual([]);
  });
});
