-- Prima Home gate opening, only with the company's signed consent (Fauzan, 4 Dec 2026: "3 and 4. Yes"; rule
-- GATE-OPEN-CONSENT; packages/core/src/gate-open.ts).
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
--
-- gate_open_consents: one row per company (id = goc-<company id>): the confirmed letter in force, a letter waiting for
-- the second person, and the history. The application checks who records, confirms and withdraws; the database keeps
-- the row inside the company wall, refuses a confirmed letter confirmed by the person who recorded it, and allows no
-- DELETE (the history stays in the row).
-- gate_open_requests: every request from Prima Home to open a gate, allowed or refused. Written once: no UPDATE, no
-- DELETE.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.gate_open_consents (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_open_consents_id_matches CHECK (data->>'id' = id AND id = 'goc-' || company_id),
  CONSTRAINT gate_open_consents_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT gate_open_consents_active_shape CHECK (
    data->'active' IS NULL OR jsonb_typeof(data->'active') = 'null' OR (
      (data->'active'->>'version')::int >= 1
      AND jsonb_typeof(data->'active'->'siteIds') = 'array'
      AND jsonb_array_length(data->'active'->'siteIds') >= 1
      AND jsonb_typeof(data->'active'->'docIds') = 'array'
      AND jsonb_array_length(data->'active'->'docIds') >= 1
      AND length(coalesce(data->'active'->>'comment', '')) >= 5
      AND data->'active'->'confirmedBy'->>'userId' IS DISTINCT FROM data->'active'->'recordedBy'->>'userId'))
);
ALTER TABLE prima.gate_open_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.gate_open_consents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.gate_open_consents;
CREATE POLICY company_wall ON prima.gate_open_consents
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.gate_open_consents FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.gate_open_consents TO prima_app;

CREATE TABLE IF NOT EXISTS prima.gate_open_requests (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_open_requests_id_matches CHECK (data->>'id' = id AND id LIKE 'gop-' || company_id || '-%'),
  CONSTRAINT gate_open_requests_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT gate_open_requests_decision CHECK (
    (data->>'decision' = 'allowed' AND (data->>'consentVersion')::int >= 1)
    OR (data->>'decision' = 'refused' AND (data->'consentVersion' IS NULL OR jsonb_typeof(data->'consentVersion') = 'null')))
);
CREATE INDEX IF NOT EXISTS gate_open_requests_company ON prima.gate_open_requests (company_id);
ALTER TABLE prima.gate_open_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.gate_open_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.gate_open_requests;
CREATE POLICY company_wall ON prima.gate_open_requests
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.gate_open_requests FROM prima_app;
GRANT SELECT, INSERT ON prima.gate_open_requests TO prima_app;

COMMIT;
