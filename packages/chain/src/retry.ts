/** 429(Too Many Requests)일 때만 지수로 기다리며 다시 시도 */
const isRateLimit = (e: unknown): boolean => {
  for (let cur: unknown = e, d = 0; cur && d < 5; d++) {
    const x = cur as { message?: string; context?: { statusCode?: number }; cause?: unknown };
    if (x.context?.statusCode === 429 || /\b429\b|Too Many Requests/i.test(x.message ?? '')) return true;
    cur = x.cause;
  }
  return false;
};

/** 오류(와 그 cause)에 실린 Retry-After(초 또는 날짜)를 밀리초로. 없으면 undefined */
export function retryAfterMs(e: unknown, now: () => number = Date.now): number | undefined {
  for (let cur: unknown = e, d = 0; cur && d < 5; d++) {
    const x = cur as { context?: { headers?: unknown }; cause?: unknown };
    const h = x.context?.headers as { get?: (k: string) => string | null } & Record<string, string | undefined> | undefined;
    const raw = h ? (typeof h.get === 'function' ? h.get('retry-after') : (h['retry-after'] ?? h['Retry-After'])) : undefined;
    if (raw) {
      const sec = Number(raw);
      if (Number.isFinite(sec) && sec >= 0) return sec * 1000;
      const at = Date.parse(raw);
      if (!Number.isNaN(at)) return Math.max(0, at - now());
    }
    cur = x.cause;
  }
  return undefined;
}

export type RetryOpts = {
  retries?: number;
  baseMs?: number;
  jitterMs?: number;
  /** 한 번에 기다리는 가장 긴 시간(기본 제한 없음). Retry-After를 따르면 이 값과 retryAfterCapMs 중 큰 쪽까지 기다림 */
  maxDelayMs?: number;
  /**
   * Retry-After를 따르는 한계. 준 쪽만 따름(스크립트의 RATE_LIMIT_RETRY). 주지 않으면(기본: 중계 서버, 확정 대기, 브라우저)
   * Retry-After를 보지 않고 baseMs·2^n만 기다림: 서버 요청이나 화면이 몇십 초씩 멈추지 않게(코드 리뷰 CR-2)
   */
  retryAfterCapMs?: number;
  onRetry?: (n: number, e: unknown) => void;
  /** 시험용: 기다리는 함수를 바꿔 끼움 */
  sleep?: (ms: number) => Promise<void>;
};

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOpts = {},
): Promise<T> {
  const retries = opts.retries ?? 5;
  const baseMs = opts.baseMs ?? 200;
  for (let n = 0; ; n++) {
    try {
      return await fn();
    } catch (e) {
      if (!isRateLimit(e) || n >= retries) throw e;
      opts.onRetry?.(n + 1, e);
      let wait = baseMs * 2 ** n;
      if (opts.maxDelayMs !== undefined) wait = Math.min(wait, opts.maxDelayMs);
      const ra = opts.retryAfterCapMs === undefined ? undefined : retryAfterMs(e);
      if (ra !== undefined) wait = Math.max(wait, Math.min(ra, opts.retryAfterCapMs!));
      wait += Math.random() * (opts.jitterMs ?? 0);
      await (opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(wait);
    }
  }
}

/** 동시에 limit개까지만 부르고, 결과는 items 순서대로 */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, worker));
  return out;
}

const wrapped = new WeakSet<object>();

/**
 * kit RPC의 모든 `.send()`를 withRetry(429만 지수 대기 + 작은 지터)로 감쌈. scriptCtx와 중계 서버가 쓰므로
 * setup, seed, demo:upload, m1, 서버의 읽기가 한 번의 429로 끊기지 않는다. 429가 아닌 오류는 그대로 한 번만 던짐.
 * 다시 시도는 한 겹만: 이미 감싼 rpc를 넘기면 그대로 돌려줌(opts는 무시). send.ts·chain-time.ts·confirm.ts도 이것으로 감싸고
 * 그 안에서 withRetry를 다시 쓰지 않으므로, 어느 호출이든 429 다시 시도는 retries+1번을 넘지 않음
 */
export function retryingRpc<T extends object>(rpc: T, opts: RetryOpts = {}): T {
  if (wrapped.has(rpc)) return rpc;
  const o: RetryOpts = { ...opts, baseMs: opts.baseMs ?? 300, jitterMs: opts.jitterMs ?? 150 };
  const proxy = new Proxy(rpc, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        const pending = (v as (...a: unknown[]) => unknown).apply(target, args);
        if (!pending || typeof (pending as { send?: unknown }).send !== 'function') return pending;
        return new Proxy(pending as object, {
          get(pt, pp, pr) {
            const pv = Reflect.get(pt, pp, pr);
            if (pp !== 'send' || typeof pv !== 'function') return pv;
            return (...sargs: unknown[]) => withRetry(() => (pv as (...a: unknown[]) => Promise<unknown>).apply(pt, sargs), o);
          },
        });
      };
    },
  });
  wrapped.add(proxy);
  return proxy;
}
