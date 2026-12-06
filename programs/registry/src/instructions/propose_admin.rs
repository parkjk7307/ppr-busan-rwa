use anchor_lang::prelude::*;

use crate::errors::RegistryError;
use crate::state::{ConfigV2, CONFIG_SEED};

/// 계정: admin★(= config.admin, 아니면 NotAdmin 6000), config(쓰기, ["config2"]).
/// 관리 열쇠 교체 1단계(ADR-0006 결정 5): pending_admin만 적는다. admin은 accept_admin 전까지 그대로다.
/// 다시 부르면 덮어쓰고, 0 주소를 넣으면 제안을 거둔다(0 주소로는 아무도 서명할 수 없음)
#[derive(Accounts)]
pub struct ProposeAdmin<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
}

pub fn handle_propose_admin(ctx: Context<ProposeAdmin>, new_admin: Pubkey) -> Result<()> {
    ctx.accounts.config.pending_admin = new_admin;
    Ok(())
}
