// 처음 한 번: config에 admin, credential, schemas를 적음 (실패: config가 이미 있음)
use crate::state::{Config, MAX_SCHEMAS};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct InitConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = Config::SIZE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<InitConfig>, credential: Pubkey, schemas: [Pubkey; MAX_SCHEMAS]) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.admin = ctx.accounts.admin.key();
    c.credential = credential;
    c.schemas = schemas;
    Ok(())
}
