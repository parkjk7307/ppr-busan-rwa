// 7-1번 탭 4.1절, 5번 탭 1.2절
use anchor_lang::prelude::*;

pub const MAX_ITEMS: usize = 4;
pub const MAX_VERSIONS: usize = 4;
pub const MAX_SCHEMAS: usize = 8;

#[account]
pub struct Config {
    // 주소의 재료: ["config"]
    pub admin: Pubkey,               // 관리 열쇠
    pub credential: Pubkey,          // 증명 규격의 발급 권한 주소
    pub schemas: [Pubkey; MAX_SCHEMAS], // 항목 코드 n의 양식 주소를 n번째 자리에. 안 쓰는 자리는 0
}
impl Config {
    pub const SIZE: usize = 8 + 32 + 32 + 32 * MAX_SCHEMAS; // 328
}

#[account]
pub struct Issuer {
    // 주소의 재료: ["issuer", signer]
    pub signer: Pubkey,      // 보유자의 서명 공개키
    pub kind: u8,            // 6 보유자
    pub name_hash: [u8; 32],
    pub registered_at: i64,  // 체인 시계
    pub revoked_at: i64,     // 해지 전에는 0
    pub revoke_reason: u8,
    pub reserved: [u8; 64],
}
impl Issuer {
    pub const SIZE: usize = 8 + 32 + 1 + 32 + 8 + 8 + 1 + 64; // 154
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct Item {
    pub code: u8,
    pub period_sec: u32,
} // 5바이트

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default)]
pub struct Commitment {
    // 약속 한 판, 36바이트
    pub starts_at: i64,
    pub ends_at: i64, // 지금 판은 0
    pub items: [Item; MAX_ITEMS], // 안 쓰는 자리는 code 0, period_sec 0
}

#[account]
pub struct Asset {
    // 주소의 재료: ["asset", holder, id_hash]
    pub holder: Pubkey,
    pub asset_type: u8,
    pub id_hash: [u8; 32],
    pub registered_at: i64,
    pub version_count: u8, // 1~4
    pub versions: [Commitment; MAX_VERSIONS],
}
impl Asset {
    pub const SIZE: usize = 8 + 32 + 1 + 32 + 8 + 1 + 36 * MAX_VERSIONS; // 226
}

pub const ISSUER_KIND_HOLDER: u8 = 6;
