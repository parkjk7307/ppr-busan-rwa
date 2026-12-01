// `pnpm audit:repo` (TC-N-02, REQ-N-03, CLAUDE.md 5절 "열쇠 파일을 코드 저장소에 올림").
// 6번 탭 TC-N-02: "저장소의 모든 기록에서 열쇠 파일과 열쇠 모양의 글자를 검색 → 없음. 열쇠 파일의 경로가 제외 목록에 있음".
// 7-1번 탭 11절이 "저장소 검색"이라고만 적고 명령을 정하지 않아(점검 보고서 A-28) audit:chain·audit:server와 같은 꼴로 새로 둠 (Claude가 정함).
//
// 보는 것
// ① 제외 목록: keys/ 안의 열쇠 파일들, target/deploy/registry-keypair.json, keys/ 아래 아무 이름이 .gitignore에 걸리는가
// ② 경로: 모든 커밋(git log --all)과 지금 올릴 준비가 된 것(index)에서 열쇠 파일 경로(keys/, *keypair*.json, id.json, *.pem, *.key, .env)가 있었는가
// ③ 내용: 모든 커밋에 들어간 파일 전부(git rev-list --objects --all), index, 추적되지 않았지만 제외되지도 않은 파일(git add .로 올라갈 것)에서
//    솔라나 열쇠 모양(숫자 64개 배열, base58, 16진수 — 씨앗에서 만든 공개키가 뒤 32바이트와 맞는 것만), PEM 개인키 머리말,
//    그리고 keys/에 있는 실제 열쇠의 씨앗 32바이트(16진수, base58, 숫자 나열)
// 열쇠의 내용은 출력하지 않는다. 어느 파일 몇 번째 글자인지만 출력한다.
// 끝나는 값: 0 = 없음, 1 = 찾음, 2 = git 저장소가 아님
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/chain";
import { base58Encode, findKeyShapes } from "./lib/audit";

const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, maxBuffer: 1 << 30 });
const gitText = (...args: string[]) => git(...args).toString("utf8");

/** 열쇠 파일로 보는 경로 */
const KEY_PATH = [/^keys\//, /(^|\/)[^/]*keypair[^/]*\.json$/i, /(^|\/)id\.json$/, /\.pem$/i, /\.key$/i, /(^|\/)\.env(\.|$)/];
const isKeyPath = (p: string) => KEY_PATH.some((r) => r.test(p));

/** 열쇠가 아닌데 이름이 걸리는 것: .env.example 같은 견본 */
const KEY_PATH_ALLOW = [/(^|\/)\.env\.example$/];

/** git cat-file --batch로 여러 개체를 한 번에 읽음. 파일(blob)만 돌려줌 (rev-list --objects는 폴더(tree)도 줌) */
function readBlobs(ids: string[]): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  if (!ids.length) return out;
  const r = spawnSync("git", ["cat-file", "--batch"], { cwd: ROOT, input: ids.join("\n") + "\n", maxBuffer: 1 << 30 });
  const buf = r.stdout;
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(0x0a, pos);
    const [id, type, size] = buf.subarray(pos, nl).toString().split(" ");
    if (type === "missing" || size === undefined) { pos = nl + 1; continue; }
    const n = Number(size);
    if (type === "blob") out.set(id, buf.subarray(nl + 1, nl + 1 + n));
    pos = nl + 1 + n + 1;
  }
  return out;
}

interface Finding { where: string; what: string }

