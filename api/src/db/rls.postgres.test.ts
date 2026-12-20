import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim() || '';
const TEST_ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL?.trim() || '';

if (!TEST_DATABASE_URL) {
  console.warn(
    '[UNEXECUTED] api/src/db/rls.postgres.test.ts: UNEXECUTED: TEST_DATABASE_URL not set. ' +
      'Skipping live PostgreSQL NOBYPASSRLS / FORCE RLS negative-tenant integration tests. ' +
      'Note: InMemoryDevStore unit tests do NOT prove PostgreSQL RLS enforcement.',
  );
}

const currentDir = dirname(fileURLToPath(import.meta.url));
const migration0001Path = resolve(currentDir, '../../migrations/0001_initial_schema.sql');
const migration0002Path = resolve(currentDir, '../../migrations/0002_rls_and_roles.sql');

const BUYER_G = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const RECIPIENT_G = 'GB7TAYRUZGE6TVT7NHP5SMIZRNQA6PLM423EYISAOAP3MKYIQMVYP2JO';
const ASSET_C = 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ';
const MERCHANT_HEX = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20';
const KEY_HEX = '1b3c4c3f9615fb5fbda8634a6169f0a2cc7b8d44e3403e38acb9c875737f7481';
const DIGEST_HEX = '91324e6d2c11d27abc0234d084f9422c75c814519bb642410d634c4497ca1f98';

