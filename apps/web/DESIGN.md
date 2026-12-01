# 화면 디자인 기준 (apps/web)

> 2026-12-01 Claude가 정함 〔확인 전〕. 7-2번 탭 7절이 "색, 글자 크기, 여백은 정하지 않았습니다"라고 남겨 둔 자리를 채운 것입니다.
> 화면에 **무엇이** 보이는지는 4번 탭 2절, **어디에** 놓이는지는 7-2번 탭이 기준이고, 이 문서는 **어떤 모양으로** 보이는지만 정합니다.
> 이 문서 때문에 영역의 순서나 글자가 바뀌지 않습니다. 어긋나면 4번 탭 → 7-2번 탭 → 이 문서 순서로 앞의 것이 맞습니다.

값은 모두 `app/globals.css`의 `:root` 토큰에 있고, 규칙들은 토큰만 가져다 씁니다. 바꿀 때는 토큰 한 줄만 고칩니다.

## 1. 방향

- **자료를 읽는 화면.** 증권사 실사 담당자가 표와 주소, 시각을 오래 읽는 화면이라 흰 영역 + 엷은 회색 바탕, 짙은 글자, 주 색 하나(짙은 파랑)만 씁니다.
- **판단하지 않는 화면.** 사실만 전한다는 4번 탭 3.3절과 DEC-05에 맞춰, 점수판처럼 보이는 꾸밈(큰 초록 표시, 별, 메달, 방패, "확인 마크")을 쓰지 않습니다. 상태 색은 "어떤 종류의 사실인가"를 구분하는 보조일 뿐입니다.
- **모의임이 늘 보이는 화면.** 아래쪽 모의 띠는 꾸밈으로 보이면 안 되므로 화면에서 가장 강한 색(노랑 바탕 + 검은 굵은 글자 + 검은 윗선)을 씁니다.
- 밝은 화면 하나만 둡니다. 좁은 화면은 다루지 않습니다(7-2번 탭 7절, REQ-N-10).

## 2. 토큰

### 2.1 색

| 토큰 | 값 | 쓰는 곳 | 대비 (흰 바탕 기준) |
|---|---|---|---|
| `--bg` | `#f4f6f9` | 화면 바탕 | |
| `--surface` | `#ffffff` | 영역(패널), 카드, 입력 칸 | |
| `--surface-sunken` | `#eef1f5` | 표 머리, 주소 상자 | |
| `--line` / `--line-strong` | `#d8dee6` / `#8d99a8` | 테두리 / 테두리만 있는 칸, 입력 칸 | 강한 선 3:1 이상 (비글자 요소 기준) |
| `--ink` | `#111827` | 본문 글자 | 17:1 |
| `--ink-2` | `#374151` | 버금 글자, 표 머리 | 10:1 |
| `--muted` | `#4b5563` | 흐린 글자(`.muted`) | 7.6:1 (화면 바탕에서 7:1) |
| `--primary` | `#1d4ed8` | 주 단추, 링크, 초점 | 흰 글자와 6.7:1 |
| `--primary-strong` | `#1e3a8a` | 채운 칸(기록됨), 요약 카드의 숫자 | 10:1 |
| `--primary-soft` | `#e8efff` | 고른 메뉴, 눌린 보조 단추 | |

상태 색 갈래는 다섯 가지이고, 각각 글자(`-ink`), 선(`-line`), 엷은 바탕(`-bg`) 세 값입니다. 글자는 자기 엷은 바탕 위에서 WCAG AA(4.5:1) 이상입니다.

| 갈래 | 글자 | 선 | 바탕 | 대비 (글자/바탕) | 쓰는 상태 |
|---|---|---|---|---|---|
| success | `#14612f` | `#1f8a47` | `#eaf7ef` | 6.9:1 | 유효, 기록됨, 일치, 같음, 승인됨, 등록됨, 확정됨 |
| info | `#1e3f9e` | `#3a63d8` | `#edf2ff` | 8.3:1 | 정정됨, 올림, 받음, 목록 안내 |
| warning | `#7a4a05` | `#c27c0e` | `#fff6e0` | 7.0:1 | 해지된 보유자, 원본 못 받음, 해지됨, 같은 식별값의 다른 등록, 서버 연결 끊김 |
| danger | `#a8231a` | `#d1352a` | `#fdeeec` | 6.2:1 | 규칙 밖, 유출 분쟁, 불일치, 다름, 오류 문구 |
| neutral | `#374151` | `#6b7686` | `#f1f3f6` | 9.4:1 | 기록 없음, 원본 없음, 닫힌 기록, 대기, 거절됨, 기한 지남 |

