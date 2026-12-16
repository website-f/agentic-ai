-- P202 (Fitri, 16 Dec 2026: "follow what in prima staging side functions, workflow and all algorithm and roles/posts
-- setup ... except for the current data just remain"). Run once as prima_super, after a full backup.
-- Side-by-side with a database built only from staging's code (b6f1ae07), live had three things staging does not:
--   1. nine office-era tables (clock snaps, owner test check-ins, attendance and check-in tables) and their two
--      functions. No Prima or office code reads them. Their rows are kept: moved out of Prima into office_archive,
--      where Prima's runtime role cannot reach them.
--   2. two office-only account fields, developer and heldPost (Prima's User type has neither).
--   3. the Chief of Staff in the HR department; staging's CoS sits in the Chief of Staff office (department
--      chief_of_staff, as the seed and Prima's access rules have it).
BEGIN;
SET LOCAL lock_timeout = '10s';
CREATE SCHEMA IF NOT EXISTS office_archive;
REVOKE ALL ON SCHEMA office_archive FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clock_snaps','owner_test_checkins','attendance_days','attendance_imports','attendance_matches',
                           'checkin_events','checkin_places','checkin_rules','checkin_settings'] LOOP
    IF to_regclass('prima.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE prima.%I SET SCHEMA office_archive', t);
      EXECUTE format('REVOKE ALL ON office_archive.%I FROM prima_app', t);
    END IF;
  END LOOP;
  IF to_regprocedure('prima.cs_reader(text,text,text)') IS NOT NULL THEN
    ALTER FUNCTION prima.cs_reader(text,text,text) SET SCHEMA office_archive;
  END IF;
  IF to_regprocedure('prima.otc_owner(text)') IS NOT NULL THEN
    ALTER FUNCTION prima.otc_owner(text) SET SCHEMA office_archive;
  END IF;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA office_archive FROM prima_app;
UPDATE prima.users SET data = data - 'developer' - 'heldPost' WHERE data ? 'developer' OR data ? 'heldPost';
UPDATE prima.users SET data = jsonb_set(data, '{department}', '"chief_of_staff"')
 WHERE data->>'role' = 'pwvsb_officer' AND data->>'leadership' = 'cos' AND coalesce(data->>'department', '') <> 'chief_of_staff';
COMMIT;
