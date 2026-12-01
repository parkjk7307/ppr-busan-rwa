// TC-N-03 상세 화면의 속도 (REQ-N-07) 가운데 자동으로 잴 수 있는 부분 (W10-1).
// 6번 탭: "기록 500건인 자산을 만들어 상세를 열고 시간을 잼. 서버 경로와 '다시 계산' 경로 각각 → 서버 경로는 3초 안. '다시 계산'은 시간만 기록".
// 여기서 재는 것: 화면이 부르는 두 길의 자료 시간
//   - 서버 경로: API-03 GET /api/assets/{주소}의 첫 응답(임시 저장 없음) 시간 (중계 서버를 이 시험 안에서 띄움, tests/record.ts와 같은 방식)
//   - 다시 계산 경로: 브라우저가 쓰는 것과 같은 함수(@ppr/judge의 loadJudgeInput → judgeAsset)로 체인에서 직접 읽어 계산한 시간
// 재지 않는 것: 크롬에서 화면을 그리는 시간, 개발망까지의 왕복 시간 → 사람이 화면에서 잼 (시험-결과.md)
//
// 기록 500건을 만들려면 거래 500개와 주기 167개가 끝나기를 기다려야 해서(약 3분), 함께 쓰는 시험용 체인을 무겁게 만들지 않도록
// 따로 띄운 시험용 체인에서 돌리기를 권함 (RPC_URL로 고름). 개발망에는 거래를 보내지 않음(시험용 체인 주소가 아니면 멈춤).
// 주기 1초, 항목 셋(가동·입금·검증)에 167·167·166건. 다 올린 뒤 약속을 긴 주기로 바꿔(change_commitment) 빈 주기가 더 늘지 않게 함.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { generateKeyPairSigner, type Address } from "@solana/kit";
import { assetPda, changeCommitmentIx, docHash, endedPeriods, idHash, newSalt, registerAssetIx } from "@ppr/core";
// @ppr/judge는 저장소 맨 위 package.json의 의존성에 없어 경로로 부른다(tests/record.ts와 같음)
import { judgeAsset, loadJudgeInput } from "../packages/judge/src/index";
import { buildServer } from "../apps/relay/src/server";
import { chainReader } from "../apps/relay/src/assets";
import { rpcSender } from "../apps/relay/src/relay";
import { chainNow, isLocalUrl, recordIx, waitChainTime } from "../scripts/lib/chain";
import { RPC_URL, accountBytes, fund, newHolder, registerHolderIxs, revokeHolderIxs, rpc, send, setupChain } from "./helpers";

const RECORDS = 500;
const PERIOD_SEC = 1;
const ITEMS = [1, 2, 3];
const PER_ITEM = ITEMS.map((_, i) => Math.floor(RECORDS / ITEMS.length) + (i < RECORDS % ITEMS.length ? 1 : 0)); // 167, 167, 166
const PARALLEL = 16;
const SERVER_LIMIT_MS = 3000;

