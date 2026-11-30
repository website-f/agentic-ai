-- More database walls (penetration test, 29 Nov 2026; Fauzan: "Do fix"). Separate reviewed module; never run
-- implicitly during startup and NOT on db/release-manifest.json: Fauzan runs it in the single staging pass after merge.
-- Before this, these tables relied only on the checks in the application. After it:
--   * door_events: a company person reads and writes only door readings of the companies they work for; group (PWVSB)
--     staff, including the door feed's own account, keep the group view. Readings with no company stay open.
--   * confidentiality_acks: each person reads and writes only their own acceptance; group staff (HR) read everyone's.
--   * it_access_requests: only group staff (IT, the COO, the CEO, ACT, HR, Finance) read or write them.
--   * hr_policies, allowance_types, claim_rates, public_holidays, staff_overtime: everyone keeps reading them (staff
--     read the policies, holidays and rates), but only group staff (HR, the Chief of Staff, the CEO) can save a change.
-- Left as they are, with the reason: memos (no company; they go to all staff or all guards), it_tickets (anyone raises
-- one and the row names people, not accounts), ja_syncs (feed counts across companies, no personal data), and the
-- group settings and lists (website, IT, CMS, tender and report settings), which group staff keep.
BEGIN;

-- Uses bw_company_ok from business-walls-v1 when it is there; otherwise defines the same check.
CREATE OR REPLACE FUNCTION prima.mw_company_ok(cid text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.group_user', true) = 'on' OR cid IS NULL OR cid = ANY (prima.visible_companies())
$$;

CREATE OR REPLACE FUNCTION prima.mw_group() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.group_user', true) = 'on'
$$;

ALTER TABLE prima.door_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.door_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mw_wall ON prima.door_events;
CREATE POLICY mw_wall ON prima.door_events
  USING (prima.mw_company_ok(data->>'companyId'))
  WITH CHECK (prima.mw_company_ok(data->>'companyId'));

ALTER TABLE prima.confidentiality_acks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.confidentiality_acks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mw_wall ON prima.confidentiality_acks;
CREATE POLICY mw_wall ON prima.confidentiality_acks
  USING (prima.mw_group() OR id = current_setting('app.user_id', true))
  WITH CHECK (prima.mw_group() OR id = current_setting('app.user_id', true));

ALTER TABLE prima.it_access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.it_access_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mw_wall ON prima.it_access_requests;
CREATE POLICY mw_wall ON prima.it_access_requests USING (prima.mw_group()) WITH CHECK (prima.mw_group());
-- The IT clean-up, procurement and rental checks read access requests through their own owner-run functions, which must
-- still see every request (rehearsal, 30 Nov 2026): the owner keeps its read, as the other owner-read policies do.
DROP POLICY IF EXISTS mw_owner_read ON prima.it_access_requests;
DO $$ BEGIN
  EXECUTE format('CREATE POLICY mw_owner_read ON prima.it_access_requests FOR SELECT TO %I USING (true)', current_user);
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_policies', 'allowance_types', 'claim_rates', 'public_holidays', 'staff_overtime'] LOOP
    IF to_regclass('prima.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS mw_read ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS mw_insert ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS mw_update ON prima.%I', t);
    EXECUTE format('CREATE POLICY mw_read ON prima.%I FOR SELECT USING (true)', t);
    EXECUTE format('CREATE POLICY mw_insert ON prima.%I FOR INSERT WITH CHECK (prima.mw_group())', t);
    EXECUTE format('CREATE POLICY mw_update ON prima.%I FOR UPDATE USING (prima.mw_group()) WITH CHECK (prima.mw_group())', t);
  END LOOP;
END $$;
COMMIT;
