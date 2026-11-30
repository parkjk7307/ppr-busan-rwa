// CH-01 보유자 등록. 증명 규격의 서명자 목록 바꾸기(CH-07)와 한 거래에 넣는다 (4.3절)
use crate::errors::RegistryError;
use crate::state::{Config, Issuer, ISSUER_KIND_HOLDER};
use anchor_lang::prelude::*;

#[derive(Accounts)]
#[instruction(signer: Pubkey)]
pub struct RegisterIssuer<'info> {
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [b"config"], bump, has_one = admin @ RegistryError::NotAdmin)]
    pub config: Account<'info, Config>,
    // 이미 등록된 공개키면 계정 만들기가 실패
    #[account(init, payer = payer, space = Issuer::SIZE, seeds = [b"issuer", signer.as_ref()], bump)]
    pub issuer: Account<'info, Issuer>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<RegisterIssuer>, signer: Pubkey, name_hash: [u8; 32]) -> Result<()> {
    let i = &mut ctx.accounts.issuer;
    i.signer = signer;
    i.kind = ISSUER_KIND_HOLDER;
    i.name_hash = name_hash;
    i.registered_at = Clock::get()?.unix_timestamp;
    i.revoked_at = 0;
    i.revoke_reason = 0;
    i.reserved = [0u8; 64];
    Ok(())
}
