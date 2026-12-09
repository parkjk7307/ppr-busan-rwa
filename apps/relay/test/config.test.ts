/** 설정 읽기와 서버 기록 가리기(P2 최종 검토, D-51) */
import { describe, it, expect } from 'vitest';
import { loadConfig, redactText, redactUrl } from '../src/config';

describe('SITE_ORIGIN', () => {
  it('쉼표로 여럿: 서명 글의 사이트는 첫 번째, CORS 허용 목록은 전부(앞뒤 공백·빈 칸 무시)', () => {
    const c = loadConfig({ SITE_ORIGIN: 'http://localhost:3000, https://ppr.example ,' });
    expect(c.siteOrigin).toBe('http://localhost:3000');
    expect(c.siteOrigins).toEqual(['http://localhost:3000', 'https://ppr.example']);
  });
  it('없으면 http://localhost:3000 하나', () => {
    const c = loadConfig({});
    expect(c.siteOrigin).toBe('http://localhost:3000');
    expect(c.siteOrigins).toEqual(['http://localhost:3000']);
  });
});

describe('HANDOFF_DIR(P4-17)', () => {
  it('없으면 RELAY_DB의 폴더 아래 handoffs, 있으면 그 값', () => {
    expect(loadConfig({ RELAY_DB: '/srv/ppr/relay.sqlite' }).handoffDir).toBe('/srv/ppr/handoffs');
    expect(loadConfig({ RELAY_DB: '/srv/ppr/relay.sqlite', HANDOFF_DIR: '/var/ppr/box' }).handoffDir).toBe('/var/ppr/box');
    expect(loadConfig({}).handoffDir.replace(/\\/g, '/')).toMatch(/apps\/relay\/data\/handoffs$/);
  });
});

describe('RELAY_HOST(라이브 배포)', () => {
  it('없으면 127.0.0.1(내 컴퓨터만), 있으면 그 값(컨테이너에서 0.0.0.0)', () => {
    expect(loadConfig({}).host).toBe('127.0.0.1');
    expect(loadConfig({ RELAY_HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
  });
});

describe('redactText', () => {
  it('글 안의 접속 주소는 프로토콜과 호스트만 남기고(경로·물음표 뒤를 지움) 나머지 글은 그대로', () => {
    const s = redactText('시작 실패: fetch failed (https://rpc.example.com/v2/PATHKEY?api-key=SECRET123) 그리고 wss://x.example:8900/?token=T0K');
    expect(s).not.toMatch(/SECRET123|PATHKEY|api-key|T0K/);
    expect(s).toContain('시작 실패: fetch failed (https://rpc.example.com/…) 그리고 wss://x.example:8900/…');
  });
  it('주소가 없으면 그대로, redactUrl은 그대로 동작', () => {
    expect(redactText('그냥 오류')).toBe('그냥 오류');
    expect(redactUrl('http://127.0.0.1:8899')).toBe('http://127.0.0.1:8899/…');
  });
});
