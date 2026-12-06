use anchor_lang::prelude::*;

use crate::errors::RegistryError;
use crate::sas::schema_credential;
use crate::state::{ConfigV2, CONFIG_SEED};

/// 계정: admin★(= config.admin, 아니면 NotAdmin 6000), config(쓰기, ["config2"]), schema_account(새 양식 계정, 인자 schema와 같은 주소).
/// 새 원본 기록이 쓸 양식(config.schema)을 갈아 끼운다(설계서 5.5절·9-1절 6). 받는 양식은 SAS 소유의 양식 계정이고
/// 그 발급 권한이 config.credential인 것뿐이다. 그 발급 권한의 권한자는 등록부 authority PDA이므로 등록부 create_schema로 만든 양식만 해당한다.
/// 아니면 InvalidSchema(6010). 옛 원본의 정정은 그 원본의 양식으로 이어진다(create_record, D-C1-5)
#[derive(Accounts)]
pub struct SetSchema<'info> {
    #[account(constraint = admin.key() == config.admin @ RegistryError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ConfigV2>,
    /// CHECK: 소유자(SAS)·계정 종류(양식)·발급 권한(config.credential)을 처리 함수에서 본다
    pub schema_account: UncheckedAccount<'info>,
}

pub fn handle_set_schema(ctx: Context<SetSchema>, schema: Pubkey) -> Result<()> {
    let acc = &ctx.accounts.schema_account;
    require_keys_eq!(acc.key(), schema, RegistryError::InvalidSchema);
    let credential = {
        let data = acc.try_borrow_data()?;
        schema_credential(acc.owner, &data)
    };
    require!(credential == Some(ctx.accounts.config.credential), RegistryError::InvalidSchema);
    ctx.accounts.config.schema = schema;
    Ok(())
}
