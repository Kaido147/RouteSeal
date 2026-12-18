use std::fmt;

/// Errors returned by RouteSeal canonicalization, validation, framing, and JCS encoding.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CanonicalError {
    /// `supplierInvoiceId` contains a forbidden ASCII control character
    /// (`0x00..=0x08`, `0x0B..=0x0C`, `0x0E..=0x1F`, or `0x7F`).
    ForbiddenControlChar { code_point: u32 },
    /// `supplierInvoiceId` is empty after Unicode NFC, trimming, and whitespace collapsing.
    EmptyInvoiceId,
    /// `supplierInvoiceId` exceeds the 128-byte UTF-8 limit after normalization.
    OversizedInvoiceId { byte_len: usize },
    /// `network` passphrase is empty.
    EmptyNetwork,
    /// A Stellar Contract StrKey (`contractId` or `assetContractId`) does not match `^C[A-Z2-7]{55}$`.
    InvalidContractStrKey { field: &'static str },
    /// A Stellar Account StrKey (`buyer` or `recipient`) does not match `^G[A-Z2-7]{55}$`.
    InvalidAccountStrKey { field: &'static str },
    /// `merchantId` is not a 64-character lowercase hexadecimal string (`^[0-9a-f]{64}$`).
    InvalidMerchantId,
    /// `amountAtomic` does not match `^[1-9][0-9]{0,37}$`.
    InvalidAmountAtomic,
    /// `routeVersion` is less than 1.
    InvalidRouteVersion,
    /// `expiresAt` exceeds the IEEE-754 / JS safe integer bound (`9_007_199_254_740_991`).
    InvalidExpiresAt { value: u64 },
    /// `schema` does not match `"routeseal.invoice-digest.v1"`.
    InvalidSchema,
    /// Encountered an unsupported or non-finite JSON number during JCS serialization.
    UnsupportedNumber,
    /// A framed binary field exceeds `u32::MAX` bytes.
    FieldTooLarge {
        field: &'static str,
        byte_len: usize,
    },
}

impl fmt::Display for CanonicalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ForbiddenControlChar { code_point } => {
                write!(
                    f,
                    "supplierInvoiceId contains forbidden ASCII control character U+{code_point:04X}"
                )
            }
            Self::EmptyInvoiceId => {
                write!(f, "supplierInvoiceId must not be empty after normalization")
            }
            Self::OversizedInvoiceId { byte_len } => {
                write!(
                    f,
                    "normalized supplierInvoiceId is {byte_len} UTF-8 bytes (max 128)"
                )
            }
            Self::EmptyNetwork => write!(f, "network must not be empty"),
            Self::InvalidContractStrKey { field } => {
                write!(f, "{field} must match ^C[A-Z2-7]{{55}}$")
            }
            Self::InvalidAccountStrKey { field } => {
                write!(f, "{field} must match ^G[A-Z2-7]{{55}}$")
            }
            Self::InvalidMerchantId => {
                write!(f, "merchantId must be 64 lowercase hex characters")
            }
            Self::InvalidAmountAtomic => {
                write!(f, "amountAtomic must match ^[1-9][0-9]{{0,37}}$")
            }
            Self::InvalidRouteVersion => write!(f, "routeVersion must be >= 1"),
            Self::InvalidExpiresAt { value } => {
                write!(
                    f,
                    "expiresAt ({value}) exceeds maximum safe JSON integer 9007199254740991"
                )
            }
            Self::InvalidSchema => {
                write!(f, "schema must be \"routeseal.invoice-digest.v1\"")
            }
            Self::UnsupportedNumber => {
                write!(f, "unsupported or non-finite number in JCS serialization")
            }
            Self::FieldTooLarge { field, byte_len } => {
                write!(f, "field {field} length {byte_len} exceeds u32::MAX")
            }
        }
    }
}

impl std::error::Error for CanonicalError {}
