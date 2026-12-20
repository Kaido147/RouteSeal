-- RouteSeal Track A — Migration 0002: Least-Privilege NOBYPASSRLS Role, FORCE RLS & Public Projection
-- Authoritative references: Docs/Architecture/technical-design-note.md (§9.3),
--                           Docs/Architecture/decision-register.md (HACK-02, HACK-04)
--
-- SECURITY GUARANTEES:
--   1. The Worker connects as least-privilege role `routeseal_app` with `NOBYPASSRLS`.
--   2. Every tenant table enables BOTH `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`
--      with fail-closed predicate `owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')`.
--      When `app.current_user_id` is unset or empty, `NULLIF(..., '')` yields `NULL` and
--      `owner_user_id = NULL` evaluates to UNKNOWN (false), denying all tenant rows.
--   3. Public `/pay/:requestId` reads execute exclusively through `get_public_payment_request(TEXT)`
--      returning ONLY the 14 approved public fields for `status <> 'draft'` (`HACK-04`).
--   4. Zero fake/demo data is seeded.

-- ---------------------------------------------------------------------------
-- 1. Least-privilege application role (`NOBYPASSRLS`)
-- In Neon Cloud, set the role password via Neon Console or ALTER ROLE after migration
-- and supply it only in Cloudflare Worker secrets (`wrangler secret put DATABASE_URL`).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_rolsuper     BOOLEAN;
    v_rolbypassrls BOOLEAN;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'routeseal_app') THEN
        CREATE ROLE routeseal_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
    ELSE
        BEGIN
            ALTER ROLE routeseal_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
        EXCEPTION
            WHEN insufficient_privilege THEN
                -- On Neon Cloud, roles created via Console UI are owned by cloud_admin.
                -- Allow migration to proceed ONLY if routeseal_app already enforces NOBYPASSRLS & NOSUPERUSER.
                SELECT rolsuper, rolbypassrls
                  INTO v_rolsuper, v_rolbypassrls
                  FROM pg_roles
                 WHERE rolname = 'routeseal_app';
                IF v_rolsuper OR v_rolbypassrls THEN
                    RAISE EXCEPTION
                        'Role routeseal_app MUST have NOSUPERUSER and NOBYPASSRLS (rolsuper=%, rolbypassrls=%).',
                        v_rolsuper, v_rolbypassrls;
                END IF;
                RAISE NOTICE 'routeseal_app already exists with NOSUPERUSER + NOBYPASSRLS; continuing with grants and FORCE RLS.';
        END;
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO routeseal_app;

REVOKE ALL ON TABLE business_profiles, contacts, invoices, payments_cache, tx_submissions FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    business_profiles,
    contacts,
    invoices,
    payments_cache,
    tx_submissions
TO routeseal_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO routeseal_app;

-- ---------------------------------------------------------------------------
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 4 tenant tables
-- ---------------------------------------------------------------------------
ALTER TABLE business_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;

ALTER TABLE tx_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tx_submissions FORCE ROW LEVEL SECURITY;

-- business_profiles policy
DROP POLICY IF EXISTS business_profiles_tenant_isolation ON business_profiles;
CREATE POLICY business_profiles_tenant_isolation
    ON business_profiles
    FOR ALL
    USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''))
    WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''));

-- contacts policy
DROP POLICY IF EXISTS contacts_tenant_isolation ON contacts;
CREATE POLICY contacts_tenant_isolation
    ON contacts
    FOR ALL
    USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''))
    WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''));

-- invoices policy
DROP POLICY IF EXISTS invoices_tenant_isolation ON invoices;
CREATE POLICY invoices_tenant_isolation
    ON invoices
    FOR ALL
    USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''))
    WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''));

-- tx_submissions policy (fail-closed: tenant rows visible/mutable only by their owner)
DROP POLICY IF EXISTS tx_submissions_tenant_isolation ON tx_submissions;
CREATE POLICY tx_submissions_tenant_isolation
    ON tx_submissions
    FOR ALL
    USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''))
    WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), ''));

