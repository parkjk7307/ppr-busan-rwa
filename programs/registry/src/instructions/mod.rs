pub mod change_commitment;
pub mod init_config;
pub mod register_asset;
pub mod register_issuer;
pub mod revoke_issuer;

pub use change_commitment::*;
pub use init_config::*;
pub use register_asset::*;
pub use register_issuer::*;
pub use revoke_issuer::*;

use crate::errors::RegistryError;
use crate::state::{Item, MAX_ITEMS};
use anchor_lang::prelude::*;

/// 4.2절 CH-04 ①~③, CH-05 ③: items가 1~4개, 모든 period_sec > 0, code가 1~8이고 겹치지 않음
pub fn check_items(items: &[Item]) -> Result<[Item; MAX_ITEMS]> {
    require!(!items.is_empty(), RegistryError::NoItems);
    require!(items.len() <= MAX_ITEMS, RegistryError::TooManyItems);
    require!(items.iter().all(|i| i.period_sec > 0), RegistryError::ZeroPeriod);
    for (n, it) in items.iter().enumerate() {
        require!((1..=8).contains(&it.code), RegistryError::InvalidItem);
        require!(!items[..n].iter().any(|p| p.code == it.code), RegistryError::InvalidItem);
    }
    let mut out = [Item::default(); MAX_ITEMS];
    out[..items.len()].copy_from_slice(items);
    Ok(out)
}
