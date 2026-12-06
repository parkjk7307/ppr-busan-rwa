use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;

use crate::errors::RegistryError;
use crate::sas::{create_credential_ix, SAS_PROGRAM_ID};
use crate::state::{ConfigV2, ATTESTER_SEED, AUTHORITY_SEED, CONFIG_SEED};

/// 계정: admin★, payer★(쓰기), config, authority(["authority"]), attester(["attester"]), credential(쓰기, SAS가 만듦), sas_program, system_program.
/// 등록부 authority PDA가 권한자인 SAS 발급 권한을 만들고 서명자 목록을 [attester]로 둔다(ADR-0006 결정 1).
/// 등록부에는 서명자 목록을 바꾸는 명령이 없으므로, 업그레이드하지 않는 한 목록은 그대로다
#[derive(Accounts)]
pub struct InitCredential<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
    /// CHECK: 등록부 PDA ["authority"]. 계정 자료는 없고 CPI에서 서명만 한다
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    /// CHECK: 등록부 PDA ["attester"]. 서명자 목록에 넣을 주소
    #[account(seeds = [ATTESTER_SEED], bump)]
    pub attester: UncheckedAccount<'info>,
    /// CHECK: config.credential과 같은지 처리 함수에서 본다. 주소 계산(이름 포함)과 만들기는 SAS가 한다
    #[account(mut)]
    pub credential: UncheckedAccount<'info>,
    /// CHECK: SAS 프로그램 주소와 같은지 처리 함수에서 본다
    pub sas_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init_credential(ctx: Context<InitCredential>, name: String) -> Result<()> {
    let a = &ctx.accounts;
    require_keys_eq!(a.credential.key(), a.config.credential, RegistryError::InvalidSchema);
    require_keys_eq!(a.sas_program.key(), SAS_PROGRAM_ID, RegistryError::InvalidSchema);
    let ix = create_credential_ix(&a.payer.key(), &a.credential.key(), &a.authority.key(), &a.system_program.key(), &name, &[a.attester.key()]);
    let bump = [ctx.bumps.authority];
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, &bump];
    invoke_signed(
        &ix,
        &[
            a.payer.to_account_info(),
            a.credential.to_account_info(),
            a.authority.to_account_info(),
            a.system_program.to_account_info(),
            a.sas_program.to_account_info(),
        ],
        &[seeds],
    )?;
    Ok(())
}
