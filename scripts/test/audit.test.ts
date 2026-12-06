import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getAddressEncoder, type Address, type ReadonlyUint8Array } from '@solana/kit';
import { getAttestationEncoder, getSchemaEncoder } from 'sas-lib';
import { auditNeedles, auditNeedlesV2, depositAmountOf, findNeedles, handoffDirFrom, needlesFromArgs, sasCredentialFilters, searchFiles, serverFiles } from '../lib/audit';

const utf8 = (s: string) => new TextEncoder().encode(s);
/** 앞뒤에 엉뚱한 바이트를 두고 가운데에 글을 심은 계정 자료 */
function planted(text: string, at: number, size = 244): Uint8Array {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i++) data[i] = (i * 37 + 11) % 251;
  data.set(utf8(text), at);
  return data;
}

describe('findNeedles(TC-N-01 체인 계정 검색)', () => {
  it('계정 바이트 안에 UTF-8 "모의 선사 A"를 심으면 그 계정과 자리를 찾음', () => {
    const accounts = [
      { address: 'Clean1111', data: planted('', 0) },
      { address: 'Dirty2222', data: planted('모의 선사 A', 101) },
    ];
    expect(findNeedles(accounts, ['모의 선사 A'])).toEqual([{ account: 'Dirty2222', needle: '모의 선사 A', offset: 101 }]);
  });

  it('다듬은 식별값 MOCKSCR0001도 찾고, 한 계정에 두 번 있으면 둘 다', () => {
    const data = planted('MOCKSCR0001', 3);
    data.set(utf8('MOCKSCR0001'), 150);
    expect(findNeedles([{ address: 'A', data }], ['MOCK-SCR-0001', 'MOCKSCR0001'])).toEqual([
      { account: 'A', needle: 'MOCKSCR0001', offset: 3 },
      { account: 'A', needle: 'MOCKSCR0001', offset: 150 },
    ]);
  });

  it('깨끗한 계정이면 []', () => {
    expect(findNeedles([{ address: 'A', data: planted('', 0) }, { address: 'B', data: new Uint8Array(0) }], ['모의 선사 A', 'MOCKSCR0001', '48213907'])).toEqual([]);
  });

  it('빈 글은 찾지 않음(모든 자리에 맞는 것으로 세지 않음)', () => {
    expect(findNeedles([{ address: 'A', data: planted('x', 0) }], [''])).toEqual([]);
  });
});

describe('auditNeedles', () => {
  it('보유자 이름, 식별값, 다듬은 식별값, 더한 글(겹치면 한 번)', () => {
    const seed = {
      issuers: { H1: '모의 선사 A', H2: '모의 선사 B' },
      assets: [{ rawId: 'MOCK-SCR-0001' }, { rawId: 'MOCK-SCR-0002' }, { rawId: 'MOCK-SCR-0001' }],
    };
    expect(auditNeedles(seed, ['48213907', '모의 선사 A', ''])).toEqual([
      '모의 선사 A', '모의 선사 B', 'MOCK-SCR-0001', 'MOCKSCR0001', 'MOCK-SCR-0002', 'MOCKSCR0002', '48213907',
    ]);
  });
});

describe('auditNeedlesV2(2판 M3): 2판 시연 자료의 회사 이름·이메일·자산 이름·식별값', () => {
  it('seed 파일(2판)과 계획의 회사 이름·이메일·자산 이름·식별값·다듬은 식별값(겹치면 한 번, 빈 글 뺌)', () => {
    const seed = {
      holders: [{ company: '모의 증류소 A사', email: 'a@demo.test', signer: 'S1' }],
      assets: [{ name: '모의 위스키 원액', rawId: 'MOCK-CASK-0300' }],
    };
    const plan = { holders: [
      { company: '모의 증류소 A사', email: 'a@demo.test', assets: [{ name: '모의 위스키 원액', rawId: 'MOCK-CASK-0300' }] },
      { company: '모의 갤러리 B사', email: '', assets: [{ name: '모의 회화 12점', rawId: 'MOCK-ART-0012' }] },
    ] };
    expect(auditNeedlesV2(seed, plan)).toEqual([
      '모의 증류소 A사', 'a@demo.test', '모의 위스키 원액', 'MOCK-CASK-0300', 'MOCKCASK0300',
      '모의 갤러리 B사', '모의 회화 12점', 'MOCK-ART-0012', 'MOCKART0012',
    ]);
  });
  it('seed 파일이 1판 모양이거나 비어도 계획만으로', () => {
    expect(auditNeedlesV2({}, { holders: [{ company: 'C', email: 'e', assets: [] }] })).toEqual(['C', 'e']);
  });
});