function main() {
  console.log(`audit:repo (TC-N-02) · ${ROOT}\n`);
  try { git("rev-parse", "--git-dir"); } catch {
    console.log("요약: git 저장소가 아님. 검사하지 못함");
    process.exit(2);
  }
  const findings: Finding[] = [];

  // ① 제외 목록
  console.log("1. 열쇠 파일의 경로가 제외 목록(.gitignore)에 있는가");
  const keysDir = join(ROOT, "keys");
  const keyFiles = existsSync(keysDir) ? readdirSync(keysDir).filter((f) => statSync(join(keysDir, f)).isFile()).map((f) => `keys/${f}`) : [];
  const mustIgnore = ["keys/", "keys/아무-이름.json", ...keyFiles, "target/deploy/registry-keypair.json"];
  for (const p of mustIgnore) {
    const r = spawnSync("git", ["check-ignore", "-q", "--no-index", p], { cwd: ROOT });
    const ok = r.status === 0;
    if (!ok) findings.push({ where: p, what: "제외 목록에 없음" });
    console.log(`  ${ok ? "제외됨" : "[발견] 제외되지 않음"}  ${p}`);
  }

  // ② 경로: 모든 커밋과 index
  console.log("\n2. 저장소의 모든 기록에 열쇠 파일 경로가 있었는가");
  const commits = gitText("rev-list", "--all").split("\n").filter(Boolean);
  const everPaths = new Set(gitText("log", "--all", "--format=", "--name-only").split("\n").filter(Boolean));
  const indexEntries = gitText("ls-files", "-s").split("\n").filter(Boolean).map((l) => {
    const [meta, path] = l.split("\t");
    return { id: meta.split(" ")[1], path };
  });
  for (const e of indexEntries) everPaths.add(e.path);
  const badPaths = [...everPaths].filter((p) => isKeyPath(p) && !KEY_PATH_ALLOW.some((r) => r.test(p)));
  for (const p of badPaths) findings.push({ where: p, what: "열쇠 파일 경로가 기록에 있음" });
  console.log(`  커밋 ${commits.length}개, 기록에 나온 경로 ${everPaths.size}개 · 열쇠 경로 ${badPaths.length}개${badPaths.length ? ": " + badPaths.join(", ") : ""}`);

  // ③ 내용
  console.log("\n3. 저장소의 모든 기록과 올라갈 수 있는 파일에 열쇠 모양의 글자가 있는가");
  const objects = gitText("rev-list", "--objects", "--all").split("\n").filter(Boolean).map((l) => {
    const i = l.indexOf(" ");
    return i < 0 ? { id: l, path: "" } : { id: l.slice(0, i), path: l.slice(i + 1) };
  });
  const pathOf = new Map<string, string>();
  for (const o of [...objects, ...indexEntries]) if (o.path && !pathOf.has(o.id)) pathOf.set(o.id, o.path);
  const blobIds = [...pathOf.keys()];
  const blobs = readBlobs(blobIds);
  const untracked = gitText("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);

  // keys/의 실제 열쇠의 씨앗(앞 32바이트)을 여러 꼴로. 출력하지 않고 비교에만 씀
  const seeds: { name: string; forms: string[] }[] = [];
  for (const f of keyFiles) {
    try {
      const arr = JSON.parse(readFileSync(join(ROOT, f), "utf8"));
      if (!Array.isArray(arr) || arr.length < 32) continue;
      const seed = Uint8Array.from(arr.slice(0, 32));
      seeds.push({ name: f, forms: [Buffer.from(seed).toString("hex"), base58Encode(seed), [...seed].join(",")] });
    } catch { /* 열쇠 파일이 아닌 것은 건너뜀 */ }
  }

  const scan = (where: string, data: Buffer) => {
    const text = data.toString("latin1"); // 바이트를 글자 하나씩으로: 위치가 바이트 자리와 같음
    for (const k of findKeyShapes(text)) findings.push({ where: `${where} ${k.offset}번째 바이트`, what: `열쇠 모양(${k.form})` });
    const squeezed = text.replace(/\s/g, "");
    const lowerText = text.toLowerCase();
    for (const s of seeds) {
      if (lowerText.includes(s.forms[0]) || text.includes(s.forms[1]) || squeezed.includes(s.forms[2]))
        findings.push({ where, what: `${s.name}의 비밀 씨앗` });
    }
  };
  let scannedBytes = 0;
  for (const [id, data] of blobs) {
    scannedBytes += data.length;
    scan(`기록 ${pathOf.get(id)} (${id.slice(0, 8)})`, data);
  }
  let untrackedBytes = 0;
  for (const p of untracked) {
    const full = join(ROOT, p);
    if (!existsSync(full) || !statSync(full).isFile()) continue;
    const data = readFileSync(full);
    untrackedBytes += data.length;
    scan(`추적 안 된 파일 ${p}`, data);
    if (isKeyPath(p) && !KEY_PATH_ALLOW.some((r) => r.test(p))) findings.push({ where: p, what: "제외되지 않은 열쇠 파일 경로 (git add로 올라갈 수 있음)" });
  }
  const blobCount = blobs.size;
  console.log(`  기록의 파일 ${blobCount}개(${scannedBytes}바이트), 추적 안 된 파일 ${untracked.length}개(${untrackedBytes}바이트) · 실제 열쇠 ${seeds.length}개와 대조`);

  for (const f of findings) console.log(`  [발견] ${f.where}: ${f.what}`);
  console.log(`\n요약: 커밋 ${commits.length}개, 기록의 파일 ${blobCount}개, 추적 안 된 파일 ${untracked.length}개 검사, 제외 목록 확인 ${mustIgnore.length}개, 발견 ${findings.length}건`);
  process.exit(findings.length ? 1 : 0);
}

main();