모의 띠: `--mock-bg #ffd43b`, `--mock-ink #111111`(13:1), `--mock-edge #111111`(윗선 4px).

### 2.2 글자

- 글꼴: **Pretendard Variable** (아래 5절). 없으면 Apple SD Gothic Neo, Noto Sans KR, 맑은 고딕, 시스템 글꼴 순서.
- 고정폭(주소, 해시, 체인에 올라갈 값): `ui-monospace, SFMono-Regular, Menlo, Consolas, D2Coding, monospace`.
- 숫자가 줄을 맞추도록 표, 시각, 요약 카드의 숫자는 `font-variant-numeric: tabular-nums`.
- 한국어 낱말이 줄 끝에서 쪼개지지 않게 `word-break: keep-all`, 긴 낱말은 칸 끝에서만 줄을 바꿈(`overflow-wrap: break-word`, 표의 칸이 글자 하나 폭으로 좁아지지 않게).

| 토큰 | 크기 | 쓰는 곳 |
|---|---|---|
| `--fs-xs` | 12px | 표 머리, 각주, 탐색기 링크 |
| `--fs-sm` | 13px | 보조 글(`.small`), 표 본문, 상태 표시 |
| `--fs-base` | 15px | 본문 (줄 높이 1.6) |
| `--fs-md` | 17px | h3, 접힌 영역의 제목 |
| `--fs-lg` | 19px | h2 (영역 제목) |
| `--fs-xl` | 26px | h1 (화면 제목) |
| `--fs-num` | 28px | 요약 카드의 기록 수 |
| `--fs-verdict` | 2.6rem | 대조 결과 "일치"/"불일치" (7-2번 탭 V-05: 그 영역에서 가장 큰 글자. 두 결과가 같은 크기) |

### 2.3 여백, 모서리, 그림자, 초점

- 여백은 4px 단위: `--sp-1` 4 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 20 · `--sp-6` 24 · `--sp-8` 32. 영역 사이 16px, 영역 안쪽 20×24px.
- 모서리: `--r-sm` 4px(상태 표시, 주소 상자) · `--r-md` 8px(단추, 입력, 알림) · `--r-lg` 12px(영역, 카드) · `--r-pill`(역할 표시).
- 그림자: 영역은 아주 엷게(`--shadow-1`), 떠 있는 지갑 고르기 창만 `--shadow-2`.
- 초점: 단추와 입력 칸은 파란 3px 고리(`--focus`), 그 밖의 요소는 2px 파란 윤곽선. 주기 띠의 칸은 3px 윤곽선.

## 3. 상태 표시: 아이콘 + 글자 + 모양 (색만으로 구분하지 않음)

4번 탭 3.2절 "상태는 색만으로 구분하지 않고 글자와 무늬를 함께 씁니다"를 아래처럼 지킵니다. 색을 모두 빼고 흑백으로 봐도 상태를 읽을 수 있어야 합니다.

1. **글자가 먼저입니다.** 상태 글자(기록됨, 유효, 정정됨, 규칙 밖 (RULE-0n) …)는 늘 보이고, 아이콘이나 색이 글자를 대신하지 않습니다.
2. **칸의 모양**(`components/Status.tsx`의 `shape`):
   - `filled` 채운 바탕 + 실선 테두리 — 있는 것, 맞는 것 (유효, 정정됨, 일치, 같음, 승인됨, 등록됨, 올림)
   - `outline` 흰 바탕 + 실선 테두리 — 없는 것, 아직인 것 (기록 없음, 대기, 원본 못 받음, 해지됨, 받음·기한 지남 등 전달 상태)
   - `dashed` 점선 테두리 — 어긋난 것 (규칙 밖, 불일치, 다름, 거절됨)
   - `diamond` 겹줄 테두리 — 덧붙는 표시 (해지된 보유자, 유출 분쟁, 닫힌 기록, 원본 없음, 같은 식별값의 다른 등록). 이름은 예전 ◆ 기호에서 온 것이고, 아이콘과 기호가 겹쳐 보이지 않게 모양을 겹줄 테두리로 바꿨습니다
