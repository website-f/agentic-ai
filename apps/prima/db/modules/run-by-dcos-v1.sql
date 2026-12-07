-- The Deputy Chief of Staff also sets which office runs a company (Fauzan, 7 Dec 2026: "Let cos or dcos also set this").
-- Adds two policies to prima.company_run_links (db/modules/company-run-links-v1.sql, on the release list) so the Deputy
-- writes a link exactly as the Chief of Staff does: inside their own company wall, for a parent company inside that wall.
-- Nothing else changes: reading stays open to the app role, there is still no DELETE, and the Chief of Staff's and the
-- CEO's own policies stay as released. The service (canSetRunBy in packages/core/src/company-office.ts) gives the Deputy
-- the same right, and refuses again on every rule.
-- Optional module, preparation only. Apply after company-run-links-v1 and cos-cover-v1, in a separately authorized
-- migration window. Not startup SQL and not run by 001_init.sql. Repeat-safe: a second run replaces only its own two policies.
-- Until it runs, the database refuses the Deputy's link (row-level security) unless they cover for the Chief of Staff.
-- Catalogue check: apps/api/src/company-office-readiness.ts companyRunLinkProblems (RUN_LINK_DEPUTY_POLICIES).
BEGIN;
DO $$ BEGIN
  IF to_regclass('prima.company_run_links') IS NULL THEN
    RAISE EXCEPTION 'Run db/modules/company-run-links-v1.sql first';
  END IF;
END $$;
DROP POLICY IF EXISTS run_links_dcos_insert ON prima.company_run_links;
DROP POLICY IF EXISTS run_links_dcos_update ON prima.company_run_links;
CREATE POLICY run_links_dcos_insert ON prima.company_run_links FOR INSERT
  WITH CHECK (
    EXISTS (SELECT 1 FROM prima.users u WHERE u.id = current_setting('app.user_id', true) AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'leadership' = 'deputy_cos')
    AND id = ANY (prima.visible_companies())
    AND (data->>'runByCompanyId' IS NULL OR data->>'runByCompanyId' = ANY (prima.visible_companies()))
  );
CREATE POLICY run_links_dcos_update ON prima.company_run_links FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM prima.users u WHERE u.id = current_setting('app.user_id', true) AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'leadership' = 'deputy_cos')
    AND id = ANY (prima.visible_companies())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM prima.users u WHERE u.id = current_setting('app.user_id', true) AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'leadership' = 'deputy_cos')
    AND id = ANY (prima.visible_companies())
    AND (data->>'runByCompanyId' IS NULL OR data->>'runByCompanyId' = ANY (prima.visible_companies()))
  );
COMMIT;
