'use client';
// 내 소싱 서버 부르기(lib/sourcing.ts)를 계정 표(AccountClient)에 묶어 줌
import { useMemo } from 'react';
import { sourcingApi } from '../lib/sourcing';
import { useAccount } from './AccountProvider';

export function useSourcing() {
  const { client } = useAccount();
  return useMemo(() => sourcingApi(client), [client]);
}
