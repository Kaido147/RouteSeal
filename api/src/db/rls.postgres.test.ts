import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim() || '';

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
    let client: Client;
    const tenantA = `rls_tenant_a_${Date.now()}`;
    const tenantB = `rls_tenant_b_${Date.now()}`;
    const draftReqId = `rls_draft_req_${Date.now()}_00000001`;
    const sentReqId = `rls_sent_req_${Date.now()}_00000002`;

    beforeAll(async () => {
      client = new Client({ connectionString: TEST_DATABASE_URL });
      await client.connect();

      const sql0001 = readFileSync(migration0001Path, 'utf8');
      const sql0002 = readFileSync(migration0002Path, 'utf8');
      await client.query(sql0001);
      await client.query(sql0002);
    });

    afterAll(async () => {
      if (!client) return;
      try {
        await client.query('DELETE FROM tx_submissions WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
        await client.query('DELETE FROM invoices WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
        await client.query('DELETE FROM contacts WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
        await client.query('DELETE FROM business_profiles WHERE owner_user_id IN ($1, $2)', [
          tenantA,
          tenantB,
        ]);
      } finally {
        await client.end();
      }
    });

    it('verifies routeseal_app has NOBYPASSRLS and all 4 tenant tables enforce FORCE ROW LEVEL SECURITY', async () => {
      const roleRes = await client.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
        `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'routeseal_app'`,
      );
      expect(roleRes.rows).toHaveLength(1);
      expect(roleRes.rows[0].rolbypassrls).toBe(false);
      expect(roleRes.rows[0].rolsuper).toBe(false);

      const rlsRes = await client.query<{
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
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE routeseal_app');
        await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [tenantA]);

        await client.query(
          `INSERT INTO business_profiles (owner_user_id, business_name) VALUES ($1, $2)`,
          [tenantA, 'Tenant A Private Business'],
        );

        await client.query(
          `INSERT INTO contacts (owner_user_id, kind, display_name, email, notes)
           VALUES ($1, 'buyer', 'Secret Buyer', 'secret@tenant-a.test', 'Private note')`,
          [tenantA],
        );

        await client.query(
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

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }

      // 2. Unset app.current_user_id -> MUST fail closed (0 rows across tenant tables)
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE routeseal_app');
        await client.query(`SELECT set_config('app.current_user_id', '', true)`);

        const profiles = await client.query('SELECT * FROM business_profiles');
        const contacts = await client.query('SELECT * FROM contacts');
        const invoices = await client.query('SELECT * FROM invoices');
        expect(profiles.rows).toHaveLength(0);
        expect(contacts.rows).toHaveLength(0);
        expect(invoices.rows).toHaveLength(0);
        await client.query('COMMIT');
      } finally {
        await client.query('ROLLBACK').catch(() => {});
      }

      // 3. Tenant B cannot read, update, delete, or spoof-insert Tenant A rows
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE routeseal_app');
        await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [tenantB]);

        const profilesB = await client.query('SELECT * FROM business_profiles');
        const contactsB = await client.query('SELECT * FROM contacts');
        const invoicesB = await client.query('SELECT * FROM invoices');
        expect(profilesB.rows).toHaveLength(0);
        expect(contactsB.rows).toHaveLength(0);
        expect(invoicesB.rows).toHaveLength(0);

        const updateAttempt = await client.query(
          `UPDATE invoices SET status = 'cancelled' WHERE request_id = $1 RETURNING id`,
          [sentReqId],
        );
        expect(updateAttempt.rows).toHaveLength(0);

        await expect(
          client.query(
            `INSERT INTO contacts (owner_user_id, kind, display_name) VALUES ($1, 'buyer', 'Spoof')`,
            [tenantA],
          ),
        ).rejects.toThrow();

        await client.query('ROLLBACK');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }

      // 4. get_public_payment_request returns 0 rows for draft and exact 14 fields for sent
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE routeseal_app');
        await client.query(`SELECT set_config('app.current_user_id', '', true)`);

        const draftPublic = await client.query(
          'SELECT * FROM get_public_payment_request($1)',
          [draftReqId],
        );
        expect(draftPublic.rows).toHaveLength(0);

        const sentPublic = await client.query(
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
        await client.query('COMMIT');
      } finally {
        await client.query('ROLLBACK').catch(() => {});
      }
    });
  },
);
