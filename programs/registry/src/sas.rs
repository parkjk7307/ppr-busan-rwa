//! 증명 규격(SAS) `create_attestation`·`create_credential`·`create_schema` 명령을 바이트로 직접 만든다(ADR-0001, ADR-0006).
//! 등록부는 SAS의 기록 닫기·서명자 목록 바꾸기·양식 상태 바꾸기 명령을 만들지 않는다(ADR-0006 결정 1, tests/credential.ts가 소스를 찾아 확인).
//! `solana-attestation-service-client` 1.0.9는 solana-program 2.1에 기대어 Anchor 1.2.2의 solana 3.x 타입과 맞지 않으므로 쓰지 않는다(DECISIONS.md D-11).
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;

/// SAS 프로그램 주소(개발망·메인넷 같음, sas-lib `SOLANA_ATTESTATION_SERVICE_PROGRAM_ADDRESS`)
pub const SAS_PROGRAM_ID: Pubkey = pubkey!("22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG");
/// SAS 명령 번호: create_attestation
pub const CREATE_ATTESTATION_DISCRIMINATOR: u8 = 6;
/// SAS 명령 번호: create_credential, create_schema
pub const CREATE_CREDENTIAL_DISCRIMINATOR: u8 = 0;
pub const CREATE_SCHEMA_DISCRIMINATOR: u8 = 1;
/// SAS 계정의 맨 앞 1바이트(계정 종류): 0 발급 권한(Credential), 1 양식(Schema), 2 기록(Attestation). W0 확인 5에서 기록 계정은 2
pub const SAS_SCHEMA_ACCOUNT_KIND: u8 = 1;
/// SAS 양식 계정에서 credential이 있는 자리(종류 1바이트 바로 뒤)
pub const SCHEMA_CREDENTIAL_OFFSET: usize = 1;

/// SAS 기록 계정(Attestation)에서 자료 길이(u32 LE)가 있는 자리(@ppr/core ATTESTATION_OFFSETS.dataLen)
pub const ATTESTATION_DATA_LEN_OFFSET: usize = 97;
/// SAS 기록 계정 주소의 재료: ["attestation", credential, schema, nonce]
pub const ATTESTATION_SEED: &[u8] = b"attestation";
/// 만료 없음(D-08, `@ppr/core` EXPIRY_NONE)
pub const EXPIRY_NONE: i64 = 0;

/// SAS 기록 계정 주소(PDA)
pub fn attestation_pda(credential: &Pubkey, schema: &Pubkey, nonce: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[ATTESTATION_SEED, credential.as_ref(), schema.as_ref(), nonce.as_ref()], &SAS_PROGRAM_ID).0
}

/// 명령 바이트 = 6 ‖ nonce 32 ‖ 자료 길이 u32 LE ‖ 자료 ‖ expiry i64 LE (borsh)
pub fn create_attestation_data(nonce: &Pubkey, data: &[u8], expiry: i64) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + 32 + 4 + data.len() + 8);
    out.push(CREATE_ATTESTATION_DISCRIMINATOR);
    out.extend_from_slice(nonce.as_ref());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    out.extend_from_slice(&expiry.to_le_bytes());
    out
}

/// 계정 순서: payer(쓰기, 서명) · authority(읽기, 서명) · credential · schema · attestation(쓰기) · system_program
pub struct CreateAttestationAccounts {
    pub payer: Pubkey,
    pub authority: Pubkey,
    pub credential: Pubkey,
    pub schema: Pubkey,
    pub attestation: Pubkey,
    pub system_program: Pubkey,
}

pub fn create_attestation_ix(a: &CreateAttestationAccounts, nonce: &Pubkey, data: &[u8], expiry: i64) -> Instruction {
    Instruction {
        program_id: SAS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(a.payer, true),
            AccountMeta::new_readonly(a.authority, true),
            AccountMeta::new_readonly(a.credential, false),
            AccountMeta::new_readonly(a.schema, false),
            AccountMeta::new(a.attestation, false),
            AccountMeta::new_readonly(a.system_program, false),
        ],
        data: create_attestation_data(nonce, data, expiry),
    }
}

fn push_str(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(&(s.len() as u32).to_le_bytes());
    out.extend_from_slice(s.as_bytes());
}

