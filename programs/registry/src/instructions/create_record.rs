use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;

use super::read_issuer;
use crate::errors::RegistryError;
use crate::record::{encode_record_data_v2, record_nonce_v2, RECORD_DATA_LEN_V2};
use crate::sas::{attestation_data_len, attestation_pda, create_attestation_ix, CreateAttestationAccounts, EXPIRY_NONE, SAS_PROGRAM_ID};
use crate::state::{AssetV2, ConfigV2, DocCounter, ASSET_SEED, ATTESTER_SEED, CONFIG_SEED, DOC_SEED, ISSUER_SEED};

/// 정정 사유 0~3(5번 탭 1.2절: 0 정정 아님, 1 입력 실수, 2 원본 교체, 3 기타)
pub const MAX_RECORD_REASON: u8 = 3;

/// 정정 순번과 사유는 짝이 맞아야 함: 정정 0이면 사유 0, 정정 1 이상이면 사유 1~3. 어기면 InvalidRecordData(6011)
pub fn check_record_args(correction: u8, reason: u8) -> Result<()> {
    require!(reason <= MAX_RECORD_REASON, RegistryError::InvalidRecordData);
    require!((correction == 0) == (reason == 0), RegistryError::InvalidRecordData);
    Ok(())
}

/// 순번 규칙(ADR-0006 결정 2). 어기면 SeqMismatch(6016).
/// - 원본(정정 0): `seq == next_seq`(다음 순번만. 건너뛰기·같은 순번 두 번째를 막음)
/// - 정정(≥ 1): `seq < next_seq`(이미 올라간 원본에만)
pub fn check_seq(correction: u8, seq: u32, next_seq: u32) -> Result<()> {
    if correction == 0 {
        require!(seq == next_seq, RegistryError::SeqMismatch);
    } else {
        require!(seq < next_seq, RegistryError::SeqMismatch);
    }
    Ok(())
}

/// 넘겨받은 "바로 앞 정정 기록" 계정에서 검사에 쓰는 것만
pub struct PreviousAccount {
    pub key: Pubkey,
    pub owner: Pubkey,
    /// SAS 기록 계정의 자료 길이(계정이 짧으면 None)
    pub record_len: Option<u32>,
}

/// 정정 순번 `correction`(≥ 1)의 바로 앞 기록(correction − 1)의 SAS 기록 주소. 양식은 정정이 쓰는 양식(앞 기록과 같은 양식)
pub fn previous_record_address(credential: &Pubkey, schema: &Pubkey, asset: &Pubkey, doc_type: u16, seq: u32, correction: u8, holder: &Pubkey) -> Pubkey {
    let nonce = Pubkey::new_from_array(record_nonce_v2(asset, doc_type, seq, correction - 1, holder));
    attestation_pda(credential, schema, &nonce)
}

/// 앞 기록 검사(ADR-0002 ⑧을 2판 자료로).
/// - 정정 0: 앞 기록을 넘기면 InvalidRecordData(6011)
/// - 정정 ≥ 1: 앞 기록이 있어야 하고, SAS가 가진 계정이며 자료 길이가 80, 주소가 `expected()`와 같아야 함. 아니면 MissingPreviousRecord(6015)
pub fn check_previous_record(correction: u8, previous: Option<&PreviousAccount>, expected: impl FnOnce() -> Pubkey) -> Result<()> {
    match (correction, previous) {
        (0, None) => Ok(()),
        (0, Some(_)) => err!(RegistryError::InvalidRecordData),
        (_, None) => err!(RegistryError::MissingPreviousRecord),
        (_, Some(p)) => {
            require!(p.owner == SAS_PROGRAM_ID && p.record_len == Some(RECORD_DATA_LEN_V2 as u32), RegistryError::MissingPreviousRecord);
            require!(p.key == expected(), RegistryError::MissingPreviousRecord);
            Ok(())
        }
    }
}

