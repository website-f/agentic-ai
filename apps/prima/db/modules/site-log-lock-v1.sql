-- Site log lock (Shahirah's OPS test, 30 Nov 2026: "how to ensure the data is not being forged, altered or deleted?").
-- The site device's records are written once by the guard (staff number and PIN, server time) and copied into the
-- hash-chained audit log. The app role already cannot DELETE them; this module also stops anyone, the app role or the
-- database owner, from changing them in place or deleting them early:
--   - post log lines (prima.post_logs) and site task sign-offs (prima.site_task_logs): never changed, never deleted.
--     A mistake is corrected by a new line that points to the old one, as the app already does.
--   - gate entries (prima.gate_entries): what was written at the gate never changes. Only the exit (outAt and outBy,
--     once, from empty) and the in-house server's delivery note (inhouse, until delivered) may be added. A gate record
--     may be deleted only after the shortest keep period the police need (2 years; rule SITE-GATE keepYearsMin), which the
--     7-year clean-up job (apps/api/src/purge-retention.ts) always meets.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT yet registered in
-- db/release-manifest.json. Repeat-safe: a second run only replaces this module's own functions and triggers.
BEGIN;

CREATE OR REPLACE FUNCTION prima.site_log_write_once() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Site log records are never deleted (%)', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  RAISE EXCEPTION 'Site log records are never changed; write a correcting line instead (%)', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;

DROP TRIGGER IF EXISTS site_log_write_once ON prima.post_logs;
CREATE TRIGGER site_log_write_once BEFORE UPDATE OR DELETE ON prima.post_logs
  FOR EACH ROW EXECUTE FUNCTION prima.site_log_write_once();
DROP TRIGGER IF EXISTS site_log_write_once ON prima.site_task_logs;
CREATE TRIGGER site_log_write_once BEFORE UPDATE OR DELETE ON prima.site_task_logs
  FOR EACH ROW EXECUTE FUNCTION prima.site_log_write_once();

CREATE OR REPLACE FUNCTION prima.gate_entry_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.data->>'inAt') IS NULL OR (OLD.data->>'inAt')::timestamptz > now() - interval '2 years' THEN
      RAISE EXCEPTION 'A gate record is kept at least 2 years and cannot be deleted before then' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'A gate record keeps its identity' USING ERRCODE = '23514';
  END IF;
  IF (NEW.data - 'outAt' - 'outBy' - 'inhouse') IS DISTINCT FROM (OLD.data - 'outAt' - 'outBy' - 'inhouse') THEN
    RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
  END IF;
  IF (NEW.data->'outAt' IS DISTINCT FROM OLD.data->'outAt' OR NEW.data->'outBy' IS DISTINCT FROM OLD.data->'outBy')
     AND coalesce(OLD.data->'outAt', 'null'::jsonb) <> 'null'::jsonb THEN
    RAISE EXCEPTION 'The exit of a gate record is written once' USING ERRCODE = '23514';
  END IF;
  IF NEW.data->'inhouse' IS DISTINCT FROM OLD.data->'inhouse' AND OLD.data->'inhouse'->>'status' = 'delivered' THEN
    RAISE EXCEPTION 'The in-house delivery note is written once' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS gate_entry_lock ON prima.gate_entries;
CREATE TRIGGER gate_entry_lock BEFORE UPDATE OR DELETE ON prima.gate_entries
  FOR EACH ROW EXECUTE FUNCTION prima.gate_entry_lock();

COMMIT;
