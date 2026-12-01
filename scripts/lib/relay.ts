// 보유자 이름을 중계 서버에 넣는 일 (7-1번 탭 8.3절 아래 "POST /api/issuers(관리 열쇠의 표가 필요)", 13.1절 S-04).
// 환경 변수 RELAY_URL이 있을 때만 부른다.
// 요청과 응답의 칸 이름(wallet, signature, message, token, pubkey, name)과 서명의 표기(base64, 5번 탭 2.1절)는
// 7-1번 탭에 정해져 있지 않아 apps/relay/src/auth.ts, issuers.ts와 맞춘 것이다 (DECISIONS.md D-35).
import { getBase64Decoder, signBytes, type KeyPairSigner } from "@solana/kit";

async function postJson(url: string, body: unknown, token?: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${url} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

/** 7-1번 탭 8.2절: challenge로 받은 글 `ppr:login:v1:<무작위 문구>`에 관리 열쇠로 서명해 표를 받음 */
export async function adminToken(relayUrl: string, admin: KeyPairSigner): Promise<string> {
  const base = relayUrl.replace(/\/$/, "");
  const ch = await postJson(`${base}/api/auth/challenge`, { wallet: admin.address });
  const message = String(ch.message ?? "");
  if (!message.startsWith("ppr:login:v1:")) throw new Error(`서명할 글의 형식이 다름: ${message.slice(0, 80)}`);
  const sig = await signBytes(admin.keyPair.privateKey, new TextEncoder().encode(message));
  const v = await postJson(`${base}/api/auth/verify`, { wallet: admin.address, signature: getBase64Decoder().decode(sig) });
  if (typeof v.token !== "string") throw new Error("표(token)를 받지 못함");
  return v.token;
}

/** POST /api/issuers: 보유자 공개키와 이름 */
export async function saveHolderName(relayUrl: string, token: string, pubkey: string, name: string) {
  await postJson(`${relayUrl.replace(/\/$/, "")}/api/issuers`, { pubkey, name }, token);
}
