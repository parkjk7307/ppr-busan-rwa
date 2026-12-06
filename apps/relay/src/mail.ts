/**
 * 로그인 코드 메일 보내기(ADR-0005). 메일 발송은 이 인터페이스 하나 뒤에 둔다. 지금은 MockMailSender만 있고,
 * 실제 서비스는 이 구현만 바꾼다. 모의 보내기는 아무것도 보내지 않고 코드를 돌려준다(화면이 시연·시험 모드에서만 보임).
 */
export interface MailSender {
  send(to: string, code: string): Promise<{ mockCode?: string }>;
}

export class MockMailSender implements MailSender {
  async send(_to: string, code: string): Promise<{ mockCode?: string }> {
    return { mockCode: code };
  }
}
