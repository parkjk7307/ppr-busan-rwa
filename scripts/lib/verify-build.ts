/**
 * 검증 빌드 기록(설계서 5.6절, Task C3 D-C3-6 → Task C4 D-C4-1): 빌드 결과(.so)의 sha256과 solana-verify가 쓰는 실행 파일 해시,
 * 재현 명령을 산출물/검증-빌드.md에 적는다. `pnpm build:program --verifiable`이면 .so가 solana-verify build(도커 결정적 빌드)의 결과이고
 * 그 판이 개발망 배포본이다. 그냥 `pnpm build:program`(anchor build)의 .so는 시험용 체인용이며 바이트가 다르다.
 * 실행 파일 해시 = 끝의 0 바이트를 뺀 sha256(`solana-verify get-executable-hash`와 같음). 배포된 programdata 뒤의 남는 0과 상관없이
 * `solana-verify get-program-hash -u devnet <프로그램>`과 견줄 수 있다.
 */
import { createHash } from 'node:crypto';

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export function executableHash(so: Uint8Array): string {
  let n = so.length;
  while (n > 0 && so[n - 1] === 0) n--;
  return sha256(so.subarray(0, n));
}

export type BuildTools = { anchor: string; solana: string; rust: string; solanaVerify: string };

/** 결정적 빌드의 설정: Cargo.toml [workspace.metadata.cli] solana 판(도커 이미지 판)과 sbpf arch(개발망은 v3만 받음, D-C4-1) */
export type VerifiableBuild = { solana: string; arch: string };

/** 산출물/검증-빌드.md의 글. 시각은 넣지 않음(같은 빌드면 같은 글) */
export function verifyBuildDoc(a: { program: string; so: Uint8Array; tools: BuildTools; commit: string; dirty: boolean; verifiable?: VerifiableBuild }): string {
  const v = a.verifiable;
  const vbuild = (x: VerifiableBuild) => `solana-verify build --library-name registry --arch ${x.arch}`;
  return [
    '# 검증 빌드 기록 (등록부 프로그램)',
    '',
    '> `pnpm build:program`이 빌드할 때마다 이 파일을 다시 씁니다(scripts/verify-build.ts). 손으로 고치지 않습니다.',
    v
      ? `> 이 .so는 \`pnpm build:program --verifiable\`이 anchor build 뒤 \`${vbuild(v)}\`(도커 결정적 빌드)로 다시 만든 것입니다. 개발망 배포본은 이 판입니다(DECISIONS D-C4-1).`
      : '> 이 .so는 `pnpm build:program`(이 컴퓨터의 anchor build)의 결과로 시험용 체인용입니다. 개발망 배포본은 `pnpm build:program --verifiable`(도커 결정적 빌드)로 만들며 바이트가 다릅니다(DECISIONS D-C4-1).',
    '',
    '## 빌드 결과',
    '',
    `- 프로그램 주소: \`${a.program}\``,
    `- 파일: \`target/deploy/registry.so\`, 크기: ${a.so.length}바이트`,
    `- sha256: \`${sha256(a.so)}\``,
    `- 실행 파일 해시: \`${executableHash(a.so)}\` (끝의 0 바이트를 뺀 sha256, \`solana-verify get-executable-hash\`와 같음)`,
    `- 소스 커밋: \`${a.commit}\`${a.dirty ? ' (빌드할 때 커밋하지 않은 변경이 있었음)' : ''}`,
    '',
    '## 도구 판',
    '',
    ...(v ? [`- 도커 이미지 solanafoundation/solana-verifiable-build:${v.solana} (Cargo.toml [workspace.metadata.cli] solana), sbpf arch ${v.arch}`] : []),
    `- ${a.tools.anchor}`,
    `- ${a.tools.solana}`,
    `- rustc ${a.tools.rust} (rust-toolchain.toml)`,
    `- ${a.tools.solanaVerify}`,
    '',
    '## 재현하고 견주는 명령',
    '',
    '```sh',
    'git checkout <소스 커밋>',
    v ? 'pnpm build:program --verifiable   # Docker가 켜져 있어야 함' : 'pnpm build:program',
    'solana-verify get-executable-hash target/deploy/registry.so   # 위의 실행 파일 해시와 같아야 함',
    `solana-verify get-program-hash -u devnet ${a.program}   # 개발망에 올라간 프로그램의 해시`,
    '```',
    '',
    ...(v
      ? [
          '두 해시가 같으면 개발망의 프로그램이 이 소스를 도커 결정적 빌드로 만든 것과 바이트 단위로 같습니다. 다른 컴퓨터에서도 같은 이미지·arch면 같은 해시가 나옵니다.',
          '',
          '공개 저장소에서 남이 처음부터 다시 빌드해 견주는 명령(결과를 체인의 검증 기록에 올리는 단계는 묻는 말에 n으로 답해 하지 않음. 올리는 것은 바깥에 알리는 일이라 사람이 정함):',
          '',
          '```sh',
          `solana-verify verify-from-repo -u devnet <저장소 주소> --program-id ${a.program} --commit-hash ${a.commit} --library-name registry --arch ${v.arch}`,
          '```',
        ]
      : ['두 해시가 같으면 개발망의 프로그램이 이 빌드와 같은 코드입니다. 개발망 배포본(결정적 빌드)과 견줄 때는 `pnpm build:program --verifiable`로 다시 빌드할 것.']),
    '',
  ].join('\n');
}
