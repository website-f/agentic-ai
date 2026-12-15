-- Agentic Office (P201, speed only; changes no data and no answer). Repeat-safe: run on every deploy, after prima-setup.
-- Runs as the database SUPERUSER (prima_super), not as prima-setup's prima_owner: step 1 changes two built-in functions.
--   docker exec -i agentic-prima-db-1 psql -U prima_super -d prima -v ON_ERROR_STOP=1 -q < deploy/prima/office-speed.sql
--
-- Measured on live, 16 Dec 2026: every Prima query runs as prima_app under FORCEd row-level security, and PostgreSQL
-- may use an index for a condition there only when the condition's function is LEAKPROOF (it cannot reveal anything
-- about rows the policy hides). jsonb `@>` (jsonb_contains) and `->>` (jsonb_object_field_text) are not marked so, so
-- none of Prima's 138 JSON (GIN) indexes or 75 `data->>'field'` indexes was ever used by the app: every filtered read
-- was a full table scan, e.g. `audit WHERE data @> {"actor": ...}` 5-24 ms (run once per staff member by the leaders'
-- weekly work summary: 6.6 s), `staff_clocks WHERE data @> {"userId": ...}` 7-13 ms on every bell and home.
-- Tested on a copy of staff_clocks under the same policy: 7.0 ms seq scan -> 0.03 ms index scan.
--
-- 1. Both functions only compare or pick out a value: they raise no error that depends on the data and have no side
--    effect, which is what LEAKPROOF promises. The policies still decide which rows are returned.
SET client_min_messages = warning;
ALTER FUNCTION pg_catalog.jsonb_contains(jsonb, jsonb) LEAKPROOF;
ALTER FUNCTION pg_catalog.jsonb_object_field_text(jsonb, text) LEAKPROOF;

-- 2. JSON indexes for the busiest filtered tables that upstream's base schema has none on (group-wide tables with no
--    company_id index). Same form as upstream's <table>_data_idx. Only tables that exist; names start with office_.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit', 'staff_clocks', 'work_tasks', 'archive_files', 'one_on_ones', 'guard_pay_advances',
                           'guard_loans', 'site_hours_approvals', 'stock_requests', 'help_requests', 'grants']
  LOOP
    IF to_regclass('prima.' || t) IS NOT NULL THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON prima.%I USING gin (data jsonb_path_ops)', 'office_' || t || '_data_idx', t);
    END IF;
  END LOOP;
END $$;

-- 3. Planner statistics: 382 of Prima's 401 tables had never been analysed (row estimates guessed), so index choices
--    were blind. Reads only; takes a few seconds.
ANALYZE;
