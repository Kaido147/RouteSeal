-- RouteSeal Track A — Migration 0001: Initial 6-Table Schema (Non-Authoritative Workspace)
-- Authoritative references: Docs/Architecture/technical-design-note.md (§9.3),
--                           Docs/Architecture/decision-register.md (HACK-01..HACK-06)
--
-- IMPORTANT BOUNDARIES:
--   1. This database is strictly NON-AUTHORITATIVE convenience storage.
--      On-chain RouteSealContract v1 on Stellar Testnet is the sole authority for
--      merchant attestation, route versioning, mandate state, and settlement proofs.
--   2. Table 1 of 6 (`neon_auth.user`) is provisioned and managed by Neon Auth
--      (Managed Better Auth). Its primary key (`id` / JWT `sub` claim) is referenced
--      logically by `owner_user_id TEXT` across tenant tables below.
--   3. Zero fake/demo data is seeded in migrations.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Table 2 of 6: business_profiles (Off-chain website profile; HACK-03 Layer 1 & 2)
-- Creating a website business profile or saving a linked_wallet_address NEVER
-- creates or implies an attested on-chain merchant (Layer 3).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS business_profiles (
    owner_user_id         TEXT        PRIMARY KEY,
    business_name         TEXT        NOT NULL CHECK (char_length(trim(business_name)) BETWEEN 1 AND 160),
    display_email         TEXT        CHECK (display_email IS NULL OR char_length(display_email) <= 254),
    linked_wallet_address TEXT        CHECK (linked_wallet_address IS NULL OR linked_wallet_address ~ '^G[A-Z2-7]{55}$'),
    merchant_id_hex       TEXT        CHECK (merchant_id_hex IS NULL OR merchant_id_hex ~ '^[0-9a-f]{64}$'),
    last_synced_ledger    INTEGER     CHECK (last_synced_ledger IS NULL OR last_synced_ledger >= 0),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_business_profiles_linked_wallet
    ON business_profiles (linked_wallet_address)
    WHERE linked_wallet_address IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_business_profiles_merchant_id
    ON business_profiles (merchant_id_hex)
    WHERE merchant_id_hex IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Table 3 of 6: contacts (Owner-private counterparty directory; FORCE RLS)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contacts (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id   TEXT        NOT NULL,
    kind            TEXT        NOT NULL CHECK (kind IN ('supplier', 'buyer')),
    display_name    TEXT        NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 160),
    email           TEXT        CHECK (email IS NULL OR char_length(email) <= 254),
    wallet_address  TEXT        CHECK (wallet_address IS NULL OR wallet_address ~ '^G[A-Z2-7]{55}$'),
    merchant_id_hex TEXT        CHECK (merchant_id_hex IS NULL OR merchant_id_hex ~ '^[0-9a-f]{64}$'),
    notes           TEXT        CHECK (notes IS NULL OR char_length(notes) <= 2000),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contacts_owner_created
    ON contacts (owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contacts_owner_kind
    ON contacts (owner_user_id, kind);

-- ---------------------------------------------------------------------------
-- Table 4 of 6: invoices (Owner-managed structured invoices; FORCE RLS)
-- Public read-only access on /pay/:requestId is served exclusively through the
-- narrowly scoped SECURITY DEFINER function `get_public_payment_request` (HACK-04)
-- for non-draft rows only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
    id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id          TEXT        NOT NULL,
    request_id             TEXT        NOT NULL UNIQUE CHECK (char_length(request_id) BETWEEN 22 AND 128),
    contact_id             UUID        REFERENCES contacts(id) ON DELETE SET NULL,
    merchant_id_hex        TEXT        NOT NULL CHECK (merchant_id_hex ~ '^[0-9a-f]{64}$'),
    supplier_business_name TEXT        NOT NULL CHECK (char_length(trim(supplier_business_name)) BETWEEN 1 AND 160),
    supplier_invoice_id    TEXT        NOT NULL CHECK (char_length(supplier_invoice_id) BETWEEN 1 AND 256),
    normalized_invoice_id  TEXT        NOT NULL CHECK (octet_length(normalized_invoice_id) BETWEEN 1 AND 128),
    invoice_key_hex        TEXT        NOT NULL CHECK (invoice_key_hex ~ '^[0-9a-f]{64}$'),
    invoice_digest_hex     TEXT        NOT NULL CHECK (invoice_digest_hex ~ '^[0-9a-f]{64}$'),
    buyer_address          TEXT        NOT NULL CHECK (buyer_address ~ '^G[A-Z2-7]{55}$'),
    expected_recipient     TEXT        NOT NULL CHECK (expected_recipient ~ '^G[A-Z2-7]{55}$'),
    route_version          INTEGER     NOT NULL DEFAULT 1 CHECK (route_version >= 1),
    asset_contract         TEXT        NOT NULL CHECK (asset_contract ~ '^C[A-Z2-7]{55}$'),
    amount_atomic          TEXT        NOT NULL CHECK (amount_atomic ~ '^[1-9][0-9]{0,37}$'),
    memo                   TEXT        CHECK (memo IS NULL OR char_length(memo) <= 500),
    internal_notes         TEXT        CHECK (internal_notes IS NULL OR char_length(internal_notes) <= 2000),
    expires_at             BIGINT      NOT NULL CHECK (expires_at > 0),
    status                 TEXT        NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','sent','approved','settled','outdated_route','expired','cancelled')),
    mandate_id_hex         TEXT        CHECK (mandate_id_hex IS NULL OR mandate_id_hex ~ '^[0-9a-f]{64}$'),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoices_owner_created
    ON invoices (owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_owner_status
    ON invoices (owner_user_id, status);

CREATE INDEX IF NOT EXISTS idx_invoices_merchant_key
    ON invoices (merchant_id_hex, invoice_key_hex);

CREATE INDEX IF NOT EXISTS idx_invoices_mandate_id
    ON invoices (mandate_id_hex)
    WHERE mandate_id_hex IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Table 5 of 6: payments_cache (RPC-verified non-authoritative chain mirror)
-- Populated ONLY after independent Stellar Testnet RPC verification (HACK-05).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments_cache (
    mandate_id_hex     TEXT        PRIMARY KEY CHECK (mandate_id_hex ~ '^[0-9a-f]{64}$'),
    merchant_id_hex    TEXT        NOT NULL CHECK (merchant_id_hex ~ '^[0-9a-f]{64}$'),
    buyer_address      TEXT        NOT NULL CHECK (buyer_address ~ '^G[A-Z2-7]{55}$'),
    recipient_address  TEXT        NOT NULL CHECK (recipient_address ~ '^G[A-Z2-7]{55}$'),
    asset_contract     TEXT        NOT NULL CHECK (asset_contract ~ '^C[A-Z2-7]{55}$'),
    amount_atomic      TEXT        NOT NULL CHECK (amount_atomic ~ '^[1-9][0-9]{0,37}$'),
    route_version      INTEGER     NOT NULL CHECK (route_version >= 1),
    invoice_key_hex    TEXT        NOT NULL CHECK (invoice_key_hex ~ '^[0-9a-f]{64}$'),
    invoice_digest_hex TEXT        NOT NULL CHECK (invoice_digest_hex ~ '^[0-9a-f]{64}$'),
    onchain_status     TEXT        NOT NULL CHECK (onchain_status IN ('Active','Settled','Cancelled','Expired')),
    tx_hash            TEXT        CHECK (tx_hash IS NULL OR tx_hash ~ '^[0-9a-f]{64}$'),
    tx_state           TEXT        NOT NULL
                       CHECK (tx_state IN ('submitted','pending_confirmation','verified_settlement','unknown')),
    created_ledger     INTEGER     CHECK (created_ledger IS NULL OR created_ledger >= 0),
    settled_ledger     INTEGER     CHECK (settled_ledger IS NULL OR settled_ledger >= 0),
    settled_at         BIGINT      CHECK (settled_at IS NULL OR settled_at >= 0),
    verified_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_cache_merchant_ledger
    ON payments_cache (merchant_id_hex, settled_ledger DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_payments_cache_buyer_ledger
    ON payments_cache (buyer_address, settled_ledger DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_payments_cache_recipient
    ON payments_cache (recipient_address);

CREATE INDEX IF NOT EXISTS idx_payments_cache_tx_hash
    ON payments_cache (tx_hash)
    WHERE tx_hash IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Table 6 of 6: tx_submissions (Audit trail of submitted/verified tx hashes)
-- Tenant rows are isolated under FORCE RLS (`owner_user_id`). Guest /pay sync
-- writes `owner_user_id IS NULL` exclusively via `record_guest_tx_submission`.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tx_submissions (
    tx_hash        TEXT        PRIMARY KEY CHECK (tx_hash ~ '^[0-9a-f]{64}$'),
    owner_user_id  TEXT,
    invoice_id     UUID        REFERENCES invoices(id) ON DELETE SET NULL,
    request_id     TEXT        CHECK (request_id IS NULL OR char_length(request_id) BETWEEN 22 AND 128),
    mandate_id_hex TEXT        CHECK (mandate_id_hex IS NULL OR mandate_id_hex ~ '^[0-9a-f]{64}$'),
    action         TEXT        NOT NULL CHECK (char_length(trim(action)) BETWEEN 1 AND 64),
    tx_state       TEXT        NOT NULL
                   CHECK (tx_state IN ('submitted','pending_confirmation','verified_settlement','unknown')),
    ledger         INTEGER     CHECK (ledger IS NULL OR ledger >= 0),
    error_code     TEXT        CHECK (error_code IS NULL OR char_length(error_code) <= 64),
    error_message  TEXT        CHECK (error_message IS NULL OR char_length(error_message) <= 1000),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    verified_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tx_submissions_owner_created
    ON tx_submissions (owner_user_id, created_at DESC)
    WHERE owner_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tx_submissions_request_id
    ON tx_submissions (request_id)
    WHERE request_id IS NOT NULL;
