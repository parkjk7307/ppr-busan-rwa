// 7-1번 탭 15.5절 contact.test.ts: 요청, 승인, 거절, 권한 없는 승인, 겹치는 요청, 7일 뒤 연락 방법 지움.
// TC-CON-01, TC-CON-02의 서버 부분 (W13-1). 두 브라우저로 하는 화면 부분은 7-3번 탭.
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { generateKeyPairSigner, type KeyPairSigner } from "@solana/kit";
import { assetInput, bearer, login, makeApp, setClockOffset, type TestApp } from "./util";

process.env.PPR_TEST = "1";
afterEach(() => { delete process.env.PPR_TEST_NOW_OFFSET_SEC; });

const rsaSpki = (bits = 2048) =>
  generateKeyPairSync("rsa", { modulusLength: bits }).publicKey.export({ type: "spki", format: "der" }).toString("base64");

async function world(): Promise<TestApp & { holder: KeyPairSigner; viewer: KeyPairSigner; third: KeyPairSigner; asset: string }> {
  const holder = await generateKeyPairSigner();
  const viewer = await generateKeyPairSigner();
  const third = await generateKeyPairSigner();
  const asset = (await generateKeyPairSigner()).address;
  const t = await makeApp([assetInput(asset, holder.address)]);
  return { ...t, holder, viewer, third, asset };
}

async function request(t: TestApp, token: string, body: Record<string, unknown>) {
  const r = await t.app.inject({ method: "POST", url: "/api/contact-requests", headers: bearer(token), payload: body });
  return { status: r.statusCode, body: r.json() };
}
const list = async (t: TestApp, token: string, role: string) =>
  (await t.app.inject({ method: "GET", url: `/api/contact-requests?role=${role}`, headers: bearer(token) })).json().requests;
const decide = async (t: TestApp, token: string, id: number, body: Record<string, unknown>) => {
  const r = await t.app.inject({ method: "POST", url: `/api/contact-requests/${id}/decision`, headers: bearer(token), payload: body });
  return { status: r.statusCode, body: r.json() };
};
const cleanup = (t: TestApp) => t.app.inject({ method: "POST", url: "/api/test/cleanup" });

describe("TC-CON-01 접촉 요청, 승인, 연락 방법 (서버 부분)", () => {
  it("요청은 보유자 목록에 대기로, 승인 뒤 열람자에게만 연락 방법이 보이고, 7일 뒤 연락 방법만 지워짐", async () => {
    const t = await world();
    const vt = await login(t.app, t.viewer);
    const ht = await login(t.app, t.holder);
    const tt = await login(t.app, t.third);

    const r = await request(t, vt, { asset: t.asset, memo: "모의 증권 투자심사팀입니다" });
    expect(r.status).toBe(200);
    const id = r.body.id as number;
    expect(typeof id).toBe("number");

    const inbox = await list(t, ht, "holder");
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ id, asset: t.asset, requester: t.viewer.address, memo: "모의 증권 투자심사팀입니다", status: "pending", decidedAt: null, hasEncKey: false, handoff: null, encPubkey: null, encPubkeySig: null });
    expect("contact" in inbox[0]).toBe(false);

    const d = await decide(t, ht, id, { approve: true, contact: "투자팀 02-000-0000" });
    expect(d.status).toBe(200);
    expect(d.body.status).toBe("approved");

    const mine = await list(t, vt, "viewer");
    expect(mine[0]).toMatchObject({ id, status: "approved", contact: "투자팀 02-000-0000" });
    expect("encPubkey" in mine[0]).toBe(false);
    // 다른 지갑은 그 연락 방법을 받을 수 없음 (보유자 목록에는 contact 칸이 없고, 셋째 지갑의 목록에는 요청이 없음)
    expect(await list(t, tt, "viewer")).toEqual([]);
    expect(await list(t, tt, "holder")).toEqual([]);
    expect("contact" in (await list(t, ht, "holder"))[0]).toBe(false);

    // 6일 뒤에는 남아 있음
    setClockOffset(6 * 86400);
    await cleanup(t);
    expect((await list(t, await login(t.app, t.viewer), "viewer"))[0].contact).toBe("투자팀 02-000-0000");
    // 7일 뒤: 연락 방법은 지우고 상태는 승인됨 그대로 (14.2절 cleanup ②)
    setClockOffset(7 * 86400 + 1);
    const c = await cleanup(t);
    expect(c.statusCode).toBe(200);
    const after = (await list(t, await login(t.app, t.viewer), "viewer"))[0];
    expect(after.status).toBe("approved");
    expect(after.contact).toBeNull();
    // 데이터베이스에도 남지 않음
    const row = t.app.ctx.db.prepare("SELECT contact FROM contact_requests WHERE id = ?").get(id) as { contact: string | null };
    expect(row.contact).toBeNull();
  });

  it("없는 자산에는 NOT_FOUND, 메모 501자는 TOO_LONG, 표 없이는 AUTH_REQUIRED", async () => {
    const t = await world();
    const vt = await login(t.app, t.viewer);
    expect((await request(t, vt, { asset: (await generateKeyPairSigner()).address, memo: "x" })).body.code).toBe("NOT_FOUND");
    expect((await request(t, vt, { asset: t.asset, memo: "가".repeat(501) })).body.code).toBe("TOO_LONG");
    expect((await request(t, vt, { asset: t.asset, memo: "가".repeat(500) })).status).toBe(200);
    const r = await t.app.inject({ method: "POST", url: "/api/contact-requests", payload: { asset: t.asset } });
    expect(r.json().code).toBe("AUTH_REQUIRED");
  });

  it("암호화 공개키: RSA 2048 spki만 받고, 서명 없이 보내면 BAD_KEY. 보유자에게만 공개키와 서명을 줌", async () => {
    const t = await world();
    const vt = await login(t.app, t.viewer);
    const sig = Buffer.alloc(64, 1).toString("base64");
    expect((await request(t, vt, { asset: t.asset, memo: "", encPubkey: rsaSpki() })).body.code).toBe("BAD_KEY");
    expect((await request(t, vt, { asset: t.asset, memo: "", encPubkey: rsaSpki(1024), encPubkeySig: sig })).body.code).toBe("BAD_KEY");
    expect((await request(t, vt, { asset: t.asset, memo: "", encPubkey: "bm90IGEga2V5", encPubkeySig: sig })).body.code).toBe("BAD_KEY");
    const key = rsaSpki();
    const ok = await request(t, vt, { asset: t.asset, memo: "", encPubkey: key, encPubkeySig: sig });
    expect(ok.status).toBe(200);
    const ht = await login(t.app, t.holder);
    const h = (await list(t, ht, "holder"))[0];
    expect(h).toMatchObject({ hasEncKey: true, encPubkey: key, encPubkeySig: sig });
    const v = (await list(t, vt, "viewer"))[0];
    expect(v.hasEncKey).toBe(true);
    expect("encPubkey" in v).toBe(false);
  });

  it("role이 holder나 viewer가 아니면 BAD_ROLE", async () => {
    const t = await world();
    const vt = await login(t.app, t.viewer);
    const r = await t.app.inject({ method: "GET", url: "/api/contact-requests?role=admin", headers: bearer(vt) });
    expect(r.json().code).toBe("BAD_ROLE");
  });
});

