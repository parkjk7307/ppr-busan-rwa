'use client';
// 옛 SCR-08 보낸 연락 요청의 길(2판 M2). 증권사의 보낸 연락 요청은 내 소싱의 연락 중으로, 꾸러미 받기는 받은 꾸러미(/sourcing/receive)로 옮겼다(D-S3-7, D-M2-2).
// 옛 링크로 와도 길을 잃지 않게 내 소싱으로 보냄(서버 기능 없이 화면에서 옮김).
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { COPY } from '../../../lib/copy';

export default function ViewerRequestsPage() {
  const router = useRouter();
  useEffect(() => { router.replace('/sourcing'); }, [router]);
  return (
    <p className="muted-line" role="status">
      <Link href="/sourcing">{COPY.sourcing.title}</Link>
    </p>
  );
}
