//! 실적증명 등록부 프로그램 (7-1번 4절, ADR-0001, 2판 ADR-0006)
pub mod errors;
pub mod instructions;
pub mod record;
pub mod sas;
pub mod state;

use anchor_lang::prelude::*;

pub use errors::*;
pub use instructions::*;
pub use state::*;

declare_id!("FrYuHosp4Zos6iVFYhBiQDeoaBYUZacuMft7XBYZSDP8");

#[program]
pub mod registry {
    use super::*;

    /// 처음 한 번: 설정 계정(["config2"])에 관리 열쇠(업그레이드 권한자), 발급 권한, 양식을 적는다. 이미 있으면 계정 만들기가 실패한다.
    pub fn init_config(ctx: Context<InitConfig>, credential: Pubkey, schema: Pubkey) -> Result<()> {
        instructions::init_config::handle_init_config(ctx, credential, schema)
    }

    /// ADR-0006: 관리 열쇠가 부른다. 등록부 authority PDA가 권한자이고 서명자 목록이 [attester]인 SAS 발급 권한을 만든다.
    pub fn init_credential(ctx: Context<InitCredential>, name: String) -> Result<()> {
        instructions::init_credential::handle_init_credential(ctx, name)
    }

    /// ADR-0006: 관리 열쇠가 부른다. 등록부 authority PDA로 SAS 양식을 만든다.
    pub fn create_schema(ctx: Context<CreateSchema>, name: String, description: String, layout: Vec<u8>, field_names: Vec<String>) -> Result<()> {
        instructions::create_schema::handle_create_schema(ctx, name, description, layout, field_names)
    }

    /// CH-01: 관리 열쇠만 보유자를 등록한다. 서명자 목록은 건드리지 않는다(ADR-0001).
    pub fn register_issuer(ctx: Context<RegisterIssuer>, signer: Pubkey, name_hash: [u8; 32]) -> Result<()> {
        instructions::register_issuer::handle_register_issuer(ctx, signer, name_hash)
    }

    /// CH-02: 관리 열쇠만 해지한다. 사유 1~3. 계정은 남는다.
    pub fn revoke_issuer(ctx: Context<RevokeIssuer>, reason: u8) -> Result<()> {
        instructions::revoke_issuer::handle_revoke_issuer(ctx, reason)
    }

    /// CH-04: 등록되고 해지되지 않은 보유자가 자산을 등록한다(ADR-0006). 식별값의 해시만 올라간다.
    pub fn register_asset(ctx: Context<RegisterAsset>, asset_type: u8, id_hash: [u8; 32]) -> Result<()> {
        instructions::register_asset::handle_register_asset(ctx, asset_type, id_hash)
    }

    /// CH-06(ADR-0001·0006): 등록된 보유자가 자기 자산의 문서 기록을 올린다. 프로그램이 nonce와 80바이트 자료(기록 시각 포함)를 계산하고,
    /// 순번 규칙을 통과하면 attester PDA 서명으로 SAS create_attestation을 부른다.
    pub fn create_record(ctx: Context<CreateRecord>, doc_type: u16, seq: u32, correction: u8, doc_hash: [u8; 32], reason: u8) -> Result<()> {
        instructions::create_record::handle_create_record(ctx, doc_type, seq, correction, doc_hash, reason)
    }

    /// 관리 열쇠 교체 1단계(ADR-0006 결정 5): 지금 관리 열쇠가 새 열쇠를 제안한다(config.pending_admin). 관리 열쇠는 아직 그대로다.
    /// 다시 제안하면 덮어쓰고, 0 주소를 제안하면 제안을 거둔다
    pub fn propose_admin(ctx: Context<ProposeAdmin>, new_admin: Pubkey) -> Result<()> {
        instructions::propose_admin::handle_propose_admin(ctx, new_admin)
    }

    /// 관리 열쇠 교체 2단계: 제안받은 열쇠가 서명해 받아들인다. admin이 바뀌고 pending_admin은 빈다
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        instructions::accept_admin::handle_accept_admin(ctx)
    }

    /// 관리 열쇠가 새 원본 기록의 양식(config.schema)을 갈아 끼운다(설계서 5.5절). config.credential 아래 SAS 양식만 받는다
    /// (그 발급 권한의 권한자는 등록부 authority PDA라 create_schema로 만든 양식뿐이다). 옛 원본의 정정은 그 원본의 양식으로 이어진다(D-C1-5)
    pub fn set_schema(ctx: Context<SetSchema>, schema: Pubkey) -> Result<()> {
        instructions::set_schema::handle_set_schema(ctx, schema)
    }

    /// 자산 잇기(설계서 5.5절·9-1절 3): 새 자산의 보유자 + 관리 열쇠가 서명하고, 옛 보유자는 할 수 있으면 함께 서명한다.
    /// ["link", old_asset] 계정을 한 번만 만든다. 바꾸거나 닫는 명령은 없다. 기록은 합치지 않는다
    pub fn link_asset(ctx: Context<LinkAsset>) -> Result<()> {
        instructions::link_asset::handle_link_asset(ctx)
    }
}
