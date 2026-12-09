/**
 * 라이브 데모 자동 준비(live-demo 브랜치에만, DECISIONS D-LIVE-16, 사용자 결정 2026-12-08: "실 서비스가 아니니 풀라").
 * mock-holders 서비스(scripts/live-mock-holders.ts)가 시작할 때 관리 열쇠로 아래를 함. 몇 번을 돌려도 같은 결과(된 것은 건너뜀):
 *  1) 공용 증권사 judge@demo.ppr.test 가입 검토 → 운영자 승인(서버에서만, 체인 거래 없음)
 *  2) 공용 고객사 judge-holder@demo.ppr.test 가입 검토 → 열쇠 묶기 → 승인 → 관리 열쇠가 register_issuer(개발망) → 이름·소금
 *  3) 해상풍력 모의 자산(D-LIVE-15) 심기(공용 고객사 열쇠가 서명, 수수료는 중계 서버 수수료 지갑)
 * 원래 규칙("서버가 누군가의 서명을 대신하지 않음", 관리 열쇠는 사람 컴퓨터에만)을 라이브 데모에서만 사용자 결정으로 풂.
 * 관리 열쇠는 이 등록부의 업그레이드 권한도 가짐(사용자가 알고 고름). 열쇠 바이트는 출력하지 않음
 */
import { createHash } from 'node:crypto';
import { createKeyPairSignerFromPrivateKeyBytes, type KeyPairSigner } from '@solana/kit';
import type { relayHttp } from './relay-http';
import { SHARED_HOLDER, type PlanAssetV2, type PlanHolderV2 } from './seed-plan-v2';

export const JUDGE_FIRM = { email: 'judge@demo.ppr.test', company: '모의 심사 증권사' } as const;
const KYC_FIELDS = { bizNo: '0000000000', contact: '모의 담당자', title: '모의 팀장' };

/** 해상풍력 문서의 소금: 정해진 식(컨테이너가 다시 떠도 같은 꾸러미). 모의 문서라 비밀이 아님 */
export const demoSaltFor = (attestation: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update('ppr-demo-salt-v1').update(attestation).digest());

type Relay = Pick<ReturnType<typeof relayHttp>, 'login' | 'operatorByAdminWallet' | 'me' | 'kyc' | 'bindKey' | 'approve' | 'adminKyc' | 'putIssuer'>;

export type BootstrapDeps = {
  relay: Relay;
  /** 관리 열쇠 지갑 본인 확인 표(lib/push-names adminToken) */
  adminWalletToken(): Promise<string>;
  issuerExists(signer: string): Promise<boolean>;
  /** 관리 열쇠가 register_issuer(name_hash = issuerNameHash(소금, 회사명)) */
  registerIssuer(signer: string, company: string, saltHex: string): Promise<void>;
  /** 해상풍력 자산 심기 → 자산 주소 */
  seedWind(token: string, key: KeyPairSigner): Promise<string>;
  /** 자산의 소개 칸만 올림(서버에만, 체인 거래·서명 없음). signer = 그 고객사의 서명 열쇠 주소(자산 주소를 셈) */
  putAssetIntro(token: string, signer: string, p: PlanAssetV2): Promise<void>;
  /** 더한 시연 고객사의 자산 하나 심기 → 자산 주소(D-LIVE-27) */
  seedAsset(token: string, key: KeyPairSigner, p: PlanAssetV2): Promise<string>;
  log(s: string): void;
};

/**
 * 고객사 한 곳을 준비: 가입 검토 → 열쇠 묶기 → 승인 → 관리 열쇠가 register_issuer → 이름·소금. 된 것은 건너뜀. 로그인 표를 돌려줌.
 * 계정에 다른 열쇠가 묶여 있으면 멈춤(덮어쓰지 않음)
 */
async function ensureHolder(
  d: BootstrapDeps, walletToken: string, opToken: string, h: { email: string; company: string }, key: KeyPairSigner, label: string, keyLabel: string,
): Promise<string> {
  const { token, account } = await d.relay.login(h.email);
  let acc = account;
  if (acc.role !== null && acc.role !== 'holder') throw new Error(`${h.email}: 고객사가 아닌 역할(${acc.role})로 가입돼 있음`);
  if (acc.signer !== null && acc.signer !== key.address) throw new Error(`${h.email}: 다른 열쇠(${acc.signer})가 묶여 있음. ${keyLabel}(${key.address})와 다름`);
  if (acc.kyc === 'none') acc = await d.relay.kyc(token, { role: 'holder', company: h.company, ...KYC_FIELDS });
  if (acc.signer === null) acc = await d.relay.bindKey(token, acc.id, key);
  if (acc.kyc !== 'approved') { await d.relay.approve(opToken, acc.id); d.log(`${label} 승인함`); }
  const reg = (await d.relay.adminKyc(opToken)).find((r) => r.id === acc.id)?.registration;
  if (!reg) throw new Error(`${label} 승인 뒤 이름 소금이 없음`);
  if (!(await d.issuerExists(key.address))) {
    await d.registerIssuer(key.address, h.company, reg.salt);
    d.log(`${label} 체인 등록함(${key.address})`);
  }
  await d.relay.putIssuer(walletToken, { pubkey: key.address, name: h.company, salt: reg.salt });
  return token;
}

