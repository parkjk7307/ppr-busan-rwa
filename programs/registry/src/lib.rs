// 등록부 프로그램: 명령 5개의 입구 (7-1번 탭 4절)
use anchor_lang::prelude::*;

pub mod errors;
pub mod instructions;
pub mod state;

use instructions::*;
use state::{Item, MAX_SCHEMAS};

declare_id!("6fHNcHdSQZsAw5Fd4vqLt1YpukxSSy7GCoCj4djEaNku");

#[program]
pub mod registry {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, credential: Pubkey, schemas: [Pubkey; MAX_SCHEMAS]) -> Result<()> {
        instructions::init_config::handler(ctx, credential, schemas)
    }

    pub fn register_issuer(ctx: Context<RegisterIssuer>, signer: Pubkey, name_hash: [u8; 32]) -> Result<()> {
        instructions::register_issuer::handler(ctx, signer, name_hash)
    }

    pub fn revoke_issuer(ctx: Context<RevokeIssuer>, reason: u8) -> Result<()> {
        instructions::revoke_issuer::handler(ctx, reason)
    }

    pub fn register_asset(ctx: Context<RegisterAsset>, asset_type: u8, id_hash: [u8; 32], items: Vec<Item>) -> Result<()> {
        instructions::register_asset::handler(ctx, asset_type, id_hash, items)
    }

    pub fn change_commitment(ctx: Context<ChangeCommitment>, items: Vec<Item>) -> Result<()> {
        instructions::change_commitment::handler(ctx, items)
    }
}
