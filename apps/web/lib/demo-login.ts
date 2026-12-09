/**
 * 데모용 간단 로그인(live-demo 브랜치에만, DECISIONS D-LIVE-8, 사용자 결정 2026-12-08, 데모데이용, 정의서 밖).
 * - 웹 빌드 값 NEXT_PUBLIC_DEMO_LOGIN=1(deploy/railway/web.Dockerfile)일 때만 로그인 화면에 "증권사로 둘러보기"·"고객사로 둘러보기"
 * - 미리 승인된 기존 공용 시연 계정으로 들어감: 코드 요청 → 시연 모드(PPR_DEMO=1) 서버가 응답에 돌려준 모의 코드로 바로 확인.
 *   중계 서버는 바꾸지 않음. 서버가 모의 코드를 주지 않으면(시연 모드 아님) 들어가지 않음
 */
import type { Account } from './session';
import { WIND_NAME } from './mock-history';

export const DEMO_ACCOUNTS = { firm: 'judge@demo.ppr.test', holder: 'judge-holder@demo.ppr.test' } as const;
export type DemoWho = keyof typeof DEMO_ACCOUNTS;

export class DemoLoginUnavailableError extends Error {
  constructor() { super('시연 모드 서버가 아니어서 모의 코드를 받지 못함'); this.name = 'DemoLoginUnavailableError'; }
}

type CodeClient = {
  requestCode(email: string): Promise<{ sent: true; mockCode?: string }>;
  verify(email: string, code: string): Promise<Account>;
};

export async function demoSignIn(client: CodeClient, who: DemoWho): Promise<Account> {
  const email = DEMO_ACCOUNTS[who];
  const r = await client.requestCode(email);
  if (!r.mockCode) throw new DemoLoginUnavailableError();
  return client.verify(email, r.mockCode);
}

export function demoLandingPath(a: Account): string {
  if (a.kyc !== 'approved') return '/kyc';
  if (a.role === 'firm') return '/';
  if (a.role === 'holder') return '/holder/assets';
  return '/kyc';
}

/** 둘러보기 위 "시연 자산 먼저 보기"(D-LIVE-15): 해상풍력 모의 자산을 이름으로 찾음(목록 정렬은 바꾸지 않음) */
export function demoAssetOf(cards: readonly { asset: string; name: string }[]): string | null {
  return cards.find((c) => c.name === WIND_NAME)?.asset ?? null;
}

/** 공용 고객사 열쇠의 공개 백업과 암호(/demo 안내에 이미 공개, D-LIVE-16). 모의 계정이라 공개해도 됨 */
export const DEMO_HOLDER_BACKUP = '/samples/judge-holder-key.json';
export const DEMO_HOLDER_PASSWORD = 'rwa-demo-1209';

type KeyLike = { address: string };
/**
 * "고객사로 둘러보기" 뒤: 이 기기에 열쇠가 없으면 공개 백업을 공개 암호로 불러와 이 기기 열쇠로 둠(심사위원이 백업을 고르지 않아도 됨).
 * 실패하면 null(기존처럼 /kyc에서 직접 불러오기)
 */
export async function ensureDemoHolderKey<K extends KeyLike>(a: Account, d: {
  load(accountId: string): Promise<K | null>;
  fetchBackup(href: string): Promise<Blob>;
  importBackup(file: Blob, password: string, accountId: string, expectedAddress?: string): Promise<K>;
}): Promise<K | null> {
  if (a.role !== 'holder' || !a.signer) return null;
  try {
    const have = await d.load(a.id);
    if (have && have.address === a.signer) return have;
    return await d.importBackup(await d.fetchBackup(DEMO_HOLDER_BACKUP), DEMO_HOLDER_PASSWORD, a.id, a.signer);
  } catch {
    return null;
  }
}
