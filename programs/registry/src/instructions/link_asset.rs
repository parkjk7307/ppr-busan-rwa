use anchor_lang::prelude::*;

use super::read_issuer;
use crate::errors::RegistryError;
use crate::state::{AssetLink, AssetV2, ConfigV2, ASSET_SEED, CONFIG_SEED, ISSUER_SEED, LINK_SEED};

/// 계정: admin★(= config.admin), payer★(쓰기), config(["config2"]), old_asset(["asset2", …]), new_asset(["asset2", …]),
/// new_holder★(= new_asset.holder), new_issuer(["issuer2", new_holder]), old_holder★(선택, 넘기면 = old_asset.holder),
/// link(만듦, ["link", old_asset]), system_program.
/// 자산 잇기(설계서 5.5절·9-1절 3): 이메일 로그인의 열쇠 분실 등으로 새 열쇠가 새 자산을 등록했을 때 옛 자산을 새 자산에 잇는다.
/// 안내와 링크만 남기고 기록·순번은 합치지 않는다. 잇기 계정은 한 번만 만든다(두 번째는 계정 만들기가 실패). 바꾸거나 닫는 명령은 없다.
/// 오류: 관리 열쇠가 아님 NotAdmin(6000), 새 자산의 보유자가 아니거나 옛 보유자 자리의 열쇠가 옛 자산의 보유자가 아님 NotHolder(6007),
/// 새 보유자가 등록되지 않았거나 해지됨 NotRegistered(6017), 같은 자산끼리 InvalidLink(6019).
/// 옛 보유자의 등록·해지 여부는 보지 않는다(열쇠를 잃어 해지된 보유자의 자산도 이을 수 있어야 함)
#[derive(Accounts)]
pub struct LinkAsset<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    /// 잇기 계정의 보증금과 수수료를 냄
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, ConfigV2>>,
    #[account(seeds = [ASSET_SEED, old_asset.holder.as_ref(), old_asset.id_hash.as_ref()], bump)]
    pub old_asset: Box<Account<'info, AssetV2>>,
    #[account(
        seeds = [ASSET_SEED, new_asset.holder.as_ref(), new_asset.id_hash.as_ref()], bump,
        constraint = new_asset.key() != old_asset.key() @ RegistryError::InvalidLink,
    )]
    pub new_asset: Box<Account<'info, AssetV2>>,
    #[account(constraint = new_holder.key() == new_asset.holder @ RegistryError::NotHolder)]
    pub new_holder: Signer<'info>,
    /// CHECK: 주소는 seeds로 정해지고, 내용(등록부 소유 IssuerV2, 해지 안 됨)은 처리 함수에서 본다. 아니면 NotRegistered
    #[account(seeds = [ISSUER_SEED, new_holder.key().as_ref()], bump)]
    pub new_issuer: UncheckedAccount<'info>,
    /// 옛 자산의 보유자가 서명할 수 있으면 함께 서명한다(old_holder_signed = true)
    #[account(constraint = old_holder.key() == old_asset.holder @ RegistryError::NotHolder)]
    pub old_holder: Option<Signer<'info>>,
    #[account(init, payer = payer, space = 8 + AssetLink::INIT_SPACE, seeds = [LINK_SEED, old_asset.key().as_ref()], bump)]
    pub link: Box<Account<'info, AssetLink>>,
    pub system_program: Program<'info, System>,
}

pub fn handle_link_asset(ctx: Context<LinkAsset>) -> Result<()> {
    let issuer = read_issuer(&ctx.accounts.new_issuer.to_account_info()).ok_or(error!(RegistryError::NotRegistered))?;
    require!(issuer.revoked_at == 0, RegistryError::NotRegistered);
    let link = &mut ctx.accounts.link;
    link.old_asset = ctx.accounts.old_asset.key();
    link.new_asset = ctx.accounts.new_asset.key();
    link.old_holder_signed = ctx.accounts.old_holder.is_some();
    link.linked_at = Clock::get()?.unix_timestamp;
    Ok(())
}