describe("TC-CON-02 거절과 권한 (서버 부분)", () => {
  it("거절하면 열람자에게 거절됨만, 보유자가 아닌 승인·겹치는 요청·이미 정한 요청은 거부", async () => {
    const t = await world();
    const vt = await login(t.app, t.viewer);
    const ht = await login(t.app, t.holder);
    const tt = await login(t.app, t.third);

    const id = (await request(t, vt, { asset: t.asset, memo: "첫 요청" })).body.id;
    // 대기 중인 요청이 있는데 같은 지갑이 같은 자산에 또 요청
    const dup = await request(t, vt, { asset: t.asset, memo: "또 요청" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("DUPLICATE_PENDING");
    // 그 자산의 보유자가 아닌 지갑으로 승인
    const nh = await decide(t, tt, id, { approve: true, contact: "가로채기" });
    expect(nh.status).toBe(403);
    expect(nh.body.code).toBe("NOT_HOLDER");
    // 열람자 자신도 승인할 수 없음
    expect((await decide(t, vt, id, { approve: true, contact: "x" })).body.code).toBe("NOT_HOLDER");
    // 거절
    const rej = await decide(t, ht, id, { approve: false });
    expect(rej.body.status).toBe("rejected");
    const v = (await list(t, vt, "viewer"))[0];
    expect(v.status).toBe("rejected");
    expect(v.contact).toBeNull();
    // 이미 정한 요청을 다시 바꾸려 함
    const again = await decide(t, ht, id, { approve: true, contact: "다시" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("ALREADY_DECIDED");
    // 정해진 뒤에는 같은 자산에 새 요청을 보낼 수 있음
    expect((await request(t, vt, { asset: t.asset, memo: "새 요청" })).status).toBe(200);
  });

  it("승인된 요청을 다시 바꾸려 하면 ALREADY_DECIDED, 연락 방법 1,001자는 TOO_LONG", async () => {
    const t = await world();
    const vt = await login(t.app, t.viewer);
    const ht = await login(t.app, t.holder);
    const id = (await request(t, vt, { asset: t.asset, memo: "" })).body.id;
    expect((await decide(t, ht, id, { approve: true, contact: "가".repeat(1001) })).body.code).toBe("TOO_LONG");
    expect((await decide(t, ht, id, { approve: true, contact: "가".repeat(1000) })).status).toBe(200);
    expect((await decide(t, ht, id, { approve: false })).body.code).toBe("ALREADY_DECIDED");
  });
});