/// 계정: holder★, payer★(쓰기), config(["config2"]), issuer(["issuer2", holder]), asset(["asset2", …]),
/// doc_counter(쓰기, ["doc", asset, doc_type u16 LE], 첫 기록 때 만듦), attester(["attester"]), credential, schema,
/// attestation(쓰기), sas_program, system_program, previous_attestation(정정일 때만)
#[derive(Accounts)]
#[instruction(doc_type: u16)]
pub struct CreateRecord<'info> {
    pub holder: Signer<'info>,
    /// 기록 계정·문서 카운터의 보증금과 수수료를 냄(중계 서버)
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, ConfigV2>>,
    /// CHECK: 주소는 seeds로 정해지고, 내용(등록부 소유 IssuerV2, 해지 안 됨)은 처리 함수에서 본다
    #[account(seeds = [ISSUER_SEED, holder.key().as_ref()], bump)]
    pub issuer: UncheckedAccount<'info>,
    #[account(seeds = [ASSET_SEED, asset.holder.as_ref(), asset.id_hash.as_ref()], bump)]
    pub asset: Box<Account<'info, AssetV2>>,
    /// 처리 함수의 검사가 실패하면 거래 전체가 되돌려져 새로 만든 카운터도 남지 않는다
    #[account(init_if_needed, payer = payer, space = 8 + DocCounter::INIT_SPACE, seeds = [DOC_SEED, asset.key().as_ref(), &doc_type.to_le_bytes()], bump)]
    pub doc_counter: Box<Account<'info, DocCounter>>,
    /// CHECK: 등록부 PDA ["attester"]. 계정 자료는 없고 CPI에서 서명만 한다(SAS 서명자 목록의 유일한 서명자)
    #[account(seeds = [ATTESTER_SEED], bump)]
    pub attester: UncheckedAccount<'info>,
    /// CHECK: config.credential과 같은지 처리 함수에서 본다. 내용은 SAS가 검사한다
    pub credential: UncheckedAccount<'info>,
    /// CHECK: 원본이면 config.schema와 같은지 처리 함수에서 본다. 정정이면 앞 기록의 양식(앞 기록 주소 검사가 확인). SAS가 credential의 양식인지 검사한다
    pub schema: UncheckedAccount<'info>,
    /// CHECK: 프로그램이 계산한 SAS 기록 주소와 같은지 처리 함수에서 본다. SAS가 만든다
    #[account(mut)]
    pub attestation: UncheckedAccount<'info>,
    /// CHECK: SAS 프로그램 주소와 같은지 처리 함수에서 본다
    pub sas_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: 정정(correction ≥ 1)일 때 바로 앞 순번의 SAS 기록. 주소·소유자·자료 길이를 처리 함수에서 본다. 원본이면 넘기지 않는다
    pub previous_attestation: Option<UncheckedAccount<'info>>,
}