it("TC-N-03 기록 500건인 자산: 서버 경로(API-03) 3초 안, 다시 계산 경로는 시간만 기록", async () => {
  expect(isLocalUrl(RPC_URL), `시험용 체인에서만 돎. 지금 RPC_URL=${RPC_URL}`).toBe(true);
  const c = await setupChain();
  const payer = await generateKeyPairSigner(); // 기록 500건의 보증금(약 1.3 SOL)을 이 시험만의 열쇠가 냄
  await fund(payer);

  // 1. 보유자와 자산
  const holder = await newHolder();
  await send(c.admin, await registerHolderIxs(c, holder.address, "모의 속도 시험 보유자"));
  const raw = `SPEED-${Date.now()}`;
  const id = idHash(1, raw);
  const asset = (await assetPda(c.program, holder.address, id)) as Address;
  await send(c.admin, [registerAssetIx({ programId: c.program, holder, payer: c.admin, asset, assetType: 1, idHash: id,
    items: ITEMS.map((code) => ({ code, periodSec: PERIOD_SEC })) })]);
  const { decodeAsset } = await import("@ppr/core");
  const startsAt = decodeAsset((await accountBytes(asset))!).versions[0].startsAt;

  // 2. 끝난 주기마다 기록을 올림 (동시에 PARALLEL개까지)
  const queue: { item: number; period: number }[] = [];
  const queued = ITEMS.map(() => 0);
  let sent = 0, failed = 0, inFlight = 0;
  const t0 = Date.now();
  const upload = async (item: number, period: number) => {
    const { ix } = await recordIx({ credential: c.credential, schemas: c.schemas, payer, authority: holder, asset, item, version: 0,
      period, correction: 0, docHash: docHash(newSalt(), new TextEncoder().encode(`모의 ${item}-${period}`)), reason: 0 });
    try { await send(payer, [ix]); sent++; } catch (e) { failed++; console.log(`올리기 실패 ${item}-${period}: ${String(e).slice(0, 200)}`); }
  };
  const workers: Promise<void>[] = [];
  let frozen = false;
  while (sent + failed < RECORDS) {
    const now = await chainNow(rpc);
    const ended = endedPeriods(startsAt, PERIOD_SEC, now);
    ITEMS.forEach((item, i) => { while (queued[i] < Math.min(ended, PER_ITEM[i])) queue.push({ item, period: queued[i]++ }); });
    // 모든 항목의 목표 주기가 끝났으면 바로 약속을 바꿔 판 0을 닫음 (빈 주기가 더 늘지 않게)
    if (!frozen && ended >= Math.max(...PER_ITEM)) {
      await send(c.admin, [changeCommitmentIx({ programId: c.program, holder, asset, items: [{ code: 1, periodSec: 86_400 }] })]);
      frozen = true;
    }
    while (queue.length && inFlight < PARALLEL) {
      const { item, period } = queue.shift()!;
      inFlight++;
      workers.push(upload(item, period).finally(() => { inFlight--; }));
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  await Promise.all(workers);
  expect(failed).toBe(0);
  expect(frozen).toBe(true);
  const after = decodeAsset((await accountBytes(asset))!);
  const emptyEnded = ITEMS.map((_, i) => endedPeriods(startsAt, PERIOD_SEC, after.versions[0].endsAt) - PER_ITEM[i]);
  console.log(`TC-N-03 준비: 기록 ${sent}건을 ${((Date.now() - t0) / 1000).toFixed(0)}초에 올림. 판 0의 끝난 빈 주기 ${emptyEnded.join("/")}개 (닫힌 기록 찾기의 조회 수)`);
  await waitChainTime(rpc, (await chainNow(rpc)) + 1);

  // 3. 서버 경로: API-03 첫 응답 (임시 저장 없음)
  const app = await buildServer({ dataDir: mkdtempSync(join(tmpdir(), "ppr-relay-speed-")), feePayer: await generateKeyPairSigner(),
    registry: c.program, reader: chainReader(rpc as never, c.program), sender: rpcSender(rpc as never), cleanupTimer: false, logToStdout: false });
  const s0 = performance.now();
  const res = await app.inject({ method: "GET", url: `/api/assets/${asset}` });
  const serverMs = performance.now() - s0;
  expect(res.statusCode).toBe(200);
  const body = res.json() as { items: { records: number }[] };
  const s1 = performance.now();
  await app.inject({ method: "GET", url: `/api/assets/${asset}` });
  const cachedMs = performance.now() - s1;
  await app.close();

  // 4. 다시 계산 경로: 브라우저와 같은 함수로 체인에서 직접
  const r0 = performance.now();
  const input = await loadJudgeInput(rpc as never, { programId: c.program, asset });
  const result = judgeAsset(input);
  const recalcMs = performance.now() - r0;

  const count = (items: { records: number }[]) => items.reduce((n, it) => n + it.records, 0);
  console.log(`TC-N-03 결과: 기록 ${input.records.length}건 · 서버 경로(API-03 첫 응답) ${serverMs.toFixed(0)}ms, 임시 저장 뒤 ${cachedMs.toFixed(0)}ms · ` +
    `다시 계산 경로 ${recalcMs.toFixed(0)}ms · 요약의 기록 수 서버 ${count(body.items)} / 다시 계산 ${count(result.items)} · ${RPC_URL}`);
  expect(input.records.length).toBe(RECORDS);
  expect(count(body.items)).toBe(RECORDS);
  expect(count(result.items)).toBe(RECORDS);
  expect(serverMs).toBeLessThan(SERVER_LIMIT_MS);

  // 정리: 서명자 목록을 비움 (DECISIONS.md D-35)
  await send(c.admin, await revokeHolderIxs(c, holder.address, 3));
});
