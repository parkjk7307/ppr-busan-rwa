/**
 * Solana 공개 장부와 맞춰 본 과정을 보여 주는 계산(live-demo 브랜치, DECISIONS D-LIVE-39, 사용자 요청 2026-12-09: "솔라나에서 대조를 어떻게 하는지 보여 주기",
 * 멘토 피드백 "솔라나 기술을 쓰는 부분은 최대한 보여 달라").
 * - 기록 계정에 적힌 자료에서 지문이 있는 자리를 찾아 16진수 줄로 보임(Solana Explorer의 같은 계정과 똑같은 글자)
 * - 받은 꾸러미 화면의 "모의 꾸러미로 해 보기": 시연 자산의 모의 꾸러미(public/samples/bundles)를 가져와 같은 대조를 함
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseBundleV2 } from '@ppr/core';
import { fetchSampleBundle, findBytes, hexGroups, hexRows, readProofAccount, rpcHost, sampleBundleUrl } from '../lib/ledger-proof';
import { COPY } from '../lib/copy';
import { FORBIDDEN_WORDS } from '../lib/copy-rules';

const bytes = (...n: number[]) => new Uint8Array(n);

describe('findBytes: 계정 자료에서 지문이 적힌 자리', () => {
  it('처음 나오는 자리를 돌려주고, 없으면 -1', () => {
    const hay = bytes(9, 1, 2, 3, 7, 1, 2, 3);
    expect(findBytes(hay, bytes(1, 2, 3))).toBe(1);
    expect(findBytes(hay, bytes(3, 7))).toBe(3);
    expect(findBytes(hay, bytes(1, 2, 4))).toBe(-1);
    expect(findBytes(hay, bytes(9, 1, 2, 3, 7, 1, 2, 3, 0))).toBe(-1);
  });
  it('찾는 것이 비었으면 -1(자리를 지어내지 않음)', () => {
    expect(findBytes(bytes(1, 2), bytes())).toBe(-1);
  });
});

describe('hexRows: 계정 자료를 16바이트씩 줄로', () => {
  const data = new Uint8Array(40).map((_, i) => i);
  it('줄마다 시작 자리와 두 글자 16진수, 마지막 줄은 남은 만큼', () => {
    const rows = hexRows(data, null);
    expect(rows.map((r) => r.offset)).toEqual([0, 16, 32]);
    expect(rows.map((r) => r.cells.length)).toEqual([16, 16, 8]);
    expect(rows[0]!.cells.slice(0, 3).map((c) => c.hex)).toEqual(['00', '01', '02']);
    expect(rows[2]!.cells.at(-1)!.hex).toBe('27');
    expect(rows.flatMap((r) => r.cells).every((c) => !c.mark)).toBe(true);
  });
  it('표시할 자리(지문 32바이트)만 mark', () => {
    const rows = hexRows(data, { start: 5, end: 37 });
    const marks = rows.flatMap((r) => r.cells).map((c) => c.mark);
    expect(marks.filter(Boolean).length).toBe(32);
    expect(marks.indexOf(true)).toBe(5);
    expect(marks.lastIndexOf(true)).toBe(36);
  });
});

describe('hexGroups, rpcHost, sampleBundleUrl', () => {
  it('지문 64글자를 여덟 글자씩 여덟 묶음으로(읽기 쉽게, 글자는 그대로)', () => {
    const fp = 'a'.repeat(8) + 'b'.repeat(8) + '0123456789abcdef'.repeat(3);
    expect(hexGroups(fp)).toHaveLength(8);
    expect(hexGroups(fp).join('')).toBe(fp);
    expect(hexGroups(fp)[1]).toBe('bbbbbbbb');
  });
  it('읽은 곳은 주소의 이름만(열쇠가 든 길·물음은 보이지 않음)', () => {
    expect(rpcHost('https://api.devnet.solana.com')).toBe('api.devnet.solana.com');
    expect(rpcHost('https://devnet.example-rpc.com/?api-key=SECRET')).toBe('devnet.example-rpc.com');
    expect(rpcHost('http://127.0.0.1:8899')).toBe('127.0.0.1:8899');
    expect(rpcHost('주소가 아님')).toBe('');
  });
  it('모의 꾸러미의 길은 자산 주소 하나로 정해짐', () => {
    expect(sampleBundleUrl('AbC123')).toBe('/samples/bundles/AbC123.zip');
  });
});

describe('fetchSampleBundle: 모의 꾸러미 가져오기', () => {
  it('있으면 바이트, 없으면(404) null, 닿지 않으면 null', async () => {
    const ok = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    expect(await fetchSampleBundle('A', ok as unknown as typeof fetch)).toEqual(new Uint8Array([1, 2, 3]));
    expect(ok).toHaveBeenCalledWith('/samples/bundles/A.zip');
    expect(await fetchSampleBundle('A', (async () => new Response('', { status: 404 })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchSampleBundle('A', (async () => { throw new TypeError('network'); }) as unknown as typeof fetch)).toBeNull();
  });
});

describe('readProofAccount: 기록 계정을 Solana에서 다시 읽음', () => {
  const rpc = (value: unknown) => ({
    getAccountInfo: vi.fn(() => ({ send: async () => ({ context: { slot: 531034925n }, value }) })),
  });
  it('맡은 프로그램·자료·읽은 장부 위치를 돌려줌', async () => {
    const r = rpc({ owner: 'SasProgram', data: [btoa(String.fromCharCode(1, 2, 255)), 'base64'] });
    const got = await readProofAccount(r as never, 'Rec' as never);
    expect(got).toEqual({ owner: 'SasProgram', bytes: new Uint8Array([1, 2, 255]), slot: 531034925 });
    expect(r.getAccountInfo).toHaveBeenCalledWith('Rec', { commitment: 'confirmed', encoding: 'base64' });
  });
  it('없는 계정이면 null', async () => {
    expect(await readProofAccount(rpc(null) as never, 'Rec' as never)).toBeNull();
  });
});

describe('public/samples/bundles: 시연 자산의 모의 꾸러미', () => {
  const dir = join(__dirname, '..', 'public', 'samples', 'bundles');
  const files = readdirSync(dir).filter((f) => f.endsWith('.zip'));
  it('꾸러미가 있고, 파일 이름이 그 꾸러미의 자산 주소이며, 모든 원본이 "[모의 자료]"로 시작한다', () => {
    expect(files.length).toBeGreaterThanOrEqual(11);
    for (const f of files) {
      const { manifest, files: docs } = parseBundleV2(new Uint8Array(readFileSync(join(dir, f))));
      expect(manifest.entries.length, f).toBeGreaterThan(0);
      for (const e of manifest.entries) {
        expect(e.asset, f).toBe(f.slice(0, -4));
        expect(new TextDecoder().decode(docs.get(e.nonce)!).startsWith('[모의 자료]'), `${f} ${e.fileName}`).toBe(true);
      }
    }
  });
});

describe('화면 글자', () => {
  it('판단으로 읽히는 말이 없다', () => {
    const flat = (o: unknown): string[] => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(flat) : []);
    const text = [...flat(COPY.receive.trace), ...flat(COPY.receive.proof), COPY.receive.demoBundle, COPY.receive.demoBundleNote, COPY.receive.demoBundleFailed, COPY.receive.demoBundleUsed].join(' ');
    for (const w of [...FORBIDDEN_WORDS, '추천', '검증됨', '확인됨', '믿을 수 있는']) expect(text, w).not.toContain(w);
  });
});
