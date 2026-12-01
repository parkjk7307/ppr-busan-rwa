// 7-1번 탭 11절: TC-ENC-07의 열쇠 부분, TC-VFY-02의 해시 부분.
// 열쇠 부분을 뜻 있게 하려고 왕복(잠그고 풀기)과 변조 시험을 함께 둔다.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  docHash, newSalt, toHex, fromHex, buildBundle, parseBundle, recordNonce, type BundleEntryMeta,
} from "@ppr/core";
import {
  createEncKeyPair, exportKeyBackup, storeEncKeyPair, importKeyBackup, loadEncKeyPair,
  encKeyMessage, encryptBundle, decryptBundle, wrapKey, unwrapKey,
} from "../src/index";
import { installFakeIndexedDB } from "./fake-indexeddb";

const subtle = globalThis.crypto.subtle;
const utf8 = (s: string) => new TextEncoder().encode(s);
const fill = (b: number, n = 32) => new Uint8Array(n).fill(b);
const spkiOf = async (k: CryptoKey) => new Uint8Array(await subtle.exportKey("spki", k));
const contains = (hay: Uint8Array, needle: Uint8Array) => toHex(hay).includes(toHex(needle));

// 0x11, 0x22, 0x55, 0x66을 32번 채운 바이트의 base58 주소
const ASSET = "29d2S7vB453rNYFdR5Ycwt7y9haRT5fwVwL9zTmBhfV2";
const SIGNER = "3JF3sEqM796hk5WFqA6EtmEwJQ9quALszsfJyvXNQKy3";
const VIEWER_WALLET = "6k78AbasGMFFrhG95Pj6jQbqkVt7FQMhVgemxJovWKR6";
const OTHER_WALLET = "7tj9biW3KRJ7EEWmVUGigHiouCTXhV2dzcyvwma7Cyu7";

/** 보유자가 만든 한 건짜리 증빙 묶음 (15.1절) */
function sampleBundle(file: Uint8Array) {
  const salt = newSalt();
  const asset = fill(0x11), signer = fill(0x22);
  const meta: BundleEntryMeta = {
    asset: ASSET, item: 1, commitmentVersion: 0, period: 7, amendSeq: 0, signer: SIGNER,
    nonce: toHex(recordNonce(asset, 1, 0, 7, 0, signer)), salt: toHex(salt),
    fileName: "입금내역.pdf", fileSize: file.length, docHash: toHex(docHash(salt, file)),
  };
  return { zip: buildBundle([{ meta, bytes: file }]), meta };
}

describe("암호화 열쇠쌍 (createEncKeyPair)", () => {
  it("RSA-OAEP 2048비트, SHA-256", async () => {
    const pair = await createEncKeyPair();
    const alg = pair.publicKey.algorithm as RsaHashedKeyAlgorithm;
    expect(alg.name).toBe("RSA-OAEP");
    expect(alg.modulusLength).toBe(2048);
    expect(alg.hash.name).toBe("SHA-256");
    expect(pair.privateKey.extractable).toBe(true); // 사본을 한 번 내려받아야 하므로
  });
});

describe("묶음 잠그기와 풀기 (encryptBundle, decryptBundle)", () => {
  it("암호문은 PPR1 ‖ 초기값 12 ‖ 결과, 파일 열쇠는 32바이트, 풀면 묶음 바이트가 그대로", async () => {
    const { zip } = sampleBundle(utf8("PPR-PLAINTEXT-CHECK"));
    const { blob, fileKey } = await encryptBundle(zip);
    expect(fileKey.length).toBe(32);
    expect(new TextDecoder().decode(blob.subarray(0, 4))).toBe("PPR1");
    expect(blob.length).toBe(4 + 12 + zip.length + 16); // GCM 인증값 16바이트
    expect(contains(blob, utf8("PPR-PLAINTEXT-CHECK"))).toBe(false);
    expect(contains(blob, utf8("입금내역.pdf"))).toBe(false);
    expect(await decryptBundle(blob, fileKey)).toEqual(zip);
  });

  it("올릴 때마다 파일 열쇠와 초기값을 새로 만듦", async () => {
    const zip = utf8("같은 묶음");
    const a = await encryptBundle(zip);
    const b = await encryptBundle(zip);
    expect(toHex(a.fileKey)).not.toBe(toHex(b.fileKey));
    expect(toHex(a.blob.subarray(4, 16))).not.toBe(toHex(b.blob.subarray(4, 16)));
  });

  it("다른 파일 열쇠, 바뀐 암호문, PPR1이 아닌 머리는 풀리지 않음", async () => {
    const { blob, fileKey } = await encryptBundle(utf8("묶음"));
    await expect(decryptBundle(blob, globalThis.crypto.getRandomValues(new Uint8Array(32)))).rejects.toThrow();
    const flipped = blob.slice(); flipped[flipped.length - 1] ^= 1;
    await expect(decryptBundle(flipped, fileKey)).rejects.toThrow();
    const badHead = blob.slice(); badHead[3] = 0x32; // "PPR2"
    await expect(decryptBundle(badHead, fileKey)).rejects.toThrow(/PPR1/);
    await expect(decryptBundle(blob.subarray(0, 20), fileKey)).rejects.toThrow();
  });
});