3. **아이콘**이 글자 앞에 붙습니다(아래 4절의 표). 아이콘은 `aria-hidden`이라 읽기 프로그램은 글자만 읽습니다.
4. **색 갈래**(`tone-*`)는 마지막 보조입니다.

주기 띠(4번 탭 SCR-02)는 글자 대신 칸 자체가 모양입니다. 채운 칸(짙은 파랑으로 채움) = 기록됨, 테두리만 있는 칸(흰 칸 + 회색 테두리) = 기록 없음이고, 칸마다 `aria-label`과 `title`에 글자가 있으며 띠 위에 "끝난 주기 n칸 가운데 기록됨 a칸, 기록 없음 b칸"과 읽는 법(범례)이 늘 보입니다.

대조 결과(SCR-03): "일치"는 채운 원 안의 확인 아이콘 + 실선 3px 테두리 + 엷은 초록 바탕, "불일치"는 원 안의 엑스 아이콘 + **점선** 3px 테두리 + 흰 바탕. 두 결과는 같은 자리, 같은 크기입니다(7-2번 탭 4절 장면 3). 바로 아래에 "이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻은 아닙니다"가 늘 보입니다.

거래 진행(4번 탭 3.5절 "서명 기다림, 전송함, 확정됨"): 세 단계를 가로로 잇고, 단계마다 모양이 다릅니다.

| 단계의 상태 | 모양 | 글자 |
|---|---|---|
| 끝남 | 채운 원 + 확인 (CheckCircle, 채운 꼴) | 단계 이름 (굵게) |
| 진행 중 | 모래시계 (Hourglass) | 단계 이름 + "(진행 중)" |
| 멈춤 | 원 안의 엑스 (CloseCircle) | 단계 이름 + "(여기서 멈춤)" + 아래에 오류 문구 |
| 아직 | 빈 원 (CSS 테두리) | 단계 이름 (흐리게) |

진행 칸은 화면을 덮지 않고 그 동작의 자리에만 나타납니다(확정까지 화면을 잠그지 않음). 단계가 바뀔 때의 움직임은 8절에 있습니다.

## 4. 아이콘 (Neat Icons 무료판)

### 4.1 상태 → 아이콘 짝

짝은 `components/Icon.tsx`의 `STATUS_ICON` 한곳에만 있습니다. 모두 `@neaticons/react`의 Rounded Stroke이고, "채운 꼴"이라고 적은 것만 Rounded Solid입니다.

| 상태 글자 | data-status 값 | 아이콘 | 모양 | 색 갈래 |
|---|---|---|---|---|
| 기록됨 (주기 칸) | `기록됨` | Check | (칸 자체가 채운 칸) | success |
| 기록 없음 | `none` | Minus | outline | neutral |
| 유효 | `valid` | Check | filled | success |
| 정정됨 | `corrected` | Edit | filled | info |
| 규칙 밖 (RULE-03/04) | `RULE-03`, `RULE-04` | Ban | dashed | danger |
| 해지된 보유자 | `revokedSigner` | AlertCircle | diamond | warning |
| 유출 분쟁 | `leakDispute` | AlertTriangle | diamond | danger |
| 닫힌 기록 | `closed` | Lock | diamond | neutral |
| 일치 | `일치` | CheckCircle (채운 꼴) | filled | success |
| 불일치 | `불일치` | CloseCircle | dashed | danger |
| 원본 못 받음 | `원본 못 받음` | Inbox | outline | warning |
| 원본 없음 | `원본 없음` | Minus | diamond | neutral |
| 같음 (다시 계산) | `same` | Check | filled | success |
| 다름 (다시 계산) | `different` | AlertTriangle | dashed | danger |
| 대기 (접촉 요청) | `pending` | Hourglass | outline | neutral |
| 승인됨 | `approved` | Check | filled | success |
| 거절됨 | `rejected` | Close | dashed | neutral |
| 올림 (전달함) | `uploaded` | Upload | filled | info |
| 받음 (전달함) | `received` | Download | outline | info |
| 기한 지남 (전달함) | `expired` | Clock | outline | neutral |
| 올리지 않음 (전달함) | `none` | Minus | outline | neutral |
| 등록됨 (보유자) | `registered` | Check | filled | success |
| 해지됨 (보유자) | `revoked` | Ban | outline | warning |
| 같은 식별값의 다른 등록 | (중복 표시) | Copy | diamond | warning |

### 4.2 그 밖의 자리

