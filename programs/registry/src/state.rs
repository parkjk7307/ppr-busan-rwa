use anchor_lang::prelude::*;

/// PDA 재료(2판, ADR-0006·설계서 9-1절 2). 1판 계정과 부딪히지 않게 판 표시를 붙였다. attester는 그대로(SAS 서명자 목록의 유일한 서명자)
pub const CONFIG_SEED: &[u8] = b"config2";
pub const ISSUER_SEED: &[u8] = b"issuer2";
pub const ASSET_SEED: &[u8] = b"asset2";
/// 문서 카운터: ["doc", asset, doc_type u16 LE]
pub const DOC_SEED: &[u8] = b"doc";
/// SAS 발급 권한(credential)과 양식(schema)의 권한자 PDA. 등록부만 이 이름으로 서명한다
pub const AUTHORITY_SEED: &[u8] = b"authority";
pub const ATTESTER_SEED: &[u8] = b"attester";
/// 자산 잇기(Task C2가 씀): ["link", old_asset]
pub const LINK_SEED: &[u8] = b"link";

/// 보유자 종류: 6 보유자
pub const ISSUER_KIND_HOLDER: u8 = 6;

/// 주소의 재료: ["config2"]. 8 + 128 = 136바이트
#[account]
#[derive(InitSpace)]
pub struct ConfigV2 {
    /// 관리 열쇠(처음에는 등록부의 업그레이드 권한자)
    pub admin: Pubkey,
    /// 관리 열쇠 교체 제안(Task C2). 없으면 0
    pub pending_admin: Pubkey,
    /// 등록부 authority PDA가 권한자인 SAS 발급 권한
    pub credential: Pubkey,
    /// 새 원본 기록이 쓰는 SAS 양식
    pub schema: Pubkey,
}

/// 주소의 재료: ["issuer2", signer]. 8 + 146 = 154바이트(1판과 같은 칸)
#[account]
#[derive(InitSpace)]
pub struct IssuerV2 {
    /// 보유자의 서명 공개키
    pub signer: Pubkey,
    /// 6 보유자
    pub kind: u8,
    /// sha256(소금 32 ‖ 이름) (ADR-0007)
    pub name_hash: [u8; 32],
    /// 체인 시계
    pub registered_at: i64,
    /// 해지 전에는 0
    pub revoked_at: i64,
    pub revoke_reason: u8,
    pub reserved: [u8; 64],
}

/// 주소의 재료: ["asset2", holder, id_hash]. 8 + 73 = 81바이트. 약속 판(versions)은 없앴다(ADR-0006)
#[account]
#[derive(InitSpace)]
pub struct AssetV2 {
    pub holder: Pubkey,
    /// 자산 종류(@ppr/core ASSET_CATEGORY)
    pub asset_type: u8,
    pub id_hash: [u8; 32],
    pub registered_at: i64,
}

/// 문서 카운터. 주소의 재료: ["doc", asset, doc_type u16 LE]. 8 + 70 = 78바이트.
/// create_record가 첫 원본 기록 때 만든다(init_if_needed). 바꾸는 명령은 create_record뿐이고 닫는 명령은 없다.
/// asset·doc_type 칸을 맨 앞에 두어 판정기가 한 자산의 카운터를 걸러 읽을 수 있게 한다(칸 순서를 바꾸지 말 것)
#[account]
#[derive(InitSpace)]
pub struct DocCounter {
    pub asset: Pubkey,
    pub doc_type: u16,
    /// 다음 원본 기록의 순번(첫 기록은 0)
    pub next_seq: u32,
    /// 마지막 원본 기록을 만든 양식
    pub schema: Pubkey,
}

/// 자산 잇기. 주소의 재료: ["link", old_asset]. 8 + 73 = 81바이트(AssetV2와 크기가 같으니 걸러 읽을 때는 구분값을 함께 볼 것).
/// link_asset이 한 번만 만든다(init). 바꾸거나 닫는 명령은 없다. new_asset을 40번째 바이트에 두어 새 자산 쪽에서 걸러 읽을 수 있게 한다(칸 순서를 바꾸지 말 것)
#[account]
#[derive(InitSpace)]
pub struct AssetLink {
    pub old_asset: Pubkey,
    pub new_asset: Pubkey,
    /// 옛 자산의 보유자도 함께 서명했는가
    pub old_holder_signed: bool,
    /// 체인 시계
    pub linked_at: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::{AccountSerialize, Space};

    #[test]
    fn 계정_크기() {
        assert_eq!(8 + ConfigV2::INIT_SPACE, 136);
        assert_eq!(8 + IssuerV2::INIT_SPACE, 154);
        assert_eq!(8 + AssetV2::INIT_SPACE, 81);
        assert_eq!(8 + DocCounter::INIT_SPACE, 78);
        assert_eq!(8 + AssetLink::INIT_SPACE, 81);
    }

    #[test]
    fn 주소의_재료는_2판_이름() {
        assert_eq!(CONFIG_SEED, b"config2");
        assert_eq!(ISSUER_SEED, b"issuer2");
        assert_eq!(ASSET_SEED, b"asset2");
        assert_eq!(DOC_SEED, b"doc");
        assert_eq!(AUTHORITY_SEED, b"authority");
        assert_eq!(ATTESTER_SEED, b"attester");
        assert_eq!(LINK_SEED, b"link");
    }

    #[test]
    fn 잇기_계정은_old_asset_8번째_new_asset_40번째() {
        let old_asset = Pubkey::new_from_array([1; 32]);
        let new_asset = Pubkey::new_from_array([2; 32]);
        let l = AssetLink { old_asset, new_asset, old_holder_signed: true, linked_at: 0x0102 };
        let mut buf = Vec::new();
        l.try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), 81);
        assert_eq!(&buf[..8], AssetLink::DISCRIMINATOR);
        assert_eq!(&buf[8..40], old_asset.as_ref());
        assert_eq!(&buf[40..72], new_asset.as_ref());
        assert_eq!(buf[72], 1);
        assert_eq!(&buf[73..81], &0x0102i64.to_le_bytes());
        // 같은 81바이트인 AssetV2와 구분값이 달라야 걸러 읽을 수 있다
        assert_ne!(AssetLink::DISCRIMINATOR, AssetV2::DISCRIMINATOR);
    }

    #[test]
    fn 문서_카운터의_asset은_8번째_doc_type은_40번째_바이트부터() {
        let asset = Pubkey::new_from_array([7; 32]);
        let schema = Pubkey::new_from_array([9; 32]);
        let c = DocCounter { asset, doc_type: 0xabcd, next_seq: 0x0403_0201, schema };
        let mut buf = Vec::new();
        c.try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), 78);
        assert_eq!(&buf[..8], DocCounter::DISCRIMINATOR);
        assert_eq!(&buf[8..40], asset.as_ref());
        assert_eq!(&buf[40..42], &[0xcd, 0xab]);
        assert_eq!(&buf[42..46], &[1, 2, 3, 4]);
        assert_eq!(&buf[46..78], schema.as_ref());
    }
}