pub fn handle_create_record(ctx: Context<CreateRecord>, doc_type: u16, seq: u32, correction: u8, doc_hash: [u8; 32], reason: u8) -> Result<()> {
    let a = &ctx.accounts;
    let holder = a.holder.key();

    // 1) 등록된 보유자(없으면 NotRegistered)이고 해지되지 않음(IssuerRevoked)
    let issuer = read_issuer(&a.issuer.to_account_info()).ok_or(error!(RegistryError::NotRegistered))?;
    require!(issuer.revoked_at == 0, RegistryError::IssuerRevoked);
    // 2) 자기 자산
    require_keys_eq!(a.asset.holder, holder, RegistryError::NotHolder);
    // 3) 발급 권한은 config.credential. 원본은 지금 양식(config.schema), 정정은 앞 기록의 양식(아래 6에서 확인)
    require_keys_eq!(a.credential.key(), a.config.credential, RegistryError::InvalidSchema);
    let schema = a.schema.key();
    if correction == 0 {
        require_keys_eq!(schema, a.config.schema, RegistryError::InvalidSchema);
    }
    // 4) 정정 순번과 사유는 짝
    check_record_args(correction, reason)?;
    // 5) 순번 규칙(문서 카운터). 기한 검사는 없다(ADR-0006 결정 2)
    check_seq(correction, seq, a.doc_counter.next_seq)?;
    // 6) 정정이면 바로 앞 순번의 기록이 같은 양식으로 체인에 있다
    let asset_key = a.asset.key();
    let previous = a.previous_attestation.as_ref().map(|p| PreviousAccount {
        key: p.key(),
        owner: *p.owner,
        record_len: p.try_borrow_data().ok().and_then(|d| attestation_data_len(&d)),
    });
    check_previous_record(correction, previous.as_ref(), || {
        previous_record_address(&a.credential.key(), &schema, &asset_key, doc_type, seq, correction, &holder)
    })?;

    // 7) nonce와 80바이트 자료는 프로그램이 계산한다(받지 않음). 기록 시각은 체인 시계
    let now = Clock::get()?.unix_timestamp;
    let nonce = Pubkey::new_from_array(record_nonce_v2(&asset_key, doc_type, seq, correction, &holder));
    let data = encode_record_data_v2(&asset_key, doc_type, seq, correction, &doc_hash, reason, now);

    // 8) SAS 프로그램과 기록 주소가 우리가 계산한 것과 같아야 함
    require_keys_eq!(a.sas_program.key(), SAS_PROGRAM_ID, RegistryError::InvalidRecordData);
    require_keys_eq!(a.attestation.key(), attestation_pda(&a.credential.key(), &schema, &nonce), RegistryError::InvalidRecordData);

    // 9) attester PDA 서명으로 SAS create_attestation(만료 0)
    let ix = create_attestation_ix(
        &CreateAttestationAccounts {
            payer: a.payer.key(),
            authority: a.attester.key(),
            credential: a.credential.key(),
            schema,
            attestation: a.attestation.key(),
            system_program: a.system_program.key(),
        },
        &nonce,
        &data,
        EXPIRY_NONE,
    );
    let bump = [ctx.bumps.attester];
    let seeds: &[&[u8]] = &[ATTESTER_SEED, &bump];
    invoke_signed(
        &ix,
        &[
            a.payer.to_account_info(),
            a.attester.to_account_info(),
            a.credential.to_account_info(),
            a.schema.to_account_info(),
            a.attestation.to_account_info(),
            a.system_program.to_account_info(),
            a.sas_program.to_account_info(),
        ],
        &[seeds],
    )?;

    // 10) 문서 카운터: 원본이면 다음 순번으로, 양식은 마지막 원본의 양식
    let counter = &mut ctx.accounts.doc_counter;
    counter.asset = asset_key;
    counter.doc_type = doc_type;
    if correction == 0 {
        counter.next_seq = seq.checked_add(1).ok_or(error!(RegistryError::InvalidRecordData))?;
        counter.schema = schema;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sas::attestation_pda;

    fn code(r: Result<()>) -> Option<u32> {
        match r {
            Ok(()) => None,
            Err(anchor_lang::error::Error::AnchorError(e)) => Some(e.error_code_number),
            Err(e) => panic!("예상 밖 오류: {e:?}"),
        }
    }

    fn k(b: u8) -> Pubkey {
        Pubkey::new_from_array([b; 32])
    }

    #[test]
    fn 정정과_사유는_짝이_맞아야_한다() {
        assert_eq!(code(check_record_args(0, 0)), None);
        assert_eq!(code(check_record_args(0, 2)), Some(6011));
        assert_eq!(code(check_record_args(1, 0)), Some(6011));
        for reason in 1..=3 {
            assert_eq!(code(check_record_args(1, reason)), None);
            assert_eq!(code(check_record_args(7, reason)), None);
        }
        assert_eq!(code(check_record_args(1, 4)), Some(6011));
    }

    #[test]
    fn 원본은_다음_순번만() {
        assert_eq!(code(check_seq(0, 0, 0)), None);
        assert_eq!(code(check_seq(0, 3, 3)), None);
        // 건너뛰기
        assert_eq!(code(check_seq(0, 1, 0)), Some(6016));
        // 같은 순번 두 번째(경쟁에서 진 쪽)
        assert_eq!(code(check_seq(0, 2, 3)), Some(6016));
    }

    #[test]
    fn 정정은_이미_올라간_순번에만() {
        assert_eq!(code(check_seq(1, 0, 1)), None);
        assert_eq!(code(check_seq(5, 2, 3)), None);
        assert_eq!(code(check_seq(1, 0, 0)), Some(6016));
        assert_eq!(code(check_seq(1, 3, 3)), Some(6016));
    }

    #[test]
    fn 앞_기록_검사() {
        let expected = k(7);
        let ok = PreviousAccount { key: expected, owner: SAS_PROGRAM_ID, record_len: Some(80) };
        assert_eq!(code(check_previous_record(0, None, || unreachable!())), None);
        assert_eq!(code(check_previous_record(0, Some(&ok), || expected)), Some(6011));
        assert_eq!(code(check_previous_record(1, Some(&ok), || expected)), None);
        assert_eq!(code(check_previous_record(1, None, || expected)), Some(6015));
        // 다른 주소
        let other = PreviousAccount { key: k(8), ..ok };
        assert_eq!(code(check_previous_record(1, Some(&other), || expected)), Some(6015));
        // SAS 소유가 아님(그 주소에 돈만 보낸 경우)
        let not_sas = PreviousAccount { key: expected, owner: Pubkey::default(), record_len: None };
        assert_eq!(code(check_previous_record(1, Some(&not_sas), || expected)), Some(6015));
        // SAS 소유지만 1판 자료(71바이트)이거나 짧은 계정
        let v1 = PreviousAccount { key: expected, owner: SAS_PROGRAM_ID, record_len: Some(71) };
        assert_eq!(code(check_previous_record(1, Some(&v1), || expected)), Some(6015));
        let short = PreviousAccount { key: expected, owner: SAS_PROGRAM_ID, record_len: None };
        assert_eq!(code(check_previous_record(1, Some(&short), || expected)), Some(6015));
    }

    #[test]
    fn 앞_기록_주소는_정정_순번_빼기_1의_nonce로_계산한다() {
        let (asset, holder, credential, schema) = (k(0x11), k(0x22), k(0x33), k(0x44));
        let prev = previous_record_address(&credential, &schema, &asset, 3, 5, 2, &holder);
        let nonce1 = Pubkey::new_from_array(record_nonce_v2(&asset, 3, 5, 1, &holder));
        assert_eq!(prev, attestation_pda(&credential, &schema, &nonce1));
        let nonce2 = Pubkey::new_from_array(record_nonce_v2(&asset, 3, 5, 2, &holder));
        assert_ne!(prev, attestation_pda(&credential, &schema, &nonce2));
    }
}