| 자리 | 아이콘 |
|---|---|
| 서비스 이름 앞 | Link (체인의 고리) |
| 메뉴: 자산 찾기 / 묶음 대조 / 내 접촉 요청 / 자산 등록 / 기록 올리기 / 접촉 요청함 / 보유자 등록 관리 | Search / Files / Send / Package / Upload / Inbox / UserGroup |
| 지갑 연결, 지갑 이름 / 역할 / 연결 끊기 | Wallet / User / Logout |
| 찾기 | Search |
| 체인에서 다시 계산, 목록 새로 읽기 | Refresh |
| 탐색기 링크 (예전의 ↗ 기호 자리) | ExternalLink (글자 "탐색기" 뒤) |
| 주소 복사함 | Check |
| 증빙 묶음 내려받기, 열쇠 사본 내려받기 | Download |
| 서명하고 올리기, 전달함에 올리기 | Upload |
| 전달함에서 받기 | Inbox |
| 접촉 요청 | Send |
| 승인 / 거절 | Check / Close |
| 정정 | Edit |
| 해지하고 서명하기 (위험 단추) | Ban |
| 대조 확인서 뽑기 | Printer |
| 서버 연결 끊김 알림 / 오류 문구 | AlertTriangle / AlertCircle |
| 목록 안내 문구 (SCR-01) | InfoCircle |
| 모의 띠 | AlertTriangle |

### 4.3 아이콘을 쓰는 규칙

- 아이콘은 **글자 옆의 꾸밈**입니다. 늘 `aria-hidden`이고, 단추와 상태의 이름은 글자가 정합니다. 아이콘만 있는 단추는 만들지 않습니다.
- 크기는 글자 크기를 따라 1.1em, 선 굵기 2. 색은 글자색을 따릅니다(`currentColor`).
- **판단으로 읽히는 아이콘은 쓰지 않습니다**: Verified, Shield, Award, Trophy, Crown, Star, ThumbsUp/Down, Fire, Target, Sparkles. 기록에 "품질 마크"를 붙이는 것처럼 보여 DEC-05와 4번 탭 3.3절(우량·적합 같은 판단을 하지 않음)에 어긋납니다. "일치"의 CheckCircle은 안내 문장과 늘 함께 보일 때만 씁니다.
- 대조 확인서(인쇄물)에는 아이콘을 넣지 않습니다. 인쇄물의 "◆ 모의 자료"는 D-65가 정한 글자라 그대로 둡니다.
- 예전 화면에 있던 꾸밈 기호(■ □ ▢ ◆ ● ◐ ○ ✕ ⚠ ↗)는 모두 aria-hidden이었거나 링크 끝의 화살표였고, 이번에 같은 자리의 아이콘으로 바꿨습니다. 낱말은 하나도 바꾸지 않았습니다.

## 5. 구성 요소

