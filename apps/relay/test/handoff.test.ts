// 7-1번 탭 15.5절 handoff.test.ts: 올리기와 받기의 권한, 받은 뒤 지움, 7일 뒤 지움, 저장된 것에 평문 없음.
// TC-ENC-05, 06, 07의 서버 부분 (W7-2). API-04·05의 본문은 5번 탭 2.1절대로 JSON과 base64 (점검 보고서 A-14: 5번 탭이 7-1번 탭보다 앞섬).
// 암호화는 브라우저(@ppr/crypto)의 일이라, 시험에서는 같은 형식(PPR1 ‖ 초기값 12 ‖ AES-256-GCM 결과, 열쇠는 RSA-OAEP로 감쌈)을 node:crypto로 만든다.
import { constants, createCipheriv, createDecipheriv, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateKeyPairSigner, type KeyPairSigner } from "@solana/kit";
import { getAddressEncoder } from "@solana/kit";
import { buildBundle, docHash, parseBundle, recordNonce, toHex } from "@ppr/core";
import { REGISTRY, assetInput, bearer, login, makeApp, setClockOffset, type TestApp } from "./util";
import { buildServer } from "../src/server";

process.env.PPR_TEST = "1";
afterEach(() => { delete process.env.PPR_TEST_NOW_OFFSET_SEC; });

const MARK = "PPR-PLAINTEXT-CHECK";
const FILE_NAME = "plaintext-check-원본.txt";

function viewerKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { spki: publicKey.export({ type: "spki", format: "der" }).toString("base64"), publicKey, privateKey };
}

/** 7절 encryptBundle + wrapKey와 같은 형식 */
function lock(bundle: Uint8Array, publicKey: ReturnType<typeof viewerKeys>["publicKey"]) {
  const key = randomBytes(32), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(bundle), c.final(), c.getAuthTag()]);
  const blob = Buffer.concat([Buffer.from("PPR1"), iv, body]);
  const wrapped = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
  return { blob, wrapped };
}
function unlock(blob: Buffer, wrapped: Buffer, privateKey: ReturnType<typeof viewerKeys>["privateKey"]) {
  const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, wrapped);
  const iv = blob.subarray(4, 16), body = blob.subarray(16);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
}

function bundleWithMark(asset: string, signer: string) {
  const salt = randomBytes(32), bytes = Buffer.from(`원본 내용 ${MARK} 끝`);
  const ab = (a: string) => Uint8Array.from(getAddressEncoder().encode(a as never));
  const nonce = toHex(recordNonce(ab(asset), 1, 0, 0, 0, ab(signer)));
  return buildBundle([{
    meta: { asset, item: 1, commitmentVersion: 0, period: 0, amendSeq: 0, signer, nonce, salt: toHex(salt),
      fileName: FILE_NAME, fileSize: bytes.length, docHash: toHex(docHash(salt, bytes)) },
    bytes,
  }]);
}

