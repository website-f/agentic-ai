-- MC panel as an HR list (Fauzan, 30 Nov 2026, after Shahirah's OPS 4 test; rule LEAVE-MC-CHECK). The HR Administrator
-- keys in the hospitals and clinics whose MCs HR accepts (government hospitals and clinics, private panel clinics and
-- private hospitals) as a fourth HR list, from a date with a reason, like the other three. This module only lets
-- prima.hr_lists hold the new kind; the walls (read by every signed-in person, added only by the HR Administrator, no
-- update, no delete) are unchanged. Run after hr-lists-v1.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT yet registered in
-- db/release-manifest.json. Repeat-safe.
BEGIN;
DO $$
DECLARE
  c record;
BEGIN
  IF to_regclass('prima.hr_lists') IS NULL THEN
    RAISE EXCEPTION 'Run db/modules/hr-lists-v1.sql first';
  END IF;
  -- The unnamed kind check from hr-lists-v1 (and this module's own, on a re-run).
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'prima.hr_lists'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%guard_courses%'
  LOOP
    EXECUTE format('ALTER TABLE prima.hr_lists DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE prima.hr_lists ADD CONSTRAINT hr_lists_kind_known
  CHECK (data->>'kind' IN ('guard_courses', 'claim_clauses', 'discipline_steps', 'mc_panel'));
COMMIT;