| 요소 | 클래스 | 규칙 |
|---|---|---|
| 위쪽 틀 | `.top`, `.brand`, `.menu-item`, `.wallet` | 흰 바탕, 아래 선. 고른 메뉴는 엷은 파랑 바탕 + 파란 테두리 + 굵은 글자(색만으로 구분하지 않음) |
| 영역 | `.panel` | 흰 바탕, 1px 선, 12px 모서리, 안쪽 20×24px |
| 요약 카드 | `.cards`, `.card`, `.big` | 가로로 나란히(V-03). 위에 짙은 파랑 3px 띠, 기록 수는 28px 굵은 숫자 |
| 표 | `table.list` | 머리는 회색 바탕 12px 굵은 글자, 줄마다 아래 선, 숫자는 고정폭 숫자. 누를 수 있는 줄(`tr.clickable`)은 마우스를 올리면 엷은 파랑 |
| 주 단추 | `.btn` | 파랑으로 채움, 흰 글자, 높이 38px (작은 단추 `.btn-small` 30px) |
| 보조 단추 | `.btn.btn-ghost` | 흰 바탕 + 회색 테두리 + 짙은 파랑 글자 (기존 클래스 이름 유지) |
| 글자 단추 | `.btn.btn-plain` | 테두리 없음 (지금은 쓰는 곳 없음, 기준만 둠) |
| 위험 단추 | `.btn.btn-danger` | 흰 바탕 + 빨강 테두리·글자, 마우스를 올리면 빨강으로 채움. 되돌릴 수 없는 동작(보유자 해지)에만 |
| 상태 표시 | `.badge` + `.badge-{shape}` + `.tone-{tone}` | 3절 |
| 알림 | `.alert-warn`, `.alert-error`, `.alert-ok` | 엷은 바탕 + 왼쪽 4px 띠 + 테두리. 오류 문구는 4번 탭 3.5절의 글자 그대로(`lib/messages.ts`) |
| 안내 문구 | `.notice`, `.disclaimer` | 정보 갈래의 엷은 파랑 상자 / 회색 상자에 왼쪽 띠. "일치" 안내 문장은 `.disclaimer`로 결과 바로 아래 |
| 주소와 해시 | `.addr`, `.addr-copy`, `code` | 앞 4자 … 뒤 4자를 고정폭 글자의 회색 상자에. 누르면 전체 복사, 옆에 "탐색기" 링크 |
| 시각 | `time` | 한국 시각 초까지, 고정폭 숫자, 줄을 바꾸지 않음 |
| 거래 진행 | `.tx-progress`, `.tx-step` | 3절의 표 |
| 주기 띠 | `.strip`, `.cell-filled`, `.cell-outline`, `.legend` | 3절 |
| 단계 (SCR-05) | `.step`, `.step.active`, `.step.locked` | 왼쪽 4px 띠: 지금 단계는 파랑, 잠긴 단계는 점선 + 흐리게 |
| 중복 표시 | `.dup-band` | 노랑 바탕 + 점선 테두리 (SCR-02 머리 아래 자리 그대로) |
| 모의 띠 | `.mock-banner` | 모든 화면 아래에 고정. 노랑 바탕, 검은 굵은 15px 글자, 위에 검은 4px 선, 경고 아이콘. 본문 아래에 띠 높이만큼 여백 |
| 대조 확인서 | `.print-area`, `.cert-table`, `.cert-mock` | 화면에는 숨김, 인쇄 때만 보임. 흑백으로 읽히게 검은 글자와 회색 선만. "◆ 모의 자료 · 개발망에서 모의 자료로 동작 중"을 굵은 검은 상자로 맨 위와 맨 아래에(D-65). 화면의 모의 띠는 인쇄에 나오지 않음 |

## 6. 글꼴과 허락

| 자원 | 받는 곳 | 버전 | 허락 | 쓰는 방법 |
|---|---|---|---|---|
| Pretendard (글꼴) | npm `pretendard` | 1.3.9 (고정) | SIL Open Font License 1.1 | `app/layout.tsx`에서 `pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css`를 들여옴. 글자 범위별 조각(woff2)이라 쓰는 글자의 조각만 받음. `next build`가 글꼴 파일을 `out/_next/static/media`에 복사하므로 정적 배포에서도 바깥 주소(CDN)에 기대지 않음 |
| Neat Icons 무료판 (아이콘) | npm `@neaticons/react` | 2.1.0 (고정) | 꾸러미의 LICENSE.txt: "Neat Icons Free (201 icons) Free for personal and commercial projects. Do not resell or redistribute the icons as an icon set." | `components/Icon.tsx`에서 React 구성 요소로 들여옴 |

Neat Icons 무료 아이콘의 허락(neaticons.com/free-icons, DesignBookmark.com에 실린 자원):

> "The free icons are free for personal and commercial projects: apps, websites, client work, products you sell. Don't resell or redistribute them as an icon set."

이 허락에 맞추려고 정한 것:

- **아이콘 SVG 파일을 저장소에 복사하지 않고 npm 꾸러미에 기댑니다.** SVG 파일 묶음을 저장소에 넣어 두면 "아이콘 묶음으로 다시 나눠 주는 것"으로 읽힐 수 있어 애매하기 때문입니다. 저장소에는 `package.json`의 의존성 한 줄과 아이콘 이름만 있습니다.
- 무료판만 씁니다. 받은 꾸러미의 `meta.json`이 `"edition": "free"`, 아이콘 201개 모두 `"free": true`임을 확인했습니다(열쇠 없이 공개 npm에서 받음). 쓴 아이콘은 모두 이 201개 안에 있습니다.
- 빌드 결과(`out/`)에는 쓴 아이콘만 화면 코드에 섞여 들어갑니다(꾸러미가 `sideEffects: false`). 아이콘 묶음 전체를 따로 내놓지 않습니다.
- 꾸러미의 README는 Neat Icons 전용 저장소(npm.neaticons.com)에서 받으라고 적고 있으나, 무료판 2.1.0은 공개 npm(registry.npmjs.org)에도 같은 이름으로 있어 거기서 받았습니다.

