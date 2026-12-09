/**
 * 문서 올리기 2단계의 샘플 파일(live-demo 브랜치에만, DECISIONS D-LIVE-20, 사용자 결정 2026-12-08). 데모 모드에서만 화면이 씀.
 * "[모의 자료]" 표시가 든 몇 줄의 글을 이 기기에서 만듦(서버로 보내지 않음, 지문만 공개 장부에). 누른 때를 넣어 매번 다른 파일.
 * 회사 이름·금액·실제 식별값은 넣지 않음
 */
import { formatKst } from '@ppr/core';

export function sampleDocFile(p: { asset: string; doc: string; period: string; at: number }): { name: string; bytes: Uint8Array } {
  const text = [
    '[모의 자료] 라이브 데모에서 시험으로 올린 샘플 문서예요. 실제 회사·자산·금액이 아니에요.',
    `자산: ${p.asset}`,
    `문서: ${p.doc}`,
    `기간: ${p.period || '없음'}`,
    `만든 때(한국 시각): ${formatKst(p.at)}`,
    '',
  ].join('\n');
  const safe = p.doc.replace(/[\\/:*?"<>|\s]+/g, '_');
  return { name: `샘플_${safe}_모의.txt`, bytes: new TextEncoder().encode(text) };
}
