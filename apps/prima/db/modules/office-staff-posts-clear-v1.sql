-- Agentic Office (P178, 7 Dec 2026; Fitri: "clear all staff posts, do from scratch, follow the original Prima posts, make
-- sure the role and its permission take action immediately"). Runs after staff-posts-v1 (db/office-pending.json).
--
-- Staff posts are Prima's own (staff-posts-v1): a post is the set of job fields on an account. Prima can put a person in a
-- post (prima.set_staff_post) but had no way to take them out of one. This module adds that, with the same rules:
--
--   prima.clear_staff_post(id, user, reason)  the Chief of Staff, the Deputy Chief of Staff or the CEO takes a staff
--                          member out of their post, straight away, with a reason. Never their own account, the CEO's, a
--                          leader's, a system feed's, a device's, a guard's or an officer's, a closed account, or a post set
--                          by its own decision (the same list prima.set_staff_post refuses). Every job field is cleared; the
--                          account becomes plain central staff (pwvsb_officer, title "Staff"): their own record, clock,
--                          leave and claims, nothing else. A company office post's company access lines are ended. The
--                          change is kept in prima.post_changes with post "none", like every other post change.
-- No table, policy or grant on a release table changes.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.set_staff_post(text,text,text,jsonb,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Run staff-posts-v1 before office-staff-posts-clear-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.clear_staff_post(p_id text, p_user text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  actor jsonb; tgt jsonb; u jsonb; before jsonb := '{}'; f text; office boolean; ended jsonb := '[]'; row jsonb;
  why text := btrim(coalesce(p_reason, ''));
  fields text[] := ARRAY['role','department','itRole','financeRole','financeAccountManager','fwmRole','procRole','actRole','opsTier',
                         'marketingRole','assetRole','leadership','creditOfficer','financeTeam','actTeam','opsSector','areaStates','regionIds'];
BEGIN
  IF NOT prima.acc_role(me, 'approve') THEN
    RAISE EXCEPTION 'Only the Chief of Staff, the Deputy Chief of Staff or the CEO sets staff posts' USING ERRCODE = '42501';
  END IF;
  IF p_id !~ '^post-[0-9a-f]{16}$' OR length(why) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'Change id or reason (3 to 300) not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO actor FROM prima.users WHERE id = me;
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  IF tgt IS NULL OR p_user = me OR coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
     OR tgt->>'role' IN ('director','site_device','guard','supervisor') OR coalesce(tgt->>'leadership','') <> ''
     OR coalesce(tgt->>'opsTier','') IN ('ceo','coo','ogm','ops_director','patrol')
     OR tgt->>'actRole' = 'lead' OR tgt->>'assetRole' = 'director' OR coalesce(tgt->>'creditOfficer','false') = 'true'
     OR coalesce(tgt->>'branchId','') <> '' OR coalesce(tgt->>'corpSecretary','false') = 'true'
     OR EXISTS (SELECT 1 FROM prima.post_sectors s WHERE s.data->>'headId' = p_user)
     OR (coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= to_char(today, 'YYYY-MM-DD')) THEN
    RAISE EXCEPTION 'This account''s post is not set here' USING ERRCODE = '42501';
  END IF;
  office := tgt->>'role' IN ('company_manager','admin_exec');
  FOREACH f IN ARRAY fields LOOP
    IF tgt ? f THEN before := before || jsonb_build_object(f, tgt->f); END IF;
  END LOOP;
  u := (tgt - fields) || jsonb_build_object('role', 'pwvsb_officer', 'title', 'Staff');
  IF office THEN u := u || jsonb_build_object('companyIds', '[]'::jsonb); END IF;
  IF u = tgt THEN RAISE EXCEPTION 'Holds no post' USING ERRCODE = '42501'; END IF;
  UPDATE prima.users SET data = u WHERE id = p_user;
  IF office THEN
    WITH e AS (
      UPDATE prima.grants SET data = jsonb_set(data, '{validTo}', to_jsonb(greatest(to_char(today - 1, 'YYYY-MM-DD'), data->>'validFrom')))
       WHERE data->>'userId' = p_user AND data->>'validTo' >= to_char(today, 'YYYY-MM-DD') RETURNING id)
    SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY id), '[]') INTO ended FROM e;
  END IF;
  row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
    'before', jsonb_build_object('fields', before, 'title', tgt->>'title'), 'post', 'none', 'title', 'Staff', 'detail', '{}'::jsonb,
    'reason', why, 'by', actor->>'name', 'byId', me, 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', ended);
  INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
  RETURN row;
END $$;
REVOKE ALL ON FUNCTION prima.clear_staff_post(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.clear_staff_post(text,text,text) TO prima_app;
COMMIT;
