use anchor_lang::prelude::*;

/// 오류 번호는 Anchor가 6000부터 차례로 매긴다(7-1번 4.2절). 순서를 바꾸지 않는다.
/// 6000~6008은 7-1번 4.2절, 6009~6011은 ADR-0001의 `create_record`가 쓴다(P1 계획), 6012~6015는 ADR-0002가 더한다.
/// 2판(ADR-0006)은 6016~6017을, Task C2는 6018~6019를 더한다. 1판에만 쓰던 것(6003~6006, 6008, 6012~6014)은 번호를 지키려고 남긴다(쓰지 않음).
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
    #[msg("해지된 보유자")]
    IssuerRevoked, // 6009
    #[msg("항목의 양식이나 발급 권한이 설정과 다름")]
    InvalidSchema, // 6010
    #[msg("기록 자료가 올바르지 않음")]
    InvalidRecordData, // 6011
    #[msg("항목이 이 약속에 들어 있지 않음")]
    ItemNotInCommitment, // 6012
    #[msg("그 주기가 아직 끝나지 않음")]
    PeriodNotEnded, // 6013
    #[msg("그 주기가 약속 판의 적용 기간 밖임")]
    PeriodOutsideVersion, // 6014
    #[msg("앞선 기록이 없음")]
    MissingPreviousRecord, // 6015
    #[msg("순번이 문서 카운터와 맞지 않음")]
    SeqMismatch, // 6016
    #[msg("등록되지 않았거나 해지된 보유자")]
    NotRegistered, // 6017
    #[msg("서명한 열쇠가 제안된 관리 열쇠가 아님")]
    NotPendingAdmin, // 6018
    #[msg("같은 자산끼리는 이을 수 없음")]
    InvalidLink, // 6019
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(e: RegistryError) -> u32 {
        let e: anchor_lang::error::Error = e.into();
        match e {
            anchor_lang::error::Error::AnchorError(a) => a.error_code_number,
            _ => unreachable!(),
        }
    }

    #[test]
    fn error_numbers_are_pinned() {
        assert_eq!(n(RegistryError::NotAdmin), 6000);
        assert_eq!(n(RegistryError::InvalidRecordData), 6011);
        assert_eq!(n(RegistryError::ItemNotInCommitment), 6012);
        assert_eq!(n(RegistryError::PeriodNotEnded), 6013);
        assert_eq!(n(RegistryError::PeriodOutsideVersion), 6014);
        assert_eq!(n(RegistryError::MissingPreviousRecord), 6015);
        assert_eq!(n(RegistryError::SeqMismatch), 6016);
        assert_eq!(n(RegistryError::NotRegistered), 6017);
        assert_eq!(n(RegistryError::NotPendingAdmin), 6018);
        assert_eq!(n(RegistryError::InvalidLink), 6019);
    }
}