describe('needlesFromArgs', () => {
  it('--needle 글(여러 번)과 --needle=글', () => {
    expect(needlesFromArgs(['--needle', 'a b', '--needle=c', 'x', '--needle', 'deposit.csv'])).toEqual(['a b', 'c', 'deposit.csv']);
  });
  it('--needle 뒤에 값이 없으면 오류', () => {
    expect(() => needlesFromArgs(['--needle'])).toThrow(/needle/);
    expect(() => needlesFromArgs(['--needle='])).toThrow(/needle/);
  });
});

describe('depositAmountOf', () => {
  it('머리 줄의 금액 칸(amount가 든 이름)의 값', () => {
    expect(depositAmountOf('label,deposit_amount_mock,note\nmock-01,48213907,x\n')).toBe('48213907');
  });
  it('금액 칸이 없으면 오류', () => {
    expect(() => depositAmountOf('a,b\n1,2\n')).toThrow(/금액/);
  });
});

describe('sasCredentialFilters', () => {
  it('양식은 1바이트, 기록은 33바이트 자리에 발급 권한 주소(base58)', () => {
    const credential = 'A2eviErGU1MyAXbTwsVqicZEoPTW2nkBsZQbgMkvxdbW' as Address;
    expect(getAddressEncoder().encode(credential)).toHaveLength(32);
    expect(sasCredentialFilters(credential)).toEqual([
      [{ memcmp: { offset: 1n, bytes: credential, encoding: 'base58' } }],
      [{ memcmp: { offset: 33n, bytes: credential, encoding: 'base58' } }],
    ]);
  });
});

describe('audit:server 검색(searchFiles, serverFiles)', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('임시 폴더의 파일 안 PPR-PLAINTEXT-CHECK를 찾음(DB, -wal, data 폴더 아래 하위 폴더까지)', () => {
    dir = mkdtempSync(join(tmpdir(), 'ppr-audit-'));
    const db = join(dir, 'relay.sqlite');
    writeFileSync(db, Buffer.concat([Buffer.alloc(100, 7), Buffer.from('PPR-PLAINTEXT-CHECK'), Buffer.alloc(10)]));
    writeFileSync(`${db}-wal`, Buffer.alloc(50, 1));
    const data = join(dir, 'data');
    mkdirSync(join(data, 'sub'), { recursive: true });
    writeFileSync(join(data, 'sub', 'blob.bin'), Buffer.from('xxPPR-PLAINTEXT-CHECK'));
    const files = serverFiles(db, data);
    expect(files).toEqual([db, `${db}-wal`, join(data, 'sub', 'blob.bin')]);
    expect(searchFiles(files, ['PPR-PLAINTEXT-CHECK'])).toEqual([
      { account: db, needle: 'PPR-PLAINTEXT-CHECK', offset: 100 },
      { account: join(data, 'sub', 'blob.bin'), needle: 'PPR-PLAINTEXT-CHECK', offset: 2 },
    ]);
  });

  it('깨끗하면 [], 없는 DB·폴더는 건너뜀(같은 파일은 한 번)', () => {
    dir = mkdtempSync(join(tmpdir(), 'ppr-audit-'));
    const db = join(dir, 'relay.sqlite');
    writeFileSync(db, Buffer.alloc(64, 3));
    expect(serverFiles(db, join(dir, 'none'))).toEqual([db]);
    expect(serverFiles(db, dir)).toEqual([db]);
    expect(searchFiles([db], ['PPR-PLAINTEXT-CHECK'])).toEqual([]);
  });
});

