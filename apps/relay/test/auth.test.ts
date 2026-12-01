// 8.2절 본인 확인(W5-1)과 보유자 이름(API-09, POST /api/issuers, 13.1절 S-04).
import { afterEach, describe, expect, it } from "vitest";
import { generateKeyPairSigner, getBase64Decoder, signBytes } from "@solana/kit";
import { bearer, login, makeApp, setClockOffset } from "./util";

process.env.PPR_TEST = "1";
afterEach(() => { delete process.env.PPR_TEST_NOW_OFFSET_SEC; });
const b64 = getBase64Decoder();

describe("8.2절 본인 확인", () => {
  it("challenge의 글은 ppr:login:v1:<무작위 문구>이고, 지갑 서명으로 표를 받음", async () => {
    const t = await makeApp();
    const w = await generateKeyPairSigner();
    const ch = await t.app.inject({ method: "POST", url: "/api/auth/challenge", payload: { wallet: w.address } });
    expect(ch.statusCode).toBe(200);
    expect(ch.json().message).toMatch(/^ppr:login:v1:[0-9a-f]{64}$/);
    const token = await login(t.app, w);
    expect(typeof token).toBe("string");
  });

  it("서명이 틀리거나, 다른 지갑의 서명이거나, 문구를 두 번 쓰면 AUTH_FAILED", async () => {
    const t = await makeApp();
    const w = await generateKeyPairSigner();
    const other = await generateKeyPairSigner();
    const ch = await t.app.inject({ method: "POST", url: "/api/auth/challenge", payload: { wallet: w.address } });
    const msg = new TextEncoder().encode(ch.json().message);
    const wrong = await signBytes(other.keyPair.privateKey, msg);
    const r1 = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { wallet: w.address, signature: b64.decode(wrong) } });
    expect(r1.statusCode).toBe(401);
    expect(r1.json().code).toBe("AUTH_FAILED");
    // 문구는 검사 한 번에 지워짐: 맞는 서명이라도 다시 쓸 수 없음
    const right = await signBytes(w.keyPair.privateKey, msg);
    const r2 = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { wallet: w.address, signature: b64.decode(right) } });
    expect(r2.json().code).toBe("AUTH_FAILED");
  });

  it("문구는 5분, 표는 10분 동안만 쓸 수 있음", async () => {
    const t = await makeApp();
    const w = await generateKeyPairSigner();
    const ch = await t.app.inject({ method: "POST", url: "/api/auth/challenge", payload: { wallet: w.address } });
    const sig = await signBytes(w.keyPair.privateKey, new TextEncoder().encode(ch.json().message));
    setClockOffset(301);
    const late = await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { wallet: w.address, signature: b64.decode(sig) } });
    expect(late.json().code).toBe("AUTH_FAILED");

    const token = await login(t.app, w);
    const ok = await t.app.inject({ method: "GET", url: "/api/contact-requests?role=viewer", headers: bearer(token) });
    expect(ok.statusCode).toBe(200);
    setClockOffset(301 + 601);
    const expired = await t.app.inject({ method: "GET", url: "/api/contact-requests?role=viewer", headers: bearer(token) });
    expect(expired.statusCode).toBe(401);
    expect(expired.json().code).toBe("AUTH_REQUIRED");
  });

  it("표가 없거나 고친 표면 AUTH_REQUIRED", async () => {
    const t = await makeApp();
    const w = await generateKeyPairSigner();
    const none = await t.app.inject({ method: "GET", url: "/api/contact-requests?role=viewer" });
    expect(none.statusCode).toBe(401);
    const token = await login(t.app, w);
    const [p, s] = token.split(".");
    const tampered = Buffer.from(JSON.stringify({ w: (await generateKeyPairSigner()).address, e: 9999999999 })).toString("base64url") + "." + s;
    expect(p).not.toBe(tampered.split(".")[0]);
    const r = await t.app.inject({ method: "GET", url: "/api/contact-requests?role=viewer", headers: bearer(tampered) });
    expect(r.json().code).toBe("AUTH_REQUIRED");
  });
});

describe("API-09 보유자 이름과 POST /api/issuers", () => {
  it("관리 열쇠(설정 계정의 admin)의 표로만 넣을 수 있고, API-09는 확인 없이 목록을 줌", async () => {
    const t = await makeApp();
    const holder = await generateKeyPairSigner();
    const stranger = await generateKeyPairSigner();
    const st = await login(t.app, stranger);
    const denied = await t.app.inject({ method: "POST", url: "/api/issuers", headers: bearer(st), payload: { pubkey: holder.address, name: "모의 선사 A" } });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("NOT_ADMIN");
    const noToken = await t.app.inject({ method: "POST", url: "/api/issuers", payload: { pubkey: holder.address, name: "모의 선사 A" } });
    expect(noToken.statusCode).toBe(401);

    const at = await login(t.app, t.admin);
    const ok = await t.app.inject({ method: "POST", url: "/api/issuers", headers: bearer(at), payload: { pubkey: holder.address, name: "모의 선사 A" } });
    expect(ok.statusCode).toBe(200);
    // 다시 넣으면 바꿈 (5번 탭 3.6절 "운영자가 다시 넣음")
    await t.app.inject({ method: "POST", url: "/api/issuers", headers: bearer(at), payload: { pubkey: holder.address, name: "모의 선사 B" } });
    const bad = await t.app.inject({ method: "POST", url: "/api/issuers", headers: bearer(at), payload: { pubkey: "not-an-address", name: "x" } });
    expect(bad.json().code).toBe("BAD_REQUEST");

    const list = await t.app.inject({ method: "GET", url: "/api/issuers" });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({ issuers: [{ pubkey: holder.address, name: "모의 선사 B" }] });
  });
});
