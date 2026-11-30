// CH-02 서명자 해지. 서명자 목록 바꾸기(CH-07) 다음에 같은 거래로 부른다 (4.3절). 계정은 지우지 않음
use crate::errors::RegistryError;
use crate::state::{Config, Issuer};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct RevokeIssuer<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump, has_one = admin @ RegistryError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"issuer", issuer.signer.as_ref()], bump)]
    pub issuer: Account<'info, Issuer>,
}

pub fn handler(ctx: Context<RevokeIssuer>, reason: u8) -> Result<()> {
    let i = &mut ctx.accounts.issuer;
    require!(i.revoked_at == 0, RegistryError::AlreadyRevoked);
    require!((1..=3).contains(&reason), RegistryError::InvalidReason);
    i.revoked_at = Clock::get()?.unix_timestamp;
    i.revoke_reason = reason;
    Ok(())
}