describe('audit:server가 전달함 폴더(HANDOFF_DIR)도 읽음(P4 Task 8, P4-17)', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('handoffDirFrom: HANDOFF_DIR이 있으면 그 값, 없으면 DB 폴더 아래 handoffs(중계 서버 설정과 같은 규칙)', () => {
    expect(handoffDirFrom({}, '/srv/ppr/relay.sqlite')).toBe('/srv/ppr/handoffs');
    expect(handoffDirFrom({ HANDOFF_DIR: '/var/box' }, '/srv/ppr/relay.sqlite')).toBe('/var/box');
    expect(handoffDirFrom({ HANDOFF_DIR: '' }, '/srv/ppr/relay.sqlite')).toBe('/srv/ppr/handoffs');
  });

  it('자료 폴더 밖의 HANDOFF_DIR 안 파일의 PPR-PLAINTEXT-CHECK를 찾음. 깨끗한 전달함 파일은 찾지 않음', () => {
    dir = mkdtempSync(join(tmpdir(), 'ppr-audit-'));
    const db = join(dir, 'db', 'relay.sqlite');
    mkdirSync(join(dir, 'db'));
    writeFileSync(db, Buffer.alloc(64, 3));
    const box = join(dir, 'box');
    mkdirSync(box);
    writeFileSync(join(box, '7'), Buffer.concat([Buffer.from('PPR1'), Buffer.alloc(40, 9)]));
    writeFileSync(join(box, '8'), Buffer.from('PPR1....PPR-PLAINTEXT-CHECK'));
    const files = serverFiles(db, join(dir, 'none'), [box]);
    expect(files).toEqual([db, join(box, '7'), join(box, '8')]);
    expect(searchFiles(files, ['PPR-PLAINTEXT-CHECK'])).toEqual([{ account: join(box, '8'), needle: 'PPR-PLAINTEXT-CHECK', offset: 8 }]);
    // 자료 폴더 안의 전달함 폴더(기본 자리)는 한 번만
    expect(serverFiles(db, dir, [box])).toEqual([db, join(box, '7'), join(box, '8')]);
    // 없는 전달함 폴더는 건너뜀
    expect(serverFiles(db, join(dir, 'none'), [join(dir, 'nobox')])).toEqual([db]);
  });
});

describe('sasCredentialFilters 자리가 sas-lib 계정 형식과 맞음', () => {
  const credential = 'A2eviErGU1MyAXbTwsVqicZEoPTW2nkBsZQbgMkvxdbW' as Address;
  const other = '6yLeUcHxuT4DDZh9LH7DcGuJs8t7LE1T4bCry4SnWYeM' as Address;
  const credBytes = getAddressEncoder().encode(credential);
  const at = (bytes: ReadonlyUint8Array, offset: number) => Array.from(bytes.slice(offset, offset + 32));

  it('양식(Schema)을 sas-lib로 부호화하면 credential이 1바이트 자리(첫 조건)', () => {
    const bytes = getSchemaEncoder().encode({
      discriminator: 1, credential, name: utf8('operation'), description: utf8('d'), layout: Uint8Array.of(4, 4), fieldNames: utf8('ab'), isPaused: false, version: 1,
    });
    const offset = Number(sasCredentialFilters(credential)[0]![0]!.memcmp.offset);
    expect(offset).toBe(1);
    expect(at(bytes, offset)).toEqual(Array.from(credBytes));
  });

  it('기록(Attestation)을 sas-lib로 부호화하면 credential이 33바이트 자리(둘째 조건). nonce 자리와 헷갈리지 않음', () => {
    const bytes = getAttestationEncoder().encode({
      discriminator: 2, nonce: other, credential, schema: other, data: new Uint8Array(71), signer: other, expiry: 0n, tokenAccount: other,
    });
    const offset = Number(sasCredentialFilters(credential)[1]![0]!.memcmp.offset);
    expect(offset).toBe(33);
    expect(at(bytes, offset)).toEqual(Array.from(credBytes));
    expect(at(bytes, 1)).not.toEqual(Array.from(credBytes));
  });
});