/// 명령 바이트 = 0 ‖ name(u32 길이 ‖ utf8) ‖ signers(u32 개수 ‖ 공개키 32 × n)
pub fn create_credential_data(name: &str, signers: &[Pubkey]) -> Vec<u8> {
    let mut out = vec![CREATE_CREDENTIAL_DISCRIMINATOR];
    push_str(&mut out, name);
    out.extend_from_slice(&(signers.len() as u32).to_le_bytes());
    for k in signers {
        out.extend_from_slice(k.as_ref());
    }
    out
}

/// 계정 순서: payer(쓰기, 서명) · credential(쓰기) · authority(읽기, 서명) · system_program
pub fn create_credential_ix(payer: &Pubkey, credential: &Pubkey, authority: &Pubkey, system_program: &Pubkey, name: &str, signers: &[Pubkey]) -> Instruction {
    Instruction {
        program_id: SAS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*payer, true),
            AccountMeta::new(*credential, false),
            AccountMeta::new_readonly(*authority, true),
            AccountMeta::new_readonly(*system_program, false),
        ],
        data: create_credential_data(name, signers),
    }
}

/// 명령 바이트 = 1 ‖ name ‖ description ‖ layout(u32 길이 ‖ 바이트) ‖ field_names(u32 개수 ‖ 각 글자)
pub fn create_schema_data(name: &str, description: &str, layout: &[u8], field_names: &[String]) -> Vec<u8> {
    let mut out = vec![CREATE_SCHEMA_DISCRIMINATOR];
    push_str(&mut out, name);
    push_str(&mut out, description);
    out.extend_from_slice(&(layout.len() as u32).to_le_bytes());
    out.extend_from_slice(layout);
    out.extend_from_slice(&(field_names.len() as u32).to_le_bytes());
    for f in field_names {
        push_str(&mut out, f);
    }
    out
}

pub struct CreateSchemaAccounts {
    pub payer: Pubkey,
    pub authority: Pubkey,
    pub credential: Pubkey,
    pub schema: Pubkey,
    pub system_program: Pubkey,
}

/// 계정 순서: payer(쓰기, 서명) · authority(읽기, 서명) · credential · schema(쓰기) · system_program
pub fn create_schema_ix(a: &CreateSchemaAccounts, name: &str, description: &str, layout: &[u8], field_names: &[String]) -> Instruction {
    Instruction {
        program_id: SAS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(a.payer, true),
            AccountMeta::new_readonly(a.authority, true),
            AccountMeta::new_readonly(a.credential, false),
            AccountMeta::new(a.schema, false),
            AccountMeta::new_readonly(a.system_program, false),
        ],
        data: create_schema_data(name, description, layout, field_names),
    }
}

/// SAS 소유의 양식 계정(맨 앞 1바이트 = 1)이면 그 양식의 발급 권한(credential, 1~32번째 바이트). 아니면 None
pub fn schema_credential(owner: &Pubkey, account_data: &[u8]) -> Option<Pubkey> {
    if owner != &SAS_PROGRAM_ID || account_data.first() != Some(&SAS_SCHEMA_ACCOUNT_KIND) {
        return None;
    }
    let b: [u8; 32] = account_data.get(SCHEMA_CREDENTIAL_OFFSET..SCHEMA_CREDENTIAL_OFFSET + 32)?.try_into().ok()?;
    Some(Pubkey::new_from_array(b))
}

