/**
 * @ppr/crypto의 오류(7-1번 7절). 글에는 열쇠·평문·암호문 바이트를 넣지 않고, 아래 원인(cause)도 붙이지 않는다.
 * 화면 문구는 apps/web이 정한다(이 글은 개발자용).
 */

/** 암호문 파일이 `PPR1` ‖ 초기값 12 ‖ 결과(꼬리표 16 포함) 꼴이 아님: 앞 4바이트가 `PPR1`이 아니거나 너무 짧음 */
export class BlobFormatError extends Error {
  constructor(message = '전달함 파일 형식이 아닙니다(PPR1).') {
    super(message);
    this.name = 'BlobFormatError';
  }
}

/** 풀기 실패: AES-256-GCM 꼬리표가 맞지 않음(틀린 파일 열쇠, 바뀐 암호문) 또는 RSA-OAEP로 감싼 열쇠를 풀 수 없음(다른 개인키, 바뀐 값) */
export class DecryptError extends Error {
  constructor(message = '이 열쇠로는 풀 수 없습니다.') {
    super(message);
    this.name = 'DecryptError';
  }
}

/** 열쇠 사본이 RSA 2048비트 RSA-OAEP 개인키(pkcs8)가 아님 */
export class KeyBackupError extends Error {
  constructor(message = '열쇠 사본 파일이 아닙니다(RSA 2048 pkcs8).') {
    super(message);
    this.name = 'KeyBackupError';
  }
}
