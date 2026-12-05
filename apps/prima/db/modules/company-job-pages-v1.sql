-- Company job pages (Fauzan, 2 Dec 2026: "Job post. Let company head link its facebook, linkedin and jobstreet").
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
-- One row per company (id = company id): the company's own Facebook, LinkedIn and JobStreet page links, set by the
-- company head with a reason. Links only: no password, token or key is ever kept here. No DELETE: a page is cleared by
-- saving it empty, and the earlier links stay in the row's history.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.company_job_pages (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT company_job_pages_id_matches CHECK (data->>'id' = id AND id = company_id),
  CONSTRAINT company_job_pages_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT company_job_pages_reason CHECK (length(coalesce(data->>'reason', '')) >= 5),
  CONSTRAINT company_job_pages_links CHECK (
    coalesce(data->>'facebook', '') ~ '^(|https://([a-z0-9-]+\.)*(facebook\.com|fb\.com)/.*)$'
    AND coalesce(data->>'linkedin', '') ~ '^(|https://([a-z0-9-]+\.)*linkedin\.com/.*)$'
    AND coalesce(data->>'jobstreet', '') ~ '^(|https://([a-z0-9-]+\.)*(jobstreet\.com(\.my)?|seek\.com(\.au)?)/.*)$')
);
ALTER TABLE prima.company_job_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.company_job_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.company_job_pages;
CREATE POLICY company_wall ON prima.company_job_pages
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.company_job_pages FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.company_job_pages TO prima_app;

COMMIT;
