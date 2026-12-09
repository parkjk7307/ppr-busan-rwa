import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPY, t } from '../lib/copy';
import { FORBIDDEN_WORDS, JARGON_WORDS, REPLACED_WORDS } from '../lib/copy-rules';
import { runningLine } from '../lib/labels';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..');
const repoRoot = join(webRoot, '..', '..');

/** COPY의 모든 글자와 그 열쇠 경로 */
function leaves(node: unknown, path: string[] = []): { path: string; text: string }[] {
  if (typeof node === 'string') return [{ path: path.join('.'), text: node }];
  if (node && typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => leaves(v, [...path, k]));
  }
  throw new Error(`COPY에 글자가 아닌 값: ${path.join('.')}`);
}

/** 주석을 뺀 코드. `//`는 줄 처음이거나 `:` 뒤가 아닐 때만 주석으로 봄(`http://`의 뒤를 지우지 않게) */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const all = leaves(COPY);
/** 디자인 다시 짜기(D 단계)에서 해요체·새 말로 다시 쓴 묶음. 화면 작업마다 더함(계획 S2) */
const REFRESHED = ['common', 'menu', 'status', 'tx', 'errors', 'ui', 'scr01', 'scr02', 'scr03', 'verify', 'scr09', 'scr05', 'scr04', 'scr07', 'scr06', 'scr08', 'handoff', 'help', 'account', 'market', 'sourcing', 'holder', 'receive', 'check', 'inbox', 'demo'] as const;
const refreshed = leaves(Object.fromEntries(REFRESHED.map((k) => [k, COPY[k]])));
const outsideHelp = leaves(Object.fromEntries(Object.entries(COPY).filter(([k]) => k !== 'help')));

