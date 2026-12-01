// 7-1번 탭 15.5절 intro.test.ts: 공개와 비공개, 보유자가 아닌 지갑 거부, 501자 거부. TC-CON-03의 서버 부분 (W16의 서버 부분, API-10).
import { describe, expect, it } from "vitest";
import { generateKeyPairSigner } from "@solana/kit";
import { toHex } from "@ppr/core";
import { assetInput, bearer, login, makeApp } from "./util";

process.env.PPR_TEST = "1";

describe("TC-CON-03 소개의 공개와 비공개 (서버 부분)", () => {
  it("공개일 때만 API-02·03에 보이고, 비공개로 돌리면 null. 보유자가 표와 함께 부르면 비공개 소개와 introPublic을 줌", async () => {
    const holder = await generateKeyPairSigner();
    const asset = (await generateKeyPairSigner()).address;
    const id = new Uint8Array(32).fill(0x5a);
    const t = await makeApp([assetInput(asset, holder.address, { idHash: id })]);
    const ht = await login(t.app, holder);
    const put = (intro: string, isPublic: boolean, token = ht) =>
      t.app.inject({ method: "PUT", url: `/api/assets/${asset}/intro`, headers: bearer(token), payload: { intro, isPublic } });
    const detail = async (token?: string) => (await t.app.inject({ method: "GET", url: `/api/assets/${asset}`, headers: token ? bearer(token) : {} })).json();
    const listed = async () => (await t.app.inject({ method: "GET", url: `/api/assets?idHash=${toHex(id)}` })).json().assets[0];

    // 처음에는 소개가 없고 비공개 (3번 탭 CON-01)
    expect((await detail()).intro).toBeNull();
    expect(await detail(ht)).toMatchObject({ intro: null, introPublic: false });

    const r = await put("모의 선사 A의 스크러버입니다", true);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ intro: "모의 선사 A의 스크러버입니다", isPublic: true });
    expect((await detail()).intro).toBe("모의 선사 A의 스크러버입니다");
    expect("introPublic" in (await detail())).toBe(false);
    expect((await listed()).intro).toBe("모의 선사 A의 스크러버입니다");

    await put("비공개로 돌림", false);
    expect((await detail()).intro).toBeNull();
    expect((await listed()).intro).toBeNull();
    expect(await detail(ht)).toMatchObject({ intro: "비공개로 돌림", introPublic: false });
    // 보유자가 아닌 지갑이 표와 함께 불러도 비공개 소개는 안 보임
    const st = await login(t.app, await generateKeyPairSigner());
    const d = await detail(st);
    expect(d.intro).toBeNull();
    expect("introPublic" in d).toBe(false);
  });

  it("보유자가 아닌 지갑은 NOT_HOLDER, 501자는 TOO_LONG, 없는 자산은 NOT_FOUND", async () => {
    const holder = await generateKeyPairSigner();
    const asset = (await generateKeyPairSigner()).address;
    const t = await makeApp([assetInput(asset, holder.address)]);
    const ht = await login(t.app, holder);
    const st = await login(t.app, await generateKeyPairSigner());
    const put = (a: string, intro: string, token: string) =>
      t.app.inject({ method: "PUT", url: `/api/assets/${a}/intro`, headers: bearer(token), payload: { intro, isPublic: true } });
    const r1 = await put(asset, "가로채기", st);
    expect(r1.statusCode).toBe(403);
    expect(r1.json().code).toBe("NOT_HOLDER");
    expect((await put(asset, "가".repeat(501), ht)).json().code).toBe("TOO_LONG");
    expect((await put(asset, "가".repeat(500), ht)).statusCode).toBe(200);
    expect((await put((await generateKeyPairSigner()).address, "x", ht)).json().code).toBe("NOT_FOUND");
    expect((await t.app.inject({ method: "PUT", url: `/api/assets/${asset}/intro`, payload: { intro: "x", isPublic: true } })).json().code).toBe("AUTH_REQUIRED");
  });
});
