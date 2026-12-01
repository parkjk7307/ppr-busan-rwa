// 정적 내보내기(out/)를 내 컴퓨터에서 띄워 보는 작은 서버 (시험·확인용. 배포 방법은 정하지 않았다).
// - /asset/<주소>, /record/<주소> 는 미리 만든 한 장(/asset/_, /record/_)으로 돌려준다 (lib/usePathAddress.ts 참고).
// - /api/* 는 중계 서버(RELAY_URL, 기본 http://127.0.0.1:8787)로 넘긴다. 같은 출처라 CORS가 필요 없다.
// 쓰는 법: node scripts/serve-out.mjs  (PORT 기본 3100)
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request } from "node:http";
import { extname, join, normalize } from "node:path";

const OUT = join(import.meta.dirname, "..", "out");
const PORT = Number(process.env.PORT ?? 3100);
const RELAY = new URL(process.env.RELAY_URL ?? "http://127.0.0.1:8787");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };

function resolve(urlPath) {
  let p = decodeURIComponent(urlPath.split("?")[0]);
  p = p.replace(/^\/(asset|record)\/([^/._][^/]*?)(\.txt|\.html)?(\/|$)/, (_m, kind, _a, ext, rest) => `/${kind}/_${ext ?? ""}${rest}`);
  const base = normalize(join(OUT, p));
  if (!base.startsWith(OUT)) return null;
  for (const c of [base, `${base}.html`, join(base, "index.html")]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    const up = request({ hostname: RELAY.hostname, port: RELAY.port, path: req.url, method: req.method, headers: { ...req.headers, host: RELAY.host } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { res.writeHead(502); res.end("relay unreachable"); });
    req.pipe(up);
    return;
  }
  const f = resolve(req.url) ?? join(OUT, "404.html");
  res.writeHead(f.endsWith("404.html") && !req.url.endsWith("404.html") ? 404 : 200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" });
  createReadStream(f).pipe(res);
}).listen(PORT, "127.0.0.1", () => console.log(`[serve-out] http://127.0.0.1:${PORT} (out/ → 정적 화면, /api → ${RELAY.origin})`));