/** 서버의 저장소 전부(파일, 데이터베이스, 요청 기록)의 바이트 */
function allStored(dir: string): Buffer[] {
  const out: Buffer[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else out.push(readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

/** 서버의 저장소 어디에도 감싼 열쇠·암호문의 바이트(그대로, base64 글자)가 없음 */
function expectGone(dir: string, blob: Buffer, wrapped: Buffer) {
  const needles = [wrapped, Buffer.from(wrapped.toString("base64")), blob.subarray(4, 68), Buffer.from(blob.toString("base64").slice(8, 96))];
  for (const b of allStored(dir)) for (const n of needles) expect(b.includes(n)).toBe(false);
}

interface World extends TestApp { holder: KeyPairSigner; viewer: KeyPairSigner; asset: string; ht: string; vt: string; keys: ReturnType<typeof viewerKeys> }

async function world(): Promise<World> {
  const holder = await generateKeyPairSigner();
  const viewer = await generateKeyPairSigner();
  const asset = (await generateKeyPairSigner()).address;
  const t = await makeApp([assetInput(asset, holder.address)]);
  return { ...t, holder, viewer, asset, ht: await login(t.app, holder), vt: await login(t.app, viewer), keys: viewerKeys() };
}

async function approvedRequest(w: World, withKey = true, approve = true): Promise<number> {
  const body: Record<string, unknown> = { asset: w.asset, memo: "전달함 시험" };
  if (withKey) Object.assign(body, { encPubkey: w.keys.spki, encPubkeySig: Buffer.alloc(64, 2).toString("base64") });
  const r = await w.app.inject({ method: "POST", url: "/api/contact-requests", headers: bearer(w.vt), payload: body });
  const id = r.json().id as number;
  if (approve) await w.app.inject({ method: "POST", url: `/api/contact-requests/${id}/decision`, headers: bearer(w.ht), payload: { approve: true, contact: "메일 x@example.com" } });
  return id;
}

const put = (w: World, id: number, token: string, blob: Buffer, wrapped: Buffer) =>
  w.app.inject({ method: "PUT", url: `/api/handoffs/${id}`, headers: bearer(token), payload: { blob: blob.toString("base64"), wrappedKey: wrapped.toString("base64") } });
const get = (w: World, id: number, token: string) => w.app.inject({ method: "GET", url: `/api/handoffs/${id}`, headers: bearer(token) });
const received = (w: World, id: number, token: string) => w.app.inject({ method: "POST", url: `/api/handoffs/${id}/received`, headers: bearer(token) });
const handoffOf = async (w: World, id: number, token: string, role: "holder" | "viewer") =>
  ((await w.app.inject({ method: "GET", url: `/api/contact-requests?role=${role}`, headers: bearer(token) })).json().requests as { id: number; handoff: unknown }[])
    .find((r) => r.id === id)!.handoff;

describe("TC-ENC-05 전달함에는 잠긴 파일만 있고, 받는 사람은 열 수 있음 (서버 부분)", () => {
  it("올린 뒤 서버의 파일·데이터베이스·요청 기록 어디에도 표시 문구와 파일 이름이 없고, 받은 묶음은 바이트 단위로 같음", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    const bundle = bundleWithMark(w.asset, w.holder.address);
    const { blob, wrapped } = lock(bundle, w.keys.publicKey);
    const up = await put(w, id, w.ht, blob, wrapped);
    expect(up.statusCode).toBe(200);
    const { uploadedAt, expiresAt } = up.json();
    expect(expiresAt - uploadedAt).toBe(604800);
    expect(existsSync(join(w.dir, "handoffs", String(id)))).toBe(true);

    for (const b of allStored(w.dir)) {
      expect(b.includes(Buffer.from(MARK))).toBe(false);
      expect(b.includes(Buffer.from(FILE_NAME))).toBe(false);
    }
    expect(existsSync(join(w.dir, "requests.log"))).toBe(true);

    const g = await get(w, id, w.vt);
    expect(g.statusCode).toBe(200);
    const { blob: gb, wrappedKey } = g.json();
    const opened = unlock(Buffer.from(gb, "base64"), Buffer.from(wrappedKey, "base64"), w.keys.privateKey);
    expect(opened.equals(Buffer.from(bundle))).toBe(true);
    expect(parseBundle(opened).manifest.entries[0].fileName).toBe(FILE_NAME);
    expect(await handoffOf(w, id, w.ht, "holder")).toEqual({ state: "uploaded", uploadedAt, expiresAt });
  });

  it("PPR1로 시작하지 않으면 BAD_BLOB, 20MB를 넘으면 TOO_LARGE", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    const r1 = await put(w, id, w.ht, Buffer.from("PK\u0003\u0004 평문 ZIP"), Buffer.alloc(256, 1));
    expect(r1.json().code).toBe("BAD_BLOB");
    const big = Buffer.concat([Buffer.from("PPR1"), Buffer.alloc(20 * 1024 * 1024 - 3)]);
    const r2 = await put(w, id, w.ht, big, Buffer.alloc(256, 1));
    expect(r2.statusCode).toBe(413);
    expect(r2.json().code).toBe("TOO_LARGE");
    expect(r2.json().message).toContain("20MB");
    // 본문 한도(HANDOFF_BODY_LIMIT)를 넘어 본문을 읽기 전에 거부될 때도 전달함 주소에서는 20MB 문구
    const r3 = await w.app.inject({ method: "PUT", url: `/api/handoffs/${id}`, headers: { ...bearer(w.ht), "content-type": "application/json" },
      payload: `{"blob":"${"A".repeat(30 * 1024 * 1024)}","wrappedKey":"AQ=="}` });
    expect(r3.statusCode).toBe(413);
    expect(r3.json()).toMatchObject({ code: "TOO_LARGE" });
    expect(r3.json().message).toContain("전달함에는 20MB까지");
    const exact = Buffer.concat([Buffer.from("PPR1"), Buffer.alloc(20 * 1024 * 1024 - 4)]);
    expect((await put(w, id, w.ht, exact, Buffer.alloc(256, 1))).statusCode).toBe(200);
  });

  it("다시 올리면 앞의 것을 바꿈", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    await put(w, id, w.ht, Buffer.from("PPR1first"), Buffer.alloc(256, 1));
    await put(w, id, w.ht, Buffer.from("PPR1second"), Buffer.alloc(256, 2));
    const g = (await get(w, id, w.vt)).json();
    expect(Buffer.from(g.blob, "base64").toString()).toBe("PPR1second");
    expect(Buffer.from(g.wrappedKey, "base64").equals(Buffer.alloc(256, 2))).toBe(true);
  });
});

