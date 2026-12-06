'use client';
// 지갑의 역할(보유자·운영자)을 공개 장부에서 읽지 못했을 때 보유자·운영자 화면(SCR-04·05·06·07)이 읽는 중 대신 보이는 안내(M-9).
// 먹색 글자 + 테두리 상자(DR-12)와 다시 읽기 단추(roles-retry). 누르면 WalletProvider가 역할을 처음부터 다시 읽음.
import AlertCircle from '@neaticons/react/sharp-stroke/alert-circle';
import { COPY } from '../lib/copy';
import { Button } from './ui/Button';
import { useWallet } from './WalletProvider';

export function RolesFailed() {
  const { retryRoles } = useWallet();
  return (
    <div className="notice-box" data-testid="roles-failed" role="alert">
      <AlertCircle size={18} aria-hidden="true" />
      <div>
        <p>{COPY.common.rolesUnreadablePage}</p>
        <Button variant="line" size="sm" data-testid="roles-retry" onClick={retryRoles}>
          {COPY.common.rolesRetry}
        </Button>
      </div>
    </div>
  );
}
