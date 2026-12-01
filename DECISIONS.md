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
| D-10 | W0를 먼저 시험용 체인(개발망의 증명 규격 프로그램을 복제)에서 돌렸다. 개발망 결과는 SOL을 받은 뒤 다시 돌려 확정한다 | 개발망의 명령줄 SOL 지급이 닫혀 있음("The RPC faucet is closed on this cluster"). 웹 지급처(faucet.solana.com)는 사람이 받아야 함 | W0-결과.md | 개발망에서 확정함 (2026-12-01) |
| D-11 | "닫힌 기록 찾기"(7-1번 탭 6.5절)를 권장에서 **필수**로 올리고, 닫힌 뒤 같은 고유 번호로 다시 올린 기록에 표시를 붙인다. 발표에서는 "한 주기에 한 건을 체인이 막는다" 대신 "닫고 다시 올리면 그 흔적이 체인에 남아 드러난다"고 말한다 | W0 7번에서 보유자가 기록을 닫은 뒤 같은 nonce로 다시 만들 수 있음이 확인됨(W0-결과.md). 사람(팀)이 2026-11-30에 정함 | packages/judge (W4), 화면 표시 (W6), 0번 탭 CHK-T11, 7번 탭 부록 B | **사람이 정함** |
| D-12 | 등록부 프로그램의 명령 만들기(5개)와 계정 해석(설정·서명자 정보·자산)을 `packages/core/src/registry.ts`에 둔다 | 7-1번 탭 2.1절에 이 일을 맡는 파일이 없음. 화면(lib/tx.ts)·서버·스크립트·시험이 같은 함수를 써야 함(7번 탭 3.2절). Anchor의 TS 도구는 @solana/kit과 맞지 않아 쓰지 않고, 구분값은 IDL과 대조해 같음을 확인함 | packages/core/src/registry.ts | 정함 |
| D-13 | 체인 통합 시험은 Solana 기본 시험용 체인으로 돌린다: `anchor test --validator legacy` | Anchor 1.x의 기본 시험용 체인은 surfpool인데, 6번 탭 3.1절은 "증명 규격을 개발망에서 복제해 올린 시험용 체인"이고 Anchor.toml의 복제 설정은 Solana 기본 시험용 체인에서 동작함. 이 클라우드 환경은 IPv6가 없어 Anchor의 포트 검사가 늘 "사용 중"으로 나오므로, 여기서는 시험용 체인을 직접 띄우고 `pnpm exec vitest run --config tests/vitest.config.ts`로 같은 시험을 돌림 | Anchor.toml, tests/vitest.config.ts | 정함 |
| D-14 | W1의 체인 시험에 7-1번 탭 4.2절의 거부 조건(6001~6008)을 확인하는 줄을 더함 | 4.2절이 오류 번호와 뜻을 정했는데 6번 탭에 이를 확인하는 케이스가 없음(점검 보고서 A-28). 새 기능이 아니라 정해진 동작의 확인이라 더함. TC 번호는 붙이지 않음 | tests/issuer.ts, tests/asset.ts | 정함 |
| D-15 | 프로그램을 개발망에 올릴 때 `solana program deploy --use-rpc`를 쓴다 | 이 클라우드 환경은 HTTPS 프록시만 나갈 수 있어 기본 방식(검증 노드로 직접 QUIC 전송)이 "Max retries exceeded"로 실패함. 실패하며 남은 임시 계정은 닫아 SOL을 돌려받음 | 7번 탭 부록 A의 배포 단계 | 정함 |
| D-16 | 7-1번 탭 7절 표의 깨진 이름을 `encryptBundle(bytes)`, `decryptBundle(blob, fileKey)`로 읽는다 | 표 안의 백틱이 깨져 이름이 갈라져 있음(점검 보고서 B-22) | packages/crypto/src/file.ts | 정함 |
| D-17 | `encryptBundle`은 `{ blob, fileKey }`(파일 열쇠는 원시 32바이트)를 돌려주고, 20MB 제한은 서버(API-04)가 본다. `wrapKey`는 spki 바이트와 CryptoKey를 둘 다 받고 결과가 256바이트가 아니면 오류 | 7-1은 "암호문과 파일 열쇠를 돌려줌"만 적음. 보유자는 API-07에서 받은 spki로 바로 감싸야 함 | packages/crypto/src/file.ts, wrap.ts | 정함 |
| D-18 | 열쇠 함수에 지갑 인자를 더함(`exportKeyBackup(pair, wallet)`, `storeEncKeyPair(pair, wallet)`, `importKeyBackup(file, wallet)`)과 보관한 열쇠를 읽는 `loadEncKeyPair(wallet)`을 더함. 사본은 pkcs8 원바이트, 파일 이름 `ppr-enc-key-<지갑 앞 4자>.key`, IndexedDB에는 꺼낼 수 없게 들여온 개인키와 공개키를 둠 | 파일 이름과 보관 열쇠에 지갑이 필요하고, 14.3절 "보관해 둔 개인키로 unwrapKey"와 SCR-08 "이 브라우저에 개인키가 없으면"에 읽기 함수가 필요함 | packages/crypto/src/keys.ts | 사람 확인 필요 |
| D-19 | `buildBundle`은 담기 전에 nonce·docHash·파일 크기를 다시 계산해 맞지 않거나 같은 nonce가 둘이면 거부한다. `parseBundle`은 해시를 맞춰 보지 않는다(바뀐 원본은 대조에서 "불일치"로 드러나야 함, TC-VFY-04) | 틀린 소금이 든 묶음은 체인의 해시를 영영 대조할 수 없게 함 | packages/core/src/bundle.ts | 사람 확인 필요 |
| D-20 | 묶음 안 파일 이름은 `/`와 `\`를 `_`로 바꾼 이름을 ZIP 자리와 manifest 둘 다에 쓴다. `parseBundle`이 형식 오류로 보는 것은 15.1절의 셋(format, version, 파일 없음)에 ZIP 아님·manifest 없음·JSON 아님·칸 모양 틀림·같은 nonce 둘을 더함. `BundleError.index`로 몇 번째 묶음이 문제인지 알림 | 점검 보고서 A-20의 빈 곳. 15.2절에서 화면이 문제 파일을 알려야 함 | packages/core/src/bundle.ts | 정함 |
| D-21 | 증빙 묶음 파일 이름의 시각(YYYYMMDD-HHmmss)은 한국 시각(UTC+9) | 문서가 시간대를 정하지 않았고, 화면의 시각은 한국 시각(4번 탭 3.4절) | packages/core/src/bundle.ts | 사람 확인 필요 |
| D-22 | 판정기의 함수 이름(`checkRecord`, `signerFlags`, `summarize`, `duplicateRows`, `closedProbes`, `loadJudgeInput` 등)과 6.5절을 맡는 `closed.ts`를 새로 둠. 입력에 기록 주소마다 만들기·닫기 이력을 담는 `history` 칸을 더함 | 7-1에는 `judgeAsset`만 이름이 있고 6.5절의 파일과 입력 칸이 없음. D-11로 6.5절이 필수가 됨 | packages/judge/src | 정함 |
| D-23 | 기록의 올라간 시각은 "지금 계정을 만든 마지막 만들기 거래의 블록 시각"으로 읽는다(닫은 적이 없으면 7-1 5.5절의 "가장 오래된 거래"와 같음). 거래 이력은 성공한 거래만 보고 증명 규격 명령의 구분값(만들기 6·10, 닫기 7·11)으로 가린다 | 5.5절 그대로면 닫고 다시 올린 기록이 처음 시각으로 보여 1번 탭 9절 "올라간 시각은 실제로 올린 시각"과 어긋나고, 주소만 넣은 거래로 시각을 앞당길 수 있음 | packages/judge/src/load.ts | 사람 확인 필요 |
| D-24 | `closed` 표시는 "그 주기 자리의 보유자 기록 주소에 닫기 거래가 있었음". 기록이 없는 줄이면 닫힌 기록, 있는 줄이면 닫은 뒤 다시 올린 기록(세되 표시만 붙임). 찾는 범위는 6.5절 문장대로 유효한 기록이 없는 끝난 주기마다 정정 순번 0 주소 하나와 지금 있는 기록의 이력 | 05의 표시 목록 안에서 새 이름을 만들지 않으려고. 점검 보고서 A-18도 함께 풀림. 정정 기록만 닫은 경우, 끝나지 않은 주기의 닫기는 찾지 못함(조회 비용) | packages/judge/src/closed.ts, summary.ts | 사람 확인 필요 |
| D-25 | 판정의 계산 시각(now)보다 뒤의 것(기록, 닫기, 같은 식별값 등록, 해지, 약속 판)은 모두 없는 것으로 본다 | 05 3.4절 "그 시각보다 뒤에 올라온 기록은 빼고"를 넓힘. 브라우저가 서버의 computedAt으로 다시 계산할 때 결과가 갈리지 않게 함(TC-JDG-10) | packages/judge/src | 정함 |
| D-26 | 끝난 약속 판에서 그 판 안에 끝나지 못한 주기를 가리키는 기록은 규칙 밖(RULE-03). 설정에 없는 양식의 기록도 RULE-03. 정정 순번이 1 이상인데 사유가 0인 기록은 규칙 밖으로 보지 않음 | 점검 보고서 A-11: 그대로면 어디에도 안 나와 1번 탭 5.3절 "숨기지 않습니다"와 어긋남. 7-1 S-07과 같은 갈래. A-3의 사유 0은 근거 문서가 없음 | packages/judge/src/validity.ts, load.ts | 사람 확인 필요 |
| D-27 | 05 3.4절에서 비어 있던 출력 모양: `outOfRuleRecords`는 `outOfRule` 바로 뒤, 한 줄은 `{record, item, version, index, signer, createdAt, rule}`(rule은 "RULE-03"/"RULE-04"). periods는 끝 시각·항목·판·주기 번호 순, items는 항목 코드 순(periodSec은 now에 시작한 판 가운데 그 항목이 든 가장 나중 판의 값), duplicates는 자기 자신을 빼고 등록 시각·주소 순, `corrected`는 정정 순번이 0보다 크면 true. `slot`은 입력값 그대로 | 점검 보고서 A-14, A-16 | packages/judge/src/types.ts, index.ts, summary.ts | 정함 |
| D-28 | 주소표 기본 이름: 시험용 체인(127.0.0.1, localhost)은 `addresses.localnet.json`(저장소에 올리지 않음), 그 밖은 `addresses.devnet.json`. `ADDRESSES_FILE`이 있으면 그것. 형식은 `{program, credential, schemas[3], config}`(항목 n의 양식이 n−1번째). `RPC_URL` 기본값은 개발망. 등록부 프로그램 주소는 `REGISTRY_PROGRAM_ID` → `target/idl/registry.json` → 상수 순 | 시험용 체인에서 돌려도 개발망 주소표를 덮어쓰지 않게. 5.1절이 담을 것만 정하고 형식은 정하지 않음. `target/`은 저장소에 없음 | scripts/lib/chain.ts | 정함 |
| D-29 | 양식 `description`은 양식 이름과 같게. 이미 있는 계정이 기대와 다르면(관리 열쇠, 양식의 칸, 설정 내용) setup이 멈춤. setup·보유자 등록·자산 등록의 비용은 관리 열쇠, 기록의 비용은 fee-payer | 5.1절에 description 값이 없음. 틀린 주소표를 쓰지 않으려고. 4.2절 "스크립트에서는 관리 열쇠", 5.3절 중계 서버의 자리 | scripts/lib/chain.ts | 정함 |
| D-30 | seed의 "자산 3건(가동 60초, 입금 60초, 검증 300초)"을 보유자마다 자산 1건, 각 자산의 약속에 가동 60·입금 60·검증 300이 모두 든 것으로 읽음. 이름 `모의 선사 A/B/C`, 식별값 `SCR-MOCK-0001~0003`. `SEED_PERIOD_SEC`는 기본 주기 P만 바꾸고 검증은 5P. 항목마다 주기 0~2 가운데 끝난 것만 올림 | 장면 1이 holder-1의 첫 자산에서 가동(demo:upload)과 입금(1-4)을 모두 씀. 다시 돌려도 기록이 무한히 늘지 않게 | scripts/lib/demo-data.ts, scripts/seed.ts | 사람 확인 필요 |
| D-31 | seed와 demo:upload의 원본은 메모리의 모의 CSV이고 파일과 소금은 디스크에 저장하지 않음 | `data/`는 audit:server가 검사하는 곳이고, 장면 3은 화면에서 올린 deposit.csv를 씀 | scripts/seed.ts, demo-upload.ts | 정함 |
| D-32 | demo:upload에 `--once`(한 주기만 올리고 끝남)를 더함. 주기 길이는 체인의 자산 계정에서 읽고, 밀린 주기는 채우지 않음 | 7-3 1-3의 "한 주기 돌린 뒤". 7-1 10절에 없는 플래그라 범위 확인 필요. 7-3의 5초 주기와 맞추려고(점검 보고서 A-5) | scripts/demo-upload.ts | 사람 확인 필요 |
| D-33 | `--scene2`의 대상 항목은 가동. 7-1 10절(순위 3)을 7-3 2-2의 입금(순위 4)보다 앞에 둠. 그래서 e2e 2-2가 SCR-03에서 여는 기록은 가동 기록 | 점검 보고서 A-5 | scripts/demo-upload.ts | 사람 확인 필요 |
| D-34 | 체인 시험의 공통 준비(tests/helpers.ts)가 스크립트와 같은 함수(scripts/lib/chain.ts)를 씀 | 계산을 두 곳에 두지 않으려고 | tests/helpers.ts | 정함 |
| D-35 | 체인 시험이 새로 등록한 보유자는 시험 끝에 해지해 서명자 목록을 비운다. seed와 서버의 본인 확인 서명은 base64 | **서명자 목록의 한도 발견**: CH-01과 CH-07을 한 거래에 넣고 목록 전체를 실어 보내므로(7-1 4.3·5.4절), 활동 중인 보유자가 약 24명을 넘으면 등록 거래가 Solana 거래 크기 한도(1232바이트)를 넘음. 7-1 5.4절의 미확인 "목록의 최대 길이"에 대한 답. 예선 시연(보유자 3곳)에는 영향 없음 | tests/issuer.ts, tests/registry.sizes.ts, scripts/lib/relay.ts | 사람 확인 필요 (한도) |
| D-36 | API-04·05 본문은 JSON `{"blob","wrappedKey"}`(base64). API-04 응답 `{uploadedAt, expiresAt}`, 20MB = 20×1024×1024바이트, 초과는 TOO_LARGE(413), 감싼 열쇠가 비면 BAD_BLOB | 5번 탭(JSON+base64)이 7-1(바이트 그대로+X-Wrapped-Key 헤더)보다 앞섬(점검 보고서 A-14) | apps/relay/src/handoffs.ts | 정함 |
| D-37 | API-01은 `{transaction}`을 받아 `{signature}`를 줌. 체인이 거부하면 422 CHAIN_REJECTED(message, logs, err), 확정 대기 시간이 다 되면 504 NOT_CONFIRMED와 signature | 화면이 "거래 번호 (번호)로 확인" 문구를 채우게(점검 보고서 A-14). NOT_CONFIRMED는 새 코드 | apps/relay/src/relay.ts | 정함 |
| D-38 | API-01 검사의 해석: 연산 예산 명령은 SetComputeUnitLimit만 받고 SetComputeUnitPrice는 PROGRAM_NOT_ALLOWED, 주소 조회표를 쓰는 거래는 BAD_TX, 서버가 아닌 서명자의 서명이 없거나 틀리면 BAD_TX. 1분 30건 한도는 메모리에서 셈 | 단가를 허용하면 보내는 사람이 서버 SOL을 빼낼 수 있음. 조회표를 쓰면 서버 공개키가 숨어 8.3절 ④를 검사할 수 없음 | apps/relay/src/relay.ts | 정함 |
| D-39 | 본인 확인: challenge `{wallet}` → `{message}`(`ppr:login:v1:<무작위>`, 5분), verify `{wallet, signature(base64)}` → `{token, expiresAt}`(10분). 표는 (지갑, 만료 시각)을 HMAC-SHA256으로 서명한 글자이고 비밀값은 켤 때 무작위로 만들어 메모리에만 둠(다시 켜면 다시 로그인). 문구는 한 번 검사하면 지움. 오류 코드 AUTH_REQUIRED·AUTH_FAILED(401), NOT_ADMIN(403), BAD_REQUEST(400), INTERNAL(500), NOT_FOUND | 7-1 8.2절에 표의 저장·서명 방법이 없음(점검 보고서 A-14). 새 표·새 환경 변수를 만들지 않는 쪽 | apps/relay/src/auth.ts, errors.ts | 정함 |
| D-40 | POST /api/issuers `{pubkey, name}`: 관리 열쇠인지는 체인 설정 계정의 admin과 비교(서버는 관리 열쇠를 갖지 않음), 다시 넣으면 바꿈. 보유자 이름은 API-09로 누구나 봄 | 7-1 S-04. 점검 보고서 A-8(1번 탭의 공개 범위와 어긋남)은 5번 탭·7-1대로 둠 | apps/relay/src/issuers.ts | 사람 확인 필요 (A-8) |
| D-41 | 응답 칸: `{assets:[]}`, `{requests:[]}`, `{issuers:[]}`, API-06 `{id}`, API-08 `{id,status,decidedAt}`, API-10 `{intro,isPublic}`, API-11 `{state}`. API-02 한 줄은 판정기 결과의 칸(asset, assetType, registeredAt, computedAt, slot, duplicates, items) + intro, 항목별 값은 화면이 합치고 서버는 주소 순, 닫힌 기록 찾기는 하지 않음(6.5절 "목록에서는 하지 않는다"). API-03은 표가 있어도 없어도 되고 틀리면 401, 10초 임시 저장 | 점검 보고서 A-14 | apps/relay/src/assets.ts 등 | 정함 |
| D-42 | 없는 요청 번호는 API-04·08 NOT_HOLDER, API-05·11 NOT_ALLOWED(요청이 있는지 알리지 않음). 연락 방법이 비면 BAD_REQUEST, 1,000자 초과는 TOO_LONG(코드 포인트로 셈). 연락 방법을 승인 7일 뒤 지움 | A-9는 3·6번 탭대로 만듦 | apps/relay/src/requests.ts, cleanup.ts | 사람 확인 필요 (A-9) |
| D-43 | 요청 기록을 data/requests.log와 표준 출력에 남김. 데이터베이스 apps/relay/data/relay.db(저장소에 올리지 않음), secure_delete 켬, WAL 안 씀. 환경 변수 PORT(기본 8787), HOST(기본 127.0.0.1)를 더함. CORS는 모든 출처에 엶(정적 화면이 다른 출처에서 오고 쿠키를 쓰지 않음). 오류 형식을 한곳에 모은 errors.ts를 더함 | audit:server가 요청 기록을 검색하게(점검 보고서 B-18). 지운 값이 파일에 남지 않게 | apps/relay/src | 정함 |
| D-44 | 서버는 8.3절 규칙대로 증명 규격 명령을 넓게 받음(서버를 payer로 둔 발급 권한·양식 만들기 포함). 서버 SOL을 지키는 것은 1분 30건 한도뿐 | 8.3절을 좁히면 문서와 달라짐. createAttestation과 등록부 명령만 받게 좁힐지는 사람이 정함 | apps/relay/src/relay.ts | 사람 확인 필요 |
| D-45 | 시험용 지갑(7-3 T-02)은 next dev이면서 `NEXT_PUBLIC_TEST_WALLET=1`일 때만 켜짐. `next build`에서 이 변수가 켜져 있으면 빌드를 멈춤. 열쇠는 코드에 없고 화면의 파일 칸(`test-wallet-key-file`)으로 고른 keys 파일이 그 탭의 메모리에만 있음 | 시험용 지갑이 실제 배포에 섞이지 않게. 정적 빌드 결과(out/)에 시험용 지갑을 켜는 코드와 열쇠 파일 칸이 없음을 확인함(오류만 던지는 함수의 문구 한 줄은 남음. 2026-12-01 전수조사 때 문장을 바로잡음) | apps/web/lib/testWallet.ts, next.config.mjs | 정함 |
| D-46 | 화면의 환경 변수: `NEXT_PUBLIC_RPC_URL`(기본 개발망), `NEXT_PUBLIC_RELAY_FEE_PAYER`(서버 수수료 공개키, 문서에 알려 주는 API가 없어 빌드 설정값), `NEXT_PUBLIC_RELAY_URL`(비우면 같은 출처 /api), `NEXT_PUBLIC_REGISTRY_PROGRAM_ID`. 정적 내보내기에서 `/asset/*`, `/record/*`는 한 장(`/asset/_`, `/record/_`)으로 돌려주고 주소는 주소 줄에서 읽음 | REQ-N-05 정적 배포. 배포하는 쪽이 경로를 돌려줘야 함 | apps/web/lib/config.ts, usePathAddress.ts, scripts/serve-out.mjs | 정함 |
| D-47 | 이름표: `explorer-link`는 SCR-03의 거래 번호 탐색기 링크에만 붙임. 07-3 4절에 없는 이름표를 e2e가 누르는 모든 요소에 더함(목록은 apps/web 코드의 data-testid) | 점검 보고서 A-5 | apps/web/components | 정함 |
| D-48 | SCR-01 한 줄의 기록 수는 항목별 기록 수의 합, 최근 기록은 그 가운데 가장 늦은 시각, 정렬은 화면이 함. SCR-02의 약속 이력과 기록마다의 거래 번호는 체인에서 직접 읽음(앞 60줄까지) | 서버 응답에 칸이 없음(점검 보고서 A-14, D-41) | apps/web/components/screens/AssetSearch.tsx, AssetDetail.tsx | 정함 |
| D-49 | "모의": 자산에는 이름 칸이 없어 이름을 지어내지 않음. 보유자 이름은 서버의 이름을 체인의 이름 해시와 맞을 때만 보임. SCR-07 등록 칸에 "시연용은 이름 앞에 '모의'" 안내 | 점검 보고서 A-19 | apps/web/components/screens/AdminHolders.tsx | 사람 확인 필요 |
| D-50 | 역할: 운영자는 설정 계정의 admin, 보유자는 서명자 목록으로 정함. 그 밖의 지갑은 열람자 | 점검 보고서 A-20 | apps/web/lib/wallet.ts, menu.ts | 정함 |
| D-51 | SCR-05의 단계는 번호를 적지 않고 4번 탭 표의 순서와 제목만 씀. "내가 올린 기록"과 "묶음 합치기"는 결과 아래에 둠. 확인 단계에 고유 번호·소금·71바이트 자료·기록 주소·수수료 납부자를 모두 보임 | 점검 보고서 A-21, A-22. TC-REC-07이 "소금과 고유 번호가 화면에 보인 값과 같음"을 요구해, 7-2 5절의 "고유 번호는 화면에 내지 않음"(순위 4)보다 6번 탭(순위 2)을 따름 | apps/web/components/screens/HolderUpload.tsx | 정함 |
| D-52 | "계정 보증금"은 "계정을 만드는 데 맡겨 두는 SOL(약 x SOL, 서버가 냄)"으로 씀 | 금지어 "보증"이 화면 문구보다 앞섬(점검 보고서 A-24, CLAUDE.md 5절) | apps/web/components/screens/HolderAssets.tsx | 정함 |
| D-53 | 상태 글자: 주기 칸은 "기록됨/기록 없음", 기록 이력과 상세는 "유효/정정됨/규칙 밖(RULE-0n)"에 표시(해지된 보유자, 유출 분쟁, 닫힌 기록)를 덧붙임 | 점검 보고서 A-25 | apps/web/components | 정함 |
| D-54 | 서버에 닿지 않으면 SCR-01·02·03은 3.5절 문구를 보이고 체인에서 직접 읽어 계산함. 서버 응답을 못 받았거나 NOT_CONFIRMED이면 그 거래가 만드는 계정이 체인에 생겼는지 직접 확인해 확정으로 보임 | 점검 보고서 A-26. 4번 탭 3.5절 "조회는 체인에서 직접 읽어 계속할 수 있다" | apps/web/components/screens, TxProgress.tsx | 정함 |
| D-55 | TC-JDG-10의 비교 범위: 판정 결과의 칸 10개를 글자 단위로 비교하고 intro·introPublic은 뺌. 서버의 computedAt과 slot을 그대로 넣어 다시 계산 | 점검 보고서 A-16 | apps/web/lib/recalc.ts | 정함 |
| D-56 | SCR-05 주기 목록은 최근 100개 주기만 확인. SCR-07에 체인 등록은 됐는데 이름 저장이 실패하면 "이름 다시 넣기" 단추. SCR-04는 등록되지 않은 지갑도 막지 않고 안내만 함(7-1번 탭 13.2절과 같은 쪽, 점검 보고서 A-10. 예전에 "D-10과 같은 쪽"이라 적은 것은 잘못된 참조여서 2026-12-01 전수조사 때 고침) | 조회 비용. 체인과 서버가 어긋났을 때 되돌릴 길 | apps/web/components/screens | 사람 확인 필요 (A-10) |
| D-57 | TC-N-02의 "저장소 검색" 명령으로 `pnpm audit:repo`를 둠. 범위는 전체 커밋 이력, index, 추적 안 된 파일이고, 씨앗에서 만든 공개키가 맞는 열쇠 모양만 발견으로 셈 | 7-1 11절이 명령을 정하지 않음(점검 보고서 A-28). audit:* 이름과 맞춤. 서명 64바이트 같은 오탐을 거르려고 | scripts/audit-repo.ts, package.json | 정함 |
| D-58 | audit:chain이 찾는 값은 scripts/lib/demo-data.ts 한곳에서 가져옴(회사 이름, 식별값 여러 꼴, seed 입금액 9개의 숫자 글자와 정수 꼴). 기록 계정이 없거나 seed 자산이 없으면 끝난 값 2(전제 미충족) | 빈 체인에서 "깨끗함"으로 끝나지 않게 | scripts/audit-chain.ts, scripts/lib/audit.ts, demo-data.ts | 정함 |
| D-59 | audit:server는 apps/relay/data 전부(relay.db, requests.log, handoffs/)에서 PPR-PLAINTEXT-CHECK, 원본 파일 이름(기본 deposit.csv, deposit-edited.csv, 나머지는 인자), 잠기지 않은 묶음의 흔적(manifest.json, ppr-bundle)을 UTF-8·UTF-16LE·base64로 찾고, handoffs/ 파일이 PPR1로 시작하는지 봄 | 점검 보고서 B-18(6번 탭의 범위). 묶음은 압축 없이 담겨 평문이 그대로 보임 | scripts/audit-server.ts | 정함 |
| D-60 | TC-N-03 측정은 `pnpm test:speed`(기록 500건, API-03 첫 응답과 다시 계산 시간)로 하고 따로 띄운 시험용 체인에서 돌림 | 기록 500건이 함께 쓰는 체인의 목록을 느리게 하지 않게 | tests/speed.ts, tests/vitest.speed.config.ts | 정함 |
| D-61 | 열람자 메뉴(SCR-08)와 SCR-02 접촉 요청은 운영자도 보유자도 아닌 지갑에게만 보이고, SCR-09는 누구나. 역할 글자는 "열람자" | 점검 보고서 A-20. D-50과 3번 탭 2.2절("접촉 요청: 열람자") | apps/web/lib/menu.ts, contact.ts | 정함 |
| D-62 | SCR-02의 "대기 중인 내 요청 확인"(14.4절 ②)은 표가 이미 있을 때만 화면을 열 때 하고, 아니면 "접촉 요청"을 누른 뒤에 함. DUPLICATE_PENDING도 "요청을 보냈습니다". 이 브라우저에 그 지갑의 암호화 열쇠가 있으면 새로 만들지 않음 | 화면을 열기만 해도 지갑 서명 창이 뜨지 않게. 14.3절 "처음 고를 때"만 만듦. 덮어쓰면 앞 요청의 전달함을 열 수 없음 | apps/web/components/ContactRequest.tsx | 정함 |
| D-63 | 승인과 전달함 올리기는 두 번 누름("승인" → 안내 문장 → "확인하고 승인"). 서버 오류 code마다 "무엇이·왜·이제 무엇을" 순서의 문구를 둠(TOO_LARGE는 5번 탭 2.3절대로 "원본을 직접 건네세요"). 401이면 표를 버리고 한 번 다시 본인 확인 | 14.4절 "보이고 확인을 받음". 점검 보고서 A-14(문구 표 없음). D-39(서버를 다시 켜면 표가 틀린 것이 됨) | apps/web/components/screens/HolderRequests.tsx, lib/contact.ts, lib/api.ts | 정함 |
| D-64 | SCR-09 결과는 4번 탭의 넷(일치, 불일치, 원본 못 받음, 원본 없음). "원본 못 받음"은 1번 탭 "원본 없음" 가운데 "보유자가 파일을 내지 못함"을 따로 보인 것으로 읽음. 7-1 15.3절의 "체인에 없는 기록"은 "다른 자산의 것" 옆에 따로 모아 보이고 대조하지 않음 | 점검 보고서 A-6. 정의서를 따르면서 1번 탭과 어긋나지 않는 가장 작은 쪽. 숨기지 않으려고 | apps/web/lib/bundleVerify.ts, components/BundleResult.tsx | 사람 확인 필요 |
| D-65 | 대조 확인서 인쇄 영역의 맨 위와 맨 아래에 "◆ 모의 자료 · 개발망에서 모의 자료로 동작 중". 확인서의 주소와 해시는 다시 대조할 수 있게 줄이지 않고 전체를 적음. 맨 아래 문장은 4번 탭 글자(B-15)에 "일치" 안내 문장을 한 줄 더함 | 점검 보고서 A-19, CLAUDE.md 5절("모의" 표시 없이 보여 주지 않음), 15.4절 | apps/web/components/Certificate.tsx | 정함 |
| D-66 | 정정 흐름은 "정정할 기록"을 고르고 사유 고르기는 원본 단계에 둠. 정정은 그 주기에서 정정 순번이 가장 큰 기록에만, 사유는 1~3만 | 4번 탭 "3~5단계에 사유". 같은 순번의 정정은 체인이 거부함(점검 보고서 A-21·A-22) | apps/web/components/screens/HolderUpload.tsx | 정함 |
| D-67 | SCR-02의 새 영역은 약속 이력 아래에 소개 → 접촉 요청 → 묶음 대조 링크 순서, 중복 띠는 머리 아래. 주기 띠는 판마다 "약속 n판 (시작부터 끝까지, 주기 길이)"로 줄을 바꿈. SCR-01 목록의 소개는 첫 줄만 60자에서 자름 | 점검 보고서 A-23(시안에 자리 없음). TC-AST-03 "바꾸기 전과 후의 주기가 둘 다 보임". 14.5절 | apps/web/components/screens/AssetDetail.tsx, PeriodStrip.tsx, lib/contact.ts | 정함 |
| D-68 | 시험용 체인은 `--limit-ledger-size 50000000`으로 띄워 거래 이력을 넉넉히 보관한다 | 판정기는 기록이 올라간 시각을 거래 이력에서 읽음(7-1 5.5절). 시험용 체인의 기본값은 오래된 이력을 지워, 오래된 기록의 시각을 못 읽고 API-02·03이 INTERNAL 오류를 냄. **실제 서비스에서도 같은 조건**: 판정기가 쓰는 RPC 접속점이 거래 이력을 보관해야 함(개발망 공용 접속점은 확인됨, W0 9번과 audit:chain). 이력을 보관하지 않는 접속점을 쓰면 오래된 자산의 조회가 실패함 | 시험용 체인 실행 명령(실행-설명서) | 사람 확인 필요 (운영 접속점) |
| D-69 | 시연 대본 시험(`pnpm e2e`)은 7-3과 다르게 증빙 묶음을 서명 전에 내려받고(B-2), 장면 3은 묶음의 소금과 원본을 씀. 2-2는 가동 기록(D-33). 1-1은 holder-1의 seed 자산 줄을 고름. T-04의 5초 주기 대신 심어 둔 60초 주기를 씀. 4-1 "서버를 끔"은 이 시험만의 서버(포트 8791)를 끄는 것 | 정의서가 7-3보다 앞섬. "첫 자산의 줄"은 정렬상 보장되지 않음(점검 보고서 A-5). 함께 쓰는 체인을 다시 띄우지 않으려고 | apps/web/e2e/demo.spec.ts, demo.config.ts, relay-e2e.ts | 정함 |
| D-70 | e2e에 7-3 3절에 없는 확인을 같은 6번 탭 케이스의 나머지로 더함(TC-QRY-01 식별값이 서버로 가지 않음, TC-REC-04 수수료 납부자와 서명자, TC-REC-07 업로드 요청 본문에 원본·묶음 흔적 없음, TC-QRY-02 탐색기 링크의 거래 대조) | 6번 탭의 기대 결과를 빠짐없이 확인하려고. 새 기능이 아님 | apps/web/e2e/demo.spec.ts | 정함 |
| D-71 | 시험용 원본 deposit.csv, deposit-edited.csv(입금액 숫자 한 자리만 다름)의 금액을 demo-data.ts에 넣어 audit:chain이 찾게 함 | 금액이 체인에 올라가지 않음을 한곳의 값으로 확인(D-58) | apps/web/e2e/fixtures, scripts/lib/demo-data.ts | 정함 |
| D-72 | 화면 층 시험을 사람 대신 자동 브라우저(Chromium)와 시험용 체인으로 돌린 결과를 시험-결과.md에 "통과(시험용 체인, 자동 브라우저)"로 적음. 6번 탭 3.1절의 화면 환경(개발망, 크롬)과 다름 | 사람이 개발망과 크롬으로 한 번 더 돌려야 6번 탭의 환경과 같아짐 | 시험-결과.md | 사람 확인 필요 |
| D-73 | (D-75로 바뀜) 시연 영상은 장면마다 창을 새로 열어 찍고 화면 아래에 "[시험 자막]" 띠(스크립트의 실제 출력)를 넣음. 실제 지갑 대신 시험용 지갑으로 찍음 | 제품 화면에는 없는 띠라 문서에 밝힘. 실제 지갑의 부분 서명은 아직 사람 확인 전 | 산출물/시연-영상, apps/web/e2e/make-video.mjs | 사람 확인 필요 |
| D-74 | 발표 자료 초안 B.4는 D-11과 금지어에 맞춰 답을 고치고 〔고침〕으로 표시, "기록을 지우고 다시 올리면", "법적으로 문제가 없나" 두 줄을 더함 | 7번 탭 부록 B.4의 문장이 D-11(체인이 막지 못함) 이전 표현 | 산출물/발표-자료-초안.md | 사람 확인 필요 |
| D-75 | 시연 영상의 "[시험 자막]" 띠를 화면에서 빼고, 장면마다 시험이 실행한 명령·실제 stdout/stderr·이 시험의 중계 서버 로그·시험 자막을 장면 기록(산출물/시연-영상/*.터미널.json)에 시각과 함께 적어, 브라우저 영상 옆 터미널 칸으로 그려 1920×1080으로 합침. "$" 줄은 저장소 안 경로만 줄여 보이고, "└ 끝남"·"#" 신호 줄은 시험 도구가 적는 표시로 회색 구분. 장면 3은 명령이 없어 "화면에서만 진행"으로만 적음 (D-73을 바꿈) | 사용자 요청(시연 영상에 터미널 출력도 보이기). 같은 글자를 두 번 보이지 않고 브라우저 부분은 제품 화면 그대로 둠. 손으로 쓴 터미널 줄 없음 | apps/web/e2e/terminal-log.ts, demo.spec.ts, relay-e2e.ts, make-video.mjs, 산출물/시연-영상 | 사람 확인 필요 |
| D-76 | 화면 디자인 기준을 Claude가 정함(사용자 요청 "제가 정리하기"): 중립 회색 + 주 색 하나(#1d4ed8), 상태 색 다섯 갈래(success/info/warning/danger/neutral, 글자 대비 WCAG AA 이상), 글자 12/13/15/17/19/26px, 여백 4px 단위, 모서리 4/8/12px, 단추 넷(주·보조·글자·위험), 주소·해시는 고정폭, 모의 띠는 노랑 바탕·검은 굵은 글자·위 4px 선. 본문 최대 폭 1240px. 글자·배치·동작·이름표는 바꾸지 않음 | 7-2번 탭 7절이 색·글자·여백을 정하지 않음(CHK-G05). 겉모습만 바꾸고 CLAUDE.md 5·6절의 규칙은 그대로 | apps/web/app/globals.css, apps/web/DESIGN.md | 사람 확인 필요 |
| D-77 | DesignBookmark.com에 올라 있는 Neat Icons의 무료 아이콘(201개)을 npm `@neaticons/react` 2.1.0으로 씀. SVG 파일은 저장소에 넣지 않음. 상태 = 아이콘 + 글자 + 모양이고 아이콘은 aria-hidden으로 글자를 대신하지 않음. 상태→아이콘 짝은 Icon.tsx의 STATUS_ICON 한곳(기록됨·유효·같음 Check, 기록 없음·원본 없음 Minus, 정정됨 Edit, 규칙 밖 Ban, 해지된 보유자 AlertCircle, 유출 분쟁 AlertTriangle, 닫힌 기록 Lock, 일치 CheckCircle, 불일치 CloseCircle, 원본 못 받음 Inbox 등). 판단으로 읽힐 아이콘(Verified, Shield, Award, Star)은 쓰지 않음. 덧붙는 표시의 모양을 ◆에서 겹줄 테두리로 바꿈(◆ 자리에 아이콘이 들어가 겹쳐 보여서) | 사용자 요청(DesignBookmark 자료 쓰기). 라이선스: "The free icons are free for personal and commercial projects ... Don't resell or redistribute them as an icon set." — 저장소에 SVG를 넣는 것은 재배포로 볼 여지가 있어 꾸러미에 기댐. DEC-05(등급·인증 표시 금지) | apps/web/components/Icon.tsx, DESIGN.md 6절 | 사람 확인 필요 |
| D-78 | 한글 글꼴 Pretendard 1.3.9(OFL-1.1)를 npm 꾸러미에서 정적 빌드에 함께 실음(바깥 CDN 없음) | 정적 배포(REQ-N-05)에서도 같은 글꼴로 보이게 | apps/web/app/layout.tsx | 정함 |
| D-79 | 대조 확인서 인쇄 표의 칸은 `word-break: keep-all; overflow-wrap: anywhere`(한글 낱말은 붙여 두고 긴 주소·해시만 끊음) | 예전 `break-all`이 "가동"을 "가/동"으로 쪼갬 | apps/web/app/globals.css | 정함 |
| D-80 | 시연 시험(demo.spec.ts)이 화면을 내릴 때 "보일 만큼만"(scrollIntoViewIfNeeded) 대신 보여 줄 부분을 화면 가운데로 내림(`center`). 검사 내용은 바꾸지 않음 | 영상에서 화면 아래에 고정된 모의 띠가 바로 아래 내용(입금 주기 띠)을 덮음(사용자 지적) | apps/web/e2e/demo.spec.ts | 정함 |
| D-81 | 화면 움직임: DesignBookmark "Motion"의 Step progress·Loading to success·Stat card·Expand card·Segmented control/Tab pill을 우리 CSS로 다시 만듦(바깥 꾸러미·복사한 코드 없음). 토큰 --dur-1 150ms, --dur-2 200ms, --dur-3 280ms, --dur-breathe 1.6s, --ease-out, --ease-pop(400ms 넘는 값 없음). 거래 진행은 잇는 선이 차오르고 끝남 표시가 톡 튐(진행 중 모래시계만 숨쉬는 유일한 되풀이). 대조·묶음 대조·다시 계산·올리기 결과는 짧게 나타나고, 안내 문장·오류 문구·모의 띠·인쇄는 움직이지 않음. 요약 카드 기록 수는 바뀌었을 때만 새 값이 올라옴(세어 올리지 않음). 주기 띠는 "기록 없음→기록됨"이 된 칸만 채움 움직임. 펼침 영역은 높이·투명도로 나타남. 메뉴는 고른 표시(바탕·테두리·아래 2px 선)가 부드럽게 바뀜. prefers-reduced-motion과 인쇄에서는 모두 끔 | 사용자 요청(애니메이션). 4번 탭 3.5절 "화면을 잠그지 않음", CLAUDE.md 6절. 글자·순서·이름표 그대로 | apps/web/app/globals.css, DESIGN.md 8절, components/* | 사람 확인 필요 |
| D-82 | "지난번에 본 값"(채운 주기 번호, 기록 수)을 그 브라우저 탭의 sessionStorage에만 적고 서버로 보내지 않음. 처음 보는 자산이면 움직이지 않고, 저장이 막히면 움직임만 빠짐 | 화면이 열린 채로는 기록 수와 띠가 바뀌지 않아, 새로 열 때 바뀐 칸만 움직이게 할 다른 방법이 없음 | apps/web/lib/useSeenChange.ts, PeriodStrip.tsx, AssetDetail.tsx | 사람 확인 필요 |
| D-83 | 거래 진행 단계 글자 뒤의 "(진행 중)", "(여기서 멈춤)" 앞에 0.3em 간격(글자는 그대로) | inline-flex 안에서 앞 공백이 접혀 "전송함(진행 중)"처럼 붙어 보임 | apps/web/app/globals.css | 정함 |
| D-84 | 시연 영상의 사람 속도 녹화 모드(`E2E_HUMAN=1`, `pnpm demo:video`)를 더함. 확인(expect)은 빠른 모드와 같고 보이는 모습과 빠르기만 바뀜. 빠른 모드(`pnpm e2e`)는 동작 그대로(slowMo 120). 사람 속도 모드는 slowMo 0, 시험 하나의 제한 시간 40분. 마우스는 0.4~0.9초 곡선으로 옮기고, 글자는 한 자에 70~130ms(긴 주소·소금은 한 번에 넣음) | 사용자 지적("AI가 하는 게 티가 나고 너무 빨라 대본을 보고 설명을 못 함") | apps/web/e2e/human.ts, demo.spec.ts, demo.config.ts, helpers.ts, package.json, apps/web/package.json | 사람 확인 필요 |
| D-85 | 마우스 화살표와 누름 물결은 녹화하는 브라우저에만 시험 코드가 얹고(addInitScript, pointer-events:none, 글자 없음) 제품 코드에는 없음. 파일 칸과 고르기 칸은 누르는 모습만 보인 뒤 값을 넣음. 장면 3의 "소금 한 자리 바꾸기"는 사람 속도 모드에서 칸 끝의 한 글자를 지우고 다시 침(결과 값이 같은지 한 번 더 확인) | 운영체제의 파일 창·고르기 목록은 녹화에 찍히지 않음. 제품 범위를 넓히지 않기 위함(CLAUDE.md 4절) | apps/web/e2e/human.ts, demo.spec.ts | 정함 |
| D-86 | 멈춤 규칙: 할 말 한 줄을 1초에 6.5글자(공백·문장 부호 빼고)로 세고 1초를 더해 2.5~8초로 묶음. 바로 명령이 이어지는 단계는 1.5초만 멈추고 명령이 도는 동안 말을 이어 가되, 명령이 먼저 끝나면 다음 단계를 말이 끝날 때까지 늦춤 | 발표자가 대본을 보며 말할 시간. 문서에 값이 없어 임시로 정함 | apps/web/e2e/narration.ts, demo.spec.ts | 사람 확인 필요 |
| D-87 | 시연 대본 시간표(`산출물/시연-대본-시간표.md`)를 `make-video.mjs`가 영상을 만들 때마다 장면 기록에서 새로 씀. 할 말은 발표 자료 초안 B.3 문장을 그대로 옮기고 원문에 있는지 다시 확인함. 맞는 줄이 없는 8곳은 〔제안〕으로 표시. D-11 문구("막는다" 쓰지 않음)와 쓰지 않는 말(4번 탭 3.3절)을 확인함. 영상이 19.5MB를 넘으면 CRF를 올려 다시 만듦 | 사용자 요청(대본을 보고 바로 설명). `pnpm e2e`를 다시 돌리면 영상과 시간표가 빠른 판으로 바뀌므로 발표 전 마지막에 `pnpm demo:video`를 돌림 | apps/web/e2e/cue-sheet.mjs, narration.ts, make-video.mjs, 산출물/시연-대본-시간표.md | 사람 확인 필요 |
| D-88 | 시연 시험에 하이라이트 H-1~H-5(닫고 다시 올리면 드러남, 빠진 주기의 빈 칸, 바로잡기와 중복 표시, 원본 전달함, 묶음 대조와 확인서)를 별도 시험으로 더함. 정의서에 이미 있는 기능만 보이고, E2E-01~05의 확인과 다섯 장면 순서(1→2→5→3→4)는 그대로. 영상 순서는 1→2→H-1→H-2→H-3→5→H-4→3→H-5→4. 7-3번 탭 시연 대본에 단계가 더해지는 셈 | 사용자 요청("결정적인 무언가가 안 보임", 강점 고르기) | apps/web/e2e/demo.spec.ts | 사람 확인 필요 |
| D-89 | "닫고 다시 올리기"는 시험 도구 `apps/web/e2e/close-reupload.ts`(시험용 체인 주소에서만 돎)로 보유자를 흉내 냄. 다시 올리는 값은 원본 해시 0("원본 없음")이라 H-5에 "원본 없음"으로 나옴. 제품(화면, 중계 서버)에는 닫는 기능을 두지 않음. `pnpm demo:upload`에는 옵션을 더하지 않음 | 1번 탭 5.3절, CLAUDE.md 5절(지우거나 고치는 기능을 만들지 않음). 공격 흉내는 시험 도구에만 둠 | apps/web/e2e/close-reupload.ts | 정함 |
| D-90 | 하이라이트의 자료 순서: H-3 정정은 장면 1의 1-3 가동 기록에만 하고 1-5 입금 기록(장면 3·4가 씀)은 건드리지 않음. H-4는 전달함을 고른 새 접촉 요청을 씀(E2E-05는 그대로). H-2 빈 칸은 심은 자료 뒤 올리지 않은 주기를 쓰고 없으면 한 주기를 기다림. seed는 바꾸지 않음 | 다른 장면의 확인을 바꾸지 않기 위함 | apps/web/e2e/demo.spec.ts | 정함 |
| D-91 | 결정적 순간 연출(6곳: 장면 2 거부, H-1 닫힌 기록, H-4 일치, 장면 3 불일치, H-5 묶음 대조, 장면 4 같음): 시험이 영역과 큰 자막을 장면 기록에 적고 make-video가 최대 1.6배 확대, 큰 자막, 모의 띠 덧그림, 서버가 꺼진 동안 중계 서버 로그 칸을 붉게 하고 "중계 서버 꺼짐" 표시. 영상에만 있고 제품 화면에는 없음. 큰 자막은 B.3·B.3-1의 주장 문장 그대로이고 쓰지 않는 말을 시험 시작과 시간표 만들 때 두 번 검사 | 사용자 요청(결정적 순간 연출). 4번 탭 3.3절·3.6절 | apps/web/e2e/narration.ts, terminal-log.ts, make-video.mjs, cue-sheet.mjs | 사람 확인 필요 |
| D-92 | 발표 자료 초안 B.3-1 하이라이트 표의 주장은 정의서 문장(REQ-F-12·17·21·22·30·31)을 그대로 옮김("~어야 한다" 꼴). 빠진 주기만 〔제안〕 | 문서에 없는 발표 문구를 혼자 정하지 않기 위함(CLAUDE.md 4절) | 산출물/발표-자료-초안.md | 사람 확인 필요 |
| D-93 | 중계 서버는 기록 닫기 거래(증명 규격 7 closeAttestation, 11 closeTokenizedAttestation)를 누가 payer이든 중계하지 않음(③에서 PROGRAM_NOT_ALLOWED). payer 자리 표에서도 뺌 | 서버가 수수료를 내면 기록 지우기를 돕는 셈. 1번 탭 5.3절 "지우지 않습니다", CLAUDE.md 5절, D-89가 5번 탭 2.3절(증명 규격 명령 허용)보다 순위가 높음. 2026-12-01 전수조사에서 서버를 payer로 둔 닫기 거래가 통과함을 발견. createCredential 등 다른 명령을 좁히는 일(D-44)은 그대로 사람이 정함 | apps/relay/src/relay.ts, apps/relay/test/relay.test.ts | 정함 |
| D-94 | 보유자 등록(CH-01→CH-07)·해지(CH-07→CH-02)의 명령 묶기와 기록 올리기 인자(nonce, 양식, 자료, 만료)를 core 한곳(`registerHolderIxs`, `revokeHolderIxs`, `recordAttestationArgs`)에 둠. core는 sas-lib에 의존하지 않고 부르는 쪽이 sas-lib 함수를 넘김 | CLAUDE.md 7절 "서명자 목록 바꾸기 명령의 이름과 인자 → 한곳에". 의존과 lockfile을 늘리지 않는 가장 덜 바꾸는 길 | packages/core/src/registry.ts, apps/web/lib/tx.ts, scripts/lib/chain.ts, tests/ | 정함 |
| D-95 | 흩어진 값을 core 상수로 모음: `RECORD_EXPIRY`(0, W0 6번), `periodStart`, `ASSET_HOLDER_OFFSET`/`ASSET_TYPE_OFFSET`, `instructionDisc`, `CIPHER_MAGIC`, `DEPLOYED_REGISTRY_PROGRAM_ID`. w0-check는 scripts/lib/chain.ts의 양식 칸을 가져다 씀 | CLAUDE.md 4절(계산식은 core만), 7절(값을 한곳에) | packages/core/src/*, apps/web, apps/relay, packages/crypto, scripts | 정함 |
| D-96 | 중계 서버의 요청 기록과 500 오류 기록에는 주소의 물음표 앞까지만 남김 | 7-1번 탭 14.2절 "주소, 상태 코드, 지갑, 걸린 시간만", 1번 탭 4절(어느 증권사가 어느 자산을 보는지는 영업 정보). 조건의 idHash가 기한 없이 남았음 | apps/relay/src/server.ts | 정함 |
| D-97 | 본문이 너무 클 때 전달함 주소에서만 "20MB" 문구를 쓰고, 다른 주소는 "요청을 받지 않았습니다. 본문이 이 주소가 받는 크기보다 너무 큽니다. 본문을 줄여 다시 보내세요." (code는 TOO_LARGE 그대로) | CLAUDE.md 6절 오류 문구 순서. 5번 탭에는 TOO_LARGE가 API-04에만 있어 code를 새로 만들지 않음 | apps/relay/src/server.ts | 정함 |
| D-98 | 식별값 다듬기에서 a–z만 대문자로 바꿈(전각 영문, ß 등은 그대로). 공백 처리는 그대로 | 5번 탭 3.2절 "영문은 대문자로". 7-1번 탭 3.3절 시험 벡터는 그대로 | packages/core/src/hash.ts | 정함 |
| D-99 | 판정기: 올라간 시각이 자산 등록 시각보다 앞선 기록은 규칙 밖(RULE-03). RULE-03 검사의 맨 앞(서명자 검사보다 앞, 3번 탭 JDG-01 순서). 같은 초는 등록 전으로 보지 않음 | 1번 탭 RULE-03 "자산이 등록돼 있고", 1절 "등록하기 전의 실적은 이 기록에 담기지 않습니다". 자산 주소를 미리 계산할 수 있고 증명 규격은 자산 칸을 검사하지 않아 등록 전 기록이 유효로 셀 수 있었음. 7-1 6.2절 목록에 없는 검사를 더함 | packages/judge/src/validity.ts | 사람 확인 필요 |
| D-100 | D-24 넓힘: 닫힌 기록 찾기에 "유효한 기록이 있는 끝난 주기에서 남은 가장 작은 정정 순번 m>0이면 순번 0..m-1 자리"를 더함(원래 기록만 닫고 정정을 남긴 경우). 정정 순번 사이의 빈 자리와 끝나지 않은 주기의 닫기는 여전히 찾지 못함 | D-11(닫고 다시 올린 흔적을 드러냄). 목록 화면의 closed:false(D-41)는 그대로 | packages/judge/src/closed.ts, load.ts | 사람 확인 필요 |
| D-101 | 화면 정리: 주소·해시는 모두 `Addr`(누르면 복사, 주소는 탐색기 단추). 다른 화면으로 가는 링크는 주소 옆 "자산 상세"/"기록 상세" 글자로 따로 둠. SCR-07은 목록 → 등록 → 해지 순서로 바꾸며 해지 영역에 "대상" 고르기를 새로 둠. SCR-09는 결과 표 → 합계 → 다른 자산의 것 → 확인서 순서, 줄을 누르면 SCR-03. SCR-08은 승인된 요청에 전달 상태를 늘 보임. SCR-03은 결과 → 안내 문장 → 계산한 해시 순서, 접촉 요청 링크는 `#contact`, SCR-09 링크 "묶음째로 이 자산의 기록 전체와 한 번에 대조"(문구는 Claude가 정함) | 4번 탭 3.4절, SCR-03·07·08·09 표, 7-2 V-05, CLAUDE.md 6절 | apps/web/components/** , app/globals.css | 사람 확인 필요 (화면 모양) |
| D-102 | 주기 길이가 4,294,967,295초를 넘을 때 문구: "주기 길이를 받지 않았습니다. 4,294,967,295초를 넘는 주기 길이는 체인에 적을 수 없습니다. 그보다 짧은 주기 길이를 넣으세요." | 4번 탭 3.5절 표에 없는 오류(무엇이, 왜, 이제 무엇을). 전에는 "1초 이상이어야 합니다"로 이유가 틀렸음 | apps/web/lib/commit.ts | 정함 |
| D-103 | 체인 시험은 거부의 이유까지 확인: TC-AST-02·TC-REC-02는 "already in use"(TC-AST-02는 오류 번호 0도), TC-REC-03은 증명 규격 SignerNotAuthorized(5) | 6번 탭 "실패"가 다른 이유의 실패로 통과하지 않게 | tests/asset.ts, tests/record.ts, tests/helpers.ts | 정함 |
| D-104 | 시험 결과는 docs 사본을 고치지 않고 `시험-결과.md`(6번 탭 3.3절의 방식)와 `W0-결과.md`(0번 탭 CHK-T에 옮길 답)에 따로 적음. 원본 문서에 옮겨 적는 일은 사람이 함 | CLAUDE.md 2절 "어긋난 곳은 고치지 말고 알림", docs/는 사본 | 시험-결과.md, W0-결과.md | 정함 |
| D-105 | 개발망 쓰기 잠금: 스크립트(scripts/lib/chain.ts의 send, w0-check의 send)는 접속점이 내 컴퓨터(127.0.0.1, localhost)가 아니면 `PPR_DEVNET_WRITE=1` 없이는 거래를 보내지 않고 멈춤. 읽기는 막지 않음. CLAUDE.md 맨 아래에 "팀 운영 규칙(문서 밖)"을 더해 AI 도구도 개발망에 쓰지 않게 함 | 팀원 요청(2026-12-01): AI가 저장소를 읽고 개발망을 건드려 시연 기록과 충돌하지 않게. 올라간 기록은 지울 수 없음(1번 탭 5.3절). 개발망은 담당자 한 명만 씀 | scripts/lib/chain.ts, scripts/w0-check.ts, CLAUDE.md, 협업-규칙.md 7절, 팀원-시작하기.md, 산출물/실행-설명서.md | 사람이 정함 |
| D-106 | 장면 2·4의 자막과 위 띠를 발표 자료 초안 B.3의 주장(D-11 반영본)으로 맞춤. 7-3번 탭 1절의 옛 문구("바꿔 올릴 수 없고", "운영자도 보유자도")를 쓰지 않음 | 하이라이트 1(보유자가 닫고 다시 올림)과 모순. D-11. 7-3번 탭 문구는 팀이 고칠 일(문서는 고치지 않음) | apps/web/e2e/demo.spec.ts, make-video.mjs | 정함 |
| D-107 | 하이라이트 번호를 B.3-1의 1~6으로 통일하고 바로잡기와 중복 등록은 한 꼭지 "하이라이트 3·4". 장면 파일 이름에도 번호를 넣음(D-88의 H-1~H-5 표기를 바꿈) | 영상·시간표·발표 초안의 번호가 서로 달라 발표자가 헷갈림 | apps/web/e2e/*, 산출물/* | 정함 |
| D-108 | 시연·권장 화면 시험의 브라우저를 전체 Chromium(channel "chromium")에 한국어(--lang=ko, LANG/LANGUAGE=ko)로 띄움 | locale만으로는 파일 칸이 "Choose File"로 남음(headless shell에 한국어 자원 없음). 시험 환경을 바꾸는 것 | apps/web/e2e/demo.config.ts, playwright.config.ts | 사람 확인 필요 |
| D-109 | "일치"의 안내 문장이 화면 배치상 확대 영역 밖이면 영상에 화면 글자(MATCH_DISCLAIMER) 그대로 덧그리고 덧그림이라고 밝힘 | 4번 탭 SCR-03 "일치 옆에 늘" 안내 문장. 모의 띠 덧그림(D-91)과 같은 방식 | apps/web/e2e/make-video.mjs | 정함 |
| D-110 | 쓰지 않는 말 목록은 apps/web/lib/messages.ts의 FORBIDDEN_WORDS 한곳. e2e는 가져다 쓰고, 발표 문구 전용("막는다", "비용을 줄인다")은 narration에만 덧붙임 | CLAUDE.md 7절(값을 한곳에) | apps/web/e2e/helpers.ts, narration.ts | 정함 |
| D-111 | 권장 화면 시험의 "7일 뒤" 확인은 E2E_RELAY_RESTART가 없으면 건너뛰지 않고 실패 | CLAUDE.md 4절 "시험을 건너뛰게 하지 않습니다" | apps/web/e2e/recommended.spec.ts | 정함 |
| D-112 | W6-7 화면 시험을 권장 화면 시험에 더함: SCR-07에서 새 보유자 등록 → 그 보유자로 SCR-04·SCR-05 → SCR-02 기록 수 → 해지 → SCR-05 문구(TC-ISS-03 화면 부분). 새 열쇠는 apps/web/e2e/out/w6-7/에 만들고 끝에 해지(D-35 한도) | 7번 탭 4.5절 W6-7에 자동 시험도 사람 확인 기록도 없었음 | apps/web/e2e/recommended.spec.ts | 정함 |
| D-113 | close-reupload.ts(하이라이트 1의 시험 도구)는 보유자 열쇠가 payer와 수수료 납부자. 시험용 체인에서만 보유자에게 SOL을 넣고 중계는 거치지 않음 | "보유자가 자기 기록을 닫는" 흉내. 중계 서버는 닫기 거래를 받지 않음(D-93) | apps/web/e2e/close-reupload.ts | 정함 |
| D-114 | 시험-결과.md 7절에서 화면 층 케이스를 시험용 체인·자동 브라우저로 통과한 것은 "조건부 통과"로 따로 셈(6번 탭 1.4·3.1은 개발망·크롬·사람) | D-72를 좁힘. 7번 탭 1.2절 완료 기준 2번은 그래서 아직 미충족 | 시험-결과.md | 정함 |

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
| Next.js | 16.4.6 |
| React | 19.3.1 |
| @solana/react | 5.5.1 |
| @wallet-standard/react | 1.0.3 |
| Fastify (중계 서버) | 5.12.8 |
| better-sqlite3 (중계 서버) | 13.2.0 |
| fflate (증빙 묶음) | 0.8.3 |
| Playwright (@playwright/test, 시연 시험) | 1.63.0 (이 환경에 미리 설치된 Chromium을 씀) |

## 개발망에 올린 것

| 무엇 | 주소 | 날짜 |
|---|---|---|
| 등록부 프로그램 | `6fHNcHdSQZsAw5Fd4vqLt1YpukxSSy7GCoCj4djEaNku` (권한자: admin `2CNjhV8m7qvsVrEVKb217QTokK4jdLaGBJGrx8aCareP`) | 2026-12-01 |
| 서비스용 발급 권한 `ppr-registry-v1` | `KUjsHqUK6hyCezggFsbdtGEKukUQGJVf1xKgVFuPre6` | 2026-12-01 |
| 양식 3개 (가동·입금·검증) | `ABQw1iewhuwHQhGdiv7zJwor4nDd8uHqSfutAr6s2jUV`, `9gjqft8ssjvx8RW5RSBKMkdNjQ6KkXkURm7YgrFJWDDx`, `5XtjJPnUrjxYvTUuZvtsaoDSMVdCpyftRJJT71uiBH6h` | 2026-12-01 |
| 설정 계정 | `EBqv54HKMawDAooyqS4uktgTJUNiGBLjr4aZBj7BeV41` (주소표 addresses.devnet.json) | 2026-12-01 |
| 시연 자산 3건 (`pnpm seed`) | holder-1 모의 선사 A `C4NB5JPd45ZPCJiyCjmZaNEw7FQyJDteMm1gw9CAc4ek`, holder-2 모의 선사 B `BK4RxrCCjqSJELUpk7WZp1Z27MYQYyqst21QJr5m3hRS`, holder-3 모의 선사 C `9rhJjRz8GkpZoXim2HAdY2mjT9Eomtn1RbNj6F2Zyyqi`. 탐색기: `https://explorer.solana.com/address/<주소>?cluster=devnet` (같은 열쇠·같은 식별값이라 시험용 체인의 주소와 같음. 2026-12-01 개발망에서 세 계정이 등록부 프로그램 소유로 있음을 다시 읽어 확인) | 2026-12-01 |
| W0 시험용 발급 권한과 양식 | `DzNV7yvMsizGTGzTfdiFVikbnMvcHWPn7up11HrkLDEg`, `r4PsvnJHm2VpKemET9RpSNxoLHJBcLS5NssoeAMfVZZ` (D-07, 서비스용 아님) | 2026-12-01 |

프로그램의 열쇠 파일(`target/deploy/registry-keypair.json`, 사본 `keys/registry-program.json`)은 저장소에 올리지 않습니다. 이 열쇠를 잃으면 프로그램 주소를 새로 만들어야 하고, 개발망의 프로그램을 고쳐 올리는 데는 권한자(admin) 열쇠가 필요합니다.
