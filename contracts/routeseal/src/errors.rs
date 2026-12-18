use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RouteSealError {
    NotAuthorized = 1,
    MerchantUnknown = 2,
    MerchantExists = 3,
    MerchantRevoked = 4,
    RouteStale = 5,
    RouteUnauthorized = 6,
    MandateUnknown = 7,
    MandateExists = 8,
    InvoiceSettled = 9,
    MandateTerminal = 10,
    MandateExpired = 11,
    AssetNotAllowed = 12,
    InvalidAmount = 13,
    InvalidExpiry = 14,
    RouteProposalInvalid = 15,
    TokenTransferFailed = 16,
}
