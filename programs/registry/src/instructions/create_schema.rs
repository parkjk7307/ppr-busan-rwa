use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;

use crate::errors::RegistryError;
use crate::sas::{create_schema_ix, CreateSchemaAccounts, SAS_PROGRAM_ID};
use crate::state::{ConfigV2, AUTHORITY_SEED, CONFIG_SEED};

/// 계정: admin★, payer★(쓰기), config, authority(["authority"]), credential(= config.credential), schema(쓰기, SAS가 만듦), sas_program, system_program.
/// 등록부 authority PDA로 SAS 양식을 만든다(설계서 9-1절 6). 새 원본 기록이 쓸 양식은 config.schema가 정한다
#[derive(Accounts)]
pub struct CreateSchema<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
    /// CHECK: 등록부 PDA ["authority"]. CPI에서 서명만 한다
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    /// CHECK: config.credential과 같은지 처리 함수에서 본다
    pub credential: UncheckedAccount<'info>,
    /// CHECK: 주소 계산과 만들기는 SAS가 한다
    #[account(mut)]
    pub schema: UncheckedAccount<'info>,
    /// CHECK: SAS 프로그램 주소와 같은지 처리 함수에서 본다
    pub sas_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_schema(ctx: Context<CreateSchema>, name: String, description: String, layout: Vec<u8>, field_names: Vec<String>) -> Result<()> {
    let a = &ctx.accounts;
    require_keys_eq!(a.credential.key(), a.config.credential, RegistryError::InvalidSchema);
    require_keys_eq!(a.sas_program.key(), SAS_PROGRAM_ID, RegistryError::InvalidSchema);
    let ix = create_schema_ix(
        &CreateSchemaAccounts {
            payer: a.payer.key(),
            authority: a.authority.key(),
            credential: a.credential.key(),
            schema: a.schema.key(),
            system_program: a.system_program.key(),
        },
        &name,
        &description,
        &layout,
        &field_names,
    );
    let bump = [ctx.bumps.authority];
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, &bump];
    invoke_signed(
        &ix,
        &[
            a.payer.to_account_info(),
            a.authority.to_account_info(),
            a.credential.to_account_info(),
            a.schema.to_account_info(),
            a.system_program.to_account_info(),
            a.sas_program.to_account_info(),
        ],
        &[seeds],
    )?;
    Ok(())
}
