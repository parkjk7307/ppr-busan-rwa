// CH-05 약속 변경
use super::check_items;
use crate::errors::RegistryError;
use crate::state::{Asset, Commitment, Item, MAX_VERSIONS};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct ChangeCommitment<'info> {
    pub holder: Signer<'info>,
    #[account(mut, seeds = [b"asset", asset.holder.as_ref(), asset.id_hash.as_ref()], bump)]
    pub asset: Account<'info, Asset>,
}

pub fn handler(ctx: Context<ChangeCommitment>, items: Vec<Item>) -> Result<()> {
    let a = &mut ctx.accounts.asset;
    require_keys_eq!(ctx.accounts.holder.key(), a.holder, RegistryError::NotHolder); // ①
    require!((a.version_count as usize) < MAX_VERSIONS, RegistryError::TooManyVersions); // ②
    let fixed = check_items(&items)?; // ③
    let now = Clock::get()?.unix_timestamp;
    let cur = (a.version_count - 1) as usize;
    a.versions[cur].ends_at = now; // ④
    a.versions[cur + 1] = Commitment { starts_at: now, ends_at: 0, items: fixed }; // ⑤
    a.version_count += 1; // ⑥
    Ok(())
}
