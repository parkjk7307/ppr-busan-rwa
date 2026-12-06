use anchor_lang::prelude::*;

use crate::errors::RegistryError;
use crate::state::{ConfigV2, IssuerV2, CONFIG_SEED, ISSUER_SEED};

/// 계정: admin★, config, issuer. 계정은 지우지 않는다(7-1번 4.2절 CH-02). SAS 서명자 목록은 건드리지 않는다(ADR-0001).
#[derive(Accounts)]
pub struct RevokeIssuer<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
    #[account(mut, seeds = [ISSUER_SEED, issuer.signer.as_ref()], bump)]
    pub issuer: Account<'info, IssuerV2>,
}

pub fn handle_revoke_issuer(ctx: Context<RevokeIssuer>, reason: u8) -> Result<()> {
    let issuer = &mut ctx.accounts.issuer;
    require!(issuer.revoked_at == 0, RegistryError::AlreadyRevoked);
    require!((1..=3).contains(&reason), RegistryError::InvalidReason);
    issuer.revoked_at = Clock::get()?.unix_timestamp;
    issuer.revoke_reason = reason;
    Ok(())
}
