import {
  neon,
  type NeonQueryFunctionInTransaction,
  type NeonQueryInTransaction,
} from '@neondatabase/serverless';

export type NeonTxn = NeonQueryFunctionInTransaction<false, false>;
export type SqlRow = Record<string, unknown>;

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantContextError';
  }
}

function assertValidUserId(userId: string): string {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new TenantContextError(
      'withUserHttpTx requires a non-empty authenticated userId for PostgreSQL FORCE RLS.',
    );
  }
  return userId.trim();
}

/**
 * Normalizes a PostgreSQL connection string for Neon's serverless HTTP `/sql` transport.
 *
 * Neon Console connection strings often include `channel_binding=require`, which is a
 * libpq SCRAM-SHA-256-PLUS TCP/TLS handshake option that conflicts with Neon's pooled
 * (`-pooler`) / HTTP `/sql` proxy on Cloudflare Workers. Stripping `channel_binding`
 * preserves HTTPS TLS transport and `sslmode=require` while preventing 500 connection errors.
 */
export function normalizeNeonHttpDatabaseUrl(databaseUrl: string): string {
  const trimmed = databaseUrl.trim();
  try {
    const schemeMatch = /^(postgres(?:ql)?):\/\//i.exec(trimmed);
    if (!schemeMatch) return trimmed;
    const scheme = schemeMatch[1].toLowerCase();
    const httpShadow = new URL(`http://${trimmed.slice(schemeMatch[0].length)}`);
    if (!httpShadow.searchParams.has('channel_binding')) {
      return trimmed;
    }
    httpShadow.searchParams.delete('channel_binding');
    return `${scheme}://${httpShadow.href.slice('http://'.length)}`;
  } catch {
    return trimmed;
  }
}

/**
 * Executes tenant-scoped PostgreSQL queries over Neon HTTP inside a SINGLE
 * non-interactive transaction that first sets `app.current_user_id` locally
 * (`set_config(..., true)`).
 *
 * SECURITY RULE (`TDN §9.3`, `AGENTS.md §4 #6`):
 * Standalone `neon()` HTTP calls on tenant tables (`business_profiles`,
 * `contacts`, `invoices`, `tx_submissions`) are FORBIDDEN because HTTP queries
 * are stateless across pooled connections and would lose `app.current_user_id`.
 * All tenant queries MUST go through `withUserHttpTx`.
 *
 * Returns the result arrays corresponding 1-to-1 with `buildQueries(txn)`
 * (the leading `set_config` statement result is stripped).
 */
export async function withUserHttpTx(
  databaseUrl: string,
  userId: string,
  buildQueries: (sql: NeonTxn) => NeonQueryInTransaction[],
): Promise<SqlRow[][]> {
  const validUserId = assertValidUserId(userId);
  const sql = neon(normalizeNeonHttpDatabaseUrl(databaseUrl));

  const results = await sql.transaction((txn) => [
    txn`SELECT set_config('app.current_user_id', ${validUserId}::text, true)`,
    ...buildQueries(txn),
  ]);

  if (!Array.isArray(results) || results.length < 1) {
    throw new Error('Neon HTTP transaction returned an unexpected empty result set.');
  }

  return results.slice(1) as SqlRow[][];
}

/**
 * Executes non-tenant / `SECURITY DEFINER` RPC-verified operations over Neon HTTP
 * inside a single transaction (explicitly clearing `app.current_user_id` to empty
 * string so any accidental direct tenant-table read fails closed under FORCE RLS).
 *
 * Permitted ONLY for:
 * - `SELECT * FROM get_public_payment_request($1)`
 * - `SELECT * FROM apply_verified_invoice_sync(...)`
 * - `SELECT record_guest_tx_submission(...)`
 * - `payments_cache` upserts/reads (RPC-verified public on-chain mirror)
 */
export async function withScopedSystemHttpTx(
  databaseUrl: string,
  buildQueries: (sql: NeonTxn) => NeonQueryInTransaction[],
): Promise<SqlRow[][]> {
  const sql = neon(normalizeNeonHttpDatabaseUrl(databaseUrl));

  const results = await sql.transaction((txn) => [
    txn`SELECT set_config('app.current_user_id', ''::text, true)`,
    ...buildQueries(txn),
  ]);

  if (!Array.isArray(results) || results.length < 1) {
    throw new Error('Neon HTTP system transaction returned an unexpected empty result set.');
  }

  return results.slice(1) as SqlRow[][];
}
