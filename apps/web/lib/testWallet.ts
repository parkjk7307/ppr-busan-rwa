// 시험용 지갑 (7-3번 탭 T-02). 자동 시험은 지갑 앱의 승인 창을 누를 수 없어서 둔다.
// - 켜지는 조건: next dev(NODE_ENV가 production이 아님)이고 NEXT_PUBLIC_TEST_WALLET=1일 때만.
//   배포용 빌드(next build)는 NODE_ENV가 production이라 이 값이 늘 false이고, next.config.mjs는 이 변수가 켜진 채로는 빌드 자체를 멈춘다.
// - 열쇠는 코드나 빌드 결과에 들어가지 않는다. 사람이(또는 시험이) 화면의 파일 칸에 keys/<이름>.json을 직접 골라 넣고,
//   열쇠는 그 탭의 메모리에만 있다(저장소, 쿠키, 브라우저 저장소에 두지 않음). 새로 고치면 사라진다.
import {
  createKeyPairFromBytes, getAddressFromPublicKey, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, signBytes,
} from "@solana/kit";
import type { WalletApi } from "./wallet";

export const TEST_WALLET_ENABLED: boolean =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_TEST_WALLET === "1";

/** keys/<이름>.json(64바이트 숫자 배열) 파일로 시험용 지갑을 만든다 */
export async function testWalletFromFile(file: File): Promise<WalletApi> {
  if (!TEST_WALLET_ENABLED) throw new Error("시험용 지갑은 시험 환경에서만 쓸 수 있습니다.");
  let bytes: Uint8Array;
  try {
    const arr = JSON.parse(await file.text());
    if (!Array.isArray(arr) || arr.length !== 64) throw new Error();
    bytes = Uint8Array.from(arr);
  } catch {
    throw new Error("열쇠 파일을 읽지 못했습니다. 64바이트 숫자 배열(keys/<이름>.json)이 아닙니다. keys 폴더의 파일을 고르세요.");
  }
  const keyPair = await createKeyPairFromBytes(bytes, false);
  bytes.fill(0);
  const address = await getAddressFromPublicKey(keyPair.publicKey);
  return {
    address,
    kind: "test",
    name: `시험용 지갑 (${file.name})`,
    async signTransaction(wire) {
      const tx = getTransactionDecoder().decode(wire);
      const signed = await partiallySignTransaction([keyPair], tx);
      return Uint8Array.from(getTransactionEncoder().encode(signed));
    },
    async signMessage(message) {
      return Uint8Array.from(await signBytes(keyPair.privateKey, message));
    },
  };
}