describe("TC-ENC-06 받으면 지워지고, 받지 않아도 7일 뒤 지워짐 (서버 부분)", () => {
  it("받았음을 알리면 암호문과 감싼 열쇠가 지워지고, 다시 받으려 하면 EMPTY", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    const { blob, wrapped } = lock(bundleWithMark(w.asset, w.holder.address), w.keys.publicKey);
    await put(w, id, w.ht, blob, wrapped);
    const r = await received(w, id, w.vt);
    expect(r.statusCode).toBe(200);
    expect(existsSync(join(w.dir, "handoffs", String(id)))).toBe(false);
    const row = w.app.ctx.db.prepare("SELECT path, wrapped_key, state FROM handoffs WHERE request_id = ?").get(id);
    expect(row).toEqual({ path: null, wrapped_key: null, state: "received" });
    const again = await get(w, id, w.vt);
    expect(again.statusCode).toBe(404);
    expect(again.json().code).toBe("EMPTY");
    expect((await received(w, id, w.vt)).json().code).toBe("EMPTY");
    expect(((await handoffOf(w, id, w.vt, "viewer")) as { state: string }).state).toBe("received");
    // 7-1번 탭 14.2절: 받은 뒤에는 데이터베이스 파일(빈 페이지 포함)과 요청 기록 어디에도 감싼 열쇠와 암호문의 바이트가 남지 않음
    expectGone(w.dir, blob, wrapped);
  });

  it("요청 기록에는 주소·상태 코드·지갑·걸린 시간만 있고 memo, contact, intro의 글자는 없음 (7-1번 탭 14.2절)", async () => {
    const w = await world();
    const memo = "요청기록-메모-표시", contact = "요청기록-연락-표시", intro = "요청기록-소개-표시";
    const r = await w.app.inject({ method: "POST", url: "/api/contact-requests", headers: bearer(w.vt),
      payload: { asset: w.asset, memo, encPubkey: w.keys.spki, encPubkeySig: Buffer.alloc(64, 2).toString("base64") } });
    const id = r.json().id as number;
    expect((await w.app.inject({ method: "POST", url: `/api/contact-requests/${id}/decision`, headers: bearer(w.ht), payload: { approve: true, contact } })).statusCode).toBe(200);
    expect((await w.app.inject({ method: "PUT", url: `/api/assets/${w.asset}/intro`, headers: bearer(w.ht), payload: { intro, isPublic: true } })).statusCode).toBe(200);
    expect((await w.app.inject({ method: "GET", url: "/api/contact-requests?role=viewer", headers: bearer(w.vt) })).statusCode).toBe(200);
    const log = readFileSync(join(w.dir, "requests.log"), "utf8");
    const lines = log.trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    // 한 줄 = 시각 방법 주소 상태 지갑 걸린시간
    for (const line of lines) expect(line).toMatch(/^\S+ (GET|POST|PUT) \/api\/[^\s?]* \d{3} \S+ \d+ms$/);
    for (const s of [memo, contact, intro, "memo", "contact\"", "intro\"", w.keys.spki]) expect(log).not.toContain(s);
  });

  it("서버가 켜질 때 지우는 일을 한 번 돎: 7일 지난 전달함이 서버를 다시 켜는 것만으로 지워짐 (7-1번 탭 14.2절)", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    const { blob, wrapped } = lock(bundleWithMark(w.asset, w.holder.address), w.keys.publicKey);
    expect((await put(w, id, w.ht, blob, wrapped)).statusCode).toBe(200);
    await w.app.close();
    setClockOffset(604800);
    // 시험용 지우기 주소(POST /api/test/cleanup)를 부르지 않고, 지우기 시계를 켠 채로 같은 저장소에서 다시 켬
    const again = await buildServer({ dataDir: w.dir, feePayer: w.feePayer, registry: REGISTRY, reader: w.reader, sender: w.sender, logToStdout: false });
    try {
      expect(existsSync(join(w.dir, "handoffs", String(id)))).toBe(false);
      const row = again.ctx.db.prepare("SELECT path, wrapped_key, state FROM handoffs WHERE request_id = ?").get(id);
      expect(row).toEqual({ path: null, wrapped_key: null, state: "expired" });
    } finally {
      await again.close();
    }
    expectGone(w.dir, blob, wrapped);
  });

  it("올리기만 하고 7일이 지나면 지우는 일이 지우고 전달 상태가 expired", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    await put(w, id, w.ht, Buffer.from("PPR1abc"), Buffer.alloc(256, 1));
    setClockOffset(604799);
    await w.app.inject({ method: "POST", url: "/api/test/cleanup" });
    expect(existsSync(join(w.dir, "handoffs", String(id)))).toBe(true);
    setClockOffset(604800);
    const c = await w.app.inject({ method: "POST", url: "/api/test/cleanup" });
    expect(c.statusCode).toBe(200);
    expect(existsSync(join(w.dir, "handoffs", String(id)))).toBe(false);
    const row = w.app.ctx.db.prepare("SELECT path, wrapped_key, state FROM handoffs WHERE request_id = ?").get(id);
    expect(row).toEqual({ path: null, wrapped_key: null, state: "expired" });
    const vt = await login(w.app, w.viewer);
    expect(((await handoffOf(w, id, vt, "viewer")) as { state: string }).state).toBe("expired");
    expect((await get(w, id, vt)).json().code).toBe("EMPTY");
  });

  it("PPR_TEST가 없으면 시험용 지우기 주소가 없음", async () => {
    delete process.env.PPR_TEST;
    try {
      const t = await makeApp();
      expect((await t.app.inject({ method: "POST", url: "/api/test/cleanup" })).statusCode).toBe(404);
    } finally {
      process.env.PPR_TEST = "1";
    }
  });
});

