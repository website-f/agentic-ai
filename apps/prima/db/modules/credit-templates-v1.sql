-- The lawyer's versions of PWVSB's financing papers (Fauzan, 2 Dec 2026: "We create our own set of aggrement first.
-- Then we update new one in app when we get from lawyer"). Optional module, preparation only. Apply in a separately
-- authorized migration window with infra/run-db-migration.sh (or the staging catch-up job). NOT on
-- db/release-manifest.json. Repeat-safe: a second run keeps every row and only replaces this module's policies.
-- Version 1 of each paper is PWVSB's own wording in code (packages/core/src/credit-agreements.ts). PWVSB legal adds
-- the lawyer's wording here as version 2, 3 and so on; a loan keeps the version it named. Rows are group papers
-- (company_id 'pwvsb'), the same standard wording for every borrower, so every signed-in office person may read them;
-- only PWVSB legal or the CEO adds one (the service checks the person; the database checks the shape). Never updated
-- or deleted: a newer version replaces an older one for new financing only.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.credit_templates (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT credit_templates_id_matches CHECK (data->>'id' = id AND id = (data->>'key') || '@v' || (data->>'version')),
  CONSTRAINT credit_templates_group CHECK (company_id = 'pwvsb' AND data->>'companyId' = company_id),
  CONSTRAINT credit_templates_key CHECK (data->>'key' IN ('loan', 'paid_on_behalf', 'beneficial_interest', 'asset_charge', 'notice_of_default', 'final_demand')),
  CONSTRAINT credit_templates_version CHECK ((data->>'version') ~ '^[0-9]{1,4}$' AND (data->>'version')::int >= 2),
  CONSTRAINT credit_templates_lawyer CHECK (data->>'origin' = 'lawyer' AND length(coalesce(data->>'lawyer', '')) >= 3 AND length(coalesce(data->>'ref', '')) >= 3),
  CONSTRAINT credit_templates_text CHECK (length(coalesce(data->>'text', '')) BETWEEN 200 AND 60000)
);
ALTER TABLE prima.credit_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.credit_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS credit_templates_read ON prima.credit_templates;
CREATE POLICY credit_templates_read ON prima.credit_templates FOR SELECT USING (true);
DROP POLICY IF EXISTS credit_templates_add ON prima.credit_templates;
CREATE POLICY credit_templates_add ON prima.credit_templates FOR INSERT
  WITH CHECK (current_setting('app.user_role', true) IN ('pwvsb_officer', 'director'));
REVOKE ALL ON prima.credit_templates FROM prima_app;
GRANT SELECT, INSERT ON prima.credit_templates TO prima_app;

COMMIT;
