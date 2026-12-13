-- The CEO names the ACT Director, and the ACT Director or the CEO chooses who sets staff posts (Fauzan, 11 Dec 2026,
-- card "ACT Director and CEO", after the ACT Director's own account could not see the switch: no screen gave a real
-- account the ACT Director post). prima.set_act_director moves one central office account into the ACT Director post
-- (department audit, actRole lead) with a reason and ends any other holder's ACT Director role (they stay in ACT);
-- prima.post_setters_guard and the change policy on prima.post_setters now let the CEO change who sets posts too.
-- Optional module. NOT on db/release-manifest.json: on the staging catch-up list. Run AFTER post-setters-v1.
-- Repeat-safe. Nothing is deleted.
--
--   set_act_director  only the CEO (opsTier ceo, role director or pwvsb_officer, access open), never their own account,
--                     a central office account that is not a leader, branch, sector or credit post, with a reason.
--   post_setters      change: the ACT Director or the CEO, as themselves, never naming themselves.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.post_act_head(text)') IS NULL OR to_regprocedure('prima.set_staff_post(text,text,text,jsonb,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Run post-setters-v1 before act-director-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.post_ceo(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(
    coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
    AND u.data->>'opsTier' = 'ceo' AND u.data->>'role' IN ('director', 'pwvsb_officer')
    AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_ceo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_ceo(text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.post_setters_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
BEGIN
  IF current_user <> 'prima_app' THEN RETURN NEW; END IF;
  IF NOT (prima.post_act_head(me) OR prima.post_ceo(me)) OR NEW.data->>'byId' IS DISTINCT FROM me OR NEW.data->'userIds' ? me THEN
    RAISE EXCEPTION 'Only the ACT Director or the CEO chooses who sets staff posts, as themselves, never naming themselves' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND jsonb_array_length(NEW.data->'history') < least(jsonb_array_length(OLD.data->'history'), 49) THEN
    RAISE EXCEPTION 'The history only grows' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

DROP POLICY IF EXISTS post_setters_change ON prima.post_setters;
CREATE POLICY post_setters_change ON prima.post_setters FOR ALL TO prima_app
  USING (prima.post_act_head(current_setting('app.user_id', true)) OR prima.post_ceo(current_setting('app.user_id', true)))
  WITH CHECK (prima.post_act_head(current_setting('app.user_id', true)) OR prima.post_ceo(current_setting('app.user_id', true)));

CREATE OR REPLACE FUNCTION prima.set_act_director(p_id text, p_user text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  actor jsonb; tgt jsonb; before jsonb := '{}'; f text; row jsonb; ended jsonb;
  why text := btrim(coalesce(p_reason, ''));
  fields text[] := ARRAY['role','department','itRole','financeRole','financeAccountManager','fwmRole','procRole','actRole','opsTier',
                         'marketingRole','assetRole','leadership','creditOfficer','financeTeam','actTeam','opsSector','areaStates','regionIds'];
BEGIN
  IF NOT prima.post_ceo(me) THEN
    RAISE EXCEPTION 'Only the CEO names the ACT Director' USING ERRCODE = '42501';
  END IF;
  IF p_id !~ '^post-[0-9a-f]{16}$' OR length(why) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'Change id or reason (3 to 300) not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO actor FROM prima.users WHERE id = me;
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  IF tgt IS NULL OR p_user = me OR tgt->>'role' IS DISTINCT FROM 'pwvsb_officer'
     OR coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
     OR coalesce(tgt->>'leadership','') <> '' OR coalesce(tgt->>'opsTier','') IN ('ceo','coo','ogm','ops_director','patrol')
     OR tgt->>'actRole' = 'lead' OR tgt->>'assetRole' = 'director' OR coalesce(tgt->>'creditOfficer','false') = 'true'
     OR coalesce(tgt->>'branchId','') <> '' OR coalesce(tgt->>'corpSecretary','false') = 'true'
     OR jsonb_array_length(coalesce(tgt->'sectorOf','[]'::jsonb)) > 0
     OR EXISTS (SELECT 1 FROM prima.post_sectors s WHERE s.data->>'headId' = p_user)
     OR (coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= to_char(today, 'YYYY-MM-DD')) THEN
    RAISE EXCEPTION 'This account cannot be named ACT Director here' USING ERRCODE = '42501';
  END IF;
  -- One holder: any other ACT Director keeps the ACT department but loses the role.
  WITH e AS (
    UPDATE prima.users SET data = data - 'actRole' WHERE id <> p_user AND data->>'actRole' = 'lead' RETURNING data->>'name' AS n)
  SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n), '[]') INTO ended FROM e;
  FOREACH f IN ARRAY fields LOOP
    IF tgt ? f THEN before := before || jsonb_build_object(f, tgt->f); END IF;
  END LOOP;
  UPDATE prima.users SET data = (tgt - fields) || jsonb_build_object('role', 'pwvsb_officer', 'department', 'audit', 'actRole', 'lead', 'title', 'ACT Director')
   WHERE id = p_user;
  row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
    'before', jsonb_build_object('fields', before, 'title', tgt->>'title'), 'post', 'act_director', 'title', 'ACT Director', 'detail', '{}'::jsonb,
    'reason', why, 'by', actor->>'name', 'byId', me, 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', '[]'::jsonb);
  INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
  RETURN jsonb_build_object('change', row, 'ended', ended);
END $$;
REVOKE ALL ON FUNCTION prima.set_act_director(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.set_act_director(text,text,text) TO prima_app;
COMMIT;
