-- The yearly pay review (flow gap 7, Fauzan 28 Nov 2026 "All 9 gaps"): one record per employer per year. HR sets each
-- office staff member's increment and bonus against the budget, the Chief of Staff or the Deputy approves with a comment,
-- the Vice Chairman's consent is recorded, then HR applies the increments to basic pay and the staff payroll of the
-- effective month pays the bonus.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh.
-- Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policy and grants.
-- Until it is applied the API shows the review as not installed and refuses to open one.
-- Company-scoped like staff_pay_runs: the company wall (prima.visible_companies(), base) keeps each company's pay apart.
BEGIN;
CREATE TABLE IF NOT EXISTS prima.pay_reviews (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT pay_reviews_id_matches CHECK (data->>'id' = id),
  CONSTRAINT pay_reviews_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT pay_reviews_status_known CHECK (data->>'status' IN ('draft','submitted','approved','consented','applied')),
  CONSTRAINT pay_reviews_year_shape CHECK (data->>'year' ~ '^[0-9]{4}$'),
  CONSTRAINT pay_reviews_period_shape CHECK (data->>'effectivePeriod' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
CREATE INDEX IF NOT EXISTS pay_reviews_company_idx ON prima.pay_reviews (company_id);
ALTER TABLE prima.pay_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.pay_reviews FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.pay_reviews;
CREATE POLICY company_wall ON prima.pay_reviews
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.pay_reviews FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.pay_reviews TO prima_app;
-- No DELETE: a review is sent back and changed, never removed; the audit log keeps every step.
COMMIT;
