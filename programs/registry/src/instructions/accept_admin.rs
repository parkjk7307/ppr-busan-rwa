use anchor_lang::prelude::*;

use crate::errors::RegistryError;
use crate::state::{ConfigV2, CONFIG_SEED};

/// 계정: new_admin★(= config.pending_admin, 아니면 NotPendingAdmin 6018), config(쓰기, ["config2"]).
/// 관리 열쇠 교체 2단계: 제안받은 열쇠가 서명해야 admin이 바뀐다(잘못 적은 주소로 관리 열쇠를 잃지 않게). pending_admin은 비운다
#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    #[account(constraint = config.pending_admin != Pubkey::default() && new_admin.key() == config.pending_admin @ RegistryError::NotPendingAdmin)]
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
}

pub fn handle_accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
    let config = &mut ctx.accounts.config;
    config.admin = ctx.accounts.new_admin.key();
    config.pending_admin = Pubkey::default();
    Ok(())
}
