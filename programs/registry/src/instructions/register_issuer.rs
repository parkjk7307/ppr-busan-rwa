use anchor_lang::prelude::*;

use crate::errors::RegistryError;
use crate::state::{ConfigV2, IssuerV2, CONFIG_SEED, ISSUER_KIND_HOLDER, ISSUER_SEED};

/// 계정: admin★, payer★, config, issuer(만듦, ["issuer2", signer]). 같은 공개키를 또 등록하면 계정 만들기가 실패한다(7-1번 4.2절 CH-01).
/// SAS 서명자 목록은 건드리지 않는다(ADR-0001).
#[derive(Accounts)]
#[instruction(signer: Pubkey, name_hash: [u8; 32])]
pub struct RegisterIssuer<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
    #[account(init, payer = payer, space = 8 + IssuerV2::INIT_SPACE, seeds = [ISSUER_SEED, signer.as_ref()], bump)]
    pub issuer: Account<'info, IssuerV2>,
    pub system_program: Program<'info, System>,
}

pub fn handle_register_issuer(ctx: Context<RegisterIssuer>, signer: Pubkey, name_hash: [u8; 32]) -> Result<()> {
    let issuer = &mut ctx.accounts.issuer;
    issuer.signer = signer;
    issuer.kind = ISSUER_KIND_HOLDER;
    issuer.name_hash = name_hash;
    issuer.registered_at = Clock::get()?.unix_timestamp;
    issuer.revoked_at = 0;
    issuer.revoke_reason = 0;
    issuer.reserved = [0; 64];
    Ok(())
}
