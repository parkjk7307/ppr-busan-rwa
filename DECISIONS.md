# DECISIONS.md

문서에 없거나 문서끼리 어긋나서 임시로 정한 것입니다(CLAUDE.md 4절). 형식은 "무엇을, 왜, 어느 파일에"입니다. 사람이 다르게 정하면 그 줄을 고치고 해당 파일을 따라 고칩니다.

어긋난 곳의 전체 목록은 점검 보고서(2026-11-30)에 있고, 아래 번호 옆의 A-n, B-n은 그 보고서의 번호입니다.

| 번호 | 무엇을 | 왜 | 어느 파일에 | 상태 |
|---|---|---|---|---|
| D-01 | 7-1번 탭의 파일·함수 이름(Claude가 정한 초안)을 그대로 쓰고 만든다 | 7번 탭 2절은 "Claude가 정한 것은 확인 전에 만들지 않는다"고 하고, CLAUDE.md 4절은 "7-1번 탭대로 쓴다"고 해서 부딪힘(A-1). 만들지 않으면 W13·W14를 시작할 수 없어, 덜 바꾸는 쪽인 "초안대로 만들고 바뀌면 고친다"로 정함 | 전체 | 사람 확인 필요 |
| D-02 | "유출 분쟁" 표시는 해지 사유가 열쇠 유출(2)인 서명자의 기록 전부에 붙인다 | 1번 탭은 "유출 시점 이후"라고 하지만 유출 시점을 담는 칸이 없음(A-2). 3·4·5번 탭과 7-1번 탭 6.2절이 이미 이렇게 적었고, 지금 자료로 만들 수 있는 유일한 방법 | packages/judge (W4) | 사람 확인 필요 |
| D-03 | RULE-02 "한 주기에 한 건"은 "같은 서명자·같은 정정 순번 단위"로 읽는다. 다른 서명자의 기록은 규칙 밖(RULE-04), 정정은 같은 주기의 값으로 셈 | 고유 번호에 서명자와 정정 순번이 들어가서(5번 탭 3.1절) 체인은 이 단위로만 막음(A-3) | packages/judge (W4) | 사람 확인 필요 |
| D-04 | W0에 9번째 확인 "조건으로 걸러 읽기(위험 R3)"를 더함. 서명자 목록 바꾸기는 3번 확인 앞에서 실행함 | 7번 탭 7절 R3가 "W0에서 함께 확인"으로 두었는데 7-1번 탭 12절의 여덟 가지에 없음. 3번은 보유자가 목록에 있어야 해서 8번의 명령을 먼저 써야 함(A-4) | scripts/w0-check.ts | 정함 |
| D-05 | 시험용 열쇠에 viewer-1, viewer-2를 더함 | 7-3번 탭 E2E-05가 열람자 지갑과 "셋째 지갑"을 쓰는데 keys:init의 다섯 개에 없음(A-5) | scripts/keys-init.ts | 정함 |
| D-06 | 기록 자료는 5번 탭 1.2절의 6칸 71바이트(32‖1‖4‖1‖32‖1)로 만든다 | 7-1번 탭 3.2절은 "32‖1‖4‖1‖1‖32‖1"(72바이트)인데, 뺀 요약값 칸의 흔적. 칸의 기준은 5번 탭(CLAUDE.md 2절)(B-1) | packages/core/src/data.ts | 정함 |
| D-07 | W0는 실제 서비스와 다른 발급 권한·양식 이름(`ppr-w0-check-v1`, `ppr-w0-operation-v1`)을 쓴다 | W0의 시험 기록이 실제 발급 권한(`ppr-registry-v1`) 아래에 남으면 audit:chain과 조회에 섞임 | scripts/w0-check.ts | 정함 |
| D-08 | SHA-256은 `@noble/hashes`로 계산한다 | 화면(브라우저)과 서버·스크립트(Node)가 같은 함수 하나를 써야 하고(7번 탭 3.2절), 3.3절의 값처럼 바로 돌려받는(동기) 함수가 필요함. 브라우저 기본 기능(WebCrypto)은 비동기라 쓰지 않음 | packages/core/src/hash.ts | 정함 |
| D-09 | W0의 3번 확인은 만료에 FAR_EXPIRY를 넣고, 0은 6번에서 따로 확인한다 | 3번이 실패했을 때 원인이 만료인지 아닌지 가리기 위해 | scripts/w0-check.ts | 정함 |
| D-11 | "닫힌 기록 찾기"(7-1번 탭 6.5절)를 권장에서 **필수**로 올리고, 닫힌 뒤 같은 고유 번호로 다시 올린 기록에 표시를 붙인다. 발표에서는 "한 주기에 한 건을 체인이 막는다" 대신 "닫고 다시 올리면 그 흔적이 체인에 남아 드러난다"고 말한다 | W0 7번에서 보유자가 기록을 닫은 뒤 같은 nonce로 다시 만들 수 있음이 확인됨(W0-결과.md). 사람(팀)이 2026-11-30에 정함 | packages/judge (W4), 화면 표시 (W6), 0번 탭 CHK-T11, 7번 탭 부록 B | **사람이 정함** |
| D-12 | 등록부 프로그램의 명령 만들기(5개)와 계정 해석(설정·서명자 정보·자산)을 `packages/core/src/registry.ts`에 둔다 | 7-1번 탭 2.1절에 이 일을 맡는 파일이 없음. 화면(lib/tx.ts)·서버·스크립트·시험이 같은 함수를 써야 함(7번 탭 3.2절). Anchor의 TS 도구는 @solana/kit과 맞지 않아 쓰지 않고, 구분값은 IDL과 대조해 같음을 확인함 | packages/core/src/registry.ts | 정함 |
| D-13 | 체인 통합 시험은 Solana 기본 시험용 체인으로 돌린다: `anchor test --validator legacy` | Anchor 1.x의 기본 시험용 체인은 surfpool인데, 6번 탭 3.1절은 "증명 규격을 개발망에서 복제해 올린 시험용 체인"이고 Anchor.toml의 복제 설정은 Solana 기본 시험용 체인에서 동작함. 이 클라우드 환경은 IPv6가 없어 Anchor의 포트 검사가 늘 "사용 중"으로 나오므로, 여기서는 시험용 체인을 직접 띄우고 `pnpm exec vitest run --config tests/vitest.config.ts`로 같은 시험을 돌림 | Anchor.toml, tests/vitest.config.ts | 정함 |
| D-14 | W1의 체인 시험에 7-1번 탭 4.2절의 거부 조건(6001~6008)을 확인하는 줄을 더함 | 4.2절이 오류 번호와 뜻을 정했는데 6번 탭에 이를 확인하는 케이스가 없음(점검 보고서 A-28). 새 기능이 아니라 정해진 동작의 확인이라 더함. TC 번호는 붙이지 않음 | tests/issuer.ts, tests/asset.ts | 정함 |
| D-15 | 프로그램을 개발망에 올릴 때 `solana program deploy --use-rpc`를 쓴다 | 이 클라우드 환경은 HTTPS 프록시만 나갈 수 있어 기본 방식(검증 노드로 직접 QUIC 전송)이 "Max retries exceeded"로 실패함. 실패하며 남은 임시 계정은 닫아 SOL을 돌려받음 | 7번 탭 부록 A의 배포 단계 | 정함 |
| D-10 | W0를 먼저 시험용 체인(개발망의 증명 규격 프로그램을 복제)에서 돌렸다. 개발망 결과는 SOL을 받은 뒤 다시 돌려 확정한다 | 개발망의 명령줄 SOL 지급이 닫혀 있음("The RPC faucet is closed on this cluster"). 웹 지급처(faucet.solana.com)는 사람이 받아야 함 | W0-결과.md | 개발망에서 확정함 (2026-12-01) |

