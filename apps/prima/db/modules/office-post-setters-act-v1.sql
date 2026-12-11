-- Agentic Office P188 (Fitri, 11 Dec 2026: "in staff posts the ceo, act director and IT should be able to add people in
-- each posts"). Runs after post-setters-v1 and office-staff-posts-clear-v1 (db/office-pending.json).
--
--   prima.post_hr_admin(uid)   the staff who set posts besides the CoS, DCoS and CEO: the ACT Director always, then the
--                              HR Administrator group, the IT team and named central staff as the ACT Director switched
--                              them (post-setters-v1). The CEO already sets posts (prima.acc_role 'approve').
--   prima.clear_staff_post     those staff may also take a person out of a post while no money post waits for a second
--                              person (prima.post_money_keys() is empty); otherwise only the CoS, DCoS or CEO, as before.
-- Every other rule of both functions is unchanged. No table, policy or grant changes. Repeat-safe.
BEGIN;
DO $need$
BEGIN
  IF to_regclass('prima.post_setters') IS NULL OR to_regprocedure('prima.clear_staff_post(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Run post-setters-v1 and office-staff-posts-clear-v1 before office-post-setters-act-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.post_hr_admin(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
 SELECT coalesce(bool_or(
   coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
   AND u.data->>'role' = 'pwvsb_officer'
   AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))
   AND ((u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead')
     OR (coalesce((s.data->>'hrAdmin')::boolean, true) AND u.data->>'department' = 'hr')
     OR (coalesce((s.data->>'itTeam')::boolean, true) AND u.data->>'department' = 'it')
     OR coalesce(s.data->'userIds', '[]'::jsonb) ? u.id)), false)
 FROM prima.users u LEFT JOIN prima.post_setters s ON s.id = 'post-setters' WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_hr_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_hr_admin(text) TO prima_app;
COMMENT ON FUNCTION prima.post_hr_admin(text) IS 'office-post-setters-act-v1: the ACT Director, then HR, IT and named staff as switched';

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
  IF NOT (prima.acc_role(me, 'approve') OR (prima.post_hr_admin(me) AND cardinality(prima.post_money_keys()) = 0)) THEN
    RAISE EXCEPTION 'Only the Chief of Staff, the Deputy Chief of Staff, the CEO or staff the ACT Director switched on take people out of posts' USING ERRCODE = '42501';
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
