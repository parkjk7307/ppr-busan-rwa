/**
 * seed --push-names·holder:register: 중계 서버가 켜져 있으면 관리 열쇠로 본인 확인(전체 글에 서명)한 뒤 보유자 이름을 POST /api/issuers로 넣음.
 * 값이 {name, salt}면 소금(16진수 64자, ADR-0007)도 함께 넣음. 글자만이면 1판처럼 이름만(옮기지 않은 seed, C4가 옮김)
 */
import { signBytes, type KeyPairSigner } from '@solana/kit';

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type PushResult = { pushed: string[]; failed: { pubkey: string; status: number; code?: string }[] } | { skipped: string };

/** 관리 열쇠로 중계 서버에 본인 확인(전체 글에 서명)해 지갑 표를 받음. 못 받으면 { skipped: 까닭 } */
export async function adminToken(args: { relayUrl: string | undefined; admin: KeyPairSigner; fetch?: Fetch }): Promise<{ token: string } | { skipped: string }> {
  const f: Fetch = args.fetch ?? ((url, init) => fetch(url, init));
  const base = args.relayUrl?.replace(/\/+$/, '');
  if (!base) return { skipped: 'RELAY_URL이 없어 보유자 이름은 넣지 않음' };
  const post = (path: string, body: unknown) =>
    f(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const ch = await post('/api/auth/challenge', { wallet: args.admin.address });
    if (!ch.ok) return { skipped: `중계 서버가 본인 확인 글을 주지 않음(${ch.status})` };
    const { message } = (await ch.json()) as { message: string };
    const signature = Buffer.from(await signBytes(args.admin.keyPair.privateKey, new TextEncoder().encode(message))).toString('base64');
    const v = await post('/api/auth/verify', { wallet: args.admin.address, signature });
    if (!v.ok) return { skipped: `중계 서버가 관리 열쇠의 본인 확인을 받아 주지 않음(${v.status})` };
    return { token: ((await v.json()) as { token: string }).token };
  } catch (e) {
    return { skipped: `중계 서버에 닿지 않음(${e instanceof Error ? e.message : String(e)})` };
  }
}

export async function pushNames(args: { relayUrl: string | undefined; admin: KeyPairSigner; issuers: Record<string, string | { name: string; salt: string }>; fetch?: Fetch }): Promise<PushResult> {
  const f: Fetch = args.fetch ?? ((url, init) => fetch(url, init));
  const base = args.relayUrl?.replace(/\/+$/, '');
  if (!base) return { skipped: 'RELAY_URL이 없어 보유자 이름은 넣지 않음' };
  const post = (path: string, body: unknown, token?: string) =>
    f(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const got = await adminToken(args);
  if ('skipped' in got) return got;
  const token = got.token;
  const pushed: string[] = [];
  const failed: { pubkey: string; status: number; code?: string }[] = [];
  for (const [pubkey, v] of Object.entries(args.issuers)) {
    try {
      const r = await post('/api/issuers', typeof v === 'string' ? { pubkey, name: v } : { pubkey, name: v.name, salt: v.salt }, token);
      if (r.ok) pushed.push(pubkey);
      else failed.push({ pubkey, status: r.status, code: ((await r.json().catch(() => ({}))) as { code?: string }).code });
    } catch {
      failed.push({ pubkey, status: 0 });
    }
  }
  return { pushed, failed };
}

/** --push-names를 시켰는데 이름을 다 넣지 못했으면 그 까닭(seed가 0이 아닌 값으로 끝나게 함). 모두 넣었으면 null */
export function pushNamesProblem(r: PushResult): string | null {
  if ('skipped' in r) return `보유자 이름 넣기를 건너뜀: ${r.skipped}`;
  if (r.failed.length === 0) return null;
  return `보유자 이름을 못 넣음 ${r.failed.length}건(${r.failed.map((f) => `${f.pubkey.slice(0, 4)}…${f.code ?? f.status}`).join(', ')})`;
}
