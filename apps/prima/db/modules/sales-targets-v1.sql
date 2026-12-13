-- Sales targets for the sales forecast (plan "Adding the 11 Slack and Salesforce ideas", idea 9; Fauzan 12 Dec 2026, D5:
-- "The COO sets targets, and the company manager sees their own").
-- Separate reviewed module; never run implicitly during startup. NOT on db/release-manifest.json: run with
-- infra/run-db-migration.sh, staging first, only with Fauzan's go-ahead. It needs only the base schema.
--
-- One row per company (st-<companyId>) holding its yearly targets, newest last. The company record itself stays
-- CEO-only for changes; this small table sits behind the same company wall. Nothing is deleted.
BEGIN;
CREATE TABLE prima.sales_targets (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (id = 'st-' || company_id),
  CHECK (jsonb_typeof(data->'targets') = 'array')
);
CREATE INDEX sales_targets_company_idx ON prima.sales_targets (company_id);
ALTER TABLE prima.sales_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.sales_targets FORCE ROW LEVEL SECURITY;
CREATE POLICY company_wall ON prima.sales_targets
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
-- No DELETE: a new target is added to the list.
GRANT SELECT, INSERT, UPDATE ON prima.sales_targets TO prima_app;
COMMIT;