## 쓴 도구의 버전 (CLAUDE.md 7절, 7-1번 탭 13.3절)

설치한 날(2026-11-30)의 안정판이고 package.json에 고정했습니다.

| 도구 | 버전 |
|---|---|
| 솔라나 명령줄 도구 (Agave) | 4.4.2 |
| Rust | 1.97.0 |
| Node.js | 22.23.5 |
| pnpm | 10.28.0 |
| sas-lib | 1.0.10 (문서의 기준과 같음) |
| @solana/kit | 5.5.1 (sas-lib 1.0.10이 ^5.0.0을 요구) |
| @noble/hashes | 2.4.0 |
| TypeScript | 7.0.2 |
| tsx | 4.23.15 |
| vitest | 5.1.2 |
| Anchor (anchor-cli, anchor-lang) | 1.2.2 (2.0은 시험판이라 쓰지 않음) |
| Solana 빌드 도구 (platform-tools) | v1.57 (자동 설치가 GitHub 응답을 읽지 못해 릴리스 파일을 직접 받아 `~/.cache/solana/v1.57`에 풂) |

## 개발망에 올린 것

| 무엇 | 주소 | 날짜 |
|---|---|---|
| 등록부 프로그램 | `6fHNcHdSQZsAw5Fd4vqLt1YpukxSSy7GCoCj4djEaNku` (권한자: admin `2CNjhV8m7qvsVrEVKb217QTokK4jdLaGBJGrx8aCareP`) | 2026-12-01 |
| W0 시험용 발급 권한과 양식 | `DzNV7yvMsizGTGzTfdiFVikbnMvcHWPn7up11HrkLDEg`, `r4PsvnJHm2VpKemET9RpSNxoLHJBcLS5NssoeAMfVZZ` (D-07, 서비스용 아님) | 2026-12-01 |

프로그램의 열쇠 파일(`target/deploy/registry-keypair.json`, 사본 `keys/registry-program.json`)은 저장소에 올리지 않습니다. 이 열쇠를 잃으면 프로그램 주소를 새로 만들어야 하고, 개발망의 프로그램을 고쳐 올리는 데는 권한자(admin) 열쇠가 필요합니다.
