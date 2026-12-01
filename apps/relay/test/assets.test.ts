// API-02·03 조회 (W5-3, 7-1번 탭 8.3절): 판정기(@ppr/judge)의 결과를 그대로 준다.
// TC-JDG-10(서버와 브라우저가 글자 단위로 같음)의 서버 쪽 전제: 응답에서 intro를 빼면 judgeAsset의 출력과 글자 단위로 같음.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateKeyPairSigner } from "@solana/kit";
import { judgeAsset } from "@ppr/judge";
import { EMPTY_HASH, toHex } from "@ppr/core";
import { assetInput, makeApp } from "./util";

process.env.PPR_TEST = "1";

async function sample() {
  const holder = (await generateKeyPairSigner()).address;
  const other = (await generateKeyPairSigner()).address;
  const a1 = (await generateKeyPairSigner()).address;
  const a2 = (await generateKeyPairSigner()).address;
  const id = new Uint8Array(32).fill(0xab);
  const i1 = assetInput(a1, holder, { idHash: id });
  const T = i1.asset.registeredAt;
  // 기록 셋: 0번 주기(유효), 0번 주기의 정정(유효), 다른 서명자의 1번 주기(규칙 밖, RULE-04)
  i1.records = [
    { address: "Rec1", signer: holder, schema: "S1", createdAt: T + 65, item: 1, version: 0, period: 0, correction: 0, docHash: new Uint8Array(32).fill(3), reason: 0 },
    { address: "Rec2", signer: holder, schema: "S1", createdAt: T + 70, item: 1, version: 0, period: 0, correction: 1, docHash: new Uint8Array(32).fill(4), reason: 1 },
    { address: "Rec3", signer: other, schema: "S1", createdAt: T + 130, item: 1, version: 0, period: 1, correction: 0, docHash: EMPTY_HASH, reason: 0 },
  ];
  i1.duplicates = [{ asset: a1, registeredAt: T }, { asset: a2, registeredAt: T + 5 }];
  const i2 = assetInput(a2, other, { idHash: id });
  i2.asset.registeredAt = T + 5;
  i2.asset.versions[0].startsAt = T + 5;
  const i3 = assetInput((await generateKeyPairSigner()).address, other, { idHash: new Uint8Array(32).fill(1), assetType: 2 });
  return { holder, other, a1, a2, id, i1, i2, i3 };
}

describe("API-03 자산 상세", () => {
  it("응답에서 intro를 빼면 judgeAsset의 출력과 글자 단위로 같음", async () => {
    const s = await sample();
    const t = await makeApp([s.i1, s.i2]);
    const res = await t.app.inject({ method: "GET", url: `/api/assets/${s.a1}` });
    expect(res.statusCode).toBe(200);
    const want = JSON.stringify(judgeAsset(s.i1));
    // intro는 맨 끝에 붙고, 그 앞은 판정기 출력의 글자 그대로
    expect(res.body).toBe(want.slice(0, -1) + ',"intro":null}');
    const body = res.json();
    expect(body.outOfRule).toBe(1);
    expect(body.outOfRuleRecords[0].rule).toBe("RULE-04");
    expect(body.duplicates).toEqual([{ asset: s.a2, registeredAt: s.i2.asset.registeredAt }]);
  });

  it("10초 안에는 임시 저장을 주고, 10초가 지나면 다시 계산함", async () => {
    const s = await sample();
    const t = await makeApp([s.i1]);
    await t.app.inject({ method: "GET", url: `/api/assets/${s.a1}` });
    await t.app.inject({ method: "GET", url: `/api/assets/${s.a1}` });
    expect(t.reader.judgeCalls).toBe(1);
    process.env.PPR_TEST_NOW_OFFSET_SEC = "11";
    try {
      await t.app.inject({ method: "GET", url: `/api/assets/${s.a1}` });
      expect(t.reader.judgeCalls).toBe(2);
    } finally {
      delete process.env.PPR_TEST_NOW_OFFSET_SEC;
    }
  });

  it("없는 자산이나 주소가 아닌 글자는 NOT_FOUND", async () => {
    const t = await makeApp([]);
    const r1 = await t.app.inject({ method: "GET", url: `/api/assets/${(await generateKeyPairSigner()).address}` });
    expect(r1.statusCode).toBe(404);
    expect(r1.json().code).toBe("NOT_FOUND");
    const r2 = await t.app.inject({ method: "GET", url: `/api/assets/xyz` });
    expect(r2.json().code).toBe("NOT_FOUND");
  });
});

describe("API-02 자산 목록", () => {
  it("type과 idHash로 거르고, 자산마다 판정기의 요약(실적 기간·기록 수·최근 기록 시각·중복)을 판정기 값 그대로 담음", async () => {
    const s = await sample();
    const t = await makeApp([s.i1, s.i2, s.i3]);
    const res = await t.app.inject({ method: "GET", url: `/api/assets?type=1&idHash=${toHex(s.id)}` });
    expect(res.statusCode).toBe(200);
    const { assets } = res.json();
    expect(assets.map((a: { asset: string }) => a.asset)).toEqual([s.a1, s.a2].sort());
    const row = assets.find((a: { asset: string }) => a.asset === s.a1);
    const j = judgeAsset(s.i1);
    expect(row).toEqual({
      asset: j.asset, assetType: j.assetType, registeredAt: j.registeredAt, computedAt: j.computedAt, slot: j.slot,
      duplicates: j.duplicates, items: j.items, intro: null,
    });
    // 조건이 없으면 전부, type만 있으면 그 종류만
    expect((await t.app.inject({ method: "GET", url: "/api/assets" })).json().assets).toHaveLength(3);
    expect((await t.app.inject({ method: "GET", url: "/api/assets?type=2" })).json().assets).toHaveLength(1);
    // 없으면 빈 목록
    expect((await t.app.inject({ method: "GET", url: `/api/assets?idHash=${"00".repeat(32)}` })).json().assets).toEqual([]);
  });

  it("요청 기록에는 물음표 앞의 주소만 남고 조건(type, idHash)은 남지 않음 (7-1번 탭 14.2절 \"주소, 상태 코드, 지갑, 걸린 시간만\")", async () => {
    const s = await sample();
    const t = await makeApp([s.i1, s.i2, s.i3]);
    const hex = toHex(s.id);
    expect((await t.app.inject({ method: "GET", url: `/api/assets?type=1&idHash=${hex}` })).statusCode).toBe(200);
    const log = readFileSync(join(t.dir, "requests.log"), "utf8");
    expect(log).toMatch(/ GET \/api\/assets 200 /);
    expect(log).not.toContain("?");
    expect(log).not.toContain("idHash");
    expect(log).not.toContain(hex);
    expect(log).not.toContain("type=");
  });

  it("조건의 형식이 틀리면 BAD_QUERY (idHash는 16진수 소문자 64자, type은 1~255)", async () => {
    const t = await makeApp([]);
    for (const q of ["idHash=ABC", `idHash=${"AB".repeat(32)}`, "type=0", "type=abc", "type=256"]) {
      const r = await t.app.inject({ method: "GET", url: `/api/assets?${q}` });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe("BAD_QUERY");
    }
  });
});
