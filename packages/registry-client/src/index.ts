/**
 * 등록부 프로그램(2판, ADR-0006)의 kit 형식 클라이언트.
 * - generated/: Anchor IDL(target/idl/registry.json)에서 Codama가 만든 코드. 손으로 고치지 않음(`pnpm gen:client`).
 * - pdas.ts: 주소 계산(config2Pda, issuer2Pda, asset2Pda, docCounterPda, authorityPda, linkPda, attesterPda, programDataPda)과 계정 크기·걸러 읽기 값(잇기 계정 포함).
 * - v1/(`@ppr/registry-client/v1`): 아직 2판으로 옮기지 않은 코드가 쓰는 1판 고정 사본(DECISIONS D-C1-3). Task C3·M1이 지운다.
 */
export * from './generated';
export * from './pdas';
