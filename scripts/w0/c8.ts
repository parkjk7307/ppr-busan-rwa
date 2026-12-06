import { fetchMaybeAttestation } from 'sas-lib';
import { COMMITMENT } from '../lib/env';
import { addSigner, C3_RECORD, createRecordWithExpiryFallback, describeError, w0Asset } from './fixture';
import type { Check, W0Row } from './types';

export const check: Check = async (ctx) => {
  const base = {
    no: '8',
    what: '서명자 목록에 holder-2를 더하고, holder-2가 3번과 같은 자산·항목·판·주기로 기록을 만듦. 서명자 목록 바꾸기 명령의 이름과 인자',
    expected: '고유 번호에 서명자가 들어가 주소가 달라 따로 만들어짐',
    chk: 'CHK-T12, T02',
  };
  const people: W0Row = {
    no: '8-사람', what: 'Phantom이 납부자가 남인 거래에 자기 서명만 넣어 돌려주는가(지갑의 부분 서명)',
    expected: '자기 서명만 넣어 돌려줌', actual: '자동으로 볼 수 없음. 사람이 지갑 창으로 확인(확인 시점: P3 W6-1)', verdict: '사람 확인', chk: 'CHK-T02',
  };
  const fail = (m: string): W0Row[] => [{ ...base, actual: `확인 못 함: ${m}`, verdict: '다름' }, people];
  try {
    if (!ctx.firstRecord) throw new Error('앞 확인(3번) 결과 없음');
    const [h1, h2] = ctx.holders;
    await addSigner(ctx, h1.address);
    await addSigner(ctx, h2.address);
    const input = { asset: w0Asset(ctx.runId, C3_RECORD.tag), item: C3_RECORD.item, version: C3_RECORD.version, period: C3_RECORD.period, correction: C3_RECORD.correction, holder: h2 };
    const r = await createRecordWithExpiryFallback(ctx, input);
    const acc = await fetchMaybeAttestation(ctx.rpc, r.attestation, { commitment: COMMITMENT });
    const signerOk = acc.exists && acc.data.signer === h2.address;
    const first = ctx.firstRecord?.address;
    const differ = first !== undefined && first !== r.attestation;
    const noteSigners = ctx.notes.filter((n) => n.startsWith('서명자 목록 바꾸기 명령'));
    const actual = [
      `holder-1의 3번 기록 주소 ${first ?? '(없음)'}, holder-2의 기록 주소 ${r.attestation}(거래 ${r.signature}), 달라서 따로 만들어짐 ${differ}, 저장된 서명자=holder-2 ${signerOk}`,
      `서명자 목록 바꾸기: ${noteSigners.length ? noteSigners.join(' / ') : '(이번 실행에서 목록이 이미 있어 명령을 보내지 않음. 이름과 인자: sas-lib getChangeAuthorizedSignersInstruction({payer, authority(발급 권한 주인=admin), credential, signers: Address[] 목록 전체}))'}`,
      '서명자 목록의 최대 길이: 알 수 없음(sas-lib 1.0.10의 형식과 오류 목록에 한도가 없고, 한도를 재려면 체인에 서명자를 계속 더해야 해서 하지 않음)',
    ].join('; ');
    return [{ ...base, actual, verdict: differ && signerOk ? '같음' : '다름' }, people];
  } catch (e) {
    return fail(describeError(e));
  }
};
