import { InvoiceValidationError } from './types.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Escapes a string per RFC 8785 §3.2.2.2 and rejects lone UTF-16 surrogates.
 */
function serializeJcsString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);

    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= value.length) {
        throw new InvoiceValidationError(
          'INVALID_JCS_VALUE',
          'Lone high UTF-16 surrogate is not valid in JCS',
        );
      }
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new InvoiceValidationError(
          'INVALID_JCS_VALUE',
          'Lone high UTF-16 surrogate is not valid in JCS',
        );
      }
      out += value[i] + value[i + 1];
      i++;
      continue;
    }

    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new InvoiceValidationError(
        'INVALID_JCS_VALUE',
        'Lone low UTF-16 surrogate is not valid in JCS',
      );
    }

    switch (code) {
      case 0x08:
        out += '\\b';
        break;
      case 0x09:
        out += '\\t';
        break;
      case 0x0a:
        out += '\\n';
        break;
      case 0x0c:
        out += '\\f';
        break;
      case 0x0d:
        out += '\\r';
        break;
      case 0x22:
        out += '\\"';
        break;
      case 0x5c:
        out += '\\\\';
        break;
      default:
        if (code < 0x20) {
          out += `\\u00${code.toString(16).padStart(2, '0')}`;
        } else {
          out += value[i];
        }
        break;
    }
  }
  out += '"';
  return out;
}

function serializeJcsValue(value: unknown): string {
  if (value === null) {
    return 'null';
  }

  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new InvoiceValidationError(
          'INVALID_JCS_VALUE',
          'Non-finite numbers (NaN, Infinity, -Infinity) are not valid in JCS',
        );
      }
      return Object.is(value, -0) ? '0' : String(value);
    case 'string':
      return serializeJcsString(value);
    case 'object': {
      if (Array.isArray(value)) {
        const items: string[] = new Array(value.length);
        for (let i = 0; i < value.length; i++) {
          items[i] = serializeJcsValue(value[i]);
        }
        return `[${items.join(',')}]`;
      }
      if (!isPlainObject(value)) {
        throw new InvoiceValidationError(
          'INVALID_JCS_VALUE',
          'Non-plain objects are not valid in JCS',
        );
      }

      // Sort keys by UTF-16 code units per RFC 8785 §3.2.3
      const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const entries: string[] = new Array(keys.length);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        entries[i] = `${serializeJcsString(key)}:${serializeJcsValue(value[key])}`;
      }
      return `{${entries.join(',')}}`;
    }
    default:
      throw new InvoiceValidationError(
        'INVALID_JCS_VALUE',
        `Unsupported JCS value type: ${typeof value}`,
      );
  }
}

/**
 * Serializes a JSON-compatible value according to RFC 8785 (JCS).
 */
export function canonicalizeJcs(value: unknown): string {
  return serializeJcsValue(value);
}
