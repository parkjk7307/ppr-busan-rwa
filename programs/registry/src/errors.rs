// 7-1번 탭 4.2절. Anchor가 6000부터 차례로 매긴다. 순서를 바꾸지 않는다.
use anchor_lang::prelude::*;

#[error_code]
pub enum RegistryError {
    #[msg("서명한 열쇠가 관리 열쇠가 아님")]
    NotAdmin, // 6000
    #[msg("이미 해지된 공개키")]
    AlreadyRevoked, // 6001
    #[msg("사유 코드가 1~3이 아님")]
    InvalidReason, // 6002
    #[msg("항목이 0개")]
    NoItems, // 6003
    #[msg("항목이 4개를 넘음")]
    TooManyItems, // 6004
    #[msg("주기가 0")]
    ZeroPeriod, // 6005
    #[msg("항목 코드가 범위 밖이거나 겹침")]
    InvalidItem, // 6006
    #[msg("서명자가 그 자산의 보유자가 아님")]
    NotHolder, // 6007
    #[msg("약속이 이미 4판")]
    TooManyVersions, // 6008
}
