// CH-04 자산 등록 (같은 보유자의 같은 식별값이면 계정 만들기가 실패)
use super::check_items;
use crate::state::{Asset, Commitment, Item};
use anchor_lang::prelude::*;

#[derive(Accounts)]
#[instruction(asset_type: u8, id_hash: [u8; 32])]
pub struct RegisterAsset<'info> {
    pub holder: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = Asset::SIZE,
        seeds = [b"asset", holder.key().as_ref(), id_hash.as_ref()], bump)]
    pub asset: Account<'info, Asset>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<RegisterAsset>, asset_type: u8, id_hash: [u8; 32], items: Vec<Item>) -> Result<()> {
    let fixed = check_items(&items)?;
    let now = Clock::get()?.unix_timestamp;
    let a = &mut ctx.accounts.asset;
    a.holder = ctx.accounts.holder.key();
    a.asset_type = asset_type;
    a.id_hash = id_hash;
    a.registered_at = now;
    a.version_count = 1;
    a.versions = [Commitment::default(); 4];
    a.versions[0] = Commitment { starts_at: now, ends_at: 0, items: fixed };
    Ok(())
}