/// SAS 기록 계정 바이트에서 자료 길이. 짧으면 None
pub fn attestation_data_len(account_data: &[u8]) -> Option<u32> {
    let b = account_data.get(ATTESTATION_DATA_LEN_OFFSET..ATTESTATION_DATA_LEN_OFFSET + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 명령_바이트는_구분값_nonce_길이_자료_만료_순서() {
        let nonce = Pubkey::new_from_array([0x33; 32]);
        let data = [0x44u8; 71];
        let d = create_attestation_data(&nonce, &data, EXPIRY_NONE);
        assert_eq!(d.len(), 1 + 32 + 4 + 71 + 8);
        assert_eq!(d[0], 6);
        assert_eq!(&d[1..33], &[0x33; 32]);
        assert_eq!(&d[33..37], &71u32.to_le_bytes());
        assert_eq!(&d[37..108], &[0x44; 71]);
        assert_eq!(&d[108..116], &[0u8; 8]);
    }

    #[test]
    fn 계정_순서와_쓰기_서명_표시() {
        let k = |b: u8| Pubkey::new_from_array([b; 32]);
        let a = CreateAttestationAccounts { payer: k(1), authority: k(2), credential: k(3), schema: k(4), attestation: k(5), system_program: k(6) };
        let ix = create_attestation_ix(&a, &k(7), &[0u8; 71], 0);
        assert_eq!(ix.program_id, SAS_PROGRAM_ID);
        let metas: Vec<(Pubkey, bool, bool)> = ix.accounts.iter().map(|m| (m.pubkey, m.is_writable, m.is_signer)).collect();
        assert_eq!(
            metas,
            vec![(k(1), true, true), (k(2), false, true), (k(3), false, false), (k(4), false, false), (k(5), true, false), (k(6), false, false)]
        );
    }

    #[test]
    fn create_credential_바이트와_계정() {
        let k = |b: u8| Pubkey::new_from_array([b; 32]);
        let d = create_credential_data("ab", &[k(9)]);
        assert_eq!(d, [vec![0u8, 2, 0, 0, 0, b'a', b'b', 1, 0, 0, 0], vec![9u8; 32]].concat());
        let ix = create_credential_ix(&k(1), &k(2), &k(3), &k(4), "ab", &[k(9)]);
        let metas: Vec<(Pubkey, bool, bool)> = ix.accounts.iter().map(|m| (m.pubkey, m.is_writable, m.is_signer)).collect();
        assert_eq!(metas, vec![(k(1), true, true), (k(2), true, false), (k(3), false, true), (k(4), false, false)]);
    }

    #[test]
    fn create_schema_바이트와_계정() {
        let k = |b: u8| Pubkey::new_from_array([b; 32]);
        let d = create_schema_data("n", "d", &[4, 8], &["x".to_string(), "yz".to_string()]);
        assert_eq!(d, vec![1u8, 1, 0, 0, 0, b'n', 1, 0, 0, 0, b'd', 2, 0, 0, 0, 4, 8, 2, 0, 0, 0, 1, 0, 0, 0, b'x', 2, 0, 0, 0, b'y', b'z']);
        let ix = create_schema_ix(&CreateSchemaAccounts { payer: k(1), authority: k(2), credential: k(3), schema: k(4), system_program: k(5) }, "n", "d", &[4], &[]);
        let metas: Vec<(Pubkey, bool, bool)> = ix.accounts.iter().map(|m| (m.pubkey, m.is_writable, m.is_signer)).collect();
        assert_eq!(metas, vec![(k(1), true, true), (k(2), false, true), (k(3), false, false), (k(4), true, false), (k(5), false, false)]);
    }

    #[test]
    fn 기록_계정의_자료_길이는_97번째_바이트부터() {
        let mut acc = vec![0u8; 181];
        acc[97..101].copy_from_slice(&80u32.to_le_bytes());
        assert_eq!(attestation_data_len(&acc), Some(80));
        assert_eq!(attestation_data_len(&acc[..100]), None);
    }

    #[test]
    fn 양식_계정이면_발급_권한을_돌려준다() {
        let cred = Pubkey::new_from_array([0x33; 32]);
        // SAS Schema 계정: 종류 1 ‖ credential 32 ‖ …
        let mut schema = vec![1u8];
        schema.extend_from_slice(cred.as_ref());
        schema.extend_from_slice(&[0u8; 20]);
        assert_eq!(schema_credential(&SAS_PROGRAM_ID, &schema), Some(cred));
        // SAS 소유가 아님
        assert_eq!(schema_credential(&Pubkey::default(), &schema), None);
        // 다른 종류(기록 2, 발급 권한 0)
        let mut att = schema.clone();
        att[0] = 2;
        assert_eq!(schema_credential(&SAS_PROGRAM_ID, &att), None);
        let mut c = schema.clone();
        c[0] = 0;
        assert_eq!(schema_credential(&SAS_PROGRAM_ID, &c), None);
        // 짧은 계정
        assert_eq!(schema_credential(&SAS_PROGRAM_ID, &schema[..32]), None);
        assert_eq!(schema_credential(&SAS_PROGRAM_ID, &[]), None);
    }

    #[test]
    fn sas_주소는_sas_lib과_같다() {
        assert_eq!(SAS_PROGRAM_ID.to_string(), "22zoJMtdu4tQc2PzL74ZUT7FrwgB1Udec8DdW4yw4BdG");
    }
}
