-- Keep periods for the data and file manager's folders (Fauzan, 29 Nov 2026, gap round "Build all for"; rule
-- ARCHIVE-KEEP). One row (id 'keep') with the years per folder and its history. Every signed-in person reads it (the
-- file manager lists papers past their period for the unit that keeps them); only the PDPA officer (the pdpa wall)
-- or a group user (the Chief of Staff; the service narrows it) adds or changes it. No DELETE.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh,
-- after archive-v1. Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps the row and only replaces this module's own policies and grants.
-- Until it is applied the file manager uses the rule's proposed periods and the keep period screen says it is not
-- installed.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.archive_keep (
  id   text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT archive_keep_one_row CHECK (id = 'keep'),
  CONSTRAINT archive_keep_id_matches CHECK (data->>'id' = id),
  CONSTRAINT archive_keep_years_object CHECK (jsonb_typeof(data->'years') = 'object')
);

ALTER TABLE prima.archive_keep ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.archive_keep FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS archive_keep_read ON prima.archive_keep;
CREATE POLICY archive_keep_read ON prima.archive_keep FOR SELECT
  USING (coalesce(current_setting('app.user_id', true), '') <> '');
DROP POLICY IF EXISTS archive_keep_add ON prima.archive_keep;
CREATE POLICY archive_keep_add ON prima.archive_keep FOR INSERT
  WITH CHECK ((prima.has_wall('pdpa') OR current_setting('app.group_user', true) = 'on') AND data->>'byId' = current_setting('app.user_id', true));
DROP POLICY IF EXISTS archive_keep_change ON prima.archive_keep;
CREATE POLICY archive_keep_change ON prima.archive_keep FOR UPDATE
  USING (prima.has_wall('pdpa') OR current_setting('app.group_user', true) = 'on')
  WITH CHECK ((prima.has_wall('pdpa') OR current_setting('app.group_user', true) = 'on') AND data->>'byId' = current_setting('app.user_id', true));
REVOKE ALL ON prima.archive_keep FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.archive_keep TO prima_app;

COMMIT;
