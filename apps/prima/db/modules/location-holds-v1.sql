-- Location holds (Fauzan, 1 Dec 2026, decision card "Keep 12 months, holds as proposed"; rule LOCATION-HOLD).
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh.
-- Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
-- Until it is applied the person page says the module is needed and the daily clean-up keeps only what open cases,
-- SOCSO claims and HR cases cover.
-- A hold keeps one person's location readings for a date range: the clean-up (apps/api/src/purge-locations.ts, run with
-- the administrator login) skips readings under an open hold. No DELETE: a hold is released with a reason, never removed.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.location_holds (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT location_holds_id_matches CHECK (data->>'id' = id),
  CONSTRAINT location_holds_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT location_holds_dates CHECK (data->>'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND data->>'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND data->>'from' <= data->>'to'),
  CONSTRAINT location_holds_reason CHECK (length(coalesce(data->>'reason', '')) >= 5)
);
CREATE INDEX IF NOT EXISTS location_holds_person_idx ON prima.location_holds ((data->>'personId'));
ALTER TABLE prima.location_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.location_holds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.location_holds;
CREATE POLICY company_wall ON prima.location_holds
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.location_holds FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.location_holds TO prima_app;

COMMIT;