/**
 * 더한 시연 고객사(seed-holder-11~30, D-LIVE-27)의 열쇠: 이메일에서 정해진 식으로 만듦(컨테이너가 다시 떠도 같은 열쇠).
 * 누구나 같은 식으로 만들 수 있으니 비밀이 아님. 모의 고객사에만 씀(공용 고객사의 공개 백업과 같은 정도의 노출, D-LIVE-16의 예외 안)
 */
export const demoHolderKey = (email: string): Promise<KeyPairSigner> =>
  createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(createHash('sha256').update('ppr-demo-holder-key-v1:').update(email).digest()));

/**
 * 더한 시연 고객사를 차례로 준비하고 자산을 심음(D-LIVE-27). 몇 번을 돌려도 같은 결과.
 * 한 곳이 실패해도 나머지는 이어서 함. emails = 다 된 곳(자동 응답 대상), failed = 다시 해야 하는 곳
 */
export async function demoExtraHolders(
  d: BootstrapDeps, holders: readonly PlanHolderV2[], onReady?: (email: string, assets: string[]) => void,
): Promise<{ emails: string[]; assets: string[]; failed: string[] }> {
  const walletToken = await d.adminWalletToken();
  const op = await d.relay.operatorByAdminWallet(walletToken);
  const out = { emails: [] as string[], assets: [] as string[], failed: [] as string[] };
  for (const h of holders) {
    try {
      const key = await demoHolderKey(h.email);
      const token = await ensureHolder(d, walletToken, op.token, h, key, h.company, '정해진 식의 열쇠');
      const assets: string[] = [];
      for (const p of h.assets) assets.push(await d.seedAsset(token, key, p));
      out.emails.push(h.email);
      out.assets.push(...assets);
      onReady?.(h.email, assets);
    } catch (e) {
      out.failed.push(h.email);
      d.log(`${h.company}(${h.email}) 준비 실패: ${(e as Error).message}`);
    }
  }
  return out;
}

export async function demoBootstrap(d: BootstrapDeps, holderKey: KeyPairSigner): Promise<{ windAsset: string }> {
  const walletToken = await d.adminWalletToken();
  const op = await d.relay.operatorByAdminWallet(walletToken);

  // 1) 공용 증권사
  {
    const { token, account } = await d.relay.login(JUDGE_FIRM.email);
    let acc = account;
    if (acc.role !== null && acc.role !== 'firm') throw new Error(`${JUDGE_FIRM.email}: 증권사가 아닌 역할(${acc.role})로 가입돼 있음`);
    if (acc.kyc === 'none') acc = await d.relay.kyc(token, { role: 'firm', company: JUDGE_FIRM.company, ...KYC_FIELDS });
    if (acc.kyc !== 'approved') { await d.relay.approve(op.token, acc.id); d.log(`공용 증권사 승인함`); }
  }

  // 2) 공용 고객사
  const token = await ensureHolder(d, walletToken, op.token, SHARED_HOLDER, holderKey, '공용 고객사', '공개 백업의 열쇠');

  // 3) 해상풍력 자산
  const windAsset = await d.seedWind(token, holderKey);
  d.log(`해상풍력 모의 자산 준비됨(${windAsset})`);
  return { windAsset };
}

/**
 * 사용자 컴퓨터에서 심은 시연 고객사(seed-holder-01~10)의 자산에 고객사가 쓴 소개(모의)를 올림(D-LIVE-33).
 * 이메일로 들어가(시연 모드의 모의 코드) 서버의 소개 칸만 고침: 체인 거래도 서명도 없음(그 고객사의 열쇠는 사용자 컴퓨터에만 있음).
 * 승인되지 않았거나 열쇠가 묶이지 않은 계정, 소개 글이 없는 자산은 건너뜀. 한 곳이 실패해도 나머지는 이어서 함
 */
export async function demoSeedIntros(d: BootstrapDeps, holders: readonly PlanHolderV2[]): Promise<{ done: number; skipped: number; failed: number }> {
  const out = { done: 0, skipped: 0, failed: 0 };
  for (const h of holders) {
    try {
      const { token, account } = await d.relay.login(h.email);
      if (account.role !== 'holder' || account.kyc !== 'approved' || !account.signer) { out.skipped += h.assets.length; continue; }
      for (const p of h.assets) {
        if (!p.intro) { out.skipped++; continue; }
        try { await d.putAssetIntro(token, account.signer, p); out.done++; } catch (e) { out.failed++; d.log(`${p.name} 소개 올리기 실패: ${(e as Error).message}`); }
      }
    } catch (e) {
      out.failed += h.assets.length;
      d.log(`${h.company}(${h.email}) 소개 올리기 실패: ${(e as Error).message}`);
    }
  }
  return out;
}

