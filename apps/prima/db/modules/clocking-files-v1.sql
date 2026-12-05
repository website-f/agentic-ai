-- Clocking files (Fauzan, 2 Dec 2026, plan "GEP, TrackerHero and clocking device uploads"; rule CLOCK-FILES).
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh.
-- Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
-- Until it is applied the Clocking files tab says the module is needed and nothing is saved.
-- One row per uploaded file (GEP, TrackerHero, thumbprint machine, punch card scan, clocking device) for one site and
-- month: staff numbers, dates, times and checkpoint names read from it, and the lines not read yet (IC and long numbers
-- taken out) so they can be read again when a guard's number is matched. UPDATE only adds what was read later; no
-- DELETE: a corrected file is uploaded again and the newest file wins per guard and day. The file itself is kept in
-- the file library (archive-v1).
-- One numbers file per guard (Fauzan, 2 Dec 2026: "So each guard need a files of its numbering"): the guard's number
-- in the JA Group app, GEP, TrackerHero, the thumbprint machine, the punch card and the clocking device. No DELETE: a
-- number is cleared inside the row and the change kept in its history.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.clock_files (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT clock_files_id_matches CHECK (data->>'id' = id),
  CONSTRAINT clock_files_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT clock_files_month CHECK (data->>'month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT clock_files_source CHECK (data->>'source' IN ('gep', 'trackerhero', 'thumbprint', 'punchcard', 'clocking', 'other'))
);
CREATE INDEX IF NOT EXISTS clock_files_site_month_idx ON prima.clock_files ((data->>'siteId'), (data->>'month'));
ALTER TABLE prima.clock_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.clock_files FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.clock_files;
CREATE POLICY company_wall ON prima.clock_files
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.clock_files FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.clock_files TO prima_app;

CREATE TABLE IF NOT EXISTS prima.clock_numbers (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT clock_numbers_id_matches CHECK (data->>'id' = id AND data->>'personId' = id),
  CONSTRAINT clock_numbers_company_matches CHECK (data->>'companyId' = company_id)
);
ALTER TABLE prima.clock_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.clock_numbers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.clock_numbers;
CREATE POLICY company_wall ON prima.clock_numbers
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.clock_numbers FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.clock_numbers TO prima_app;

COMMIT;
