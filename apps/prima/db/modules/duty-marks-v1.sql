-- Guard duty marks (Fauzan, 3 Dec 2026: "Work run in prima need to be ready"; "Make it at all sites not just pilot";
-- rule OPS-DUTY-RUN). Each guard marks the duties of a published duty plan done, or not done with a reason, on their
-- own signed-in phone; the OM and the OD or OGM see done, late and missed.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job), after cleaning-ops-v1. Not startup SQL and not run by 001_init.sql. NOT registered in
-- db/release-manifest.json. Repeat-safe: a second run keeps every row and only replaces this module's own policies and
-- grants. One row per duty (id = dmk-<task id>), written once: no UPDATE and no DELETE for the app login.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.duty_marks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT duty_marks_id_matches CHECK (data->>'id' = id AND id = 'dmk-' || (data->>'taskId')),
  CONSTRAINT duty_marks_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT duty_marks_result CHECK (data->>'result' IN ('done', 'not_done')),
  CONSTRAINT duty_marks_reason CHECK (data->>'result' = 'done' OR length(coalesce(data->>'note', '')) >= 5)
);
CREATE INDEX IF NOT EXISTS duty_marks_company_idx ON prima.duty_marks (company_id);
CREATE INDEX IF NOT EXISTS duty_marks_data_idx ON prima.duty_marks USING gin (data jsonb_path_ops);
ALTER TABLE prima.duty_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.duty_marks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.duty_marks;
CREATE POLICY company_wall ON prima.duty_marks
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.duty_marks FROM prima_app;
-- Written once: a mark is never changed or taken away.
GRANT SELECT, INSERT ON prima.duty_marks TO prima_app;

COMMIT;
