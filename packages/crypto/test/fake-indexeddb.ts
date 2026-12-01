// 시험 전용: Node 22에는 IndexedDB가 없어서, keys.ts가 쓰는 만큼(open, onupgradeneeded,
// createObjectStore, transaction, put, get, oncomplete)만 메모리로 흉내 낸다.
// 실제 브라우저의 IndexedDB에서 CryptoKey가 보관되는지는 사람이 브라우저에서 확인해야 한다.

type Req<T> = {
  result: T; error: unknown;
  onsuccess: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onupgradeneeded?: ((e: unknown) => void) | null;
};

function later(fn: () => void) { setTimeout(fn, 0); }

export function installFakeIndexedDB(): () => void {
  const dbs = new Map<string, Map<string, Map<IDBValidKey, unknown>>>();
  const prev = (globalThis as { indexedDB?: unknown }).indexedDB;

  const fake = {
    open(name: string) {
      const isNew = !dbs.has(name);
      if (isNew) dbs.set(name, new Map());
      const stores = dbs.get(name)!;
      const db = {
        objectStoreNames: { contains: (s: string) => stores.has(s) },
        createObjectStore(s: string) { stores.set(s, new Map()); },
        close() {},
        transaction(storeName: string) {
          const store = stores.get(storeName);
          if (!store) throw new Error(`저장소 없음: ${storeName}`);
          const tx = {
            oncomplete: null as null | (() => void),
            onerror: null as null | ((e: unknown) => void),
            onabort: null as null | ((e: unknown) => void),
            error: null as unknown,
            objectStore() {
              return {
                put(value: unknown, key: IDBValidKey) {
                  const r: Req<IDBValidKey> = { result: key, error: null, onsuccess: null, onerror: null };
                  store.set(key, value);
                  later(() => { r.onsuccess?.({}); later(() => tx.oncomplete?.()); });
                  return r;
                },
                get(key: IDBValidKey) {
                  const r: Req<unknown> = { result: store.get(key), error: null, onsuccess: null, onerror: null };
                  later(() => { r.onsuccess?.({}); later(() => tx.oncomplete?.()); });
                  return r;
                },
              };
            },
          };
          return tx;
        },
      };
      const req: Req<typeof db> = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      later(() => {
        if (isNew) req.onupgradeneeded?.({});
        req.onsuccess?.({});
      });
      return req;
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = fake;
  return () => { (globalThis as { indexedDB?: unknown }).indexedDB = prev; };
}
