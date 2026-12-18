use std::cmp::Ordering;
use std::fmt::Write as _;

use serde_json::{Number, Value};

use crate::error::CanonicalError;

/// Compares two strings by their UTF-16 code unit sequence per RFC 8785 §3.2.3.
///
/// Rust's default `str::cmp` compares by Unicode scalar value (UTF-8), which sorts
/// supplementary-plane characters (`> U+FFFF`) *after* `U+E000..=U+FFFF`, whereas
/// RFC 8785 requires sorting by UTF-16 code units (where surrogate pairs `0xD800..=0xDFFF`
/// sort *before* `U+E000..=U+FFFF`).
pub(crate) fn cmp_utf16(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// Serializes any `serde_json::Value` according to RFC 8785 JSON Canonicalization Scheme (JCS).
///
/// - Object keys are sorted by UTF-16 code units (RFC 8785 §3.2.3).
/// - No insignificant whitespace is emitted.
/// - Strings are escaped strictly per RFC 8785 §3.2.2.2 (`\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`,
///   other `< 0x20` as lowercase `\u00xx`; raw UTF-8 otherwise; `/` is never escaped).
/// - Numbers follow RFC 8785 §3.2.2.3 (rejecting non-finite numbers).
pub fn canonicalize_jcs(value: &Value) -> Result<String, CanonicalError> {
    let mut out = String::new();
    write_jcs_value(value, &mut out)?;
    Ok(out)
}

/// Formats an `f64` according to RFC 8785 §3.2.2.3 (ECMAScript `Number::toString`).
///
/// Returns `Err(CanonicalError::UnsupportedNumber)` for `NaN`, `+Infinity`, and `-Infinity`.
pub fn canonicalize_f64(value: f64) -> Result<String, CanonicalError> {
    let mut out = String::new();
    write_es6_f64(value, &mut out)?;
    Ok(out)
}

fn write_jcs_value(value: &Value, out: &mut String) -> Result<(), CanonicalError> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Number(num) => write_jcs_number(num, out)?,
        Value::String(s) => write_jcs_string(s, out),
        Value::Array(items) => {
            out.push('[');
            for (idx, item) in items.iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_jcs_value(item, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            entries.sort_by(|(a, _), (b, _)| cmp_utf16(a, b));

            out.push('{');
            for (idx, (key, val)) in entries.into_iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_jcs_string(key, out);
                out.push(':');
                write_jcs_value(val, out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn write_jcs_string(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '\u{0008}' => out.push_str("\\b"),
            '\u{0009}' => out.push_str("\\t"),
            '\u{000A}' => out.push_str("\\n"),
            '\u{000C}' => out.push_str("\\f"),
            '\u{000D}' => out.push_str("\\r"),
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_jcs_number(num: &Number, out: &mut String) -> Result<(), CanonicalError> {
    if let Some(u) = num.as_u64() {
        let _ = write!(out, "{u}");
        return Ok(());
    }
    if let Some(i) = num.as_i64() {
        let _ = write!(out, "{i}");
        return Ok(());
    }
    if let Some(f) = num.as_f64() {
        return write_es6_f64(f, out);
    }
    Err(CanonicalError::UnsupportedNumber)
}

fn write_es6_f64(value: f64, out: &mut String) -> Result<(), CanonicalError> {
    if !value.is_finite() {
        return Err(CanonicalError::UnsupportedNumber);
    }
    if value == 0.0 {
        // RFC 8785 §3.2.2.3: both +0.0 and -0.0 serialize as "0".
        out.push('0');
        return Ok(());
    }
    if value < 0.0 {
        out.push('-');
    }

    let abs = value.abs();
    let sci = format!("{abs:e}");
    let (mantissa, exp_str) = sci
        .split_once('e')
        .ok_or(CanonicalError::UnsupportedNumber)?;
    let exp: i32 = exp_str
        .parse()
        .map_err(|_| CanonicalError::UnsupportedNumber)?;

    let digits_owned: String = mantissa.chars().filter(|&c| c != '.').collect();
    let digits = digits_owned.trim_end_matches('0');
    let k = digits.len() as i32;
    let n = exp + 1;

    if k <= n && n <= 21 {
        out.push_str(digits);
        for _ in 0..(n - k) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        let split = n as usize;
        out.push_str(&digits[..split]);
        out.push('.');
        out.push_str(&digits[split..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        out.push_str(digits);
    } else {
        if k == 1 {
            out.push_str(digits);
        } else {
            out.push_str(&digits[..1]);
            out.push('.');
            out.push_str(&digits[1..]);
        }
        out.push('e');
        let e = n - 1;
        if e >= 0 {
            out.push('+');
        } else {
            out.push('-');
        }
        let _ = write!(out, "{}", e.unsigned_abs());
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Map, Value};

    use super::*;

    #[test]
    fn rfc8785_section_3_2_3_utf16_key_sorting() {
        // Exact sorting test from RFC 8785 §3.2.3:
        // Supplementary-plane U+1F600 (UTF-16 surrogate 0xD83D 0xDE00) MUST sort BEFORE U+FB33 (0xFB33),
        // even though in UTF-8 / Unicode scalar order U+FB33 < U+1F600.
        let mut map = Map::new();
        map.insert("\u{20ac}".to_owned(), Value::String("Euro Sign".to_owned()));
        map.insert("\r".to_owned(), Value::String("Carriage Return".to_owned()));
        map.insert("1".to_owned(), Value::String("One".to_owned()));
        map.insert("\u{0080}".to_owned(), Value::String("Control".to_owned()));
        map.insert(
            "\u{00f6}".to_owned(),
            Value::String("Latin Small Letter O With Diaeresis".to_owned()),
        );
        map.insert(
            "\u{1f600}".to_owned(),
            Value::String("Emoji: Grinning Face".to_owned()),
        );
        map.insert(
            "\u{fb33}".to_owned(),
            Value::String("Hebrew Letter Dalet With Dagesh".to_owned()),
        );

        let jcs = canonicalize_jcs(&Value::Object(map)).unwrap();
        let expected = concat!(
            "{\"\\r\":\"Carriage Return\",",
            "\"1\":\"One\",",
            "\"\u{0080}\":\"Control\",",
            "\"\u{00f6}\":\"Latin Small Letter O With Diaeresis\",",
            "\"\u{20ac}\":\"Euro Sign\",",
            "\"\u{1f600}\":\"Emoji: Grinning Face\",",
            "\"\u{fb33}\":\"Hebrew Letter Dalet With Dagesh\"}"
        );
        assert_eq!(jcs, expected);
    }

    #[test]
    fn rfc8785_string_escaping_rules() {
        let val = json!({
            "controls": "\u{0000}\u{0008}\u{0009}\u{000a}\u{000b}\u{000c}\u{000d}\u{001f}",
            "slash": "a/b/c",
            "quotes_and_backslash": "\"\\",
            "unicode": "café € 🚀"
        });
        let jcs = canonicalize_jcs(&val).unwrap();
        assert_eq!(
            jcs,
            "{\"controls\":\"\\u0000\\b\\t\\n\\u000b\\f\\r\\u001f\",\"quotes_and_backslash\":\"\\\"\\\\\",\"slash\":\"a/b/c\",\"unicode\":\"café € 🚀\"}"
        );
    }

    #[test]
    fn rfc8785_number_serialization_and_non_finite_rejection() {
        assert_eq!(canonicalize_f64(0.0).unwrap(), "0");
        assert_eq!(canonicalize_f64(-0.0).unwrap(), "0");
        assert_eq!(canonicalize_f64(100.0).unwrap(), "100");
        assert_eq!(canonicalize_f64(-100.0).unwrap(), "-100");
        assert_eq!(canonicalize_f64(1.5).unwrap(), "1.5");
        assert_eq!(canonicalize_f64(1e-6).unwrap(), "0.000001");
        assert_eq!(canonicalize_f64(1e-7).unwrap(), "1e-7");
        assert_eq!(canonicalize_f64(1e20).unwrap(), "100000000000000000000");
        assert_eq!(canonicalize_f64(1e21).unwrap(), "1e+21");
        assert_eq!(
            canonicalize_f64(333_333_333.333_333_3).unwrap(),
            "333333333.3333333"
        );
        assert_eq!(canonicalize_f64(5e-324).unwrap(), "5e-324");

        assert_eq!(
            canonicalize_f64(f64::NAN),
            Err(CanonicalError::UnsupportedNumber)
        );
        assert_eq!(
            canonicalize_f64(f64::INFINITY),
            Err(CanonicalError::UnsupportedNumber)
        );
        assert_eq!(
            canonicalize_f64(f64::NEG_INFINITY),
            Err(CanonicalError::UnsupportedNumber)
        );

        let val = json!({
            "b": [1, 0, -0.0, true, false, null],
            "a": { "z": 9_007_199_254_740_991u64, "a": 1 }
        });
        assert_eq!(
            canonicalize_jcs(&val).unwrap(),
            "{\"a\":{\"a\":1,\"z\":9007199254740991},\"b\":[1,0,0,true,false,null]}"
        );
    }
}