describe('화면의 말(설계서 6.1절, 계획의 공통 규칙)', () => {
  it('REFRESHED는 certificate를 뺀 COPY의 모든 묶음이다(D 최종 검토 I-1: help도 해요체·새 말)', () => {
    // certificate는 제목·맨 아래 문장을 docs 글자 그대로 두는 대조 확인서(7-1번 15.4절). 옛 낱말은 아래 따로 봄(M-6)
    const want = Object.keys(COPY).filter((k) => k !== 'certificate').sort();
    expect([...REFRESHED].sort()).toEqual(want);
  });

  it('도움말의 앞 낱말은 그 화면의 이름이고 원래 용어는 괄호 안(D 최종 검토 I-1, 판정 D-R6)', () => {
    expect(COPY.help.recordStore.startsWith('공개 장부(')).toBe(true);
    expect(COPY.help.recalc.startsWith(`${COPY.scr02.recalc}:`)).toBe(true);
    expect(COPY.help.txNumber.startsWith(`${COPY.scr03.txNumber}(트랜잭션 서명):`)).toBe(true);
    expect(COPY.help.nonce.startsWith(`${COPY.scr05.nonceLabel}(고유 번호, nonce):`)).toBe(true);
    expect(COPY.help.salt.startsWith(`${COPY.scr03.saltLabel}(`)).toBe(true);
    expect(COPY.help.fingerprint.startsWith('지문(해시):')).toBe(true);
    expect(COPY.help.idFingerprint.startsWith(`${COPY.scr04.reviewIdHash}(`)).toBe(true);
    // "기록 번호"는 기록 주소의 화면 이름(D-210, scr05.recordAddress)이라 확인 번호(nonce)의 도움말에 쓰지 않음
    expect(COPY.scr05.recordAddress).toBe('기록 번호');
    expect(COPY.help.nonce).not.toContain('기록 번호');
    // 바꾸기 표의 남은 낱말: 대조 → 맞춰 보기(화면 이름 "대조 코드"는 그대로), 해시는 괄호 안에만
    const help = leaves(COPY.help);
    expect(help.filter((l) => /대조(?! 코드)/.test(l.text)).map((l) => l.path)).toEqual([]);
    expect(help.filter((l) => l.text.replace(/\([^)]*\)/g, '').includes('해시')).map((l) => l.path)).toEqual([]);
    expect(COPY.help.phantomDevnet.endsWith('Solana Testnet이 아니에요.')).toBe(true);
  });

  it('대조 확인서의 칸 이름은 화면과 같은 새 말(D 최종 검토 M-6, 판정 D-R7). 제목·맨 아래 문장·모의 줄은 그대로', () => {
    expect(COPY.certificate.chainTime).toBe('공개 장부 시각');
    expect(COPY.certificate.colRecord).toBe(COPY.scr05.recordAddress);
    expect(COPY.certificate.colPeriod).toBe('기간');
    expect(COPY.certificate.explorer).toBe('공개 장부에서 자산 보기');
    const cert = leaves(COPY.certificate);
    expect(cert.flatMap((l) => REPLACED_WORDS.filter((w) => l.text.includes(w)).map((w) => `${l.path}: ${w}`))).toEqual([]);
  });

  it('등록한 날은 "0일째" 대신 오늘(D 최종 검토 M-5, SCR-02 heroToday와 같은 갈래)', () => {
    expect(runningLine(0)).toBe(COPY.scr01.periodToday);
    expect(runningLine(0)).not.toContain('0일째');
    expect(runningLine(3)).toBe('3일째 기록 중');
    expect(COPY.scr01.periodToday).toBe('오늘부터 기록 중');
  });

  it('위쪽 틀의 Phantom 안내는 "이게 뭐예요?"가 아닌 제 이름(D 최종 검토 M-2: 화면 하나에 "이게 뭐예요?" 한 곳)', () => {
    expect(COPY.common.phantomGuide).toBe('Phantom 설정 방법');
    expect(COPY.common.phantomGuide).not.toBe(COPY.ui.whatIsThis);
  });

  it('COPY에 글자가 있다', () => {
    expect(all.length).toBeGreaterThan(100);
    for (const l of all) expect(l.text.trim().length, l.path).toBeGreaterThan(0);
  });

  it('금지어 목록이 계획의 목록 그대로다', () => {
    expect([...FORBIDDEN_WORDS]).toEqual(['우량', '안전', '적합', '인증', '보증', '점수', '등급', '신뢰도', '총점', '별점']);
    expect([...JARGON_WORDS]).toEqual(['nonce', '해시', '체인', '서명자', '블록', '트랜잭션', '고유 번호', '증명 규격', '발급 권한', '판정기', 'PDA', 'lamport', 'attestation', 'RPC', '스키마']);
  });

  it('옛 낱말 목록이 계획의 목록 그대로다(D Task 1)', () => {
    expect([...REPLACED_WORDS]).toEqual(['기록 저장소', '증빙 묶음', '원본 대조', '접촉', '거래 번호', '기록 주소', '주기', '규칙 밖', '다시 계산', '불일치', '기록 올리기', '공개 기록 사이트', '실적 기간', '지갑 연결']);
  });

  it('새로 쓴 묶음은 해요체(합니다체로 끝나지 않음, D Task 1)', () => {
    expect(refreshed.length).toBeGreaterThan(50);
    const hits = refreshed.filter((l) => /니다[.?]?$/.test(l.text)).map((l) => `${l.path}: ${l.text}`);
    expect(hits).toEqual([]);
  });

  it('새로 쓴 묶음에 옛 낱말이 글자 일부로도 없다(D Task 1)', () => {
    const hits = refreshed.flatMap((l) => REPLACED_WORDS.filter((w) => l.text.includes(w)).map((w) => `${l.path}: ${w}`));
    expect(hits).toEqual([]);
  });

  it('공통 말(D Task 1): 로그인하기, 모의 띠, 처리 번호, 이게 뭐예요', () => {
    expect(COPY.common.connectWallet).toBe('로그인하기');
    expect(COPY.common.disconnectWallet).toBe('로그아웃');
    expect(COPY.common.openExplorer).toBe('공개 장부에서 보기');
    expect(COPY.tx.stages).toEqual({ awaitingSignature: '서명을 기다려요', sent: '보냈어요', confirmed: '확정됐어요', failed: '실패했어요' });
    expect(COPY.ui).toEqual({
      back: '뒤로', next: '다음', close: '닫기', whatIsThis: '이게 뭐예요?', stepOf: '{of}단계 중 {n}단계', copy: '복사', copied: '복사했어요',
      feeNote: '나가는 돈은 없어요. 수수료는 서비스가 내요.', publicNote: '누구나 볼 수 있는 건 지문과 시각뿐이에요.', reading: '공개 장부에서 읽고 있어요',
      leaveOk: "다른 화면으로 가도 기록은 계속 남아요. 결과는 '내가 남긴 기록'에서 볼 수 있어요.", kstShort: '한국 시각',
      steps: '단계', progressLabel: '진행', // D Task 2(단계 흐름의 단계 목록·진행 막대 이름)
    });
  });

  it('기간 띠의 말(D Task 2, scr02.strip*)은 해요체이고 옛 낱말이 없다', () => {
    const strip = all.filter((l) => l.path.startsWith('scr02.strip') && l.path !== 'scr02.stripTitle');
    expect(strip.map((l) => l.path).sort()).toEqual([
      'scr02.stripAxisEnd', 'scr02.stripAxisMonth', 'scr02.stripAxisStart', 'scr02.stripCellLabel', 'scr02.stripEndedOf',
      'scr02.stripEvery', 'scr02.stripOpen', 'scr02.stripRecorded', 'scr02.stripTrackLabel',
    ]);
    expect(strip.filter((l) => /니다[.?]?$/.test(l.text))).toEqual([]);
    expect(strip.flatMap((l) => REPLACED_WORDS.filter((w) => l.text.includes(w)).map((w) => `${l.path}: ${w}`))).toEqual([]);
    expect(COPY.scr02.stripEndedOf).toBe('끝난 {ended}번 중 {count}번 기록');
  });

  it('SCR-02의 정한 문장(D Task 4): 뜻 그대로 해요체·새 말, 직접 확인하기 결과 문장(설계서 7절)', () => {
    expect(COPY.scr02.duplicateBand).toBe('같은 식별값으로 등록된 자산이 {count}건 더 있어요');
    expect(COPY.scr02.commitmentNotice).toBe('바꾸기 전에 남긴 기록은 바꾸기 전의 약속으로 세요.');
    expect(COPY.scr02.introCaveat).toBe('보유자가 직접 쓴 글이에요. 이 서비스는 글의 내용을 확인하지 않았어요.');
    expect(COPY.scr02.recalcSame).toBe('화면의 숫자와 같아요');
    // "같아요"의 안내: 숫자가 같다는 뜻이지 기록 내용이 사실이라는 뜻은 아님
    expect(COPY.scr02.recalcCaveat).toContain('같다는 뜻');
    expect(COPY.scr02.recalcCaveat).toContain('사실이라는 뜻은 아니에요');
    // 다를 때는 공개 장부의 값이 기준이라고 분명하게(시안의 부드러운 문장보다 한 단계 분명하게)
    expect(COPY.scr02.recalcDiffLead).toBe('공개 장부에서 다시 센 값이 화면과 달라요. 공개 장부의 값이 기준이에요.');
    expect(COPY.scr02.contactLock).toBe('보내기 전에 지갑으로 본인 확인을 한 번 해요. 돈은 나가지 않아요.');
    expect(COPY.scr02.stripTitle).toBe('기간마다 기록했는지');
    expect(t(COPY.scr02.heroDays, { days: 138 })).toBe('138일째 기록을 쌓고 있어요');
    // 가짜 진행 숫자("25건 중 N건") 없음(DR-07)
    expect(leaves(COPY.scr02).filter((l) => /건 중/.test(l.text))).toEqual([]);
  });

  it('SCR-02가 쓰는 전달함 말(handoff의 SCR-02 몫, D Task 4)은 해요체이고 옛 낱말이 없다', () => {
    const keys = ['option', 'optionHint', 'keyChecking', 'keyDownload', 'keyNote', 'keyNeedDownload', 'keyDownloaded', 'keyReuse', 'keyUnavailable', 'keyMissingNow', 'signCheckUnavailable', 'signFailed'] as const;
    const texts = keys.map((k) => ({ path: `handoff.${k}`, text: COPY.handoff[k] }));
    expect(texts.filter((l) => /니다[.?]?$/.test(l.text)).map((l) => l.path)).toEqual([]);
    expect(texts.flatMap((l) => REPLACED_WORDS.filter((w) => l.text.includes(w)).map((w) => `${l.path}: ${w}`))).toEqual([]);
  });

  it('COPY의 모든 글자(도움말 포함)에 금지어가 글자 일부로도 없다', () => {
    const hits = all.flatMap((l) => FORBIDDEN_WORDS.filter((w) => l.text.includes(w)).map((w) => `${l.path}: ${w}`));
    expect(hits).toEqual([]);
  });

  it('도움말 밖의 글자에 원래 용어가 없다', () => {
    const hits = outsideHelp.flatMap((l) =>
      JARGON_WORDS.filter((w) => l.text.toLowerCase().includes(w.toLowerCase())).map((w) => `${l.path}: ${w}`));
    expect(hits).toEqual([]);
  });

  it('도움말은 원래 용어를 쉬운 말과 함께 쓴다(원래 용어는 괄호 안)', () => {
    const help = leaves(COPY.help);
    for (const l of help) {
      for (const w of JARGON_WORDS) {
        if (!l.text.includes(w)) continue;
        // 원래 용어가 나오면 그 앞에 쉬운 말이 있다(글이 원래 용어로 시작하지 않음)
        expect(l.text.startsWith(w), `${l.path}: ${w}`).toBe(false);
      }
    }
  });

  it('COPY의 모든 글자가 화면-용어집.md "P3 화면" 절에 `글자` 꼴(표 칸의 화면의 말)로 그대로 있다({name} 자리 포함)', () => {
    const glossary = readFileSync(join(repoRoot, '화면-용어집.md'), 'utf8');
    const start = glossary.indexOf('## P3 화면');
    expect(start).toBeGreaterThan(-1);
    const p3 = glossary.slice(start);
    // 파일 어디에든 글자가 들어 있으면 되는 것이 아니라(짧은 글자 "없음"·"대기"는 아무 데나 있음), 백틱으로 감싼 칸 글자 그대로여야 함
    const missing = all.filter((l) => !p3.includes('`' + l.text + '`')).map((l) => `${l.path}: ${l.text}`);
    expect(missing).toEqual([]);
  });

  it('자리 표시는 ASCII 열쇠 {name} 꼴만 쓴다(PF-1)', () => {
    for (const l of all) {
      const braces = l.text.match(/\{[^}]*\}/g) ?? [];
      for (const b of braces) expect(b, l.path).toMatch(/^\{[A-Za-z][A-Za-z0-9]*\}$/);
    }
  });

  it('app/와 components/의 .ts·.tsx에는 (주석을 빼고) 한글이 없다', () => {
    const files: string[] = [];
    const walk = (d: string) => {
      if (!existsSync(d)) return;
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name)) files.push(p);
      }
    };
    walk(join(webRoot, 'app'));
    walk(join(webRoot, 'components'));
    const hits = files.filter((f) => /[가-힣]/.test(stripComments(readFileSync(f, 'utf8'))));
    expect(hits).toEqual([]);
  });

  it('시각을 보이는 표의 칸 머리에는 한국 시각 표시가 붙는다(받은 연락 요청의 받은 때, M-6. 2판 M2: 보낸 요청은 내 소싱으로 옮김)', () => {
    const src = readFileSync(join(webRoot, 'app/holder/requests/page.tsx'), 'utf8');
    expect(src).toContain('{`${COPY.inbox.receivedAt} ${COPY.common.kst}`}');
  });

  it('문서별 대조 줄(2판 M2 CheckRows)은 공개 장부에 남은 때를 기록이 있을 때만 보인다(없는 시각을 지어내지 않음, CR-6)', () => {
    const src = readFileSync(join(webRoot, 'components/CheckRows.tsx'), 'utf8');
    expect(src).toContain('r.createdAt !== null ? ` · ${t(COPY.receive.recordedAt, { time: formatKst(r.createdAt) })}` : \'\'');
  });

  it('약속 변경에서 바꾼 것이 없으면 보이는 글(scr04.changeSame, 최종 검토 CR-1)', () => {
    expect(COPY.scr04.changeSame).toContain('지금 약속과 같');
  });

  it('주석 빼기는 주소의 // 뒤를 지우지 않는다', () => {
    expect(stripComments("const u = 'http://127.0.0.1:8899/한글'; // 주석")).toContain('한글');
    expect(stripComments("const u = 'https://x.io'; // 주석")).not.toContain('주석');
    expect(stripComments('// 첫 줄 주석\nconst a = 1;')).not.toContain('주석');
    expect(stripComments('/* 여러\n줄 */ const b = 2;')).not.toContain('여러');
  });

  it('"일치"의 안내 문장은 기록 당시와 사실을 말한다', () => {
    expect(COPY.verify.matchCaveat).toContain('기록 당시');
    expect(COPY.verify.matchCaveat).toContain('사실');
  });

  it('SCR-03 영수증의 말(D Task 5, 시안 3): 다름의 한 줄과 자주 달라지는 까닭, 맞춰 본 때는 없음(기기 시계, DR-19)', () => {
    expect(COPY.scr03.matchSay).toBe('기록 당시의 그 파일과 같아요');
    expect(COPY.scr03.mismatchSay).toBe('기록 당시의 파일과 달라요');
    expect(COPY.scr03.verifyTitle).toBe('받은 원본이 그 파일인지 맞춰 볼까요?');
    expect(COPY.scr03.lockNote).toBe('넣은 파일은 이 기기 밖으로 나가지 않아요.');
    expect(COPY.scr03.again).toBe('다른 파일 맞춰 보기');
    expect([COPY.scr03.why1, COPY.scr03.why2, COPY.scr03.why3]).toHaveLength(3);
    expect(leaves(COPY.scr03).filter((l) => /맞춰 본 때/.test(l.text))).toEqual([]);
    expect(COPY.scr09.title).toBe('받은 증빙 꾸러미로 한 번에 맞춰 보기');
  });

  it('SCR-05 단계 흐름의 말(D Task 6, 시안 2): 서명 단추·건너뛰기·남기는 중, 알릴 수 없는 약속 없음(DR-18)', () => {
    expect(COPY.scr05.signButton).toBe('지갑으로 서명하기');
    expect(COPY.scr05.fileSkip).toBe('원본 없이 남길게요');
    expect(COPY.scr05.bundleRequired).toBe('꾸러미를 저장하면 서명할 수 있어요');
    expect(COPY.scr05.confirmNext).toBe('맞아요, 다음');
    expect(COPY.scr05.justEnded).toBe('방금 끝났어요');
    expect(leaves(COPY.scr05).filter((l) => /알려 드려요/.test(l.text))).toEqual([]);
  });

  it('SCR-04·07의 말(D Task 7): 등록 흐름 시작·서명 단추, 보유자 등록 시트, SCR-01 칸 이름 정리', () => {
    expect(COPY.scr04.registerStart).toBe('자산 등록하기');
    expect(COPY.scr04.registerButton).toBe('지갑으로 서명하기');
    expect(COPY.scr04.changeButton).toBe('약속 바꾸기');
    expect(COPY.scr04.introButton).toBe('소개 고치기');
    expect(COPY.scr04.periodSecLabel).toBe('기간 길이(초)');
    expect(COPY.scr07.registerStart).toBe('보유자 등록하기');
    expect(COPY.scr07.registerButton).toBe('지갑으로 서명하기');
    // SCR-04가 더는 쓰지 않는 SCR-01 칸 이름은 지움(D Task 3에서 미룬 정리, D-186)
    expect(Object.keys(COPY.scr01)).not.toContain('colAddress');
    expect(Object.keys(COPY.scr01)).not.toContain('colType');
  });

  it('SCR-06·08의 말(D Task 8): 수락 단추(판정 PF-D8, 옛 낱말 없이), 상태 글이 단추와 같은 말, SCR-08만의 열쇠 보관 안내', () => {
    expect(COPY.scr06.approve).toBe('수락하기');
    expect(COPY.scr06.approveConfirm).toBe('확인하고 수락하기');
    expect(COPY.scr06.reject).toBe('받지 않기');
    expect(COPY.status.approved).toBe('수락함');
    expect(COPY.status.rejected).toBe('받지 않음');
    // 단추 글에 옛 낱말(예: "받아 주기"의 "주기")이 없음
    const buttons = [COPY.scr06.approve, COPY.scr06.approveConfirm, COPY.scr06.reject, COPY.scr06.approveBack, COPY.handoff.uploadButton, COPY.handoff.receiveButton, COPY.handoff.download];
    expect(buttons.flatMap((b) => REPLACED_WORDS.filter((w) => b.includes(w)).map((w) => `${b}: ${w}`))).toEqual([]);
    // 전달 상태 넷: "기한 지남"은 그대로(W7 시험의 말)
    expect(COPY.handoff.state.expired).toBe('기한 지남');
    // SCR-08의 열쇠 보관 안내는 SCR-02의 것(원본 받기를 끄고 보내라는 말)과 따로
    expect(COPY.scr08.keyStoreUnavailable).not.toBe(COPY.handoff.keyUnavailable);
    expect(COPY.scr08.keyStoreUnavailable).not.toContain('원본 받기를 끄');
  });

  it('거래 단계의 열쇠는 정확히 넷이다', () => {
    expect(Object.keys(COPY.tx.stages).sort()).toEqual(['awaitingSignature', 'confirmed', 'failed', 'sent']);
  });

  it('docs가 글자로 정한 문장은 그대로다', () => {
    expect(COPY.scr01.notice).toBe('이 목록은 자산이 좋은지 나쁜지 평가하지 않아요. 누가 언제 무엇을 기록했는지만 보여 줘요.');
    expect(COPY.scr01.empty).toBe('등록된 자산이 없어요');
    expect(COPY.scr01.emptyById).toBe('종류와 식별값을 쓴 모양이 등록할 때와 같아야 해요');
    expect(COPY.scr02.emptyCell).toBe('이 기간에는 기록이 없어요');
    expect(COPY.verify.noDoc).toBe('이 기록에는 원본이 없어요');
    expect(COPY.scr03.noOriginalYet).toBe('원본은 보유자에게서 받아요');
    expect(COPY.common.notRegistered).toBe('이 지갑은 등록돼 있지 않아요');
    expect(COPY.scr05.bundleNotice).toBe('이 파일은 원본과 같아요. 잃으면 이 기록은 다시 맞춰 볼 수 없어요');
    expect(COPY.scr04.registeredNotice).toBe('이 주소나 식별값을 열람자에게 알려 주면 찾아볼 수 있어요');
    expect(COPY.scr06.approveNotice).toBe('수락하면 적은 연락 방법이 이 지갑의 주인에게 보여요');
    expect(COPY.scr08.contactDeleted).toBe('연락 방법은 수락 뒤 7일이 지나 지워졌어요');
    expect(COPY.errors.notListed).toBe('이 지갑은 등록돼 있지 않아 기록을 남길 수 없어요. 운영자에게 등록을 요청해 주세요.');
    expect(COPY.common.mockBanner).toBe('모의 자료로 보여 드리는 화면이에요. 실제 실적이 아니에요.');
    expect(COPY.scr04.commitmentNotice).toContain('이력이 남');
    expect(COPY.scr04.commitmentNotice.startsWith('약속은 바꿀 수 있지만')).toBe(true);
    expect(COPY.help.clock).toContain('모두가 함께 쓰는 기록 장부의 시계');
    expect(COPY.help.phantomDevnet).toContain('Solana Devnet');
  });

  it('SCR-09·대조 확인서: docs가 글자로 정한 말 그대로(4번 SCR-09, 7-1번 15.4절)', () => {
    expect([COPY.verify.match, COPY.verify.mismatch, COPY.verify.notReceived, COPY.verify.noDocShort]).toEqual(['일치', '다름', '원본 못 받음', '원본 없음']);
    expect(COPY.scr09.otherAssetTitle.startsWith('다른 자산의 것')).toBe(true);
    expect(COPY.verify.unreadableFile.startsWith('읽을 수 없는 파일')).toBe(true);
    expect(COPY.verify.certificateButton).toBe('대조 확인서 뽑기');
    expect(COPY.scr02.bundleVerifyLink).toBe('받은 증빙 꾸러미로 한 번에 맞춰 보기');
    expect(COPY.certificate.title).toBe('대조 확인서');
    expect(COPY.certificate.footer).toBe('이 문서는 대조한 사람의 컴퓨터에서 만든 출력물이며, 같은 파일로 누구나 다시 대조할 수 있습니다. 일치는 이 파일이 기록 당시의 그 파일이라는 뜻이고, 파일의 내용이 사실이라는 뜻이 아닙니다.');
    expect(COPY.certificate.mock).toContain('모의');
  });

  it('시험과 화면이 쓰는 열쇠가 있다', () => {
    expect(Object.keys(COPY.menu).sort()).toEqual(['compare', 'holderUploads', 'kycReview', 'scr01', 'scr04', 'scr05', 'scr06', 'scr07', 'scr08', 'sourcing', 'verify']);
    expect(Object.keys(COPY.scr05.fields)).toEqual(['asset', 'version', 'period', 'correction', 'docHash', 'reason']);
    for (const k of ['recorded', 'missing', 'outOfRule', 'valid', 'corrected', 'revokedHolder', 'leakDispute'] as const) {
      expect(COPY.status[k]).toBeTruthy();
    }
    for (const k of ['match', 'mismatch', 'matchCaveat', 'noDoc', 'notInBundle', 'unreadableFile', 'badSalt'] as const) {
      expect(COPY.verify[k]).toBeTruthy();
    }
    expect(COPY.errors.walletRejected).toBeTruthy();
    expect(COPY.errors.serverUnreachable).toBe(COPY.common.serverUnreachable);
    expect(COPY.errors.walletChangedTx).toBeTruthy();
  });
});

describe('t: {name} 자리 채우기', () => {
  it('자리를 값으로 채운다', () => {
    expect(t('{total}건 중 {done}건 읽는 중', { total: 10, done: 3 })).toBe('10건 중 3건 읽는 중');
    expect(t(COPY.scr02.outOfRuleTitle, { count: 2 })).toBe('세지 않은 기록 2건');
  });
  it('같은 자리가 두 번이면 둘 다 채운다', () => {
    expect(t('{a}-{a}', { a: 'x' })).toBe('x-x');
  });
  it('값이 없는 자리는 그대로 둔다(객체의 원형 속성도 쓰지 않음)', () => {
    expect(t('{a} {toString}', {})).toBe('{a} {toString}');
  });
});