## 7. 바꿀 때

- 색, 크기, 여백은 `app/globals.css`의 `:root` 토큰만 고칩니다. 화면 파일에 색 값을 직접 적지 않습니다.
- 상태와 아이콘의 짝은 `components/Icon.tsx`의 `STATUS_ICON`만 고칩니다. 새 상태를 만들지 않습니다(상태 글자는 4번 탭과 D-53, D-64가 정함).
- 글자, `data-testid`, `data-*` 값은 디자인 때문에 바꾸지 않습니다. 시연 대본 통합 시험(7-3번 탭)이 그 값으로 요소를 찾습니다.

## 8. 움직임

> 2026-12-01 Claude가 정함 〔확인 전〕(사용자 승인: DesignBookmark.com "Motion" 항목의 생각을 우리 CSS로 다시 만들기). 겉모습만 바꾸고 글자, 자료, 동작, 순서, 이름표는 그대로입니다.

움직임은 **무엇이 바뀌었는지 눈이 따라가게 돕는 것**만 둡니다. 꾸밈으로 도는 움직임은 두지 않습니다.

### 8.1 지키는 규칙

1. **화면을 잠그지 않습니다**(4번 탭 3.5절). 움직임은 입력을 막지 않고, 상태가 바뀌는 때나 결과가 보이는 때를 늦추지 않습니다. 결과를 보이기 전에 일부러 기다리는 일은 없습니다.
2. **짧고 부드럽게 멈춥니다.** 150~280ms(400ms를 넘지 않음), 곡선은 ease-out. 되풀이하는 움직임은 "진행 중" 모래시계의 엷은 숨쉬기(투명도만) 하나뿐입니다.
3. **처음 모양도 읽힙니다.** 나타나는 움직임은 투명도 0이 아니라 0.3~0.5에서 시작해, 움직이는 동안에도 글자와 상태를 읽을 수 있습니다. 키프레임은 `from`만 적어 움직임이 꺼지면 바로 평소 모양입니다.
4. **상태는 여전히 아이콘 + 글자 + 모양**입니다(3절). 움직임이나 색이 글자를 대신하지 않습니다.
5. **움직이지 않는 것**: 모의 띠(늘 같은 자리, 같은 모양), "일치" 안내 문장(`.disclaimer`), 오류 문구(`.alert-error`, `ErrorText`), 대조 확인서(인쇄). 안내 문장은 결과와 같은 때에 그대로 보입니다(결과만 움직임).
6. **움직임 줄이기 설정**(`prefers-reduced-motion: reduce`)이면 모든 `animation`과 `transition`을 끄고(`none !important`), 누름·마우스 올림의 위치 바뀜도 끕니다. 인쇄(`@media print`)도 같습니다.
7. 바깥 움직임 꾸러미는 쓰지 않습니다. 모두 `app/globals.css`의 CSS이고, 새 의존성은 없습니다.

