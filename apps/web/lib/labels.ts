/** 화면이 코드(자산 종류, 항목)를 쉬운 말로 바꾸는 두 함수. 글자는 COPY.common에서 가져옴(M-4: 화면마다 따로 두지 않음). */
import { COPY, t } from './copy';

export const typeName = (n: number): string => COPY.common.assetTypes[n as keyof typeof COPY.common.assetTypes] ?? String(n);
export const itemName = (n: number): string => COPY.common.items[n as keyof typeof COPY.common.items] ?? String(n);

/** 정정 사유 1~3의 쉬운 말(5번 1.2절 CORRECTION_REASON). 등록부가 정정 기록에 1~3만 받으므로(check_record_args) 그 밖의 값은 null(보이지 않음) */
export const correctionReasonName = (n: number): string | null =>
  COPY.common.correctionReasons[n as keyof typeof COPY.common.correctionReasons] ?? null;

/** 실적 기간 한 줄(SCR-01 결과 칸, SCR-04 자산 줄). 등록한 날(0일)은 "0일째" 대신 오늘(SCR-02 heroToday와 같은 갈래, D 최종 검토 M-5) */
export const runningLine = (days: number): string => (days > 0 ? t(COPY.scr01.periodRunning, { days }) : COPY.scr01.periodToday);
