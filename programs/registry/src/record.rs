//! 2판 고유 번호와 기록 자료 계산(ADR-0006). `@ppr/core`의 recordNonceV2, encodeRecordDataV2와 바이트까지 같아야 한다.
use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;

pub const REC_PREFIX_V2: &[u8] = b"ppr:rec:v2";
pub const RECORD_DATA_LEN_V2: usize = 80;

/// 고유 번호 = SHA-256("ppr:rec:v2" ‖ 자산 32 ‖ 문서 종류 u16 LE ‖ 순번 u32 LE ‖ 정정 1 ‖ 보유자 32)
pub fn record_nonce_v2(asset: &Pubkey, doc_type: u16, seq: u32, correction: u8, holder: &Pubkey) -> [u8; 32] {
    hashv(&[REC_PREFIX_V2, asset.as_ref(), &doc_type.to_le_bytes(), &seq.to_le_bytes(), &[correction], holder.as_ref()]).to_bytes()
}

/// 자료 80바이트 = 자산 32 ‖ 문서 종류 u16 LE ‖ 순번 u32 LE ‖ 정정 1 ‖ 증빙 해시 32 ‖ 사유 1 ‖ 기록 시각 i64 LE(체인 시계)
#[allow(clippy::too_many_arguments)]
pub fn encode_record_data_v2(
    asset: &Pubkey,
    doc_type: u16,
    seq: u32,
    correction: u8,
    doc_hash: &[u8; 32],
    reason: u8,
    created_at: i64,
) -> [u8; RECORD_DATA_LEN_V2] {
    let mut d = [0u8; RECORD_DATA_LEN_V2];
    d[0..32].copy_from_slice(asset.as_ref());
    d[32..34].copy_from_slice(&doc_type.to_le_bytes());
    d[34..38].copy_from_slice(&seq.to_le_bytes());
    d[38] = correction;
    d[39..71].copy_from_slice(doc_hash);
    d[71] = reason;
    d[72..80].copy_from_slice(&created_at.to_le_bytes());
    d
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nonce_vectors_v2() {
        let a = Pubkey::new_from_array([0x11; 32]);
        let h = Pubkey::new_from_array([0x22; 32]);
        assert_eq!(REC_PREFIX_V2, b"ppr:rec:v2");
        assert_eq!(hex::encode(record_nonce_v2(&a, 1, 5, 0, &h)), "ea71646493b7b1c014d9953cd563aca40344a1c4489b715c488b97855832f1a1");
        assert_eq!(hex::encode(record_nonce_v2(&a, 1, 5, 1, &h)), "696208bc23e4feee031b3231c08b5e362d62a1be6aa0f6eebcf09bb83a9a6eaa");
        assert_eq!(hex::encode(record_nonce_v2(&a, 0xabcd, 0x0102_0304, 2, &h)), "29cb97f2435212cdf5ca38dca516adf54e45494275c7a22aa28bcdbbe8f4940f");
    }

    #[test]
    fn data_layout_v2() {
        let a = Pubkey::new_from_array([0x11; 32]);
        let d = encode_record_data_v2(&a, 1, 5, 0, &[0x33; 32], 0, 1_765_000_000);
        assert_eq!(RECORD_DATA_LEN_V2, 80);
        assert_eq!(
            hex::encode(d),
            format!("{}{}{}{}{}{}{}", "11".repeat(32), "0100", "05000000", "00", "33".repeat(32), "00", "40c3336900000000")
        );
        let e = encode_record_data_v2(&Pubkey::new_from_array([0xaa; 32]), 0xabcd, 0x0102_0304, 7, &[0xbb; 32], 2, -1);
        assert_eq!(&e[0..32], &[0xaa; 32]);
        assert_eq!(&e[32..34], &[0xcd, 0xab]);
        assert_eq!(&e[34..38], &[4, 3, 2, 1]);
        assert_eq!(e[38], 7);
        assert_eq!(&e[39..71], &[0xbb; 32]);
        assert_eq!(e[71], 2);
        assert_eq!(&e[72..80], &[0xff; 8]);
    }
}