### 8.2 토큰 (`app/globals.css`의 `:root`)

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--dur-1` | 150ms | 마우스 올림·누름, 색 바뀜 (단추, 표의 줄, 고르는 칸, 주소 상자) |
| `--dur-2` | 200ms | 나타남(펼친 칸, 결과, 거래 진행 칸), 메뉴의 고른 표시, 주기 띠의 처음 나타남 |
| `--dur-3` | 280ms | 단계를 잇는 선이 차오름, 완료 표시가 톡 튐, 칸 채움, 바뀐 숫자, 접힌 영역의 높이 |
| `--dur-breathe` | 1.6s | 진행 중 모래시계의 숨쉬기 (유일한 되풀이) |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | 거의 모든 움직임 |
| `--ease-pop` | `cubic-bezier(0.3, 1.3, 0.6, 1)` | 아주 조금 넘었다가 멈춤: 완료 표시, 대조 결과, 칸 채움 |

키프레임: `ppr-fade-in`, `ppr-rise-in`(4px 위에서 내려옴), `ppr-menu-in`, `ppr-pop-in`(0.9배에서 커짐), `ppr-num-in`(숫자가 아래에서 올라옴), `ppr-cell-fill`(빈 칸에서 채운 칸으로 커짐), `ppr-breathe`.

### 8.3 어디에 무엇을

| 생각을 얻은 DesignBookmark "Motion" 항목 | 우리 화면 | 움직임 | 클래스·자리 |
|---|---|---|---|
| Step progress | 거래 진행 "서명 기다림 → 전송함 → 확정됨" (`components/TxProgress.tsx`) | 진행 칸이 나타남, 다음 단계에 닿으면 잇는 선이 왼쪽부터 차오름(진행 중 파랑, 끝남 초록, 멈춤 빨강), 글자색이 부드럽게 바뀜, 끝난 단계의 확인·멈춘 단계의 엑스가 한 번 톡 튐, 진행 중 모래시계는 엷게 숨쉼 | `.tx-progress`, `.tx-step::before`, `.tx-mark .icon` |
| Loading to success | SCR-03 대조 결과(`verify-result`), SCR-09·SCR-08 묶음 대조 결과(`BundleResult`), SCR-02 다시 계산 결과, SCR-05 올리기 결과 | 결과 표시가 짧게 커지며 나타남. 안내 문장은 움직이지 않고 같은 때에 보임 | `.verdict`(새 결과마다 `key`로 다시 붙임), `.result-in`, `.result-in .badge` |
| Stat card | SCR-02 요약 카드의 기록 수(`summary-count`) | 이 탭에서 지난번에 본 값과 다르면 새 값이 아래에서 올라옴. 숫자를 세어 올리지 않음(중간의 틀린 숫자가 보이지 않게) | `.big.num-changed` |
| (주기 띠 채움, 사용자 요청) | SCR-02 주기 띠(`components/PeriodStrip.tsx`) | 지난번에 본 띠에서 "기록 없음 → 기록됨"으로 바뀌었거나 새로 채워진 채 나타난 칸만 빈 칸에서 채운 칸으로 커짐. 처음 열 때는 칸마다 움직이지 않고 띠 전체가 한 번 엷게 나타남(200ms) | `.cell-new`, `.strip-cells` |
| Expand card | 규칙 밖 기록(`details`), 약속 변경·소개 고치기·정정할 기록 영역, 확인 상자(승인, 전달함, 열쇠), 지갑 고르기 창 | 접힌 영역은 높이와 투명도가 부드럽게 바뀜(브라우저의 `details` 그대로라 키보드·누름이 같음). 나타나는 칸은 4px 위에서 내려오며 나타남 | `details.out-of-rule::details-content`, `.reveal`, `.confirm-box`, `.wallet-menu` |
| Segmented control / Tab pill | 역할 메뉴(`role-menu`), 정렬·종류 고르는 칸 | 고른 메뉴로 바꾸면 바탕·테두리·아래 2px 표시가 부드럽게 옮겨 옴. 고르는 칸은 그대로 `select`이고 마우스를 올리거나 초점이 가면 테두리와 바탕이 부드럽게 바뀜 | `.menu-item`, `.menu-item.active`, `select` |
| (그 밖) | 단추, 표의 줄, 주소 상자, 파일 고르기 단추, 주기 칸 | 색이 150ms로 바뀜, 단추를 누르면 1px 내려앉음 | `.btn`, `table.list tbody tr`, `.addr-copy code`, `.cell` |

- "지난번에 본 값"은 `lib/useSeenChange.ts`가 그 브라우저 탭의 sessionStorage에 적어 둔 값(자산 주소·항목별 채운 주기 번호, 기록 수)입니다. 모두 체인에 공개된 값이고 서버로 보내지 않습니다. 처음 보는 자산이면 비교할 값이 없어 움직이지 않고, 저장이 막혀 있으면 움직임만 빠집니다. 화면의 글자와 상태는 이 값과 상관없이 같습니다.
- **DesignBookmark.com의 항목은 생각(무엇을 어떻게 움직일지)만 얻었습니다.** 그쪽의 코드, 파일, 꾸러미는 하나도 복사하거나 들여오지 않았고, 위의 CSS와 `lib/useSeenChange.ts`는 이 저장소에서 새로 쓴 것입니다.

### 8.4 바꿀 때

- 길이와 곡선은 `:root`의 움직임 토큰만 고칩니다. 400ms를 넘기지 않습니다.
- 새 움직임을 더할 때도 8.1절의 규칙을 지키고, 시연 대본 통합 시험(`pnpm e2e`)과 권장 화면 시험이 그대로 통과하는지 봅니다. 움직임 때문에 시험이 흔들리면 시험이 아니라 움직임을 고칩니다(짧게 하거나 그 상태에서 빼기).
