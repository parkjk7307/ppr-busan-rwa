pub mod accept_admin;
pub mod create_record;
pub mod create_schema;
pub mod init_config;
pub mod init_credential;
pub mod link_asset;
pub mod propose_admin;
pub mod register_asset;
pub mod register_issuer;
pub mod revoke_issuer;
pub mod set_schema;

pub use accept_admin::*;
pub use create_record::*;
pub use create_schema::*;
pub use init_config::*;
pub use init_credential::*;
pub use link_asset::*;
pub use propose_admin::*;
pub use register_asset::*;
pub use register_issuer::*;
pub use revoke_issuer::*;
pub use set_schema::*;

use anchor_lang::prelude::*;

use crate::state::IssuerV2;

/// ["issuer2", holder] 자리의 계정을 읽는다. 등록부 소유의 IssuerV2가 아니면(없거나, 남이 돈만 보내 둔 시스템 계정 등) None
pub fn read_issuer(acc: &AccountInfo) -> Option<IssuerV2> {
    if acc.owner != &crate::ID || acc.data_is_empty() {
        return None;
    }
    let data = acc.try_borrow_data().ok()?;
    IssuerV2::try_deserialize(&mut &data[..]).ok()
}
