-- Database walls for the quality and compliance group lists (second retest, cyber security check, 6 Dec 2026; Fauzan:
-- "Make sure all wall properly"). Separate reviewed module; never run implicitly during startup and NOT on
-- db/release-manifest.json: Fauzan runs it in the single staging pass after merge (last on the catch-up list).
--
-- The release module quality-compliance-v1 opened four group-wide lists to every app session with
-- "USING (true) WITH CHECK (true)": qms_requirements, qms_foundation, comp_profiles and qms_items. Only the service
-- checked who may change them (ACT keeps requirements and the foundation, HR proposes and the HR Director approves role
-- profiles, ACT or the Chief of Staff keep quality items). Those keepers are all central (PWVSB) staff, so the database
-- now says the same as the other group lists in group-lists-walls-v1: every signed-in person reads, group staff save.
-- A client report link or a site phone before sign-in reads nothing. Each table keeps the installing (owner) login's
-- own read and write (gw_owner). Policies are permissive only. Applies twice without error.
BEGIN;

-- The same two tests as group-lists-walls-v1 (same names, same bodies), so this module installs on its own too.
CREATE OR REPLACE FUNCTION prima.gw_group() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.group_user', true) = 'on', false)
$$;

CREATE OR REPLACE FUNCTION prima.gw_me() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')
$$;

CREATE OR REPLACE FUNCTION prima.gw_person() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM prima.users WHERE id = prima.gw_me())
$$;

DO $$
DECLARE
  t text;
  owner_role text := current_user;
BEGIN
  FOREACH t IN ARRAY ARRAY['qms_requirements', 'qms_foundation', 'comp_profiles', 'qms_items'] LOOP
    IF to_regclass('prima.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS group_list ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_read ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_insert ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_update ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_owner ON prima.%I', t);
    EXECUTE format('CREATE POLICY gw_read ON prima.%I FOR SELECT USING (prima.gw_group() OR prima.gw_person())', t);
    EXECUTE format('CREATE POLICY gw_insert ON prima.%I FOR INSERT WITH CHECK (prima.gw_group())', t);
    -- A person may still take the row lock (SELECT ... FOR UPDATE needs the UPDATE wall); saving needs group staff.
    EXECUTE format('CREATE POLICY gw_update ON prima.%I FOR UPDATE USING (prima.gw_group() OR prima.gw_person()) WITH CHECK (prima.gw_group())', t);
    EXECUTE format('CREATE POLICY gw_owner ON prima.%I TO %I USING (true) WITH CHECK (true)', t, owner_role);
  END LOOP;
END $$;
COMMIT;