describe("TC-ENC-07의 열쇠 부분: 다른 사람은 열지 못함", () => {
  it("파일 열쇠를 받는 사람의 공개키로 감싸면 256바이트이고, 그 사람의 개인키로만 풀림", async () => {
    const viewer = await createEncKeyPair();
    const stranger = await createEncKeyPair();
    const { zip } = sampleBundle(utf8("PPR-PLAINTEXT-CHECK"));
    const { blob, fileKey } = await encryptBundle(zip);

    // 보유자: 요청에 든 공개키(spki 바이트)로 감쌈
    const wrapped = await wrapKey(fileKey, await spkiOf(viewer.publicKey));
    expect(wrapped.length).toBe(256);
    expect(contains(wrapped, fileKey)).toBe(false);

    // 받는 열람자: 자기 개인키로 풀고 묶음을 얻음
    const got = await unwrapKey(wrapped, viewer.privateKey);
    expect(got).toEqual(fileKey);
    expect(await decryptBundle(blob, got)).toEqual(zip);

    // 허락받지 않은 사람이 암호문과 감싼 열쇠를 손에 넣고 자기 열쇠로 열어 봄: 열리지 않음
    await expect(unwrapKey(wrapped, stranger.privateKey)).rejects.toThrow();
  });

  it("CryptoKey 공개키로도 감쌀 수 있고, 감싼 열쇠가 바뀌면 풀리지 않음", async () => {
    const viewer = await createEncKeyPair();
    const fileKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const wrapped = await wrapKey(fileKey, viewer.publicKey);
    expect(await unwrapKey(wrapped, viewer.privateKey)).toEqual(fileKey);
    const bad = wrapped.slice(); bad[0] ^= 1;
    await expect(unwrapKey(bad, viewer.privateKey)).rejects.toThrow();
    await expect(wrapKey(new Uint8Array(16), viewer.publicKey)).rejects.toThrow();
  });

  it("서버가 요청의 공개키를 바꿔치기하면 지갑 서명이 맞지 않음 (encKeyMessage, S-06)", async () => {
    const viewer = await createEncKeyPair();
    const attacker = await createEncKeyPair();
    const spki = await spkiOf(viewer.publicKey);
    const swapped = await spkiOf(attacker.publicKey);

    const msg = encKeyMessage(spki);
    expect(new TextDecoder().decode(msg.subarray(0, 13))).toBe("ppr:enckey:v1");
    expect(msg.subarray(13)).toEqual(spki);
    expect(msg.length).toBe(13 + spki.length);

    // 열람자 지갑(ed25519)의 서명. 시험에서는 WebCrypto의 Ed25519 열쇠가 지갑을 대신함
    const wallet = (await subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
    const sig = new Uint8Array(await subtle.sign("Ed25519", wallet.privateKey, msg));
    expect(await subtle.verify("Ed25519", wallet.publicKey, sig, encKeyMessage(spki))).toBe(true);
    expect(await subtle.verify("Ed25519", wallet.publicKey, sig, encKeyMessage(swapped))).toBe(false);
  });
});

describe("열쇠 사본과 브라우저 보관 (exportKeyBackup, storeEncKeyPair, importKeyBackup)", () => {
  let restore: () => void;
  beforeEach(() => { restore = installFakeIndexedDB(); });
  afterEach(() => restore());

  it("사본은 pkcs8, 파일 이름은 ppr-enc-key-<지갑 앞 4자>.key", async () => {
    const pair = await createEncKeyPair();
    const backup = await exportKeyBackup(pair, VIEWER_WALLET);
    expect(backup.fileName).toBe(`ppr-enc-key-${VIEWER_WALLET.slice(0, 4)}.key`);
    const priv = await subtle.importKey("pkcs8", backup.bytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    const fileKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    expect(await unwrapKey(await wrapKey(fileKey, pair.publicKey), priv)).toEqual(fileKey);
  });

  it("보관한 개인키는 꺼낼 수 없고, 지갑마다 따로 보관됨", async () => {
    const pair = await createEncKeyPair();
    await storeEncKeyPair(pair, VIEWER_WALLET);
    const loaded = await loadEncKeyPair(VIEWER_WALLET);
    expect(loaded).not.toBeNull();
    expect(loaded!.privateKey.extractable).toBe(false);
    await expect(subtle.exportKey("pkcs8", loaded!.privateKey)).rejects.toThrow();
    expect(await spkiOf(loaded!.publicKey)).toEqual(await spkiOf(pair.publicKey));
    expect(await loadEncKeyPair(OTHER_WALLET)).toBeNull();

    const fileKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    expect(await unwrapKey(await wrapKey(fileKey, await spkiOf(loaded!.publicKey)), loaded!.privateKey)).toEqual(fileKey);
  });

  it("열쇠를 잃은 뒤 사본에서 들여오면 같은 공개키로 감싼 것이 다시 풀림", async () => {
    const pair = await createEncKeyPair();
    const backup = await exportKeyBackup(pair, VIEWER_WALLET);
    const fileKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const wrapped = await wrapKey(fileKey, await spkiOf(pair.publicKey));

    // 브라우저 저장소를 지운 상황
    restore(); restore = installFakeIndexedDB();
    expect(await loadEncKeyPair(VIEWER_WALLET)).toBeNull();

    const imported = await importKeyBackup(new Blob([backup.bytes]), VIEWER_WALLET);
    expect(imported.privateKey.extractable).toBe(false);
    expect(await spkiOf(imported.publicKey)).toEqual(await spkiOf(pair.publicKey));
    expect(await unwrapKey(wrapped, imported.privateKey)).toEqual(fileKey);
    const loaded = await loadEncKeyPair(VIEWER_WALLET);
    expect(await unwrapKey(wrapped, loaded!.privateKey)).toEqual(fileKey);

    await expect(importKeyBackup(utf8("열쇠 아님"), VIEWER_WALLET)).rejects.toThrow();
  });
});

describe("TC-VFY-02의 해시 부분: 한 글자라도 다르면 불일치", () => {
  it("파일의 숫자 하나를 고치면, 또는 소금을 바꾸면 해시가 다름", () => {
    const salt = newSalt();
    const file = utf8("입금액 1,250,000원");
    const original = toHex(docHash(salt, file));
    expect(toHex(docHash(salt, utf8("입금액 1,250,000원")))).toBe(original); // 같은 입력은 일치
    expect(toHex(docHash(salt, utf8("입금액 1,250,001원")))).not.toBe(original);
    const otherSalt = salt.slice(); otherSalt[31] ^= 1;
    expect(toHex(docHash(otherSalt, file))).not.toBe(original);
  });

  it("전달함으로 받은 묶음에서 꺼낸 원본과 소금으로 계산한 해시가 기록 당시의 값과 같음", async () => {
    const viewer = await createEncKeyPair();
    const file = utf8("PPR-PLAINTEXT-CHECK 가동 로그");
    const { zip, meta } = sampleBundle(file);
    const { blob, fileKey } = await encryptBundle(zip);
    const wrapped = await wrapKey(fileKey, await spkiOf(viewer.publicKey));

    const opened = await decryptBundle(blob, await unwrapKey(wrapped, viewer.privateKey));
    const { manifest, files } = parseBundle(opened);
    const m = manifest.entries[0];
    const bytes = files.get(m.nonce)!;
    expect(bytes).toEqual(file);
    const salt = fromHex(m.salt);
    expect(toHex(docHash(salt, bytes))).toBe(meta.docHash);
    const changed = bytes.slice(); changed[0] ^= 1;
    expect(toHex(docHash(salt, changed))).not.toBe(meta.docHash);
  });
});
