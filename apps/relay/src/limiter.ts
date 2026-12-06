import type { Clock } from './clock';

/** 창(기본 1분) 안의 요청 수를 셈. 시각은 주입한 clock(초)을 씀. 본인 확인(auth.ts)과 거래 중계(relay.ts)가 함께 씀 */
export class Limiter {
  private hits = new Map<string, number[]>();
  /** windowSec: 창의 길이(초). 로그인 코드의 이메일별 시간·하루 상한(최종 검토 Minor 2)만 바꿈 */
  constructor(private clock: Clock, private limit: number, private windowSec = 60) {}
  private recent(key: string, now: number): number[] {
    return (this.hits.get(key) ?? []).filter((x) => x > now - this.windowSec);
  }
  /** 이번 요청을 n건으로 세면 한도 안인가(세지는 않음) */
  wouldAllow(key: string, n = 1): boolean {
    return this.recent(key, this.clock.now()).length + n <= this.limit;
  }
  /** 이번 요청을 n건으로 셈 */
  record(key: string, n = 1): void {
    const now = this.clock.now();
    const arr = this.recent(key, now);
    for (let i = 0; i < n; i++) arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.every((x) => x <= now - this.windowSec)) this.hits.delete(k);
  }
  /** 한도 안이면 세고 true, 넘으면 세지 않고 false */
  allow(key: string): boolean {
    if (!this.wouldAllow(key)) return false;
    this.record(key);
    return true;
  }
}
