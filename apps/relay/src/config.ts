import { dirname, join } from 'node:path';

export interface RelayConfig {
  rpcUrl: string;
  feePayerKeyFile: string;
  addressesFile: string;
  port: number;
  /** 듣는 주소(RELAY_HOST). 없으면 127.0.0.1(내 컴퓨터만), 컨테이너 배포는 0.0.0.0 */
  host: string;
  dbPath: string;
  /** 전달함 파일 폴더(HANDOFF_DIR, P4-17). 없으면 dbPath의 폴더 아래 handoffs */
  handoffDir: string;
  /** 서명 글에 들어가는 사이트 주소(SITE_ORIGIN의 첫 번째) */
  siteOrigin: string;
  /** CORS로 허용하는 출처 전부(SITE_ORIGIN을 쉼표로 나눈 것, D-51) */
  siteOrigins: string[];
}

const DEFAULT_SITE_ORIGIN = 'http://localhost:3000';

// 환경 변수에서 설정을 읽습니다. API 키가 든 접속 주소는 출력하지 않으므로 redactUrl을 거칩니다.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const rpcUrl = env.RPC_URL ?? env.DEVNET_RPC_URL ?? '';
  const origins = (env.SITE_ORIGIN ?? DEFAULT_SITE_ORIGIN).split(',').map((o) => o.trim()).filter((o) => o.length > 0);
  const siteOrigins = origins.length > 0 ? origins : [DEFAULT_SITE_ORIGIN];
  const dbPath = env.RELAY_DB ?? join(import.meta.dirname, '..', 'data', 'relay.sqlite');
  return {
    rpcUrl,
    feePayerKeyFile: env.FEE_PAYER_KEY_FILE ?? '',
    addressesFile: env.ADDRESSES_FILE ?? '',
    port: Number(env.RELAY_PORT ?? 8787),
    host: env.RELAY_HOST || '127.0.0.1',
    dbPath,
    // scripts/lib/audit.ts handoffDirFrom과 같은 규칙(audit:server가 같은 폴더를 읽음)
    handoffDir: env.HANDOFF_DIR ? env.HANDOFF_DIR : join(dirname(dbPath), 'handoffs'),
    siteOrigin: siteOrigins[0]!,
    siteOrigins,
  };
}

export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}/…`;
  } catch {
    return '(주소 형식 아님)';
  }
}

const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s'"<>()]+/gi;

/** 글 안의 접속 주소를 모두 redactUrl로 바꿈(경로와 물음표 뒤의 API 키를 지움). 서버 기록과 시작 실패 글에 씀(D-51) */
export function redactText(text: string): string {
  return text.replace(URL_IN_TEXT, (u) => redactUrl(u));
}
