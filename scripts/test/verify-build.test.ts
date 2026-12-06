/**
 * 검증 빌드 기록(설계서 5.6절, Task C3 D-C3-6 → Task C4 D-C4-1).
 * build-program.sh가 .so의 sha256과 solana-verify의 실행 파일 해시(끝의 0을 뺀 sha256), 재현 명령을 산출물/검증-빌드.md에 적음.
 * `--verifiable`이면 anchor build 뒤 solana-verify build(도커 결정적 빌드, --arch v3)로 .so를 다시 만들고, 그 판이 개발망 배포본.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { executableHash, verifyBuildDoc } from '../lib/verify-build';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('검증 빌드 기록', () => {
  it('executableHash = 끝의 0 바이트를 뺀 sha256(solana-verify get-executable-hash와 같은 규칙, 배포된 programdata의 남는 0과 상관없이 같음)', () => {
    const so = new Uint8Array([1, 2, 0, 3, 0, 0]);
    expect(executableHash(so)).toBe(sha(new Uint8Array([1, 2, 0, 3])));
    expect(executableHash(new Uint8Array([...so, 0, 0, 0]))).toBe(executableHash(so));
    expect(executableHash(new Uint8Array([9]))).toBe(sha(new Uint8Array([9])));
  });

  it('문서: 프로그램 주소·두 해시·크기·도구 판·재현 명령(빌드, 실행 파일 해시, 개발망 프로그램 해시)과 물러난 까닭', () => {
    const so = new Uint8Array([7, 7, 0]);
    const doc = verifyBuildDoc({
      program: 'C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF', so, tools: { anchor: 'anchor-cli 1.2.2', solana: 'solana-cli 4.4.2', rust: '1.97.0', solanaVerify: 'solana-verify 0.6.1' },
      commit: 'abc1234', dirty: true,
    });
    expect(doc).toContain(`sha256: \`${sha(so)}\``);
    expect(doc).toContain(`실행 파일 해시: \`${executableHash(so)}\``);
    expect(doc).toContain('크기: 3바이트');
    expect(doc).toContain('C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF');
    expect(doc).toContain('pnpm build:program');
    expect(doc).toContain('solana-verify get-executable-hash target/deploy/registry.so');
    expect(doc).toContain('solana-verify get-program-hash -u devnet C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF');
    expect(doc).toContain('anchor-cli 1.2.2');
    expect(doc).toContain('abc1234');
    expect(doc).toContain('커밋하지 않은 변경');
    expect(doc).toContain('D-C4-1');
    expect(doc).not.toContain('돌지 않아');
    expect(doc).toContain('pnpm build:program --verifiable'); // 개발망 배포본은 이 빌드가 아님을 알림
    expect(doc).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // 시각을 넣지 않음(같은 빌드면 같은 글)
  });

  it('문서(--verifiable): 도커 결정적 빌드 명령·이미지·arch와 verify-from-repo 명령(올리지 않음)', () => {
    const so = new Uint8Array([5, 0]);
    const doc = verifyBuildDoc({
      program: 'C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF', so, tools: { anchor: 'anchor-cli 1.2.2', solana: 'solana-cli 4.4.2', rust: '1.97.0', solanaVerify: 'solana-verify 0.6.1' },
      commit: 'abc1234', dirty: false, verifiable: { solana: '4.3.0', arch: 'v3' },
    });
    expect(doc).toContain(`실행 파일 해시: \`${executableHash(so)}\``);
    expect(doc).toContain('pnpm build:program --verifiable');
    expect(doc).toContain('solana-verify build --library-name registry --arch v3');
    expect(doc).toContain('solanafoundation/solana-verifiable-build:4.3.0');
    expect(doc).toContain('solana-verify verify-from-repo');
    expect(doc).toContain('--program-id C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF');
    expect(doc).toContain('--commit-hash abc1234');
    expect(doc).toContain('--library-name registry --arch v3');
    expect(doc).toContain('solana-verify get-program-hash -u devnet C69JpYcxr2zprajJ3bfk2HsoMCqGUGN57eyhXFDTUjaF');
    expect(doc).toContain('D-C4-1');
    expect(doc).not.toContain('돌지 않아');
  });
});
