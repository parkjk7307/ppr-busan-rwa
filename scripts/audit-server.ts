// 7-1번 탭 10절 `pnpm audit:server` (TC-ENC-05의 서버 저장물 검사, REQ-N-01, CLAUDE.md 5절).
// 중계 서버의 저장소 전부를 검사한다. 6번 탭 TC-ENC-05가 "저장소와 데이터베이스와 요청 기록을 전부"라 하므로(점검 보고서 B-18)
// apps/relay/data/ 아래의 모든 파일을 본다: 데이터베이스(relay.db와 그 저널), 요청 기록(requests.log, D-43), 전달함 암호문(handoffs/).
//
// 찾는 것
// ① 표시 문구 PPR-PLAINTEXT-CHECK (UTF-8 대소문자 무시, UTF-16LE, base64)
// ② 원본 파일 이름: 명령 뒤에 적은 이름들 + 7-3번 탭의 시험용 원본 deposit.csv, deposit-edited.csv
// ③ 잠기지 않은 증빙 묶음의 흔적: ZIP 안의 manifest.json 이름, format 값 "ppr-bundle" (묶음은 압축 없이 담김, core/bundle.ts)
// ④ 전달함 암호문 파일(handoffs/)이 5번 탭 3.5절의 형식(앞 4바이트 PPR1)으로 시작하는가
//
// 쓰는 법: pnpm audit:server [원본 파일 이름 ...] [--dir <저장소 폴더>]
// 끝나는 값: 0 = 하나도 없음, 1 = 찾음, 2 = 검사할 저장소가 없음
// 서버를 켜거나 끄지 않고 파일을 읽기만 한다.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { CIPHER_MAGIC } from "@ppr/core";
import { ROOT } from "./lib/chain";
import { PLAINTEXT_MARK, findAll, stringNeedles, type Needle } from "./lib/audit";

/** 중계 서버의 저장소 (apps/relay/src/server.ts DEFAULT_DATA_DIR와 같은 곳) */
const DEFAULT_DATA_DIR = join(ROOT, "apps", "relay", "data");
/** 7-3번 탭 준비 5번의 시험용 원본 파일 이름 */
const E2E_FILE_NAMES = ["deposit.csv", "deposit-edited.csv"];
/** 5번 탭 3.5절 암호문 파일의 머리 (core의 CIPHER_MAGIC 하나만 씀) */
const BLOB_MAGIC = Buffer.from(CIPHER_MAGIC);

function parseArgs(argv: string[]) {
  let dir = DEFAULT_DATA_DIR;
  const names: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--") continue;
    if (argv[i] === "--dir") { const d = argv[++i]; dir = isAbsolute(d) ? d : join(process.cwd(), d); continue; }
    names.push(argv[i]);
  }
  return { dir, names };
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else if (e.isFile()) out.push(p);
  }
  return out.sort();
}

function main() {
  const { dir, names } = parseArgs(process.argv.slice(2));
  console.log(`audit:server (TC-ENC-05 서버 저장물, REQ-N-01) · ${relative(ROOT, dir) || dir}\n`);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.log(`요약: 저장소 폴더가 없음 (${dir}). 서버를 한 번도 켜지 않았거나 다른 곳을 씀. 검사하지 못함`);
    process.exit(2);
  }

  const fileNames = [...new Set([...names, ...E2E_FILE_NAMES])];
  const needles: Needle[] = [
    ...stringNeedles("표시 문구", PLAINTEXT_MARK),
    ...fileNames.flatMap((n) => stringNeedles("파일 이름", n)),
    ...stringNeedles("묶음 흔적", "manifest.json"),
    ...stringNeedles("묶음 흔적", "ppr-bundle"),
  ];
  console.log(`찾는 값: 표시 문구 "${PLAINTEXT_MARK}", 파일 이름 ${fileNames.map((n) => `"${n}"`).join(", ")}, 묶음 흔적 "manifest.json", "ppr-bundle"`);
  console.log(`  꼴: UTF-8(영문 대소문자 무시), UTF-16LE, base64 · 모두 ${needles.length}가지\n`);

  const files = listFiles(dir);
  let bytes = 0, hits = 0, handoffFiles = 0;
  for (const f of files) {
    const data = readFileSync(f);
    bytes += data.length;
    const rel = relative(dir, f);
    const found = findAll(data, needles);
    let note = "";
    if (rel.split(/[\\/]/)[0] === "handoffs") {
      handoffFiles++;
      if (!data.subarray(0, BLOB_MAGIC.length).equals(BLOB_MAGIC)) { hits++; note = ` · [발견] ${CIPHER_MAGIC}로 시작하지 않음 (잠긴 파일이 아님)`; }
    }
    console.log(`  ${rel} (${data.length}바이트) ${found.length ? `[발견 ${found.length}건]` : "없음"}${note}`);
    for (const h of found) console.log(`    [발견] ${h.needle.kind} "${h.needle.value}"(${h.needle.form}) ${h.offset}번째 바이트`);
    hits += found.length;
  }

  const db = files.some((f) => /relay\.db$/.test(f)), log = files.some((f) => /requests\.log$/.test(f));
  const missing = [db ? "" : "데이터베이스(relay.db)", log ? "" : "요청 기록(requests.log)"].filter(Boolean);
  console.log(`\n요약: 파일 ${files.length}개(${bytes}바이트, 전달함 암호문 ${handoffFiles}개) 검사, 찾은 값 ${needles.length}가지, 발견 ${hits}건` +
    (missing.length ? `, 없는 파일: ${missing.join(", ")}` : ""));
  process.exit(hits ? 1 : files.length ? 0 : 2);
}

main();
