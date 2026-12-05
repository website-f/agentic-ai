-- Site runbooks for CMS (Fauzan, 2 Dec 2026: "Built"; rule CMS-RUNBOOK).
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
-- One row per site (id = rbk-<site id>): the version the company manager approved, which CMS follows, and the OM's next
-- version while it is written or waits. The application checks who writes and who approves; the database keeps the row
-- inside the company wall, ties it to its site and allows no DELETE (the history stays in the row).
BEGIN;

CREATE TABLE IF NOT EXISTS prima.site_runbooks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT site_runbooks_id_matches CHECK (data->>'id' = id AND id = 'rbk-' || (data->>'siteId')),
  CONSTRAINT site_runbooks_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT site_runbooks_approved_shape CHECK (
    data->'approved' IS NULL OR jsonb_typeof(data->'approved') = 'null' OR (
      (data->'approved'->>'version')::int >= 1
      AND jsonb_typeof(data->'approved'->'entries') = 'array'
      AND length(coalesce(data->'approved'->>'comment', '')) >= 5
      AND data->'approved'->'approvedBy'->>'userId' IS DISTINCT FROM data->'approved'->'writtenBy'->>'userId'))
);
ALTER TABLE prima.site_runbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.site_runbooks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.site_runbooks;
CREATE POLICY company_wall ON prima.site_runbooks
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.site_runbooks FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.site_runbooks TO prima_app;

COMMIT;
