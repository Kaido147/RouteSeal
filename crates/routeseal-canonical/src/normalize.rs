use unicode_normalization::UnicodeNormalization;

use crate::error::CanonicalError;

/// Maximum UTF-8 byte length allowed for a normalized `supplierInvoiceId`.
pub const MAX_SUPPLIER_INVOICE_ID_BYTES: usize = 128;

#[inline]
fn is_ascii_collapsible_ws(ch: char) -> bool {
    matches!(ch, ' ' | '\t' | '\n' | '\r')
}

#[inline]
fn is_forbidden_ascii_control(ch: char) -> bool {
    matches!(ch as u32, 0x00..=0x08 | 0x0B..=0x0C | 0x0E..=0x1F | 0x7F)
}

/// Normalizes a raw `supplierInvoiceId` according to RouteSeal `DEC-03` (exact step order):
///
/// 1. Apply Unicode NFC (`unicode_normalization::UnicodeNormalization::nfc`).
/// 2. Reject any forbidden ASCII control character in `0x00..=0x08`, `0x0B..=0x0C`,
///    `0x0E..=0x1F`, or `0x7F` (allowing collapsible ASCII whitespace `\t`, `\n`, `\r`, `' '`).
/// 3. Trim leading and trailing ASCII whitespace (`' '`, `'\t'`, `'\n'`, `'\r'`).
/// 4. Collapse contiguous internal runs of ASCII whitespace (`' ' | '\t' | '\n' | '\r'`)
///    to a single ASCII space (`' '`, `0x20`).
/// 5. ASCII-uppercase ONLY `a..=z` -> `A..=Z` without Unicode case-folding.
/// 6. Validate normalized UTF-8 byte length is within `1..=128` bytes.
pub fn normalize_supplier_invoice_id(raw: &str) -> Result<String, CanonicalError> {
    // Step (a): Unicode NFC
    let nfc: String = raw.nfc().collect();

    // Step (b): Reject forbidden ASCII control characters (before trimming)
    for ch in nfc.chars() {
        if is_forbidden_ascii_control(ch) {
            return Err(CanonicalError::ForbiddenControlChar {
                code_point: ch as u32,
            });
        }
    }

    // Step (c): Trim leading and trailing ASCII collapsible whitespace
    let trimmed = nfc.trim_matches(is_ascii_collapsible_ws);

    // Steps (d) & (e): Collapse internal ASCII whitespace runs to ' ' and ASCII-uppercase a..=z
    let mut normalized = String::with_capacity(trimmed.len());
    let mut in_whitespace = false;
    for ch in trimmed.chars() {
        if is_ascii_collapsible_ws(ch) {
            if !in_whitespace {
                normalized.push(' ');
                in_whitespace = true;
            }
        } else {
            in_whitespace = false;
            normalized.push(ch.to_ascii_uppercase());
        }
    }

    // Step (f): Validate UTF-8 byte length is in 1..=128
    let byte_len = normalized.len();
    if byte_len == 0 {
        return Err(CanonicalError::EmptyInvoiceId);
    }
    if byte_len > MAX_SUPPLIER_INVOICE_ID_BYTES {
        return Err(CanonicalError::OversizedInvoiceId { byte_len });
    }

    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_leading_and_trailing_ascii_whitespace() {
        assert_eq!(
            normalize_supplier_invoice_id("   \t\r\n inv-2026-0042 \n\r\t  ").unwrap(),
            "INV-2026-0042"
        );
    }

    #[test]
    fn collapses_mixed_internal_ascii_whitespace() {
        assert_eq!(
            normalize_supplier_invoice_id("inv\t\t  \n\r  2026   0042").unwrap(),
            "INV 2026 0042"
        );
    }

    #[test]
    fn preserves_non_ascii_whitespace_without_trimming_or_collapsing() {
        // U+00A0 (NBSP) is not ASCII collapsible whitespace per spec.
        assert_eq!(
            normalize_supplier_invoice_id("\u{00A0}inv\u{00A0}\u{00A0}1\u{00A0}").unwrap(),
            "\u{00A0}INV\u{00A0}\u{00A0}1\u{00A0}"
        );
    }

    #[test]
    fn applies_nfc_before_ascii_uppercasing() {
        // NFD "cafe\u{0301}" composes to NFC "caf\u{00e9}" before ASCII uppercasing.
        // Only ASCII 'c','a','f' uppercase; 'é' MUST remain lowercase 'é'.
        let nfd = "cafe\u{0301}-01";
        let nfc = "caf\u{00e9}-01";
        let norm_nfd = normalize_supplier_invoice_id(nfd).unwrap();
        let norm_nfc = normalize_supplier_invoice_id(nfc).unwrap();
        assert_eq!(norm_nfd, "CAF\u{00e9}-01");
        assert_eq!(norm_nfd, norm_nfc);

        // Standalone combining sequence: NFD "e\u{0301}" MUST NOT become "E\u{0301}".
        assert_eq!(
            normalize_supplier_invoice_id("e\u{0301}").unwrap(),
            "\u{00e9}"
        );
    }

    #[test]
    fn ascii_uppercase_only_without_unicode_case_folding() {
        assert_eq!(
            normalize_supplier_invoice_id("straße-café-İı-αβγ-привет-abcXYZ").unwrap(),
            "STRAßE-CAFé-İı-αβγ-привет-ABCXYZ"
        );
    }

    #[test]
    fn rejects_empty_and_whitespace_only() {
        assert_eq!(
            normalize_supplier_invoice_id(""),
            Err(CanonicalError::EmptyInvoiceId)
        );
        assert_eq!(
            normalize_supplier_invoice_id("   \t\n\r   "),
            Err(CanonicalError::EmptyInvoiceId)
        );
    }

    #[test]
    fn accepts_one_byte_minimum() {
        assert_eq!(normalize_supplier_invoice_id("a").unwrap(), "A");
        assert_eq!(normalize_supplier_invoice_id(" 9 ").unwrap(), "9");
    }

    #[test]
    fn validates_128_byte_ascii_and_multibyte_boundaries() {
        // Exact 128-byte ASCII (even with surrounding spaces trimmed first)
        let exact_128_ascii = format!("  {}  ", "a".repeat(128));
        let out = normalize_supplier_invoice_id(&exact_128_ascii).unwrap();
        assert_eq!(out.len(), 128);
        assert_eq!(out, "A".repeat(128));

        // 129-byte ASCII -> rejected
        let over_129_ascii = "a".repeat(129);
        assert_eq!(
            normalize_supplier_invoice_id(&over_129_ascii),
            Err(CanonicalError::OversizedInvoiceId { byte_len: 129 })
        );

        // Exact 128-byte 2-byte UTF-8 (64 x 'é' = 128 bytes)
        let exact_128_2byte = "é".repeat(64);
        assert_eq!(
            normalize_supplier_invoice_id(&exact_128_2byte)
                .unwrap()
                .len(),
            128
        );

        // NFD 64 x "e\u{0301}" is 192 bytes raw, but 128 bytes after NFC -> accepted
        let nfd_compresses_to_128 = "e\u{0301}".repeat(64);
        assert_eq!(nfd_compresses_to_128.len(), 192);
        assert_eq!(
            normalize_supplier_invoice_id(&nfd_compresses_to_128)
                .unwrap()
                .len(),
            128
        );

        // 129 bytes with multibyte UTF-8 (64 x 'é' + 'a') -> rejected
        let over_129_2byte = format!("{}a", "é".repeat(64));
        assert_eq!(
            normalize_supplier_invoice_id(&over_129_2byte),
            Err(CanonicalError::OversizedInvoiceId { byte_len: 129 })
        );

        // Exact 128-byte 4-byte UTF-8 (32 x '🚀' = 128 bytes)
        let exact_128_4byte = "🚀".repeat(32);
        assert_eq!(
            normalize_supplier_invoice_id(&exact_128_4byte)
                .unwrap()
                .len(),
            128
        );

        // 129 bytes with 4-byte UTF-8 (32 x '🚀' + 'x') -> rejected
        let over_129_4byte = format!("{}x", "🚀".repeat(32));
        assert_eq!(
            normalize_supplier_invoice_id(&over_129_4byte),
            Err(CanonicalError::OversizedInvoiceId { byte_len: 129 })
        );

        // 129 bytes with 3-byte UTF-8 (43 x '€' = 129 bytes) -> rejected
        let over_129_3byte = "€".repeat(43);
        assert_eq!(
            normalize_supplier_invoice_id(&over_129_3byte),
            Err(CanonicalError::OversizedInvoiceId { byte_len: 129 })
        );
    }

    #[test]
    fn rejects_all_forbidden_ascii_control_chars_and_allows_collapsible_ws() {
        let forbidden: Vec<u8> = (0x00..=0x08)
            .chain(0x0B..=0x0C)
            .chain(0x0E..=0x1F)
            .chain(std::iter::once(0x7F))
            .collect();

        for byte in forbidden {
            let ch = byte as char;
            // Embedded
            let embedded = format!("INV-{ch}-1");
            assert_eq!(
                normalize_supplier_invoice_id(&embedded),
                Err(CanonicalError::ForbiddenControlChar {
                    code_point: u32::from(byte),
                }),
                "expected forbidden control byte 0x{byte:02X} to be rejected when embedded"
            );
            // Leading / standalone (must be rejected BEFORE trimming)
            let leading = format!("{ch}INV");
            assert_eq!(
                normalize_supplier_invoice_id(&leading),
                Err(CanonicalError::ForbiddenControlChar {
                    code_point: u32::from(byte),
                }),
                "expected forbidden control byte 0x{byte:02X} to be rejected when leading"
            );
        }

        // Allowed ASCII whitespace control bytes: 0x09 (\t), 0x0A (\n), 0x0D (\r), 0x20 (' ')
        for byte in [0x09u8, 0x0A, 0x0D, 0x20] {
            let ch = byte as char;
            let s = format!("a{ch}b");
            assert_eq!(normalize_supplier_invoice_id(&s).unwrap(), "A B");
        }
    }
}