describe("TC-ENC-07 다른 사람은 받지 못함 (서버 부분)", () => {
  it("요청을 보내지 않은 지갑, 승인 전의 요청자, 거절된 요청자는 받지 못함. 보유자가 아니면 올리지 못함", async () => {
    const w = await world();
    const id = await approvedRequest(w);
    await put(w, id, w.ht, Buffer.from("PPR1abc"), Buffer.alloc(256, 1));
    const third = await generateKeyPairSigner();
    const tt = await login(w.app, third);
    const r1 = await get(w, id, tt);
    expect(r1.statusCode).toBe(403);
    expect(r1.json().code).toBe("NOT_ALLOWED");
    expect((await received(w, id, tt)).json().code).toBe("NOT_ALLOWED");
    expect((await get(w, id, w.ht)).json().code).toBe("NOT_ALLOWED"); // 보유자도 내려받는 사람이 아님
    expect((await get(w, 99999, w.vt)).json().code).toBe("NOT_ALLOWED");
    // 보유자가 아닌 지갑은 올리지 못함
    expect((await put(w, id, tt, Buffer.from("PPR1x"), Buffer.alloc(256, 1))).json().code).toBe("NOT_HOLDER");
    expect((await put(w, id, w.vt, Buffer.from("PPR1x"), Buffer.alloc(256, 1))).json().code).toBe("NOT_HOLDER");
  });

  it("승인 전·거절된 요청에는 올릴 수 없고 받을 수도 없음. 공개키가 없는 요청에는 NO_ENC_KEY", async () => {
    const w = await world();
    const pendingId = await approvedRequest(w, true, false);
    expect((await put(w, pendingId, w.ht, Buffer.from("PPR1x"), Buffer.alloc(256, 1))).json().code).toBe("NOT_APPROVED");
    expect((await get(w, pendingId, w.vt)).json().code).toBe("EMPTY");
    await w.app.inject({ method: "POST", url: `/api/contact-requests/${pendingId}/decision`, headers: bearer(w.ht), payload: { approve: false } });
    expect((await put(w, pendingId, w.ht, Buffer.from("PPR1x"), Buffer.alloc(256, 1))).json().code).toBe("NOT_APPROVED");
    expect((await get(w, pendingId, w.vt)).json().code).toBe("EMPTY");

    const noKey = await approvedRequest(w, false, true);
    expect((await put(w, noKey, w.ht, Buffer.from("PPR1x"), Buffer.alloc(256, 1))).json().code).toBe("NO_ENC_KEY");
  });
});
