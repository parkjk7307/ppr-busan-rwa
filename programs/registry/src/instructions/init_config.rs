use anchor_lang::prelude::*;

use crate::errors::RegistryError;
use crate::program::Registry;
use crate::state::{ConfigV2, CONFIG_SEED};

/// 계정: admin★, payer★, config(만듦, ["config2"]), program(등록부 프로그램), program_data(그 ProgramData), system_program.
/// admin은 등록부 프로그램의 업그레이드 권한자여야 한다(G4 유지). 아니면 NotAdmin(6000).
/// credential·schema는 init_credential·create_schema가 만들 SAS 주소(등록부 authority PDA가 권한자). 여기서는 적기만 한다
#[derive(Accounts)]
pub struct InitConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + ConfigV2::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
    /// 등록부 프로그램 자신. program_data가 이 프로그램의 ProgramData인지 본다
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ RegistryError::NotAdmin)]
    pub program: Program<'info, Registry>,
    /// 업그레이드 권한자가 admin이어야 함
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ RegistryError::NotAdmin)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init_config(ctx: Context<InitConfig>, credential: Pubkey, schema: Pubkey) -> Result<()> {
    let config = &mut ctx.accounts.config;
    config.admin = ctx.accounts.admin.key();
    config.pending_admin = Pubkey::default();
    config.credential = credential;
    config.schema = schema;
    Ok(())
}
