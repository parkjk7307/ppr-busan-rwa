use anchor_lang::prelude::*;

use super::read_issuer;
use crate::errors::RegistryError;
use crate::state::{AssetV2, ASSET_SEED, ISSUER_SEED};

/// 계정: holder★, payer★, issuer(["issuer2", holder]), asset(만듦, ["asset2", holder, id_hash]).
/// 등록되고 해지되지 않은 보유자만 받는다(ADR-0006 결정 4). 아니면 NotRegistered(6017).
/// 같은 보유자의 같은 식별값이면 계정 만들기가 실패한다(7-1번 4.2절 CH-04).
#[derive(Accounts)]
#[instruction(asset_type: u8, id_hash: [u8; 32])]
pub struct RegisterAsset<'info> {
    pub holder: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: 주소는 seeds로 정해지고, 내용(등록부 소유 IssuerV2, 해지 안 됨)은 처리 함수에서 본다. 없으면 NotRegistered
    #[account(seeds = [ISSUER_SEED, holder.key().as_ref()], bump)]
    pub issuer: UncheckedAccount<'info>,
    #[account(init, payer = payer, space = 8 + AssetV2::INIT_SPACE, seeds = [ASSET_SEED, holder.key().as_ref(), id_hash.as_ref()], bump)]
    pub asset: Account<'info, AssetV2>,
    pub system_program: Program<'info, System>,
}

pub fn handle_register_asset(ctx: Context<RegisterAsset>, asset_type: u8, id_hash: [u8; 32]) -> Result<()> {
    let issuer = read_issuer(&ctx.accounts.issuer.to_account_info()).ok_or(error!(RegistryError::NotRegistered))?;
    require!(issuer.revoked_at == 0, RegistryError::NotRegistered);
    let asset = &mut ctx.accounts.asset;
    asset.holder = ctx.accounts.holder.key();
    asset.asset_type = asset_type;
    asset.id_hash = id_hash;
    asset.registered_at = Clock::get()?.unix_timestamp;
    Ok(())
}