describe.skipIf(!TEST_DATABASE_URL)(
  'PostgreSQL NOBYPASSRLS + FORCE RLS negative-tenant isolation (live DB)',
  () => {
    let adminClient: Client;
    let appClient: Client;
    const useSeparateAppClient = Boolean(TEST_ADMIN_DATABASE_URL);
    const tenantA = `rls_tenant_a_${Date.now()}`;
    const tenantB = `rls_tenant_b_${Date.now()}`;
    const draftReqId = `rls_draft_req_${Date.now()}_00000001`;
    const sentReqId = `rls_sent_req_${Date.now()}_00000002`;

    async function beginAsAppRole(userId: string) {
      await appClient.query('BEGIN');
      if (!useSeparateAppClient) {
        await appClient.query('SET LOCAL ROLE routeseal_app');
      }
      await appClient.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
    }

    beforeAll(async () => {
      adminClient = new Client({
        connectionString: useSeparateAppClient ? TEST_ADMIN_DATABASE_URL : TEST_DATABASE_URL,
      });
      await adminClient.connect();

      const sql0001 = readFileSync(migration0001Path, 'utf8');
      const sql0002 = readFileSync(migration0002Path, 'utf8');
      await adminClient.query(sql0001);
      await adminClient.query(sql0002);

      if (useSeparateAppClient) {
        appClient = new Client({ connectionString: TEST_DATABASE_URL });
        await appClient.connect();
        const who = await appClient.query<{ current_user: string }>('SELECT current_user');
        expect(who.rows[0].current_user).toBe('routeseal_app');
      } else {
        appClient = adminClient;
        // PostgreSQL 16+ non-superuser CREATEROLE roles (e.g. Neon neondb_owner) need explicit SET membership
        await adminClient.query(`
          DO $$
          BEGIN
            IF current_user <> 'routeseal_app'
               AND NOT pg_has_role(current_user, 'routeseal_app', 'SET') THEN
              EXECUTE format('GRANT routeseal_app TO %I', current_user);
            END IF;
          END
          $$;
        `);
      }
    }, 30_000);

    afterAll(async () => {
      if (useSeparateAppClient && appClient) {
        await appClient.end().catch(() => {});
      }
      if (!adminClient) return;
      try {
        await adminClient.query('DELETE FROM tx_submissions WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
        await adminClient.query('DELETE FROM invoices WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
        await adminClient.query('DELETE FROM contacts WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
        await adminClient.query('DELETE FROM business_profiles WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
      } finally {
        await adminClient.end();
      }
    });

    it('verifies routeseal_app has NOBYPASSRLS and all 4 tenant tables enforce FORCE ROW LEVEL SECURITY', async () => {
      const roleRes = await adminClient.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
        `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'routeseal_app'`,
      );
      expect(roleRes.rows).toHaveLength(1);
      expect(roleRes.rows[0].rolbypassrls).toBe(false);
      expect(roleRes.rows[0].rolsuper).toBe(false);

      const rlsRes = await adminClient.query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
         WHERE relname IN ('business_profiles', 'contacts', 'invoices', 'tx_submissions')
         ORDER BY relname`,
      );
      expect(rlsRes.rows).toHaveLength(4);
      for (const row of rlsRes.rows) {
        expect(row.relrowsecurity).toBe(true);
        expect(row.relforcerowsecurity).toBe(true);
      }
    });

    it('denies cross-tenant reads/writes and fails closed when app.current_user_id is unset under routeseal_app', async () => {
      // 1. Seed Tenant A rows as routeseal_app with app.current_user_id = tenantA
      await beginAsAppRole(tenantA);
      try {
        await appClient.query(
          `INSERT INTO business_profiles (owner_user_id, business_name) VALUES ($1, $2)`,
          [tenantA, 'Tenant A Private Business'],
        );

        await appClient.query(
          `INSERT INTO contacts (owner_user_id, kind, display_name, email, notes)
           VALUES ($1, 'buyer', 'Secret Buyer', 'secret@tenant-a.test', 'Private note')`,
          [tenantA],
        );

        await appClient.query(
          `INSERT INTO invoices (
             owner_user_id, request_id, merchant_id_hex, supplier_business_name,
             supplier_invoice_id, normalized_invoice_id, invoice_key_hex, invoice_digest_hex,
             buyer_address, expected_recipient, route_version, asset_contract,
             amount_atomic, memo, internal_notes, expires_at, status
           ) VALUES
           ($1, $2, $4, 'Tenant A Corp', 'INV-DRAFT', 'INV-DRAFT', $5, $6, $7, $8, 1, $9, '1000000', 'Draft memo', 'TOP SECRET DRAFT', 1797724800, 'draft'),
           ($1, $3, $4, 'Tenant A Corp', 'INV-SENT',  'INV-SENT',  $5, $6, $7, $8, 1, $9, '2000000', 'Public memo', 'TOP SECRET SENT', 1797724800, 'sent')`,
          [tenantA, draftReqId, sentReqId, MERCHANT_HEX, KEY_HEX, DIGEST_HEX, BUYER_G, RECIPIENT_G, ASSET_C],
        );

        await appClient.query('COMMIT');
      } catch (err) {
        await appClient.query('ROLLBACK');
        throw err;
      }

      // 2. Unset app.current_user_id -> MUST fail closed (0 rows across tenant tables)
      await beginAsAppRole('');
      try {
        const profiles = await appClient.query('SELECT * FROM business_profiles');
        const contacts = await appClient.query('SELECT * FROM contacts');
        const invoices = await appClient.query('SELECT * FROM invoices');
        expect(profiles.rows).toHaveLength(0);
        expect(contacts.rows).toHaveLength(0);
        expect(invoices.rows).toHaveLength(0);
        await appClient.query('COMMIT');
      } finally {
        await appClient.query('ROLLBACK').catch(() => {});
      }

      // 3. Tenant B cannot read, update, delete, or spoof-insert Tenant A rows
      await beginAsAppRole(tenantB);
      try {
        const profilesB = await appClient.query('SELECT * FROM business_profiles');
        const contactsB = await appClient.query('SELECT * FROM contacts');
        const invoicesB = await appClient.query('SELECT * FROM invoices');
        expect(profilesB.rows).toHaveLength(0);
        expect(contactsB.rows).toHaveLength(0);
        expect(invoicesB.rows).toHaveLength(0);

        const updateAttempt = await appClient.query(
          `UPDATE invoices SET status = 'cancelled' WHERE request_id = $1 RETURNING id`,
          [sentReqId],
        );
        expect(updateAttempt.rows).toHaveLength(0);

        await expect(
          appClient.query(
            `INSERT INTO contacts (owner_user_id, kind, display_name) VALUES ($1, 'buyer', 'Spoof')`,
            [tenantA],
          ),
        ).rejects.toThrow();

        await appClient.query('ROLLBACK');
      } catch (err) {
        await appClient.query('ROLLBACK');
        throw err;
      }

      // 4. get_public_payment_request returns 0 rows for draft and exact 14 fields for sent
      await beginAsAppRole('');
      try {
        const draftPublic = await appClient.query(
          'SELECT * FROM get_public_payment_request($1)',
          [draftReqId],
        );
        expect(draftPublic.rows).toHaveLength(0);

        const sentPublic = await appClient.query(
          'SELECT * FROM get_public_payment_request($1)',
          [sentReqId],
        );
        expect(sentPublic.rows).toHaveLength(1);
        expect(Object.keys(sentPublic.rows[0]).sort()).toEqual([
          'amount_atomic',
          'asset_contract',
          'buyer_address',
          'expected_recipient',
          'expires_at',
          'invoice_digest_hex',
          'invoice_key_hex',
          'mandate_id_hex',
          'memo',
          'merchant_id_hex',
          'request_id',
          'status',
          'supplier_business_name',
          'supplier_invoice_id',
        ]);
        await appClient.query('COMMIT');
      } finally {
        await appClient.query('ROLLBACK').catch(() => {});
      }
    }, 30_000);
  },
);