-- ---------------------------------------------------------------------------
-- 3. Narrowly scoped SECURITY DEFINER read-only projection for /pay/:requestId
-- Returns ONLY the exact 14 approved public fields for non-draft invoices (`HACK-04`).
-- Never exposes `id`, `owner_user_id`, `contact_id`, `internal_notes`, or drafts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_public_payment_request(p_request_id TEXT)
RETURNS TABLE (
    request_id             TEXT,
    merchant_id_hex        TEXT,
    supplier_business_name TEXT,
    supplier_invoice_id    TEXT,
    invoice_key_hex        TEXT,
    invoice_digest_hex     TEXT,
    buyer_address          TEXT,
    expected_recipient     TEXT,
    asset_contract         TEXT,
    amount_atomic          TEXT,
    memo                   TEXT,
    expires_at             BIGINT,
    status                 TEXT,
    mandate_id_hex         TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        i.request_id,
        i.merchant_id_hex,
        i.supplier_business_name,
        i.supplier_invoice_id,
        i.invoice_key_hex,
        i.invoice_digest_hex,
        i.buyer_address,
        i.expected_recipient,
        i.asset_contract,
        i.amount_atomic,
        i.memo,
        i.expires_at,
        i.status,
        i.mandate_id_hex
    FROM invoices AS i
    WHERE i.request_id = p_request_id
      AND i.status <> 'draft'
    LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- 4. Narrowly scoped SECURITY DEFINER functions for RPC-verified guest sync
-- Called ONLY after the Worker independently verifies `txHash` against Stellar
-- Testnet RPC (`getTransaction` + `getEvents` + `get_mandate` + `get_receipt`).
-- Enforces SQL-level binding to `(request_id, merchant_id_hex, invoice_key_hex)`.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION apply_verified_invoice_sync(
    p_request_id      TEXT,
    p_merchant_id_hex TEXT,
    p_invoice_key_hex TEXT,
    p_mandate_id_hex  TEXT,
    p_new_status      TEXT
)
RETURNS TABLE (
    matched_invoice_id UUID,
    updated_status     TEXT
)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    UPDATE invoices AS i
    SET
        status = p_new_status,
        mandate_id_hex = p_mandate_id_hex,
        updated_at = now()
    WHERE i.request_id = p_request_id
      AND i.status <> 'draft'
      AND i.merchant_id_hex = p_merchant_id_hex
      AND i.invoice_key_hex = p_invoice_key_hex
      AND (i.mandate_id_hex IS NULL OR i.mandate_id_hex = p_mandate_id_hex)
      AND p_new_status IN ('approved', 'settled', 'outdated_route', 'expired', 'cancelled')
    RETURNING i.id AS matched_invoice_id, i.status AS updated_status;
$$;

CREATE OR REPLACE FUNCTION record_guest_tx_submission(
    p_tx_hash        TEXT,
    p_request_id     TEXT,
    p_mandate_id_hex TEXT,
    p_action         TEXT,
    p_tx_state       TEXT,
    p_ledger         INTEGER,
    p_error_code     TEXT,
    p_error_message  TEXT,
    p_verified_at    TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_invoice_id UUID;
BEGIN
    SELECT i.id INTO v_invoice_id
    FROM invoices AS i
    WHERE i.request_id = p_request_id
      AND i.status <> 'draft'
    LIMIT 1;

    IF v_invoice_id IS NULL THEN
        RETURN FALSE;
    END IF;

    INSERT INTO tx_submissions (
        tx_hash,
        owner_user_id,
        invoice_id,
        request_id,
        mandate_id_hex,
        action,
        tx_state,
        ledger,
        error_code,
        error_message,
        verified_at
    ) VALUES (
        p_tx_hash,
        NULL,
        v_invoice_id,
        p_request_id,
        p_mandate_id_hex,
        p_action,
        p_tx_state,
        p_ledger,
        p_error_code,
        p_error_message,
        p_verified_at
    )
    ON CONFLICT (tx_hash) DO UPDATE SET
        mandate_id_hex = COALESCE(EXCLUDED.mandate_id_hex, tx_submissions.mandate_id_hex),
        tx_state       = EXCLUDED.tx_state,
        ledger         = COALESCE(EXCLUDED.ledger, tx_submissions.ledger),
        error_code     = EXCLUDED.error_code,
        error_message  = EXCLUDED.error_message,
        verified_at    = COALESCE(EXCLUDED.verified_at, tx_submissions.verified_at)
    WHERE tx_submissions.owner_user_id IS NULL
      AND tx_submissions.request_id = p_request_id;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION get_public_payment_request(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_payment_request(TEXT) TO routeseal_app;

REVOKE ALL ON FUNCTION apply_verified_invoice_sync(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_verified_invoice_sync(TEXT, TEXT, TEXT, TEXT, TEXT) TO routeseal_app;

REVOKE ALL ON FUNCTION record_guest_tx_submission(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_guest_tx_submission(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TIMESTAMPTZ) TO routeseal_app;
