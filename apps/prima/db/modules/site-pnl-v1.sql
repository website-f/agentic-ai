-- Site profit and loss (Fauzan, 27 Nov 2026: "A proper pnl for site. To calculate om elaunce"). PROPOSED module: not
-- in db/release-manifest.json and not installed anywhere. Installing it needs Fauzan's go-ahead and the reviewed
-- release path (infra/run-db-migration.sh, staging first). Until it is installed the site profit and loss still shows,
-- worked live from Prima's data, but Finance cannot record client deductions or site expenses, nor close a month.
-- Repeat-safe; changes no existing table.
--
-- Three tenant tables behind the company wall, all append only (no UPDATE or DELETE grant):
--   site_pnl_entries  client deductions and site expenses Finance records per site and month, each with the SQL
--                     Account reference and a reason; a mistake is undone by a reversing entry.
--   site_pnl_closes   Finance Director or CEO closes a company's month (the statements frozen in data->'sites', and the
--                     team award base, the month's OMs, supervisors, patrol officers and branch scope, in data->'team');
--                     the CEO may reopen it with a reason. The newest row for a company and month is in force.
--   site_team_marks   the checks before a Model 4B team award is released: marketing credit, site KPI score,
--                     invoice fully paid, and set duty weights for the site's team (from a month until changed).
--                     The newest of a kind, site and month is in force.
--
-- Review fixes (28 Nov 2026) need no new table: a close row also freezes each site's marketing credit and KPI in
-- data->'team', a KPI row keeps what Prima proposed in data->'kpi'->'proposed', and the FD's site overhead rates per
-- quarter live on the group Finance settings row (fin_status, data->'siteOverheadRates').
BEGIN;
CREATE TABLE IF NOT EXISTS prima.site_pnl_entries (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (data->>'month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CHECK ((data->>'amount')::numeric > 0),
  CHECK (length(coalesce(data->>'reason', '')) >= 10),
  CHECK (length(coalesce(data->>'ref', '')) >= 2)
);
CREATE INDEX IF NOT EXISTS site_pnl_entries_company_idx ON prima.site_pnl_entries (company_id);
ALTER TABLE prima.site_pnl_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.site_pnl_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.site_pnl_entries;
CREATE POLICY company_wall ON prima.site_pnl_entries
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.site_pnl_entries FROM prima_app;
GRANT SELECT, INSERT ON prima.site_pnl_entries TO prima_app;

CREATE TABLE IF NOT EXISTS prima.site_pnl_closes (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (data->>'month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CHECK (data->>'state' IN ('closed', 'reopened')),
  CHECK ((data->>'seq')::integer >= 1),
  CHECK (length(coalesce(data->>'reason', '')) >= 10),
  CHECK (jsonb_typeof(data->'sites') = 'array'),
  -- The team award base frozen with the figures (OMs, supervisors, patrol officers, sector, branch agreement).
  CHECK (data->'team' IS NULL OR jsonb_typeof(data->'team') = 'array')
);
CREATE INDEX IF NOT EXISTS site_pnl_closes_company_idx ON prima.site_pnl_closes (company_id);
-- Two closes (or reopens) of one company and month cannot take the same place in the order.
CREATE UNIQUE INDEX IF NOT EXISTS site_pnl_closes_seq_idx ON prima.site_pnl_closes (company_id, (data->>'month'), ((data->>'seq')::integer));
ALTER TABLE prima.site_pnl_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.site_pnl_closes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.site_pnl_closes;
CREATE POLICY company_wall ON prima.site_pnl_closes
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.site_pnl_closes FROM prima_app;
GRANT SELECT, INSERT ON prima.site_pnl_closes TO prima_app;

-- site_team_marks: the checks before a Model 4B team award is released (who brought in the client, the site KPI score,
-- the invoice fully paid). The newest of a kind, site and month is in force.
CREATE TABLE IF NOT EXISTS prima.site_team_marks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (data->>'kind' IN ('credit', 'kpi', 'collection', 'weights', 'cost_clear', 'act_check', 'hold', 'spot_check')),
  CHECK (data->>'month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CHECK ((data->>'seq')::integer >= 1),
  CHECK (length(coalesce(data->>'reason', '')) >= 10)
);
CREATE INDEX IF NOT EXISTS site_team_marks_company_idx ON prima.site_team_marks (company_id);
CREATE UNIQUE INDEX IF NOT EXISTS site_team_marks_seq_idx ON prima.site_team_marks (
  company_id, (data->>'siteId'), (data->>'kind'), (CASE WHEN data->>'kind' = 'credit' THEN '' ELSE data->>'month' END), ((data->>'seq')::integer));
ALTER TABLE prima.site_team_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.site_team_marks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.site_team_marks;
CREATE POLICY company_wall ON prima.site_team_marks
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.site_team_marks FROM prima_app;
GRANT SELECT, INSERT ON prima.site_team_marks TO prima_app;
COMMIT;
