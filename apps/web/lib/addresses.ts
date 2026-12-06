/**
 * 주소표(addresses.<cluster>.json, setup:chain이 씀) 읽기. next.config.ts(빌드)와 lib/config.ts(화면)가 함께 쓴다.
 * next.config.ts가 불러오므로 바깥 패키지를 값으로 가져오지 않는다(형만 가져옴).
 */
import type { Address } from '@solana/kit';

/** 2판 주소표(scripts/lib/setup.ts AddressesV2와 같은 칸, 2판 M0) */
export type WebAddresses = {
  cluster: 'localnet' | 'devnet';
  program: Address;
  /** SAS 발급 권한·양식의 권한자(등록부 PDA ["authority"]) */
  authority: Address;
  attester: Address;
  credential: Address;
  /** 새 원본 기록이 쓰는 양식(config2.schema) */
  schema: Address;
  config: Address;
  /** 중계 서버의 수수료 지갑(보유자 거래의 납부자). 없으면 화면이 거래를 만들 수 없으므로 빌드를 멈춘다 */
  feePayer: Address;
  /**
   * @deprecated 1판 화면(보유자 올리기·받은 꾸러미·공개 대조, M1·M2가 2판으로 옮김)이 아직 읽는 칸. 2판 양식 하나를 세 칸에 채운 것이고
   * 주소표 파일에는 없다. 2판 체인에서 1판 거래·기록 주소는 어차피 맞지 않는다(D-M0-5). 옮긴 뒤 지움
   */
  schemas: [Address, Address, Address];
};

const CLUSTERS = ['localnet', 'devnet'] as const;
const ADDRESS_KEYS = ['program', 'authority', 'attester', 'credential', 'schema', 'config', 'feePayer'] as const;
/** base58 32바이트 공개키의 글자 모양(32~44자) */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const isAddress = (v: unknown): v is Address => typeof v === 'string' && BASE58_ADDRESS.test(v);

/** 2판 주소표를 읽음. 빠진 칸, 모양이 틀린 칸, feePayer 없음이면 그 칸 이름을 적어 던진다(1판 모양 schemas 셋은 받지 않음) */
export function parseAddresses(json: unknown): WebAddresses {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('주소표가 객체가 아님');
  const o = json as Record<string, unknown>;
  if (!CLUSTERS.includes(o.cluster as (typeof CLUSTERS)[number])) throw new Error(`주소표의 cluster가 localnet·devnet이 아님: ${String(o.cluster)}`);
  for (const k of ADDRESS_KEYS) {
    if (!isAddress(o[k])) throw new Error(`주소표의 ${k}가 없거나 주소 모양이 아님(2판 주소표가 아니면 pnpm setup:chain으로 다시 만들 것)`);
  }
  const schema = o.schema as Address;
  return {
    cluster: o.cluster as WebAddresses['cluster'],
    program: o.program as Address,
    authority: o.authority as Address,
    attester: o.attester as Address,
    credential: o.credential as Address,
    schema,
    config: o.config as Address,
    feePayer: o.feePayer as Address,
    schemas: [schema, schema, schema],
  };
}

/** 시험용 체인(내 컴퓨터)의 기본 접속점 */
export const DEFAULT_RPC_URL = 'http://127.0.0.1:8899';

/**
 * 화면이 읽을 체인 접속점(NEXT_PUBLIC_RPC_URL). 시험용 체인은 비우면 내 컴퓨터(DEFAULT_RPC_URL).
 * 개발망 주소표인데 비어 있으면 던진다: 내 컴퓨터 주소로 조용히 떨어져 화면이 아무것도 읽지 못하는 빌드를 막음(CR-5).
 * 개발망 접속점 주소(공개·업체)는 코드에 넣어 두지 않는다(키가 든 주소가 화면 묶음에 들어가지 않게, 배포 때 정함)
 */
export function resolveRpcUrl(cluster: WebAddresses['cluster'], rpcUrl: string | undefined): string {
  if (rpcUrl) return rpcUrl;
  if (cluster === 'devnet') {
    throw new Error('개발망 주소표(cluster: devnet)로 빌드하려면 NEXT_PUBLIC_RPC_URL(화면이 읽을 개발망 접속점)이 있어야 합니다. 값을 넣고 다시 빌드하세요.');
  }
  return DEFAULT_RPC_URL;
}
